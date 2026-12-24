import type {
  EventToTaskLoss,
  MoveRoute,
  TaskConvertValues,
  TaskMoveLoss,
  TaskProvider,
} from '@calendar/core';
import { taskMoveLoss } from '@calendar/core';

/** The to-do form's fields only a Reminders list can hold. */
export type ReminderOnlyValues = Pick<
  TaskConvertValues,
  'alarms' | 'dueTime' | 'priority' | 'recurrence' | 'url'
>;

/**
 * What a move drops, the form's own fields included. The backend previews
 * the stored task, but the move copies the form: a priority typed there
 * and not saved yet goes with the reminder the move deletes.
 */
export const formMoveLoss = (
  stored: TaskMoveLoss,
  form: ReminderOnlyValues,
  route: MoveRoute,
): TaskMoveLoss => {
  const typed = taskMoveLoss(form, route);
  return {
    ...stored,
    alarms: Math.max(stored.alarms, typed.alarms),
    dueTime: stored.dueTime || typed.dueTime,
    priority: stored.priority || typed.priority,
    recurrence: stored.recurrence || typed.recurrence,
    url: stored.url || typed.url,
  };
};

/**
 * What a conversion of an event drops, the fields typed on the reminder it
 * was to become included. `carried` is what the switch took over from the
 * event: that part is the stored preview's to name, which leaves out the
 * calendar's default notifications though they arrive as alerts. The link
 * is no loss, it goes into the notes.
 */
export const formConvertLoss = (
  stored: EventToTaskLoss,
  form: ReminderOnlyValues,
  carried: ReminderOnlyValues | undefined,
  target: TaskProvider,
): EventToTaskLoss & { readonly priority: boolean } => {
  if (target !== 'google') {
    return { ...stored, priority: false };
  }
  const typedAlarm = form.alarms.some((alarm) => !carried?.alarms.includes(alarm));
  return {
    ...stored,
    dueTime: stored.dueTime || (form.dueTime !== undefined && carried?.dueTime === undefined),
    priority: form.priority !== undefined,
    recurrence:
      stored.recurrence || (form.recurrence !== undefined && carried?.recurrence === undefined),
    reminders: typedAlarm ? Math.max(stored.reminders, form.alarms.length) : stored.reminders,
  };
};
