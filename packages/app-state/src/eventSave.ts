import {
  appendLink,
  buildEventTimes,
  buildRecurrenceRule,
  byDayError,
  type EventDraft,
  type EventRecord,
  isLossy,
  isTaskToEventLossy,
  moveLossSummary,
  newEventLossSummary,
  type RecurringScope,
  repeatUntilError,
  type RsvpResponse,
  seriesEditLossSummary,
  type TaskConvertValues,
  type TaskRecord,
  type TaskRecurrence,
  taskToEventLossSummary,
  timeFieldsChanged,
  validateEventDraft,
} from '@calendar/core';
import { errorMessage } from './action.ts';
import type { SaveAsk } from './askedSave.ts';
import type { CreatedItem } from './createdItem.ts';
import { deleteQuestion, deleteScope } from './deleteQuestion.ts';
import type { EditorConfirm } from './editorModel.ts';
import { eventEditorChanges, vouchedGeo } from './eventEditorChanges.ts';
import {
  capabilitiesOf,
  type EventForm,
  type EventFormEdit,
  type EventFormFacts,
  isRecurringEvent,
  type LandedSave,
  openedOccurrenceOf,
  type OpenedOccurrence,
  remindersTouched,
  ruleChanged,
  ruleOf,
  shownReminders,
  shownValues,
  storedCalendarKey,
  targetProviderOf,
} from './eventForm.ts';
import type { useBackendMutations } from './hooks.ts';
import { repeatEndError } from './repeatState.ts';
import { formEventLoss } from './taskFormLoss.ts';

/**
 * What Save, Delete and a reply write of the event editor's form
 * (`eventForm.ts`). A Save is planned from the form alone
 * (`planEventSave`), then carried out, asking first about what it drops
 * (`writeEventSave`).
 */

type Mutations = ReturnType<typeof useBackendMutations>;
type Payload<Name extends keyof Mutations> = Parameters<Mutations[Name]>[0];

/** The backend calls a Save makes. */
type EventWrites = Pick<
  Mutations,
  | 'convertTaskToEvent'
  | 'createEvent'
  | 'moveEvent'
  | 'previewMove'
  | 'previewSeriesEdit'
  | 'previewTaskToEvent'
  | 'updateEvent'
  | 'updateRecurring'
>;

/**
 * Why a time edit of an existing repeating event cannot be saved, or
 * undefined. A series switches between timed and all-day on the days it
 * has, and an all-day one moves one occurrence at a time — the rules
 * EventMutations and the agent gateway enforce, checked here so the
 * editor can say so in words. One occurrence takes any change.
 */
export const recurringTimesError = ({
  date,
  endDate,
  isAllDay,
  opened,
  scope,
  timesChanged,
}: {
  /** The editor's date field now. */
  readonly date: string;
  /** The editor's end date field now. */
  readonly endDate: string;
  readonly isAllDay: boolean;
  /** The occurrence as the editor opened it, or where a Save that landed put it (`LandedSave`). */
  readonly opened: OpenedOccurrence;
  readonly scope: RecurringScope;
  /**
   * The time fields differ from how the form opened. Untouched times are
   * not sent, so they switch and move nothing, also where the form shows
   * an occurrence switched on its own, the other kind than its series.
   */
  readonly timesChanged: boolean;
}): string | undefined => {
  if (scope === 'instance' || !timesChanged) {
    return undefined;
  }
  // A switch keeps each occurrence's day (`kindSwitchedSeries`): a new
  // first day would be dropped there. Its length is the edit's.
  if (isAllDay !== opened.isAllDay) {
    if (opened.switchesByOccurrence) {
      return 'This repeating event’s rule names dates or hours of its own, so it switches between all-day and timed one occurrence at a time: choose “This event”.';
    }
    if (isAllDay && opened.otherDayInOwnZone) {
      return 'In its own time zone this repeating event falls on other days than you see, so it turns all-day one occurrence at a time: choose “This event”.';
    }
    return date === opened.date
      ? undefined
      : 'A repeating event switches between all-day and timed on the days it has: keep this date, or choose “This event”.';
  }
  // A series write keeps an all-day master's dates (EventMutations), so a
  // new first or last day would be dropped there.
  if (isAllDay && (date !== opened.date || endDate !== opened.endDate)) {
    return 'An all-day repeating event moves one occurrence at a time: choose “This event”.';
  }
  return undefined;
};

