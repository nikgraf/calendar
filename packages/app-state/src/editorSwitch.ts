import {
  convertSourceOf,
  defaultTodoList,
  emailKey,
  type EventConvertValues,
  type EventToTaskPreview,
  eventToTaskLoss,
  eventToTaskLossSummary,
  eventValuesToTaskValues,
  isEventToTaskLossy,
  isMarkedPrivate,
  isTaskMoveLossy,
  isTaskToEventLossy,
  type ItemKind,
  type PreviewEventToTaskParams,
  type RecurringScope,
  type TaskConvertValues,
  taskListKeyOf,
  taskMoveLoss,
  taskMoveLossSummary,
  taskToEventLoss,
  taskToEventLossSummary,
  taskValuesToEventValues,
  todoKindOf,
  todoProviderOf,
} from '@calendar/core';
import { errorMessage } from './action.ts';
import type { EditorConfirm, EditorConfirmRequest, useEventEditorModel } from './editorModel.ts';
import type { RepeatFields } from './repeatState.ts';
import { getLastUsedTaskListKey, type useTaskEditorModel } from './taskEditorModel.ts';

/** What the editor was opened with: a chip's item, or nothing (create mode). */
export type EditorSourceKind = 'birthday' | 'event' | 'new' | 'task';

/** Which model the editor shows: the event form, or the task model (a task or a reminder). */
export type EditorMode = 'event' | 'todo';

/**
 * The last carry between the two forms: the reading of the form it was
 * made from. Null before the first, and once another draft took the forms
 * (`useEditorKinds` `show`): what the hidden form holds is not this item's.
 */
export type LastCarry = {
  /** The other scope's repeat controls, including edits made before leaving it. */
  readonly otherRepeat?: RepeatFields | undefined;
  readonly scope?: RecurringScope;
  readonly source: string;
} | null;

/**
 * Holds the editor to the newest switch asked for, while a question or a
 * preview keeps one on its way. The same kind asked for again at the same
 * scope joins that switch; any other choice, the kind on show included,
 * takes its place, and the older one finds that it no longer stands.
 */
export const newestSwitch = () => {
  let asked:
    | { readonly next: ItemKind; result?: Promise<boolean>; readonly scope: RecurringScope }
    | undefined;
  return {
    /** `run` makes the switch to `next` at `scope`; it lands only while `stands`. */
    ask: (
      {
        next,
        scope,
        shown,
        shownScope,
      }: {
        readonly next: ItemKind;
        /** What a series converts at: another one is another switch. */
        readonly scope: RecurringScope;
        readonly shown: ItemKind;
        readonly shownScope?: RecurringScope | undefined;
      },
      run: (stands: () => boolean) => Promise<boolean>,
    ): Promise<boolean> => {
      if (asked?.next === next && asked.scope === scope && asked.result) {
        return asked.result;
      }
      if (next === shown && (shownScope === undefined || scope === shownScope)) {
        asked = undefined;
        return Promise.resolve(true);
      }
      const mine: NonNullable<typeof asked> = { next, scope };
      asked = mine;
      mine.result = run(() => asked === mine).finally(() => {
        if (asked === mine) {
          asked = undefined;
        }
      });
      return mine.result;
    },
    /** The switch on its way no longer lands. */
    drop: (): void => {
      asked = undefined;
    },
  };
};

/** Whether both forms stand at one day and time, as the switch would carry it. */
const sameTimes = (
  event: EventConvertValues,
  todo: Pick<TaskConvertValues, 'dueDate' | 'dueTime'>,
  timeZone: string,
): boolean => {
  const { dueDate, dueTime } = eventValuesToTaskValues(event, timeZone);
  return dueDate === todo.dueDate && dueTime === todo.dueTime;
};

/**
 * Asks about what a switch drops, and again while an answer finds it drops
 * something else: a phrase read meanwhile may have added a guest or a
 * place. Resolves whether the person agreed, at once when nothing is lost;
 * an answer that comes after a newer switch was asked for is a no.
 */
const agreeLoss = async (
  { confirm, stands }: { readonly confirm: EditorConfirm; readonly stands: () => boolean },
  lossNow: () =>
    | (Omit<EditorConfirmRequest, 'summary'> & { readonly summary: string | null })
    | undefined,
): Promise<boolean> => {
  let agreed: string | undefined;
  for (;;) {
    const request = lossNow();
    if (!request?.summary || request.summary === agreed) {
      return true;
    }
    if (!(await confirm({ ...request, summary: request.summary })) || !stands()) {
      return false;
    }
    agreed = request.summary;
  }
};

