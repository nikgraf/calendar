import {
  type EventConvertSource,
  eventToTaskLoss,
  type EventToTaskLoss,
  type MoveRoute,
  type TaskConvertValues,
  taskMoveLoss,
  type TaskMoveLoss,
  type TaskProvider,
  taskToEventLoss,
  type TaskToEventLoss,
} from '@calendar/core';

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
 * What a conversion of an event drops, the fields typed since it was opened
 * included: on the event form before the switch (`eventForm`, its guests
 * only those the stored event lacks) and on the reminder it was to become
 * (`form`, against `carried`, what the switch took over). The calendar's
 * default notifications arrive as alerts and are no loss of the event's.
 * The link is none either, it goes into the notes.
 */
export const formConvertLoss = (
  stored: EventToTaskLoss,
  {
    carried,
    eventForm,
    form,
    target,
  }: {
    readonly carried: ReminderOnlyValues | undefined;
    readonly eventForm: EventConvertSource | undefined;
    readonly form: ReminderOnlyValues;
    readonly target: TaskProvider;
  },
): EventToTaskLoss & { readonly priority: boolean } => {
  const edited = eventToTaskLoss(eventForm ?? { isAllDay: true }, target, 0);
  const toGoogle = target === 'google';
  const brought = carried?.alarms ?? [];
  const typed = toGoogle ? form.alarms.filter((alarm) => !brought.includes(alarm)).length : 0;
  const gone = brought.filter((alarm) => !form.alarms.includes(alarm)).length;
  // The event's own notifications; an alert typed in place of one is not a second loss.
  const own = Math.max(stored.reminders, edited.reminders);
  return {
    ...stored,
    attendees: stored.attendees + edited.attendees,
    dueTime:
      stored.dueTime ||
      edited.dueTime ||
      (toGoogle && form.dueTime !== undefined && carried?.dueTime === undefined),
    location: stored.location || edited.location,
    priority: toGoogle && form.priority !== undefined,
    // A repeat on the reminder takes the place of a rule it could not hold.
    recurrence: toGoogle
      ? stored.recurrence || (form.recurrence !== undefined && carried?.recurrence === undefined)
      : stored.recurrence && form.recurrence === undefined,
    reminders: typed === 0 ? own : Math.max(typed, own + typed - gone),
  };
};

/** What a to-do's conversion to an event drops, with what its form held at the switch (`form`). */
export const formEventLoss = (
  stored: TaskToEventLoss,
  form: Pick<TaskConvertValues, 'alarms' | 'priority'> | undefined,
): TaskToEventLoss => {
  const typed = taskToEventLoss({ alarms: form?.alarms, priority: form?.priority });
  return {
    ...stored,
    alarmsAfterDue: Math.max(stored.alarmsAfterDue, typed.alarmsAfterDue),
    priority: stored.priority || typed.priority,
  };
};
