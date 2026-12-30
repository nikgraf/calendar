import type { QuickAddTaskPrefill } from '@calendar/ai';
import type {
  EventConvertSource,
  EventRecord,
  RecurringScope,
  TaskConvertValues,
  TaskListInfo,
  TaskPriority,
  TaskRecord,
  TodoKind,
} from '@calendar/core';
import { useReducer } from 'react';
import { runAskedSave, type SavedForm } from './askedSave.ts';
import type { CreatedItem } from './createdItem.ts';
import { reminderAlarmLabel } from './draftExtras.ts';
import type { EditorConfirm } from './editorModel.ts';
import { useBackendMutations, useTaskReadOnlyLookup } from './hooks.ts';
import { useLatest } from './latest.ts';
import { useOneWrite } from './oneWrite.ts';
import { repeatControls, type RepeatFields } from './repeatState.ts';
import {
  type Conversion,
  conversionOf,
  openTaskForm,
  reminderFieldsOf,
  taskConvertValuesOf,
  type TaskFormFacts,
  taskFormReading,
  taskFormReducer,
  taskFormView,
  taskPrefillOf,
} from './taskForm.ts';
import { completableTask, completeTaskForm, deleteTaskForm, saveTaskForm } from './taskSave.ts';

export interface TaskEditorSeed {
  /**
   * The event this (otherwise new) task replaces: Save converts it — the
   * task is created from the form, then the event is deleted (of a series,
   * what the carry stood for: see `setConvertScope`) — after confirming
   * what the event holds that a task cannot.
   */
  readonly convertFromEvent?: EventRecord | undefined;
  /** Creates: start without a due day (an inbox add); default true. */
  readonly dated?: boolean | undefined;
  /** Present when editing; absent for create. */
  readonly existing?: TaskRecord | undefined;
  /** Default due day for creates ('YYYY-MM-DD') — usually the focused day. */
  readonly initialDate: string;
  /**
   * Due time for creates ('HH:MM'), from a slot drawn on the time grid.
   * Only a Reminders list keeps it; Google Tasks are date-only.
   */
  readonly initialTime?: string | undefined;
  /** Creates: a task or a reminder, which picks the default list's provider (see `listKey`). */
  readonly kind?: TodoKind | undefined;
  /**
   * Creates: the list to open in (`accountId:listId`), when the caller
   * knows one (the Tasks tab's filter); otherwise the kind's default list
   * (`defaultTodoList`: the last one created in, then Reminders over Google).
   */
  readonly listKey?: string | undefined;
  /** Creates: the title to open with. */
  readonly title?: string | undefined;
}

/**
 * The Reminders-only fields the form holds — kept whatever list is
 * picked, see `useTaskEditorModel` — as a thread keeps them per draft, so
 * one reminder's alerts, priority, rule and link never follow the form to
 * the next draft, and "Add all" writes each with its own.
 */
export interface ReminderFields {
  /** Minutes relative to the due time, the form's own first. */
  readonly alarms: ReadonlyArray<number>;
  /**
   * Made by a turn's alert for a to-do the form never held as one: only
   * the alarms are the turn's, the rest are blanks. The form takes the
   * alarms and keeps what a switch of kind carried over (a repeat, a link).
   */
  readonly alarmsOnly?: true | undefined;
  readonly priority?: TaskPriority | undefined;
  /** The repeat fields as typed, so an invalid number stays one: Save would refuse it. */
  readonly repeat: RepeatFields;
  /** As typed: trimmed (and checked) when written. */
  readonly url: string;
}

/**
 * The list the last to-do was created in, for this session: a new one
 * defaults to it, like a new event defaults to its last calendar.
 */
let lastUsedTaskListKey: string | null = null;
export const rememberTaskList = (listKey: string): void => {
  lastUsedTaskListKey = listKey;
};
export const getLastUsedTaskListKey = (): string | null => lastUsedTaskListKey;