/**
 * A changed rule needs a scope that can hold one: one occurrence cannot
 * repeat on its own (the rule EventMutations enforces, said in words).
 */
export const repeatScopeError = ({
  dirty,
  isRecurring,
  scope,
}: {
  /** The repeat fields were edited since the form opened. */
  readonly dirty: boolean;
  readonly isRecurring: boolean;
  readonly scope: RecurringScope;
}): string | undefined =>
  isRecurring && dirty && scope === 'instance'
    ? 'Choose “All events” or “This and following” to change how it repeats.'
    : undefined;

/**
 * Whether an update of an existing event sends its times. Untouched ones
 * stay out (`timeFieldsChanged`), so the stored span is kept exactly —
 * except on a this-and-following split, whose new series starts from the
 * times sent: the occurrence as the form shows it, moved or not.
 */
export const updateSendsTimes = ({
  changed,
  isRecurring,
  scope,
}: {
  readonly changed: boolean;
  readonly isRecurring: boolean;
  readonly scope: RecurringScope;
}): boolean => changed || (isRecurring && scope === 'following');

/** The form's times differ from the ones it opened with, or from the ones a Save that landed wrote. */
const timesChanged = ({ landed, opened, ...form }: EventForm): boolean =>
  timeFieldsChanged(form, opened.times) ||
  (landed !== undefined && timeFieldsChanged(form, landed.times));

/**
 * Why Save refuses the form, or undefined: the draft's own fields, then
 * the rule being written, then what a repeating event's times and rule
 * may change in the picked scope.
 */
const saveError = (form: EventForm, facts: EventFormFacts): string | undefined => {
  const { date, endDate, isAllDay, landed, opened, repeat, scope } = form;
  const { existing, timeZone } = facts;
  const rule = ruleOf(form);
  const occurrence = openedOccurrenceOf(form, facts);
  return (
    validateEventDraft(form, timeZone) ??
    repeatEndError(repeat.fields) ??
    // The rule is checked when it is being written: a new event's, or a
    // changed one. An unchanged series rule is not re-sent, and its UNTIL
    // must not pin an occurrence that is being moved past the series end.
    (rule && (!existing || ruleChanged(form))
      ? (byDayError(rule) ?? repeatUntilError(rule, date))
      : undefined) ??
    // The days it may keep: the ones it opened on, while they are still its own.
    (occurrence
      ? [opened.times, landed?.times ?? opened.times]
          .map((times) =>
            recurringTimesError({
              date,
              endDate,
              isAllDay,
              opened: { ...occurrence, date: times.date, endDate: times.endDate },
              scope,
              timesChanged: timesChanged(form),
            }),
          )
          .find((refusal) => refusal !== undefined)
      : undefined) ??
    repeatScopeError({
      dirty: ruleChanged(form),
      isRecurring: isRecurringEvent(facts),
      scope,
    })
  );
};

/** The parts of an `accountId:calendarId`. */
const calendarIn = (key: string): { readonly accountId: string; readonly calendarId: string } => {
  const [accountId = '', calendarId = ''] = key.split(':', 2);
  return { accountId, calendarId };
};

/** The rule's lines, or undefined without one. A timed one's UNTIL ends in `timeZone`, the draft's own. */
const linesOf = (rule: TaskRecurrence | undefined, isAllDay: boolean, timeZone: string) =>
  rule ? [buildRecurrenceRule(rule, isAllDay, timeZone)] : undefined;

/**
 * The move a Save ends with, or undefined: only a stored event whose
 * calendar was changed, and only where it can move.
 */
const moveOf = (
  form: EventForm,
  facts: EventFormFacts,
  existing: EventRecord,
): Payload<'moveEvent'> | undefined =>
  form.calendarKey !== storedCalendarKey(facts) && capabilitiesOf(form, facts).canMoveCalendar
    ? {
        accountId: existing.accountId,
        calendarId: existing.calendarId,
        // A series moves as a whole: its master.
        eventId: existing.recurringEventId ?? existing.id,
        target: calendarIn(form.calendarKey),
      }
    : undefined;

/**
 * What an update of the stored event sends: only what differs from the
 * form as it opened, or from what a Save that landed wrote
 * (`eventEditorChanges`), and the rule only when the event belongs to a
 * series and its rule is another one.
 */
