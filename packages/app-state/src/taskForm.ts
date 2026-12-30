import type { QuickAddTaskPrefill } from '@calendar/ai';
import {
  defaultTodoList,
  type EventConvertSource,
  type RecurringScope,
  type TaskConvertValues,
  type TaskListInfo,
  taskListKeyOf,
  type TaskPriority,
  type TaskProvider,
  type TaskRecord,
  type TaskRecurrence,
} from '@calendar/core';
import {
  editRepeat,
  type RepeatEdit,
  repeatFieldsFor,
  repeatSpecFrom,
  type RepeatState,
  seedRepeat,
} from './repeatState.ts';
import { offeredTaskLists, openedTaskValues, type TaskEditorValues } from './taskEditorChanges.ts';
import type { ReminderFields, TaskEditorSeed } from './taskEditorModel.ts';
import type { ReminderOnlyValues } from './taskFormLoss.ts';
import { unlessSame } from './unlessSame.ts';

/**
 * The to-do editor's form (a task or a reminder) as one value, and one
 * function from what happens to it to what it is next
 * (`taskFormReducer`), the small sibling of `eventForm.ts`. What Save
 * writes of it is `taskSave.ts`'s, and `useTaskEditorModel` is the hook
 * over both.
 *
 * The Reminders-only fields are kept while a Google list is selected, so
 * a flip between lists does not lose what was typed.
 */
export interface TaskForm {
  /**
   * The form edits the FIRST relative alert; any further alerts the user
   * set in Reminders.app (or an event's other notifications carried in)
   * ride along untouched as `extraAlarms`.
   */
  readonly alarm: number | undefined;
  /** The Reminders-only fields that came from the event, not from the person (`formConvertLoss`). */
  readonly carried: ReminderOnlyValues | undefined;
  /**
   * How much of a series the fields carried from `convertFromEvent` stand
   * for: the event form's scope at the flip that carried them
   * (`switchEditorMode`), not as it is when Save runs.
   */
  readonly convertScope: RecurringScope | undefined;
  /** False for a task without a due day. */
  readonly dated: boolean;
  readonly dueDate: string;
  readonly dueTime: string;
  readonly error: string | null;
  /** The event form at that flip, whose unsaved edits the stored event lacks. */
  readonly eventForm: EventConvertSource | undefined;
  readonly extraAlarms: ReadonlyArray<number>;
  /** `accountId:listId`. */
  readonly listKey: string;
  readonly notes: string;
  /**
   * What the form opened with: Save sends only the fields that differ from
   * it (`taskEditorChanges`). Captured once, not re-read from the row.
   */
  readonly opened: TaskEditorValues | undefined;
  readonly priority: TaskPriority | undefined;
  readonly repeat: RepeatState;
  readonly timed: boolean;
  readonly title: string;
  readonly unsupportedSeries: boolean;
  readonly url: string;
}

/** The source and loss baseline that must travel with a conversion through Undo. */
export type Conversion = Pick<
  TaskForm,
  'carried' | 'convertScope' | 'eventForm' | 'unsupportedSeries'
>;

export const conversionOf = ({
  carried,
  convertScope,
  eventForm,
  unsupportedSeries,
}: TaskForm): Conversion => ({ carried, convertScope, eventForm, unsupportedSeries });

/** What the form is read with and does not hold. */
export interface TaskFormFacts {
  readonly existing: TaskRecord | undefined;
  /** The task sits in a list EventKit will not let us write: the form is a viewer. */
  readonly readOnly: boolean;
  readonly taskLists: ReadonlyArray<TaskListInfo>;
}

/** Whether a task form starts timed, and at what time. */
export const seedDueTiming = (seed: TaskEditorSeed): { dueTime: string; timed: boolean } =>
  seed.existing
    ? { dueTime: seed.existing.dueTime ?? '09:00', timed: seed.existing.dueTime !== undefined }
    : { dueTime: seed.initialTime ?? '09:00', timed: seed.initialTime !== undefined };