/** Alarm offsets the Reminders form offers (minutes relative to the due time). */
export const REMINDER_ALARM_OPTIONS: ReadonlyArray<{ label: string; value: number | undefined }> = [
  { label: 'None', value: undefined },
  { label: 'At time', value: 0 },
  { label: '5 min before', value: -5 },
  { label: '15 min before', value: -15 },
  { label: '1 hour before', value: -60 },
  { label: '1 day before', value: -1440 },
];

/**
 * The alerts the form offers, with the one a reminder holds where the
 * presets lack it (one the Assistant set, or Reminders.app did) in its
 * place by time: the picker shows the alert that will be written.
 */
export const reminderAlarmOptions = (
  alarm: number | undefined,
): ReadonlyArray<{ label: string; value: number | undefined }> => {
  if (alarm === undefined || REMINDER_ALARM_OPTIONS.some((option) => option.value === alarm)) {
    return REMINDER_ALARM_OPTIONS;
  }
  const own = { label: reminderAlarmLabel(alarm), value: alarm };
  const later = REMINDER_ALARM_OPTIONS.findIndex(
    (option) => option.value !== undefined && option.value < alarm,
  );
  const at = later === -1 ? REMINDER_ALARM_OPTIONS.length : later;
  return [...REMINDER_ALARM_OPTIONS.slice(0, at), own, ...REMINDER_ALARM_OPTIONS.slice(at)];
};

export const REMINDER_PRIORITY_OPTIONS: ReadonlyArray<{
  label: string;
  value: TaskPriority | undefined;
}> = [
  { label: 'None', value: undefined },
  { label: 'Low', value: 'low' },
  { label: 'Medium', value: 'medium' },
  { label: 'High', value: 'high' },
];

/**
 * Shared editor state for the Task and Reminder kinds of both platforms'
 * edit sheets — the small sibling of useEventEditorModel. The selected
 * list decides the provider, and the provider decides the form: Google
 * Tasks are title / due day / notes; Apple Reminders add a due time,
 * priority, URL, an alarm and a repeat rule. The list picker offers the
 * selected provider's lists (the Task | Reminder switch moves between
 * providers, see `switchEditorMode`); picking a list in another account
 * or provider moves the task on Save (a copy into the target and a
 * delete of the source, after `confirm` when the target cannot hold
 * everything); between two Reminders lists it re-homes in place. A new
 * task gets a due day unless the seed says otherwise (the Tasks tab's
 * "+"); any task's day can be taken away (`clearDueDate`), and a
 * reminder's time and repeat rule go with it. An existing undated one
 * (made in Reminders or Google Tasks; the calendar draws it on today)
 * opens as "no due date" and stays that way unless a day is added:
 * showing it today is not a due day, and Save must not turn it into one.
 */
