import {
  appendLink,
  convertSourceOf,
  type EventRecord,
  eventToTaskLossSummary,
  isEventToTaskLossy,
  isTaskMoveLossy,
  type TaskDraft,
  taskListKeyOf,
  taskMoveLossSummary,
  type TaskProvider,
  type TaskRecord,
} from '@calendar/core';
import type { SaveAsk } from './askedSave.ts';
import type { CreatedItem } from './createdItem.ts';
import { deleteTaskQuestion } from './deleteQuestion.ts';
import type { EditorConfirm } from './editorModel.ts';
import { CONVERT_SCOPE_HINT } from './editorOptions.ts';
import { type EditorWrite, orSaidWhy, type Payload } from './editorWrite.ts';
import { repeatFieldsError } from './repeatState.ts';
import { dueDateError, taskEditorChanges } from './taskEditorChanges.ts';
import {
  reminderOnlyOf,
  type TaskForm,
  type TaskFormEdit,
  type TaskFormFacts,
  taskProviderOf,
  taskValuesOf,
} from './taskForm.ts';
import { formConvertLoss, formMoveLoss } from './taskFormLoss.ts';

/**
 * What Save, Delete and the completion action write of the to-do editor's
 * form (`taskForm.ts`). A Save is planned from the form alone
 * (`planTaskSave`), then carried out, asking first about what it drops
 * (`writeTaskSave`).
 */

/** The backend calls a Save makes. */
type TaskWrites =
  | 'convertEventToTask'
  | 'createTask'
  | 'moveTask'
  | 'previewEventToTask'
  | 'previewMoveTask'
  | 'updateTask';

const TIME_RE = /^\d{2}:\d{2}$/;

/** Why Save refuses the due day, a reminder's due time or link, or its repeat as typed; or undefined. */
const fieldError = (form: TaskForm, facts: TaskFormFacts): string | undefined => {
  const { dated, dueDate, dueTime, repeat, timed, url } = form;
  const dayError = dated ? dueDateError(dueDate) : undefined;
  if (dayError !== undefined || taskProviderOf(form, facts) !== 'apple') {
    return dayError;
  }
  if (dated && timed && !TIME_RE.test(dueTime)) {
    return 'The due time must be HH:MM.';
  }
  if (url.trim() && !URL.canParse(url.trim())) {
    return 'The URL is not valid.';
  }
  // An undated reminder does not repeat: its hidden rule is not saved.
  return dated ? repeatFieldsError(repeat.fields, dueDate) : undefined;
};

/** The form's fields as a create/move draft: what the picked list's provider can hold of them. */
const draftOf = (form: TaskForm, provider: TaskProvider): TaskDraft => {
  const { dueDate, notes, priority, title } = form;
  if (provider !== 'apple') {
    return {
      dueDate,
      ...(notes.trim() ? { notes: notes.trim() } : {}),
      title: title.trim(),
    };
  }
  const { alarms, recurrence, url } = reminderOnlyOf(form);
  return {
    dueDate,
    ...(notes.trim() ? { notes: notes.trim() } : {}),
    title: title.trim(),
    ...(alarms.length === 0 ? {} : { alarms }),
    ...(form.timed ? { dueTime: form.dueTime } : {}),
    ...(priority === undefined ? {} : { priority }),
    ...(recurrence === undefined ? {} : { recurrence }),
    ...(url ? { url } : {}),
  };
};

/**
 * The draft for a create or a conversion. A link carried in from an event
 * (the URL field, which a Google list has no home for) rides in the notes
 * when the list it finally saves to is a Google one — decided here, not at
 * the flip, since the list can change in between. A move keeps its own
 * rule: a reminder's URL is named as lost there.
 */
const newDraftOf = (form: TaskForm, provider: TaskProvider): TaskDraft => {
  const draft = draftOf(form, provider);
  const notes = provider === 'google' ? appendLink(draft.notes, form.url.trim()) : draft.notes;
  return notes === undefined ? draft : { ...draft, notes };
};

/** Where a to-do is saved to. */
interface ListTarget {
  readonly accountId: string;
  readonly taskListId: string;
}

/** What a create sends: the new draft, into the picked list. */
const createOf = (
  form: TaskForm,
  provider: TaskProvider,
  { accountId, taskListId }: ListTarget,
): Payload<'createTask'> => {
  // An undated create sends no due day at all (the draft's is the form's
  // default), and so no time or repeat rule either.
  const { dueDate, dueTime, recurrence, ...rest } = newDraftOf(form, provider);
  return {
    ...rest,
    accountId,
    ...(form.dated
      ? {
          dueDate,
          ...(dueTime === undefined ? {} : { dueTime }),
          ...(recurrence === undefined ? {} : { recurrence }),
        }
      : {}),
    taskListId,
  };
};

