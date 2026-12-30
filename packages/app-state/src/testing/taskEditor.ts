import {
  type EventToTaskLoss,
  TaskListInfo,
  type TaskMoveLoss,
  TaskRecord,
  type TaskRecurrence,
} from '@calendar/core';
import { runAskedSave } from '../askedSave.ts';
import type { CreatedItem } from '../createdItem.ts';
import type { EditorConfirmAnswer, EditorConfirmRequest } from '../editorModel.ts';
import type { EditorWrite } from '../editorWrite.ts';
import type { TaskEditorSeed } from '../taskEditorModel.ts';
import {
  openTaskForm,
  reminderFieldsOf,
  taskConvertValuesOf,
  type TaskFormEdit,
  type TaskFormFacts,
  taskFormReading,
  taskFormReducer,
  taskFormView,
  taskPrefillOf,
} from '../taskForm.ts';
import { completableTask, completeTaskForm, deleteTaskForm, saveTaskForm } from '../taskSave.ts';

/**
 * The to-do editor's form and its writes for the tests, on Ada's Google
 * lists and the Mac's Reminders.
 */

const list = (
  accountId: string,
  id: string,
  more: Partial<ConstructorParameters<typeof TaskListInfo>[0]> = {},
): TaskListInfo =>
  TaskListInfo.make({
    accountId,
    id,
    isVisible: true,
    provider: 'google',
    title: id,
    ...more,
  });

/** `shared` is a Reminders list EventKit lets nobody write to. */
export const taskLists: ReadonlyArray<TaskListInfo> = [
  list('ada', 'inbox'),
  list('ada', 'errands'),
  list('work', 'team'),
  list('mac', 'home', { provider: 'apple' }),
  list('mac', 'garden', { provider: 'apple' }),
  list('mac', 'shared', { provider: 'apple', readOnly: true }),
];

/** A Google task due on 10 March 2027. */
export const task = (more: Partial<ConstructorParameters<typeof TaskRecord>[0]> = {}): TaskRecord =>
  TaskRecord.make({
    accountId: 'ada',
    dueDate: '2027-03-10',
    id: 'bank',
    listId: 'inbox',
    provider: 'google',
    status: 'needsAction',
    title: 'Call the bank',
    updatedAt: 0,
    ...more,
  });

/** A reminder due on 10 March 2027 at 17:00. */
export const reminder = (
  more: Partial<ConstructorParameters<typeof TaskRecord>[0]> = {},
): TaskRecord =>
  task({
    accountId: 'mac',
    dueTime: '17:00',
    id: 'plants',
    listId: 'home',
    provider: 'apple',
    title: 'Water the plants',
    ...more,
  });

export const weekly: TaskRecurrence = { freq: 'weekly', interval: 1 };

export const NO_CONVERT_LOSS: EventToTaskLoss = {
  attendees: 0,
  dueTime: false,
  location: false,
  modifiedOccurrences: 0,
  privateMark: false,
  recurrence: false,
  reminders: 0,
};

export const NO_LIST_LOSS: TaskMoveLoss = {
  alarms: 0,
  dueTime: false,
  leavesParent: false,
  locationAlarms: 0,
  priority: false,
  recurrence: false,
  subtasksUnnested: 0,
  url: false,
};

type Writes = EditorWrite<
  TaskFormEdit,
  | 'completeTask'
  | 'convertEventToTask'
  | 'createTask'
  | 'deleteTask'
  | 'moveTask'
  | 'previewDeleteTask'
  | 'previewEventToTask'
  | 'previewMoveTask'
  | 'updateTask'
>['writes'];

interface World {
  /** What the user says to a question; yes to all by default. */
  readonly answer?: (request: EditorConfirmRequest) => EditorConfirmAnswer;
  /** The backend's own replies; without one a write goes through and a preview names no loss. */
  readonly backend?: Partial<Writes>;
  readonly facts?: Partial<TaskFormFacts>;
  readonly lastUsedKey?: string | null;
}

const done = () => Promise.resolve();
const stored = () => Promise.resolve(task());

/**
 * The to-do editor without React: the form takes edits one after another,
 * and Save, Delete and the completion action go to a backend that writes
 * down each call.
 */