export const useTaskEditorModel = ({
  confirm,
  onClose,
  onSaved,
  seed,
  taskLists,
}: {
  /** Asks before a move or conversion that drops fields; resolves false to leave things as they are. */
  confirm: EditorConfirm;
  /** The editor's own close (see the event model): a promise keeps the write in force until it settles. */
  onClose: () => void | Promise<void>;
  /** Save went through (see the event model); not called for a delete. */
  onSaved?: ((created?: CreatedItem) => void) | undefined;
  seed: TaskEditorSeed;
  taskLists: ReadonlyArray<TaskListInfo>;
}) => {
  const mutations = useBackendMutations();
  const isTaskReadOnly = useTaskReadOnlyLookup();
  const { existing } = seed;
  const facts: TaskFormFacts = {
    existing,
    readOnly: existing !== undefined && isTaskReadOnly(existing),
    taskLists,
  };
  const [form, edit] = useReducer(taskFormReducer, undefined, () =>
    openTaskForm(seed, facts, lastUsedTaskListKey),
  );
  const view = taskFormView(form, facts);
  const write = useOneWrite();
  const saved = useLatest<SavedForm>({
    form: taskFormReading(form),
    save: (ask) =>
      saveTaskForm(form, facts, {
        ask,
        convertFromEvent: seed.convertFromEvent,
        edit,
        onClose,
        onSaved,
        remember: rememberTaskList,
        writes: mutations,
      }),
  });
  const completable = completableTask(form, facts);

  return {
    ...view,
    ...repeatControls(form.repeat, form.dueDate, (change) =>
      edit({ edit: change, kind: 'repeat' }),
    ),
    /** Gives an undated task a due day (the form's date, today by default). */
    addDueDate: () => edit({ dated: true, kind: 'dated' }),
    adopt: (values: TaskConvertValues, { keepDue = false }: { readonly keepDue?: boolean } = {}) =>
      edit({ keepDue, kind: 'adopted', values }),
    applyPrefill: (prefill: QuickAddTaskPrefill) => edit({ kind: 'phrase', prefill }),
    /** Save, Delete and the completion action share one write at a time. */
    busy: write.busy,
    /**
     * Takes the due day away: the task is saved undated ("No due date")
     * and shown on today until done; a reminder's time and repeat rule go
     * with it. Not for a conversion, which keeps the event's day (its
     * draft always carries one), a read-only reminder, or one whose rule
     * the form cannot show (EventKit refuses a repeat without a day, and
     * that rule is never overwritten) — the control stays hidden there.
     */
    clearDueDate:
      seed.convertFromEvent === undefined && !view.readOnly && !view.recurrenceUnsupported
        ? () => edit({ dated: false, kind: 'dated' })
        : undefined,
    conversion: () => conversionOf(form),
    /** The Reminders-only fields, for a thread to keep with its draft. */
    reminderFields: () => reminderFieldsOf(form),
    remove: () =>
      write.run(() => deleteTaskForm(facts, { confirm, edit, onClose, writes: mutations })),
    restoreAlarms: (alarms: ReadonlyArray<number>) => edit({ alarms, kind: 'alarms' }),
    restoreConversion: (conversion: Conversion) => edit({ conversion, kind: 'restore-conversion' }),
    restoreReminderFields: (
      fields: ReminderFields | undefined,
      item: Pick<QuickAddTaskPrefill, 'date' | 'recurrence'>,
    ) => edit({ fields, item, kind: 'reminder' }),
    save: () => write.run(() => runAskedSave({ confirm, latest: () => saved.current })),
    setAlarm: (alarm: number | undefined) => edit({ alarm, kind: 'alarm' }),
    /** The scope the fields a conversion carried in stand for (`switchEditorMode`). */
    setConvertScope: (
      scope: RecurringScope,
      recurrence: TaskConvertValues['recurrence'],
      removedRepeat = false,
    ) => edit({ kind: 'convert-scope', recurrence, removedRepeat, scope }),
    setDueDate: (date: string) => edit({ date, kind: 'due-date' }),
    setDueTime: (time: string) => edit({ kind: 'due-time', time }),
    /** The event form a conversion left, for Save to name what was typed there. */
    setEventForm: (values: EventConvertSource | undefined) => edit({ kind: 'event-form', values }),
    setListKey: (listKey: string) => edit({ kind: 'list', listKey }),
    setNotes: (text: string) => edit({ kind: 'notes', text }),
    setPriority: (priority: TaskPriority | undefined) => edit({ kind: 'priority', priority }),
    setTimed: (timed: boolean) => edit({ kind: 'timed', timed }),
    setTitle: (title: string) => edit({ kind: 'title', title }),
    setUrl: (url: string) => edit({ kind: 'url', url }),
    showError: (message: string | null) => edit({ kind: 'error', message }),
    toggleCompletion: completable
      ? (confirmDiscard?: () => Promise<boolean>) =>
          write.run(() =>
            completeTaskForm(completable, confirmDiscard, { edit, onClose, writes: mutations }),
          )
      : undefined,
    toPrefill: () => taskPrefillOf(form),
    values: () => taskConvertValuesOf(form, facts),
  };
};