/** A stored task's address, as the backend takes it. */
const addressOf = ({ accountId, id, listId }: TaskRecord) => ({
  accountId,
  taskId: id,
  taskListId: listId,
});

/**
 * Whether Save moves the stored task to `target` (a copy into it and a
 * delete of the source): not within its own list, and not between two
 * Reminders lists, where it re-homes in place.
 */
const movesTo = (existing: TaskRecord, provider: TaskProvider, target: ListTarget): boolean => {
  const sameAccount = existing.accountId === target.accountId;
  const sameList = sameAccount && existing.listId === target.taskListId;
  const reHomesInPlace = existing.provider === 'apple' && provider === 'apple' && sameAccount;
  return !sameList && !reHomesInPlace;
};

/** What a Save does with the form. */
type TaskSavePlan =
  | {
      readonly draft: TaskDraft;
      readonly kind: 'convert';
      /** The event the to-do replaces, or of a series what the carried fields took. */
      readonly source: Payload<'previewEventToTask'>;
    }
  | { readonly input: Payload<'createTask'>; readonly kind: 'create' }
  | {
      readonly kind: 'move';
      readonly move: Payload<'moveTask'>;
      /** Where it leaves: a Google Tasks list or a Reminders one. */
      readonly source: TaskProvider;
    }
  | { readonly error: string; readonly kind: 'refused' }
  /** Undefined for an untouched form, which writes nothing. */
  | { readonly kind: 'update'; readonly update: Payload<'updateTask'> | undefined };

const updateOf = (
  form: TaskForm,
  existing: TaskRecord,
  provider: TaskProvider,
  initial: NonNullable<TaskForm['opened']>,
  { taskListId }: ListTarget,
): Payload<'updateTask'> | undefined => {
  const changes = taskEditorChanges({
    current: taskValuesOf(form, taskListId),
    initial,
    provider,
    recurrenceUnsupported: existing.recurrenceUnsupported === true,
  });
  return Object.keys(changes).length > 0 ? { ...addressOf(existing), changes } : undefined;
};

/**
 * What Save does with the form as it is: refuses it, updates the stored
 * task or moves it to another list, creates a new one, or converts the
 * event the form replaces (`convertFromEvent`).
 */
const planTaskSave = (
  form: TaskForm,
  facts: TaskFormFacts,
  convertFromEvent: EventRecord | undefined,
): TaskSavePlan => {
  const { existing, readOnly } = facts;
  if (readOnly) {
    return { error: 'This list is read-only in Reminders.', kind: 'refused' };
  }
  const [accountId, taskListId] = form.listKey.split(':', 2);
  if (!form.title.trim() || !accountId || !taskListId) {
    return { error: 'A title and task list are required.', kind: 'refused' };
  }
  const error = fieldError(form, facts);
  if (error) {
    return { error, kind: 'refused' };
  }
  const provider = taskProviderOf(form, facts);
  const target = { accountId, taskListId };
  if (existing) {
    if (movesTo(existing, provider, target)) {
      // A move is a copy made from the form, and a copy needs a due day.
      return form.dated
        ? {
            kind: 'move',
            move: { ...addressOf(existing), draft: draftOf(form, provider), target },
            source: existing.provider,
          }
        : {
            error: 'Add a due date before moving this task to another list.',
            kind: 'refused',
          };
    }
    if (form.opened) {
      return { kind: 'update', update: updateOf(form, existing, provider, form.opened, target) };
    }
  } else if (convertFromEvent) {
    // A series as the carried fields took it: whole, or this occurrence.
    const source =
      form.convertScope === undefined
        ? undefined
        : convertSourceOf(convertFromEvent, form.convertScope);
    return source === undefined
      ? { error: `${CONVERT_SCOPE_HINT}.`, kind: 'refused' }
      : { draft: newDraftOf(form, provider), kind: 'convert', source: { ...source, target } };
  }
  return { input: createOf(form, provider, target), kind: 'create' };
};

/**
 * Carries a Save out. It asks before anything is written, so "keep it
 * here" leaves no trace, and resolves false when the answer was no.
 */