/** The switch from a to-do to the event form, for a new item or a stored to-do. */
const fillEvent = async ({
  carry,
  confirm,
  eventModel,
  latest,
  sourceKind,
  stands,
  taskModel,
  timeZone,
}: Omit<
  Parameters<typeof switchEditorMode>[0],
  'from' | 'next' | 'previewEventToTask'
>): Promise<boolean> => {
  if (sourceKind === 'new') {
    const agreed = await agreeLoss({ confirm, stands }, () => {
      const source = latest().taskModel.values();
      const loss = taskToEventLoss({
        ...source,
        status: source.completed ? 'completed' : 'needsAction',
      });
      return isTaskToEventLossy(loss)
        ? {
            kind: 'switch',
            subject: todoKindOf(taskModel.provider),
            summary: taskToEventLossSummary(loss, 'Switching to an event'),
            target: 'event',
          }
        : undefined;
    });
    if (!agreed) {
      return false;
    }
  }
  const values = latest().taskModel.values();
  const source = JSON.stringify(values);
  if (sourceKind === 'task' && carry.current?.source === source) {
    return true;
  }
  if (sourceKind === 'task') {
    eventModel.setTaskForm(values);
  }
  eventModel.adopt(taskValuesToEventValues(values, eventModel.targetProvider), {
    keepTimes:
      sourceKind === 'new' &&
      carry.current !== null &&
      sameTimes(latest().eventModel.values(), values, timeZone),
  });
  carry.current = { source };
  return true;
};

/**
 * The Event | Task | Reminder switch, shared by both shells. Flipping
 * between the event form and the task model carries the current form
 * over; flipping between Task and Reminder keeps the task model's fields
 * and picks a list of the other provider (the kind's default list). In
 * create mode it asks first when a filled field has no home on the other
 * side (Save would otherwise drop it silently; both models stay mounted,
 * so flipping back finds the old state). For an existing item nothing is
 * asked here: Save previews the stored record against the list or
 * calendar picked by then, and adds what the forms held beyond it
 * (`taskFormLoss.ts`). A Google task shown as a reminder and switched back
 * to a task is the exception: that is no move, so the switch asks. A series'
 * event carries what its scope takes: the rule with "All events", none
 * with "This event" — one occurrence becomes one to-do. The task model
 * is told that scope with the fields (`setConvertScope`), so Save
 * converts what the form shows even if the event form's scope changed
 * while the preview was on its way. A preview the backend refuses leaves
 * the event form up with the reason on it, and so does a rule changed at
 * "This event", which one occurrence cannot take along. Flipping back to the kind the
 * item already is only changes the mode, so the original form is
 * untouched, and flipping to the other kind again finds what was typed
 * there. Changing the source form carries its fields again. Changing
 * just the scope swaps the repeat. A new item keeps what the other side cannot hold (an event's
 * end, a to-do without a due day) while its day and time stay; a rule
 * given to the event dates the to-do. Only the newest switch lands
 * (`stands`). Resolves whether the mode changed.
 */