const changesOf = (
  form: EventForm,
  facts: EventFormFacts,
  masterId: string | undefined,
): Payload<'updateEvent'>['changes'] => {
  const { isAllDay, landed, opened, scope } = form;
  const { master, timeZone } = facts;
  // A title-only edit must not rebuild the span: untouched times
  // stay out of an update, and the stored ones are kept as they are.
  const sendsTimes = updateSendsTimes({
    changed: timesChanged(form),
    isRecurring: isRecurringEvent(facts),
    scope,
  });
  // The rule is written for the kind the series ends up: the form's when
  // its times go along (a switch), else the series' own, which an
  // occurrence switched on its own does not show.
  const ruleAllDay = sendsTimes ? isAllDay : (master.isAllDay ?? isAllDay);
  const update = {
    current: shownValues(form),
    // The rule only when changed: lines for a new one, null for "does not repeat".
    recurrence:
      masterId && ruleChanged(form)
        ? (linesOf(ruleOf(form), ruleAllDay, timeZone) ?? null)
        : undefined,
    times: sendsTimes ? { ...buildEventTimes(form, timeZone), isAllDay } : undefined,
  };
  return {
    ...(landed ? eventEditorChanges({ ...update, initial: landed.values }) : {}),
    ...eventEditorChanges({ ...update, initial: opened.values }),
  };
};

/** The event a Save creates: what the picked calendar's provider can hold of the form. */
const draftOf = (form: EventForm, facts: EventFormFacts): EventDraft => {
  const { carriedUrl, isAllDay, visibility } = form;
  const { timeZone } = facts;
  const { attendees, location, title } = shownValues(form);
  const { canInvite, canUseDefaultReminders } = capabilitiesOf(form, facts);
  const target = targetProviderOf(form, facts);
  const notes = form.description.trim() || undefined;
  // A carried URL is the event's on Apple; on Google it rides in the description.
  const description = target === 'google' ? appendLink(notes, carriedUrl) : notes;
  return {
    ...calendarIn(form.calendarKey),
    // Guests typed before switching to a calendar that cannot invite are not sent.
    ...(attendees.length > 0 && canInvite ? { attendees } : {}),
    ...(description ? { description } : {}),
    // Only coordinates the user vouched for reach Google.
    geo: vouchedGeo(form.geo, location),
    isAllDay,
    location: location || undefined,
    recurrence: linesOf(ruleOf(form), isAllDay, timeZone),
    // Untouched on a Google calendar means Google's own default; an
    // Apple calendar always gets the explicit (resolved) list.
    ...(remindersTouched(form) || !canUseDefaultReminders
      ? { reminders: shownReminders(form, facts) }
      : {}),
    title,
    ...buildEventTimes(form, timeZone),
    ...(target === 'apple' && carriedUrl ? { url: carriedUrl } : {}),
    // An Apple calendar has no such mark: Save asked before dropping it.
    ...(target === 'google' && visibility ? { visibility } : {}),
  };
};

/** The occurrence's slot in its series, or where a series edit that landed put it (`LandedSave`). */
const slotOf = ({ landed }: EventForm, event: EventRecord): number =>
  landed?.slot ?? event.originalStartUtc ?? event.startUtc;

/** An update's write: the event itself, or its series in the picked scope. */
type EventUpdate =
  | { readonly edit: Payload<'updateEvent'>; readonly kind: 'event' }
  | { readonly edit: Payload<'updateRecurring'>; readonly kind: 'series' };

/** What a Save does with the form. */
type EventSavePlan =
  | {
      readonly draft: EventDraft;
      readonly kind: 'convert';
      /** The task the event replaces. */
      readonly task: Payload<'previewTaskToEvent'>;
      /** What the to-do form held as it was left (`formEventLoss`). */
      readonly taskForm: TaskConvertValues | undefined;
    }
  | {
      readonly draft: EventDraft;
      readonly kind: 'create';
      /** What the picked calendar cannot hold of it, in words. */
      readonly lost: string | null;
    }
  | { readonly error: string; readonly kind: 'refused' }
  | {
      readonly kind: 'update';
      /** Follows the update, and carries the saved fields along. */
      readonly move: Payload<'moveEvent'> | undefined;
      /** Undefined for an untouched form: it writes nothing, though a move still runs. */
      readonly update: (EventUpdate & { readonly landed: LandedSave }) | undefined;
    };