const writeTaskSave = async (
  plan: Exclude<TaskSavePlan, { kind: 'refused' }>,
  form: TaskForm,
  {
    ask,
    provider,
    writes,
  }: Pick<EditorWrite<never, TaskWrites>, 'writes'> & {
    readonly ask: SaveAsk;
    readonly provider: TaskProvider;
  },
): Promise<boolean> => {
  switch (plan.kind) {
    case 'convert': {
      const { draft, source } = plan;
      // The stored event and what was typed since decide what is lost.
      const preview = await writes.previewEventToTask(source);
      const loss = formConvertLoss(preview.loss, {
        carried: form.carried,
        eventForm: form.eventForm,
        form: reminderOnlyOf(form),
        target: provider,
      });
      const summary = eventToTaskLossSummary(
        loss,
        provider === 'apple'
          ? 'Converting this event to a reminder'
          : 'Converting this event to a task',
      );
      if (
        isEventToTaskLossy(loss) &&
        summary &&
        !(await ask({ kind: 'convert', subject: 'event', summary }))
      ) {
        return false;
      }
      await writes.convertEventToTask({ ...source, draft });
      return true;
    }
    case 'create':
      await writes.createTask(plan.input);
      return true;
    case 'move': {
      const { draft, ...address } = plan.move;
      // The backend knows the task's subtasks, which move with it.
      const loss = formMoveLoss(await writes.previewMoveTask(address), reminderOnlyOf(form), {
        sameAccount: address.accountId === address.target.accountId,
        source: plan.source,
        target: provider,
      });
      const summary = taskMoveLossSummary(loss);
      if (
        isTaskMoveLossy(loss) &&
        summary &&
        !(await ask({ kind: 'move', subject: 'task', summary }))
      ) {
        return false;
      }
      await writes.moveTask({ ...address, draft });
      return true;
    }
    case 'update':
      if (plan.update) {
        await writes.updateTask(plan.update);
      }
      return true;
  }
};

/** Save, from the form as it is to the editor's close. */
export const saveTaskForm = async (
  form: TaskForm,
  facts: TaskFormFacts,
  {
    ask,
    convertFromEvent,
    edit,
    onClose,
    onSaved,
    remember,
    writes,
  }: EditorWrite<TaskFormEdit, TaskWrites> & {
    readonly ask: SaveAsk;
    readonly convertFromEvent: EventRecord | undefined;
    readonly onSaved: ((created?: CreatedItem) => void) | undefined;
    /** Keeps the list a new to-do went to, for the next one to start in. */
    readonly remember: (listKey: string) => void;
  },
): Promise<void> => {
  const plan = planTaskSave(form, facts, convertFromEvent);
  if (plan.kind === 'refused') {
    edit({ kind: 'error', message: plan.error });
    return;
  }
  await orSaidWhy(edit, async () => {
    if (
      !(await writeTaskSave(plan, form, { ask, provider: taskProviderOf(form, facts), writes }))
    ) {
      return;
    }
    if (plan.kind === 'create') {
      remember(form.listKey);
    }
    onSaved?.(plan.kind === 'create' ? { date: plan.input.dueDate, kind: 'task' } : undefined);
    await onClose();
  });
};

/** Delete, once its question is answered yes. A read-only reminder has none. */
export const deleteTaskForm = async (
  { existing, readOnly }: TaskFormFacts,
  {
    confirm,
    edit,
    onClose,
    writes,
  }: EditorWrite<TaskFormEdit, 'deleteTask' | 'previewDeleteTask'> & {
    readonly confirm: EditorConfirm;
  },
): Promise<void> => {
  if (!existing || readOnly) {
    return;
  }
  const address = addressOf(existing);
  await orSaidWhy(edit, async () => {
    // The backend knows the task's subtasks, which go with it.
    const { subtasks } = await writes.previewDeleteTask(address);
    const summary = deleteTaskQuestion(existing.title, subtasks);
    if (!(await confirm({ kind: 'delete', subject: 'task', summary }))) {
      return;
    }
    await writes.deleteTask(address);
    await onClose();
  });
};

/** The task "Mark as Done" and its undo act on, or undefined where the form has none. */
export const completableTask = (
  { listKey }: TaskForm,
  { existing, readOnly }: TaskFormFacts,
): TaskRecord | undefined =>
  // Completion acts on the saved item. A pending move shows a different destination.
  existing &&
  !readOnly &&
  listKey === taskListKeyOf({ accountId: existing.accountId, id: existing.listId })
    ? existing
    : undefined;

/** Done, or open again; `confirmDiscard` asks first about edits it would leave behind. */
export const completeTaskForm = async (
  task: TaskRecord,
  confirmDiscard: (() => Promise<boolean>) | undefined,
  { edit, onClose, writes }: EditorWrite<TaskFormEdit, 'completeTask'>,
): Promise<void> => {
  await orSaidWhy(edit, async () => {
    if (confirmDiscard && !(await confirmDiscard())) {
      return;
    }
    await writes.completeTask({
      ...addressOf(task),
      status: task.status === 'completed' ? 'needsAction' : 'completed',
    });
    await onClose();
  });
};