export const switchEditorMode = async ({
  carry,
  confirm,
  eventModel,
  from,
  latest,
  next,
  onPreviewFailure,
  previewEventToTask,
  replacing,
  sourceKind,
  stands,
  taskModel,
  timeZone,
}: {
  /** The last carry; each one made here is kept in it. */
  readonly carry: { current: LastCarry };
  readonly confirm: EditorConfirm;
  readonly eventModel: ReturnType<typeof useEventEditorModel>;
  /** The mode the editor shows now. */
  readonly from: EditorMode;
  /** Both forms as they are once a question or a preview was answered: a turn may have landed meanwhile. */
  readonly latest: () => {
    readonly eventModel: Pick<ReturnType<typeof useEventEditorModel>, 'changedRule' | 'values'>;
    readonly taskModel: Pick<ReturnType<typeof useTaskEditorModel>, 'values'> &
      Partial<Pick<ReturnType<typeof useTaskEditorModel>, 'repeatFields'>>;
  };
  readonly next: ItemKind;
  readonly onPreviewFailure?: ((message: string) => void) | undefined;
  /** The backend preview: it carries a series' rule and an Apple event's URL, which the record lacks. */
  readonly previewEventToTask: (params: PreviewEventToTaskParams) => Promise<EventToTaskPreview>;
  /** The person changed Replace on the to-do form. */
  readonly replacing?: boolean | undefined;
  readonly sourceKind: EditorSourceKind;
  /** Whether this is still the newest switch asked for. */
  readonly stands: () => boolean;
  readonly taskModel: ReturnType<typeof useTaskEditorModel>;
  readonly timeZone: string;
}): Promise<boolean> => {
  if (next === 'event') {
    if (from === 'event') {
      return true;
    }
    if (sourceKind === 'event') {
      // Back to what it is: the event form was never touched.
      return true;
    }
    return fillEvent({
      carry,
      confirm,
      eventModel,
      latest,
      sourceKind,
      stands,
      taskModel,
      timeZone,
    });
  }

  // A task or a reminder: the list decides the provider. A list already
  // picked for that provider stays (a round trip through the event form,
  // or the Tasks tab's filtered list); otherwise the kind's default list
  // is picked. The kind is only offered when one exists.
  const existingTask = taskModel.existing;
  const ownKind = existingTask ? todoKindOf(existingTask.provider) : undefined;
  const picked = taskModel.offeredLists.find(
    (list) => taskListKeyOf(list) === taskModel.listKey && list.provider === todoProviderOf(next),
  );
  const target =
    next === ownKind && existingTask
      ? undefined
      : (picked ??
        defaultTodoList(taskModel.offeredLists, {
          kind: next,
          lastUsedKey: getLastUsedTaskListKey(),
        }));
  const targetKey =
    next === ownKind && existingTask
      ? taskListKeyOf({ accountId: existingTask.accountId, id: existingTask.listId })
      : target
        ? taskListKeyOf(target)
        : undefined;
  if (targetKey === undefined) {
    return false;
  }

  // A reminder shown as a task: its time, alerts, priority and rule have no
  // home on a Google list. A new one's URL folds into the notes. A Google
  // task shown as a reminder goes back to its own list, by way of the event
  // form or not: Save is a plain update there, which leaves them out, the
  // URL too. An existing reminder moves on Save, which asks then.
  const agreeReminderLoss = (): Promise<boolean> => {
    const backToGoogle = existingTask?.provider === 'google';
    if (next !== 'task' || taskModel.provider !== 'apple' || (existingTask && !backToGoogle)) {
      return Promise.resolve(true);
    }
    return agreeLoss({ confirm, stands }, () => {
      const values = latest().taskModel.values();
      const loss = taskMoveLoss(
        {
          alarms: values.alarms,
          dueTime: values.dueTime,
          priority: values.priority,
          recurrence: values.recurrence,
          ...(backToGoogle ? { url: values.url } : {}),
        },
        { sameAccount: false, source: 'apple', target: 'google' },
      );
      return isTaskMoveLossy(loss)
        ? {
            kind: 'switch',
            subject: from === 'event' ? 'event' : 'reminder',
            summary: taskMoveLossSummary(loss, 'Switching to a task'),
            target: 'task',
          }
        : undefined;
    });
  };

  if (from === 'todo') {
    // Task ↔ Reminder: the same form values on a list of the other
    // provider. An event being converted asks on Save.
    if (sourceKind !== 'event' && !(await agreeReminderLoss())) {
      return false;
    }
    taskModel.setListKey(targetKey);
    return true;
  }

  if (sourceKind === 'task') {
    // Back from the event form to a to-do: the task form was never
    // touched; the other provider's list makes it a move on Save.
    if (!(await agreeReminderLoss())) {
      return false;
    }
    taskModel.setListKey(targetKey);
    return true;
  }
  const provider = target?.provider ?? taskModel.provider;
  if (sourceKind === 'new') {
    const agreed = await agreeLoss({ confirm, stands }, () => {
      const values = latest().eventModel.values();
      // A copy's private mark is named whatever the list: before Save the
      // to-do can still go to a shared Reminders list, by hand or in words,
      // and nothing asks then.
      const loss = {
        ...eventToTaskLoss(values, provider, 0),
        privateMark: isMarkedPrivate(values),
      };
      return isEventToTaskLossy(loss)
        ? {
            kind: 'switch',
            subject: 'event',
            summary: eventToTaskLossSummary(loss, `Switching to a ${next}`),
            target: next,
          }
        : undefined;
    });
    if (!agreed) {
      return false;
    }
  }
  const event = eventModel.existing;
  if (event === undefined) {
    const values = latest().eventModel.values();
    const carried = eventValuesToTaskValues(values, timeZone);
    taskModel.adopt(carried, {
      keepDue:
        carry.current !== null &&
        // Only a to-do with a due day repeats: a rule brings its day.
        carried.recurrence === undefined &&
        sameTimes(values, latest().taskModel.values(), timeZone),
    });
    carry.current = { source: JSON.stringify(values) };
    taskModel.setListKey(targetKey);
    return true;
  }
  return carryEvent(
    {
      carry,
      eventModel,
      latest,
      onPreviewFailure,
      previewEventToTask,
      replacing,
      stands,
      taskModel,
      timeZone,
    },
    targetKey,
    event,
  );
};