const updateOf = (
  form: EventForm,
  facts: EventFormFacts,
  existing: EventRecord,
): Extract<EventSavePlan, { kind: 'update' }>['update'] => {
  const { date, endDate, endTime, isAllDay, landed, scope, startTime } = form;
  const { accountId, calendarId } = existing;
  const masterId = isRecurringEvent(facts) ? existing.recurringEventId : undefined;
  const changes = changesOf(form, facts, masterId);
  if (Object.keys(changes).length === 0) {
    return undefined;
  }
  const after: LandedSave = {
    slot: scope === 'series' ? (changes.startUtc ?? landed?.slot) : landed?.slot,
    times: { date, endDate, endTime, isAllDay, startTime },
    values: shownValues(form),
  };
  return masterId
    ? {
        edit: {
          accountId,
          calendarId,
          changes,
          masterId,
          originalStartUtc: slotOf(form, existing),
          scope,
        },
        kind: 'series',
        landed: after,
      }
    : {
        edit: { accountId, calendarId, changes, eventId: existing.id },
        kind: 'event',
        landed: after,
      };
};

/**
 * What Save does with the form as it is: refuses it, updates (and moves)
 * the stored event, creates a new one, or converts the task the form
 * replaces (`convertFromTask`). Edits land where the event lives now; a
 * move follows them.
 */
const planEventSave = (
  form: EventForm,
  facts: EventFormFacts,
  convertFromTask: TaskRecord | undefined,
): EventSavePlan => {
  const error = saveError(form, facts);
  if (error) {
    return { error, kind: 'refused' };
  }
  const { existing } = facts;
  if (existing) {
    return {
      kind: 'update',
      move: moveOf(form, facts, existing),
      update: updateOf(form, facts, existing),
    };
  }
  const draft = draftOf(form, facts);
  return convertFromTask
    ? {
        draft,
        kind: 'convert',
        task: {
          accountId: convertFromTask.accountId,
          taskId: convertFromTask.id,
          taskListId: convertFromTask.listId,
        },
        taskForm: form.taskForm,
      }
    : {
        draft,
        kind: 'create',
        lost: newEventLossSummary(form, targetProviderOf(form, facts)),
      };
};

/**
 * Carries a Save out. It asks before anything is written, so "keep it
 * here" leaves no trace, and resolves false when the answer was no.
 */
const writeEventSave = async (
  plan: Exclude<EventSavePlan, { kind: 'refused' }>,
  {
    ask,
    edit,
    writes,
  }: {
    readonly ask: SaveAsk;
    readonly edit: (edit: EventFormEdit) => void;
    readonly writes: EventWrites;
  },
): Promise<boolean> => {
  switch (plan.kind) {
    case 'convert': {
      const { draft, task, taskForm } = plan;
      // The backend knows the task's subtasks, which its delete takes along.
      const loss = formEventLoss(await writes.previewTaskToEvent(task), taskForm);
      const summary = taskToEventLossSummary(loss, 'Converting this task to an event');
      if (
        isTaskToEventLossy(loss) &&
        summary &&
        !(await ask({ kind: 'convert', subject: 'task', summary }))
      ) {
        return false;
      }
      await writes.convertTaskToEvent({ ...task, draft });
      return true;
    }
    case 'create': {
      const { draft, lost } = plan;
      // "Keep editing" can pick another calendar.
      if (lost && !(await ask({ kind: 'create', subject: 'event', summary: lost }))) {
        return false;
      }
      await writes.createEvent(draft);
      return true;
    }
    case 'update': {
      const { move, update } = plan;
      if (move) {
        const loss = await writes.previewMove(move);
        const summary = moveLossSummary(loss, move.accountId === move.target.accountId);
        if (isLossy(loss) && summary && !(await ask({ kind: 'move', subject: 'event', summary }))) {
          return false;
        }
      }
      if (update?.kind === 'series') {
        const { edit } = update;
        // A new start or rule for all events drops the occurrences
        // changed on their own (Google cancels them): ask first, so
        // "keep editing" leaves them as they are.
        const lost =
          edit.scope === 'instance'
            ? null
            : seriesEditLossSummary(await writes.previewSeriesEdit(edit));
        if (lost && !(await ask({ kind: 'allEvents', subject: 'event', summary: lost }))) {
          return false;
        }
        await writes.updateRecurring(edit);
      } else if (update) {
        await writes.updateEvent(update.edit);
      }
      if (update) {
        // For a Save again, should the move below fail and the form stay.
        edit({ kind: 'landed', landed: update.landed });
      }
      if (move) {
        await writes.moveEvent(move);
      }
      return true;
    }
  }
};

