import {
  convertSourceOf,
  defaultTodoList,
  emailKey,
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
import { getLastUsedTaskListKey, type useTaskEditorModel } from './taskEditorModel.ts';

/** What the editor was opened with: a chip's item, or nothing (create mode). */
export type EditorSourceKind = 'birthday' | 'event' | 'new' | 'task';

/** Which model the editor shows: the event form, or the task model (a task or a reminder). */
export type EditorMode = 'event' | 'todo';

/**
 * Asks about what a switch drops, and again while an answer finds it drops
 * something else: a phrase read meanwhile may have added a guest or a
 * place. Resolves whether the person agreed, at once when nothing is lost.
 */
const agreeLoss = async (
  confirm: EditorConfirm,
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
    if (!(await confirm({ ...request, summary: request.summary }))) {
      return false;
    }
    agreed = request.summary;
  }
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
 * while the preview was on its way; each flip
 * from the event form carries again. A preview the backend refuses leaves
 * the event form up with the reason on it. Flipping back to the kind the
 * item already is only changes the mode, so the original form is
 * untouched. Resolves whether the mode changed.
 */
export const switchEditorMode = async ({
  confirm,
  eventModel,
  from,
  latest,
  next,
  previewEventToTask,
  sourceKind,
  taskModel,
  timeZone,
}: {
  readonly confirm: EditorConfirm;
  readonly eventModel: ReturnType<typeof useEventEditorModel>;
  /** The mode the editor shows now. */
  readonly from: EditorMode;
  /** Both forms as they are once a question or a preview was answered: a turn may have landed meanwhile. */
  readonly latest: () => {
    readonly eventModel: Pick<ReturnType<typeof useEventEditorModel>, 'values'>;
    readonly taskModel: Pick<ReturnType<typeof useTaskEditorModel>, 'values'>;
  };
  readonly next: ItemKind;
  /** The backend preview: it carries a series' rule and an Apple event's URL, which the record lacks. */
  readonly previewEventToTask: (params: PreviewEventToTaskParams) => Promise<EventToTaskPreview>;
  readonly sourceKind: EditorSourceKind;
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
    if (sourceKind === 'new') {
      const agreed = await agreeLoss(confirm, () => {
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
    if (sourceKind === 'task') {
      eventModel.setTaskForm(values);
    }
    eventModel.adopt(taskValuesToEventValues(values, eventModel.targetProvider));
    return true;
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
    return agreeLoss(confirm, () => {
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
    const agreed = await agreeLoss(confirm, () => {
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
    taskModel.adopt(eventValuesToTaskValues(latest().eventModel.values(), timeZone));
    taskModel.setListKey(targetKey);
    return true;
  }
  // The scope as this switch began: the preview, the carry and Save all
  // stand for it. A series does not convert at "This and following".
  const scope = eventModel.scope;
  const named = convertSourceOf(event, scope);
  if (named === undefined) {
    return false;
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
    eventModel.showError(errorMessage(error));
    return false;
  }
  eventModel.showError(null);
  const values = latest().eventModel.values();
  const carried = eventValuesToTaskValues(values, timeZone);
  taskModel.adopt({
    ...carried,
    recurrence: preview.carriedRecurrence,
    url: carried.url ?? preview.carriedUrl,
  });
  taskModel.setConvertScope(scope);
  // The preview counts the stored guests, without the organizer and the
  // person's own entry, which the form's list no longer tells apart.
  const known = new Set((event.attendees ?? []).map((attendee) => emailKey(attendee.email)));
  taskModel.setEventForm({
    ...values,
    attendees: values.attendees.filter((attendee) => !known.has(emailKey(attendee.email))),
  });
  taskModel.setListKey(targetKey);
  return true;
};