/** The list a new to-do opens in: the one the seed names, else its kind's default (`defaultTodoList`). */
const openingListKey = (
  { kind, listKey }: TaskEditorSeed,
  taskLists: ReadonlyArray<TaskListInfo>,
  lastUsedKey: string | null,
): string => {
  const target = defaultTodoList(offeredTaskLists(taskLists, undefined), {
    filter: listKey,
    kind,
    lastUsedKey,
  });
  return target ? taskListKeyOf(target) : '';
};

const storedListKey = ({ accountId, listId }: TaskRecord): string =>
  taskListKeyOf({ accountId, id: listId });

/** The form as it opens on a stored task, or for a new one. */
export const openTaskForm = (
  seed: TaskEditorSeed,
  { taskLists }: TaskFormFacts,
  /** The list the last new to-do was saved in, this session. */
  lastUsedKey: string | null,
): TaskForm => {
  const { existing } = seed;
  const [alarm, ...extraAlarms] = existing?.alarms ?? [];
  return {
    ...seedDueTiming(seed),
    alarm,
    carried: undefined,
    convertScope: undefined,
    dated: existing === undefined ? seed.dated !== false : existing.dueDate !== undefined,
    dueDate: existing?.dueDate ?? seed.initialDate,
    error: null,
    eventForm: undefined,
    extraAlarms,
    listKey: existing ? storedListKey(existing) : openingListKey(seed, taskLists, lastUsedKey),
    notes: existing?.notes ?? '',
    opened: existing ? openedTaskValues(existing) : undefined,
    priority: existing?.priority,
    repeat: seedRepeat(existing?.recurrence),
    title: existing?.title ?? seed.title ?? '',
    unsupportedSeries: false,
    url: existing?.url ?? '',
  };
};

/** Every relative alert, the form's own first; one it equals among the rest is not kept twice. */
const alarmsOf = ({ alarm, extraAlarms }: TaskForm): ReadonlyArray<number> =>
  alarm === undefined ? extraAlarms : [alarm, ...extraAlarms.filter((each) => each !== alarm)];

/** The rule the repeat fields make from the due day, or undefined. */
const ruleOf = ({ dueDate, repeat }: TaskForm): TaskRecurrence | undefined =>
  repeatSpecFrom(repeat.fields, dueDate);

/**
 * The picked list's provider: it decides the form (and the kind the shell
 * shows, task or reminder).
 */
export const taskProviderOf = (
  { listKey }: TaskForm,
  { existing, taskLists }: TaskFormFacts,
): TaskProvider =>
  taskLists.find((list) => taskListKeyOf(list) === listKey)?.provider ??
  existing?.provider ??
  'google';

/** What happens to the form. */
export type TaskFormEdit =
  /**
   * An event's fields take the form over (a create-mode flip or a
   * conversion). The Reminders-only ones are set whatever list is
   * selected, so a later flip to a Reminders list finds them. With
   * `keepDue` the due day and time stay, or stay away: the event came from
   * here, and its day and time are still the same.
   */
  | { readonly keepDue: boolean; readonly kind: 'adopted'; readonly values: TaskConvertValues }
  /** The alert the form shows. */
  | { readonly alarm: number | undefined; readonly kind: 'alarm' }
  /** A turn's alerts on the to-do the form shows, the rest of its fields kept. */
  | { readonly alarms: ReadonlyArray<number>; readonly kind: 'alarms' }
  | {
      readonly kind: 'convert-scope';
      readonly recurrence: TaskConvertValues['recurrence'];
      readonly removedRepeat?: boolean;
      readonly scope: RecurringScope;
    }
  | { readonly conversion: Conversion; readonly kind: 'restore-conversion' }
  | { readonly dated: boolean; readonly kind: 'dated' }
  | { readonly date: string; readonly kind: 'due-date' }
  | { readonly kind: 'due-time'; readonly time: string }
  | { readonly kind: 'error'; readonly message: string | null }
  | { readonly kind: 'event-form'; readonly values: EventConvertSource | undefined }
  | { readonly kind: 'list'; readonly listKey: string }
  | { readonly kind: 'notes'; readonly text: string }
  /**
   * A parsed phrase takes over the fields a phrase can say: the title, the
   * due day, whether there is a due time, and the repeat, all of them, as
   * the event form takes a phrase, so words that end a repeat end it (a
   * repeat typed as the phrase's rule stays as typed). The list, notes and
   * the other Reminders-only fields stay as they are.
   */
  | { readonly kind: 'phrase'; readonly prefill: QuickAddTaskPrefill }
  | { readonly kind: 'priority'; readonly priority: TaskPriority | undefined }
  /**
   * Another draft's Reminders-only fields take the form over (undefined: a
   * draft the form never showed as a to-do, which starts without any). Its
   * repeat is its item's (`item`): the fields kept with it only where they
   * make that rule (`repeatFieldsFor`), since a turn may have changed the
   * rule since the form last held the draft.
   */
  | {
      readonly fields: ReminderFields | undefined;
      readonly item: Pick<QuickAddTaskPrefill, 'date' | 'recurrence'>;
      readonly kind: 'reminder';
    }
  | { readonly edit: RepeatEdit; readonly kind: 'repeat' }
  | { readonly kind: 'timed'; readonly timed: boolean }
  | { readonly kind: 'title'; readonly title: string }
  | { readonly kind: 'url'; readonly url: string };