/** What the editor gives a write besides the form: the backend, its close, and the way back to the form. */
interface EditorWrite<Writes> {
  readonly edit: (edit: EventFormEdit) => void;
  readonly onClose: () => void | Promise<void>;
  readonly writes: Writes;
}

/** A write the backend refused leaves the editor open, with the reason on the form. */
const orSaidWhy = async (
  edit: EditorWrite<unknown>['edit'],
  write: () => Promise<void>,
): Promise<void> => {
  try {
    await write();
  } catch (error) {
    edit({ kind: 'error', message: errorMessage(error) });
  }
};

/** Save, from the form as it is to the editor's close. */
export const saveEventForm = async (
  form: EventForm,
  facts: EventFormFacts,
  {
    ask,
    convertFromTask,
    edit,
    onClose,
    onSaved,
    remember,
    writes,
  }: EditorWrite<EventWrites> & {
    readonly ask: SaveAsk;
    readonly convertFromTask: TaskRecord | undefined;
    readonly onSaved: ((created?: CreatedItem) => void) | undefined;
    /** Keeps the calendar a new event went to, for the next one to start in. */
    readonly remember: (calendarKey: string) => void;
  },
): Promise<void> => {
  const plan = planEventSave(form, facts, convertFromTask);
  if (plan.kind === 'refused') {
    edit({ kind: 'error', message: plan.error });
    return;
  }
  await orSaidWhy(edit, async () => {
    if (!(await writeEventSave(plan, { ask, edit, writes }))) {
      return;
    }
    if (plan.kind !== 'update') {
      remember(form.calendarKey);
    }
    onSaved?.(plan.kind === 'create' ? { event: plan.draft, kind: 'event' } : undefined);
    await onClose();
  });
};

/** The series an occurrence's delete runs over, in a scope; undefined for an event of its own. */
const seriesOf = (facts: EventFormFacts, event: EventRecord): string | undefined =>
  isRecurringEvent(facts) ? event.recurringEventId : undefined;

/**
 * Delete, once its question is answered yes: the stored event, or of a
 * series what the answer names, else the form.
 */
export const deleteEventForm = async (
  form: EventForm,
  facts: EventFormFacts,
  {
    confirm,
    edit,
    onClose,
    writes,
  }: EditorWrite<Pick<Mutations, 'deleteEvent' | 'deleteRecurring'>> & {
    readonly confirm: EditorConfirm;
  },
): Promise<void> => {
  const { existing } = facts;
  if (!existing) {
    return;
  }
  const { accountId, calendarId, id, title } = existing;
  const { scope } = form;
  const masterId = seriesOf(facts, existing);
  const answer = await confirm({
    kind: 'delete',
    series: masterId ? { question: deleteQuestion(title), scope } : undefined,
    subject: 'event',
    summary: deleteQuestion(title, masterId ? scope : undefined),
  });
  if (!answer) {
    return;
  }
  await orSaidWhy(edit, async () => {
    await (masterId
      ? writes.deleteRecurring({
          accountId,
          calendarId,
          masterId,
          originalStartUtc: slotOf(form, existing),
          scope: deleteScope(answer, scope),
        })
      : writes.deleteEvent({ accountId, calendarId, eventId: id }));
    await onClose();
  });
};

/**
 * A reply to the stored event's invitation, shown at once. It applies to
 * the whole series when opened from an instance; an instance invited to
 * alone (its series not stored) to itself.
 */
export const replyToEvent = async (
  { existing }: EventFormFacts,
  response: RsvpResponse,
  { edit, writes }: Omit<EditorWrite<Pick<Mutations, 'respondToEvent'>>, 'onClose'>,
): Promise<void> => {
  if (!existing) {
    return;
  }
  const { accountId, calendarId, id, recurringEventId } = existing;
  edit({ kind: 'rsvp', response });
  await orSaidWhy(edit, async () => {
    await writes.respondToEvent({
      accountId,
      calendarId,
      eventId: recurringEventId ?? id,
      ...(recurringEventId === undefined ? {} : { occurrenceId: id }),
      response,
    });
  });
};
