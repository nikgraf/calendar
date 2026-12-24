import {
  eventToTaskLoss,
  eventToTaskLossSummary,
  isEventToTaskLossy,
  taskMoveLoss,
  taskMoveLossSummary,
} from '@calendar/core';
import { describe, expect, it } from 'vite-plus/test';
import { formConvertLoss, formMoveLoss, type ReminderOnlyValues } from './taskFormLoss.ts';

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

  it('names the fields typed on the reminder an event was to become', () => {
    const loss = formConvertLoss(allDay, typed, empty, 'google');
    expect(eventToTaskLossSummary(loss, verb)).toBe(
      `${verb} drops the time, 1 notification, the priority and the repeat rule.`,
    );
    const priority = formConvertLoss(allDay, { ...empty, priority: 'low' }, empty, 'google');
    expect(isEventToTaskLossy(priority)).toBe(true);
    expect(eventToTaskLossSummary(priority, verb)).toBe(`${verb} drops the priority.`);
  });

  it('leaves what the event brought along to the stored preview', () => {
    // The calendar's default notifications arrive as alerts and are no loss of the event's.
    const { priority: _, ...carried } = typed;
    const loss = formConvertLoss(allDay, carried, carried, 'google');
    expect(isEventToTaskLossy(loss)).toBe(false);
    // One changed on the reminder is the person's own.
    expect(formConvertLoss(allDay, { ...carried, alarms: [-5] }, carried, 'google').reminders).toBe(
      1,
    );
  });

  it('loses nothing typed when it ends in a Reminders list', () => {
    const toApple = eventToTaskLoss({ isAllDay: true }, 'apple', 0);
    expect(isEventToTaskLossy(formConvertLoss(toApple, typed, empty, 'apple'))).toBe(false);
  });
});