/** The alerts as the form holds them: the first in its field, the rest behind it. */
const withAlarms = ([alarm, ...extraAlarms]: ReadonlyArray<number>) => ({ alarm, extraAlarms });

const withRepeat = (form: TaskForm, edit: RepeatEdit): RepeatState => ({
  ...form.repeat,
  fields: editRepeat(form.repeat.fields, edit, form.dueDate),
});

const edited = (form: TaskForm, edit: TaskFormEdit): TaskForm => {
  switch (edit.kind) {
    case 'adopted': {
      const { keepDue, values } = edit;
      return {
        ...form,
        ...(keepDue
          ? {}
          : {
              dated: true,
              dueDate: values.dueDate,
              dueTime: values.dueTime ?? '09:00',
              timed: values.dueTime !== undefined,
            }),
        ...withAlarms(values.alarms),
        carried: values,
        notes: values.notes,
        repeat: withRepeat(form, { kind: 'rule', rule: values.recurrence }),
        title: values.title,
        url: values.url ?? '',
      };
    }
    case 'alarm':
      return { ...form, alarm: edit.alarm };
    case 'alarms':
      return { ...form, ...withAlarms(edit.alarms) };
    case 'convert-scope':
      return {
        ...form,
        carried: form.carried && { ...form.carried, recurrence: edit.recurrence },
        convertScope: edit.scope,
        unsupportedSeries: edit.scope === 'series' && !edit.recurrence && !edit.removedRepeat,
      };
    case 'restore-conversion':
      return { ...form, ...edit.conversion };
    case 'dated':
      return { ...form, dated: edit.dated };
    case 'due-date':
      return { ...form, dueDate: edit.date };
    case 'due-time':
      return { ...form, dueTime: edit.time };
    case 'error':
      return { ...form, error: edit.message };
    case 'event-form':
      return { ...form, eventForm: edit.values };
    case 'list':
      return { ...form, listKey: edit.listKey };
    case 'notes':
      return { ...form, notes: edit.text };
    case 'phrase': {
      const { date, recurrence, time, title } = edit.prefill;
      return {
        ...form,
        dated: true,
        dueDate: date,
        dueTime: time ?? '09:00',
        error: null,
        repeat: withRepeat(form, { anchorIso: date, kind: 'said', rule: recurrence }),
        timed: time !== undefined,
        title,
      };
    }
    case 'priority':
      return { ...form, priority: edit.priority };
    case 'reminder': {
      const { fields, item } = edit;
      return {
        ...form,
        ...withAlarms(fields?.alarms ?? []),
        priority: fields?.priority,
        repeat: withRepeat(form, {
          fields: repeatFieldsFor(item.recurrence, fields?.repeat, item.date),
          kind: 'kept',
        }),
        url: fields?.url ?? '',
      };
    }
    case 'repeat':
      return { ...form, repeat: withRepeat(form, edit.edit) };
    case 'timed':
      return { ...form, timed: edit.timed };
    case 'title':
      return { ...form, title: edit.title };
    case 'url':
      return { ...form, url: edit.url };
  }
};