async function carryEvent(
  {
    carry,
    eventModel,
    latest,
    onPreviewFailure,
    previewEventToTask,
    replacing,
    stands,
    taskModel,
    timeZone,
  }: Pick<
    Parameters<typeof switchEditorMode>[0],
    | 'carry'
    | 'eventModel'
    | 'latest'
    | 'onPreviewFailure'
    | 'previewEventToTask'
    | 'replacing'
    | 'stands'
    | 'taskModel'
    | 'timeZone'
  >,
  targetKey: string,
  event: NonNullable<typeof eventModel.existing>,
) {
  // The scope as this switch began: the preview, the carry and Save all
  // stand for it. A series does not convert at "This and following".
  const scope = eventModel.scope;
  const named = convertSourceOf(event, scope);
  if (named === undefined) {
    return false;
  }
  // Keep the scope apart from the source fields. Changing only the events
  // being replaced must leave what was typed on the reminder alone.
  const reading = () =>
    JSON.stringify([latest().eventModel.values(), latest().eventModel.changedRule]);
  // One occurrence cannot take the rule along: it stays an event. Save's own
  // reason would not do, "This and following" cannot be converted.
  const ruleStays = () => {
    const stays =
      event.recurringEventId !== undefined &&
      scope === 'instance' &&
      latest().eventModel.changedRule !== undefined;
    if (stays) {
      eventModel.showError(
        'Choose the entire series to convert it with this repeat, or set the repeat back.',
      );
    }
    return stays;
  };
  if (ruleStays()) {
    return false;
  }
  if (carry.current?.scope === scope && carry.current?.source === reading()) {
    // Carried before and not edited since: the to-do form is as it was left,
    // and a refusal of what the event form held in between is answered.
    eventModel.showError(null);
    taskModel.setListKey(targetKey);
    return true;
  }
  // The stored event holds what the form never shows: a series' rule
  // (an occurrence row has no lines) and an Apple event's plain URL. One
  // occurrence comes back without a rule: the series keeps it.
  const [accountId = '', taskListId = ''] = targetKey.split(':', 2);
  let preview: EventToTaskPreview;
  try {
    preview = await previewEventToTask({ ...named, target: { accountId, taskListId } });
  } catch (error) {
    // The stored event refused (it is gone, or an occurrence nothing can
    // address by its slot): the event form stays, and says why.
    if (stands()) {
      const message = errorMessage(error);
      onPreviewFailure?.(message);
      eventModel.showError(message);
    }
    return false;
  }
  if (!stands() || ruleStays()) {
    return false;
  }
  eventModel.showError(null);
  const values = latest().eventModel.values();
  const changed = scope === 'series' ? latest().eventModel.changedRule : undefined;
  const carried = eventValuesToTaskValues(values, timeZone);
  const recurrence = changed ? changed.rule : preview.carriedRecurrence;
  const source = reading();
  const removedRepeat = changed !== undefined && changed.rule === undefined;
  if (replacing || (carry.current?.source === source && carry.current.scope !== scope)) {
    const otherRepeat = latest().taskModel.repeatFields;
    if (carry.current?.otherRepeat) {
      taskModel.restoreRepeatFields(carry.current.otherRepeat);
    } else {
      taskModel.resetRepeat(recurrence);
    }
    taskModel.setConvertScope(scope, recurrence, removedRepeat);
    taskModel.setListKey(targetKey);
    carry.current = { otherRepeat, scope, source };
    return true;
  }
  taskModel.adopt({
    ...carried,
    recurrence,
    url: carried.url ?? preview.carriedUrl,
  });
  taskModel.setConvertScope(scope, recurrence, removedRepeat);
  // The preview counts the stored guests, without the organizer and the
  // person's own entry, which the form's list no longer tells apart.
  const known = new Set((event.attendees ?? []).map((attendee) => emailKey(attendee.email)));
  taskModel.setEventForm({
    ...values,
    attendees: values.attendees.filter((attendee) => !known.has(emailKey(attendee.email))),
  });
  carry.current = { scope, source };
  taskModel.setListKey(targetKey);
  return true;
}