export const taskEditor = (
  given: Partial<TaskEditorSeed> = {},
  { answer = () => true, backend = {}, facts: more, lastUsedKey = null }: World = {},
) => {
  const seed: TaskEditorSeed = { initialDate: '2027-03-10', kind: 'task', ...given };
  let facts: TaskFormFacts = { existing: seed.existing, readOnly: false, taskLists, ...more };
  let form = openTaskForm(seed, facts, lastUsedKey);
  const asked: Array<EditorConfirmRequest> = [];
  const calls: Array<readonly [keyof Writes, unknown]> = [];
  const ended: Array<'closed' | { readonly saved: CreatedItem | undefined }> = [];
  const remembered: Array<string> = [];

  const edit = (next: TaskFormEdit): void => {
    form = taskFormReducer(form, next);
  };
  /** Writes a call down as it is made, then answers it. */
  const log = <Answer>(name: keyof Writes, input: unknown, reply: () => Promise<Answer>) => {
    calls.push([name, input]);
    return reply();
  };
  const writes: Writes = {
    completeTask: (input) =>
      log('completeTask', input, () => (backend.completeTask ?? done)(input)),
    convertEventToTask: (input) =>
      log('convertEventToTask', input, () => (backend.convertEventToTask ?? stored)(input)),
    createTask: (input) => log('createTask', input, () => (backend.createTask ?? stored)(input)),
    deleteTask: (input) => log('deleteTask', input, () => (backend.deleteTask ?? done)(input)),
    moveTask: (input) => log('moveTask', input, () => (backend.moveTask ?? stored)(input)),
    previewDeleteTask: (input) =>
      log('previewDeleteTask', input, () =>
        (backend.previewDeleteTask ?? (() => Promise.resolve({ subtasks: 0 })))(input),
      ),
    previewEventToTask: (input) =>
      log('previewEventToTask', input, () =>
        (backend.previewEventToTask ?? (() => Promise.resolve({ loss: NO_CONVERT_LOSS })))(input),
      ),
    previewMoveTask: (input) =>
      log('previewMoveTask', input, () =>
        (backend.previewMoveTask ?? (() => Promise.resolve(NO_LIST_LOSS)))(input),
      ),
    updateTask: (input) => log('updateTask', input, () => (backend.updateTask ?? done)(input)),
  };
  const confirm = async (request: EditorConfirmRequest) => {
    asked.push(request);
    return answer(request);
  };
  const onClose = () => {
    ended.push('closed');
  };

  return {
    /** The questions asked, in order. */
    asked,
    /** The backend calls made, in order. */
    calls,
    /** "Mark as Done", or its undo; false where the form has none. */
    complete: async (confirmDiscard?: () => Promise<boolean>) => {
      const completable = completableTask(form, facts);
      if (completable) {
        await completeTaskForm(completable, confirmDiscard, { edit, onClose, writes });
      }
      return completable !== undefined;
    },
    edit: (...edits: ReadonlyArray<TaskFormEdit>) => {
      for (const next of edits) {
        edit(next);
      }
    },
    /** `saved` (with what it created), then `closed`. */
    ended,
    /** The lists or the stored task are others now, the form still open. */
    now: (next: Partial<TaskFormFacts>) => {
      facts = { ...facts, ...next };
    },
    /** All the form shows and says of itself. */
    read: () => ({
      ...taskFormView(form, facts),
      prefill: taskPrefillOf(form),
      reminderFields: reminderFieldsOf(form),
      repeatFields: form.repeat.fields,
      values: taskConvertValuesOf(form, facts),
    }),
    /** The lists kept for the next new to-do. */
    remembered,
    remove: () => deleteTaskForm(facts, { confirm, edit, onClose, writes }),
    save: () =>
      runAskedSave({
        confirm,
        latest: () => {
          const shown = form;
          return {
            form: taskFormReading(shown),
            save: (ask) =>
              saveTaskForm(shown, facts, {
                ask,
                convertFromEvent: seed.convertFromEvent,
                edit,
                onClose,
                onSaved: (saved) => {
                  ended.push({ saved });
                },
                remember: (key) => {
                  remembered.push(key);
                },
                writes,
              }),
          };
        },
      }),
  };
};