/** The form after `edit`; the same one for an edit that changes nothing. */
export const taskFormReducer = (form: TaskForm, edit: TaskFormEdit): TaskForm =>
  unlessSame(form, edited(form, edit));

/** The Reminders-only fields a write to a Google list would leave behind. */
export const reminderOnlyOf = (form: TaskForm): ReminderOnlyValues => ({
  alarms: alarmsOf(form),
  dueTime: form.timed && form.dueTime ? form.dueTime : undefined,
  priority: form.priority,
  recurrence: ruleOf(form),
  url: form.url.trim(),
});

/** The Reminders-only fields as they stand, for a thread to keep with its draft. */
export const reminderFieldsOf = (form: TaskForm): ReminderFields => ({
  alarms: alarmsOf(form),
  priority: form.priority,
  repeat: form.repeat.fields,
  url: form.url,
});

/** The form as an update compares it with what it opened with (`taskEditorChanges`). */
export const taskValuesOf = (form: TaskForm, listId: string): TaskEditorValues => ({
  alarms: alarmsOf(form),
  dueDate: form.dated ? form.dueDate : undefined,
  dueTime: form.dated && form.timed ? form.dueTime : undefined,
  listId,
  notes: form.notes.trim(),
  priority: form.priority,
  recurrence: ruleOf(form),
  title: form.title.trim(),
  url: form.url.trim(),
});

/** The form as a conversion source (see core `convert.ts`). */
export const taskConvertValuesOf = (
  form: TaskForm,
  { existing }: TaskFormFacts,
): TaskConvertValues => ({
  alarms: alarmsOf(form),
  completed: existing?.status === 'completed',
  dueDate: form.dueDate,
  ...(form.timed ? { dueTime: form.dueTime } : {}),
  notes: form.notes.trim(),
  priority: form.priority,
  // An undated reminder does not repeat: its hidden rule goes nowhere.
  recurrence: form.dated ? ruleOf(form) : undefined,
  recurrenceUnsupported: existing?.recurrenceUnsupported === true,
  title: form.title.trim(),
  ...(form.url.trim() ? { url: form.url.trim() } : {}),
});

/**
 * The form as a to-do item: what a thread keeps of the draft it shows and
 * what a turn starts from. The repeat is the rule the form makes, whatever
 * list is picked; where it is kept is the list's to say.
 */
export const taskPrefillOf = (form: TaskForm): QuickAddTaskPrefill => {
  const rule = ruleOf(form);
  return {
    date: form.dueDate,
    ...(rule === undefined ? {} : { recurrence: rule }),
    ...(form.timed && form.dueTime ? { time: form.dueTime } : {}),
    title: form.title,
  };
};

/**
 * All a Save writes of the form, as one text to compare: a yes to its
 * question is to the form as it is then (`runAskedSave`).
 */
export const taskFormReading = (form: TaskForm): string =>
  JSON.stringify([taskValuesOf(form, form.listKey), form.repeat.fields, form.convertScope]);

/** What the form shows and what its controls allow. */
export const taskFormView = (form: TaskForm, facts: TaskFormFacts) => {
  const { existing, readOnly, taskLists } = facts;
  const provider = taskProviderOf(form, facts);
  const offeredLists = offeredTaskLists(taskLists, existing);
  return {
    alarm: form.alarm,
    /** Any writable task can move: to another Reminders list, account or provider. */
    canMoveList: existing !== undefined && !readOnly,
    convertScope: form.convertScope,
    /** False for a task without a due day, until one is added. */
    dated: form.dated,
    dueDate: form.dueDate,
    dueTime: form.dueTime,
    error: form.error,
    existing,
    listKey: form.listKey,
    notes: form.notes,
    /** Every writable list of every provider (the Task | Reminder switch picks among them). */
    offeredLists,
    priority: form.priority,
    provider,
    readOnly,
    recurrenceUnsupported: existing?.recurrenceUnsupported === true,
    /** The picker's lists: the selected provider's, so a pick never changes the kind. */
    taskLists: offeredLists.filter((list) => list.provider === provider),
    timed: form.timed,
    title: form.title,
    unsupportedSeries: form.unsupportedSeries,
    url: form.url,
  };
};
