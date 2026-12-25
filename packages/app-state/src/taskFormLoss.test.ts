import {
  EventReminders,
  eventToTaskLoss,
  eventToTaskLossSummary,
  isEventToTaskLossy,
  ReminderOverride,
  taskMoveLoss,
  taskMoveLossSummary,
  taskToEventLoss,
  taskToEventLossSummary,
} from '@calendar/core';
import { describe, expect, it } from 'vite-plus/test';
import {
  formConvertLoss,
  formEventLoss,
  formMoveLoss,
  type ReminderOnlyValues,
} from './taskFormLoss.ts';

const empty: ReminderOnlyValues = { alarms: [] };
const typed: ReminderOnlyValues = {
  alarms: [-15],
  dueTime: '15:00',
  priority: 'high',
  recurrence: { freq: 'weekly', interval: 1 },
  url: 'https://example.com',
};

describe('formMoveLoss', () => {
  const toGoogle = { sameAccount: false, source: 'apple', target: 'google' } as const;

  it('names the fields typed on a plain reminder and not saved yet', () => {
    const loss = formMoveLoss(taskMoveLoss({}, toGoogle), typed, toGoogle);
    expect(taskMoveLossSummary(loss)).toBe(
      'Moving this task to Google Tasks drops the due time, 1 alert, the priority, the repeat rule and the URL.',
    );
  });

  it('keeps what only the stored task shows, and counts an alert once', () => {
    const stored = taskMoveLoss(
      {
        alarms: [-5],
        locationAlarms: [{ proximity: 'enter', title: 'Home' }],
        recurrenceUnsupported: true,
      },
      toGoogle,
    );
    expect(formMoveLoss(stored, { ...empty, alarms: [-15] }, toGoogle)).toEqual(stored);
  });

  it('loses nothing on a move into Reminders', () => {
    const toApple = { sameAccount: false, source: 'google', target: 'apple' } as const;
    const stored = taskMoveLoss({}, toApple);
    expect(formMoveLoss(stored, typed, toApple)).toEqual(stored);
  });
});

describe('formConvertLoss', () => {
  const verb = 'Converting this event to a task';
  const allDay = eventToTaskLoss({ isAllDay: true }, 'google', 0);
  const untouched = { carried: empty, eventForm: { isAllDay: true }, form: empty } as const;

  it('names the fields typed on the reminder an event was to become', () => {
    const loss = formConvertLoss(allDay, { ...untouched, form: typed, target: 'google' });
    expect(eventToTaskLossSummary(loss, verb)).toBe(
      `${verb} drops the time, 1 notification, the priority and the repeat rule.`,
    );
    const priority = formConvertLoss(allDay, {
      ...untouched,
      form: { ...empty, priority: 'low' },
      target: 'google',
    });
    expect(isEventToTaskLossy(priority)).toBe(true);
    expect(eventToTaskLossSummary(priority, verb)).toBe(`${verb} drops the priority.`);
  });

  it('names the fields typed on the event form before the switch', () => {
    const eventForm = {
      attendees: [{ email: 'anna@example.com' }],
      isAllDay: false,
      location: 'Room 4',
      reminders: EventReminders.make({
        overrides: [ReminderOverride.make({ method: 'popup', minutes: 10 })],
        useDefault: false,
      }),
    };
    const carried = { alarms: [-10], dueTime: '10:00' };
    const stored = eventToTaskLoss(
      { attendees: [{ email: 'ben@example.com' }], isAllDay: true },
      'google',
      0,
    );
    const loss = formConvertLoss(stored, { carried, eventForm, form: carried, target: 'google' });
    expect(eventToTaskLossSummary(loss, verb)).toBe(
      `${verb} drops 2 guests, the time, the location and 1 notification.`,
    );
    // A reminder keeps the time and the alert.
    const reminder = formConvertLoss(eventToTaskLoss({ isAllDay: true }, 'apple', 0), {
      carried,
      eventForm,
      form: carried,
      target: 'apple',
    });
    expect(eventToTaskLossSummary(reminder, verb)).toBe(`${verb} drops 1 guest and the location.`);
  });

  it('does not count the calendar’s default notifications, which arrive as alerts', () => {
    const eventForm = {
      isAllDay: true,
      reminders: EventReminders.make({ overrides: [], useDefault: true }),
    };
    const carried = { alarms: [-30] };
    const lossOf = (alarms: ReadonlyArray<number>) =>
      formConvertLoss(allDay, { carried, eventForm, form: { alarms }, target: 'google' });
    expect(isEventToTaskLossy(lossOf([-30]))).toBe(false);
    // One changed on the reminder is the person's own.
    expect(lossOf([-5]).reminders).toBe(1);
    // Only that one: the default beside it is still the calendar's.
    expect(lossOf([-5, -30]).reminders).toBe(1);
  });

  it('counts an alert typed beside the event’s own, and one in its place once', () => {
    const own = EventReminders.make({
      overrides: [ReminderOverride.make({ method: 'popup', minutes: 10 })],
      useDefault: false,
    });
    const eventForm = { isAllDay: true, reminders: own };
    const lossOf = (alarms: ReadonlyArray<number>) =>
      formConvertLoss(eventToTaskLoss(eventForm, 'google', 0), {
        carried: { alarms: [-10] },
        eventForm,
        form: { alarms },
        target: 'google',
      }).reminders;
    expect(lossOf([-10])).toBe(1);
    expect(lossOf([-5])).toBe(1);
    expect(lossOf([-5, -10])).toBe(2);
  });

  it('loses nothing typed on the reminder when it ends in a Reminders list', () => {
    const toApple = eventToTaskLoss({ isAllDay: true }, 'apple', 0);
    const loss = formConvertLoss(toApple, { ...untouched, form: typed, target: 'apple' });
    expect(isEventToTaskLossy(loss)).toBe(false);
  });

  it('names a rule no reminder can hold, unless the reminder has another one', () => {
    const twiceMonthly = { isAllDay: true, recurrence: ['RRULE:FREQ=MONTHLY;BYMONTHDAY=1,15'] };
    const lossOf = (recurrence: ReminderOnlyValues['recurrence'], target: 'apple' | 'google') => {
      const form = { ...empty, recurrence };
      const stored = eventToTaskLoss(twiceMonthly, target, 0);
      return formConvertLoss(stored, { ...untouched, carried: form, form, target }).recurrence;
    };
    expect(lossOf(undefined, 'apple')).toBe(true);
    expect(lossOf(typed.recurrence, 'apple')).toBe(false);
    expect(lossOf(typed.recurrence, 'google')).toBe(true);
  });
});

describe('formEventLoss', () => {
  it('names a priority and a late alert typed on the to-do before the switch', () => {
    const verb = 'Converting this task to an event';
    const stored = taskToEventLoss({}, 1);
    expect(formEventLoss(stored, undefined)).toEqual(stored);
    const loss = formEventLoss(stored, { alarms: [-15, 30], priority: 'high' });
    expect(taskToEventLossSummary(loss, verb)).toBe(
      `${verb} deletes its subtask and drops the priority and 1 alert after the due time.`,
    );
  });
});
