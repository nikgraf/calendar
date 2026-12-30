import { describe, expect, it } from 'vite-plus/test';
import type { QuickAddItem } from './quickAddItem.ts';
import { seedRepeatFields } from './repeatState.ts';
import {
  guestsRefusal,
  reminderOnlyAfter,
  todoAlertRefusal,
  todoKeepsRefusal,
  todoMoveRefusal,
  todoRepeatRefusal,
  todoTimeRefusal,
  turnInvites,
  type TurnLimits,
  turnRefusal,
} from './threadRefusal.ts';

const standup: QuickAddItem = {
  kind: 'event',
  prefill: {
    date: '2026-08-28',
    endTime: '09:15',
    isAllDay: false,
    startTime: '09:00',
    title: 'Standup',
  },
};
const with_ = (prefill: Record<string, unknown>): QuickAddItem => ({
  kind: 'event',
  prefill: { ...standup.prefill, ...prefill },
});
const weekly = with_({ recurrence: { freq: 'weekly' } });
const opened = {
  date: '2026-08-28',
  endDate: '2026-08-28',
  isAllDay: false,
  otherDayInOwnZone: false,
  switchesByOccurrence: false,
};

const single: TurnLimits = { canInvite: true, canMoveCalendar: true, repeatEditable: false };
const series = (scope: 'following' | 'instance' | 'series'): TurnLimits => ({
  canInvite: true,
  // A series moves as a whole (`editorCapabilities`).
  canMoveCalendar: scope === 'series',
  repeatEditable: true,
  series: { opened, scope },
});

describe('turnRefusal', () => {
  it('takes what a stored event can hold', () => {
    expect(
      turnRefusal(standup, with_({ endTime: '10:15', startTime: '10:00' }), true, single),
    ).toBeUndefined();
    expect(turnRefusal(standup, with_({ title: 'Daily' }), false, single)).toBeUndefined();
  });

  it('refuses a rule on a single stored event, which an update cannot give it', () => {
    expect(turnRefusal(standup, weekly, false, single)).toBe(
      'How this event repeats can’t be changed here.',
    );
    // A series whose rule the app does not hold (read through from Apple) is the same.
    expect(
      turnRefusal(standup, weekly, false, {
        canInvite: false,
        canMoveCalendar: true,
        repeatEditable: false,
        series: { opened, scope: 'series' },
      }),
    ).toBe('How this event repeats can’t be changed here.');
  });

  it('refuses a changed rule at "This event", and takes it at a scope that can hold one', () => {
    const daily = with_({ recurrence: { freq: 'daily' } });
    expect(turnRefusal(weekly, daily, false, series('instance'))).toBe(
      'Choose the entire series or this and following events to change how it repeats.',
    );
    expect(turnRefusal(weekly, daily, false, series('series'))).toBeUndefined();
    expect(turnRefusal(weekly, daily, false, series('following'))).toBeUndefined();
  });

  it('takes a turn that leaves the rule as it is, however it was written', () => {
    const rewritten = with_({
      recurrence: { byDay: [], freq: 'weekly', interval: 1 },
      title: 'Daily',
    });
    expect(turnRefusal(weekly, rewritten, false, series('instance'))).toBeUndefined();
    // "Thursday instead" on one occurrence moves that occurrence.
    expect(
      turnRefusal(
        weekly,
        with_({ date: '2026-08-27', recurrence: { freq: 'weekly' } }),
        false,
        series('instance'),
      ),
    ).toBeUndefined();
  });

  it('refuses what a series’ times may not change to', () => {
    const allDayTurn = with_({ isAllDay: true, recurrence: { freq: 'weekly' } });
    expect(turnRefusal(weekly, allDayTurn, false, series('instance'))).toBeUndefined();
    expect(turnRefusal(weekly, allDayTurn, false, series('series'))).toBeUndefined();
    expect(
      turnRefusal(
        weekly,
        with_({ date: '2026-08-29', isAllDay: true, recurrence: { freq: 'weekly' } }),
        false,
        series('series'),
      ),
    ).toMatch(/on the days it has/);
    const allDay = { ...opened, isAllDay: true };
    const moved = with_({ date: '2026-08-29', isAllDay: true, recurrence: { freq: 'weekly' } });
    expect(
      turnRefusal(weekly, moved, false, {
        canInvite: true,
        canMoveCalendar: true,
        repeatEditable: true,
        series: { opened: allDay, scope: 'series' },
      }),
    ).toBe('An all-day repeating event moves one occurrence at a time: choose “This event”.');
    expect(
      turnRefusal(weekly, moved, false, {
        canInvite: true,
        canMoveCalendar: false,
        repeatEditable: true,
        series: { opened: allDay, scope: 'instance' },
      }),
    ).toBeUndefined();
  });

  it('refuses a change of guests where the calendar takes none, and only such a turn', () => {
    const apple: TurnLimits = { canInvite: false, canMoveCalendar: true, repeatEditable: false };
    // Invited or taken off: the write refuses either guest list.
    expect(turnRefusal(standup, standup, true, apple)).toBe(
      'This calendar’s guests can’t be changed here.',
    );
    expect(turnRefusal(standup, with_({ title: 'Daily' }), false, apple)).toBeUndefined();
  });

  it('refuses another calendar for a part of a series, which moves as a whole', () => {
    const sentence = 'Choose the entire series to move it.';
    expect(turnRefusal(weekly, weekly, false, series('instance'), true)).toBe(sentence);
    expect(turnRefusal(weekly, weekly, false, series('following'), true)).toBe(sentence);
    expect(turnRefusal(weekly, weekly, false, series('series'), true)).toBeUndefined();
    // A single event moves; a turn that names no other calendar is never asked.
    expect(turnRefusal(standup, standup, false, single, true)).toBeUndefined();
    expect(turnRefusal(weekly, weekly, false, series('instance'))).toBeUndefined();
  });

  it('takes a to-do as it is: a series’ rules are an event’s', () => {
    const call: QuickAddItem = { kind: 'task', prefill: { date: '2026-08-28', title: 'Call' } };
    expect(
      turnRefusal(call, { ...call, prefill: { ...call.prefill, time: '09:00' } }, false, single),
    ).toBeUndefined();
  });
});

/** A to-do due at a time of day. */
const at = (time: string): QuickAddItem => ({
  kind: 'task',
  prefill: { date: '2026-08-28', time, title: 'Call' },
});

describe('todoTimeRefusal', () => {
  const call: QuickAddItem = { kind: 'task', prefill: { date: '2026-08-28', title: 'Call' } };
  const sentence = 'This list keeps a due day only — a time can’t be saved here.';

  it('refuses a time given to a to-do whose list keeps a due day only', () => {
    expect(todoTimeRefusal(call, at('15:00'), false)).toBe(sentence);
    // Another time than the one it carries is given by this turn too.
    expect(todoTimeRefusal(at('09:00'), at('15:00'), false)).toBe(sentence);
  });

  it('takes it where the list keeps a time', () => {
    expect(todoTimeRefusal(call, at('15:00'), true)).toBeUndefined();
  });

  it('takes a turn that gives no time: the day, the title, a time taken away', () => {
    const tomorrow: QuickAddItem = {
      kind: 'task',
      prefill: { date: '2026-08-29', title: 'Call' },
    };
    expect(todoTimeRefusal(call, tomorrow, false)).toBeUndefined();
    // A time the draft already carries (a first phrase's) is not this turn's.
    const renamed: QuickAddItem = {
      kind: 'task',
      prefill: { date: '2026-08-28', time: '09:00', title: 'Call the bank' },
    };
    expect(todoTimeRefusal(at('09:00'), renamed, false)).toBeUndefined();
    expect(todoTimeRefusal(at('09:00'), call, false)).toBeUndefined();
    // An event's times are its own.
    expect(todoTimeRefusal(standup, with_({ startTime: '10:00' }), false)).toBeUndefined();
  });
});

describe('guestsRefusal', () => {
  it('refuses a change of guests where the calendar takes none — a new item’s too', () => {
    expect(guestsRefusal(true, false)).toBe('This calendar’s guests can’t be changed here.');
    expect(guestsRefusal(true, true)).toBeUndefined();
    expect(guestsRefusal(false, false)).toBeUndefined();
  });
});

describe('todoAlertRefusal', () => {
  const call: QuickAddItem = { kind: 'task', prefill: { date: '2026-08-28', title: 'Call' } };
  const sentence = 'This list keeps no alerts — an alert can’t be saved here.';

  it('refuses an alert given to a to-do whose list keeps none, and only there', () => {
    expect(todoAlertRefusal(call, true, false)).toBe(sentence);
    expect(todoAlertRefusal(call, true, true)).toBeUndefined();
  });

  it('takes a turn that adds no alert, and an event’s notifications', () => {
    expect(todoAlertRefusal(call, false, false)).toBeUndefined();
    const dinner: QuickAddItem = {
      kind: 'event',
      prefill: {
        date: '2026-08-28',
        endTime: '20:00',
        isAllDay: false,
        startTime: '19:00',
        title: 'Dinner',
      },
    };
    expect(todoAlertRefusal(dinner, true, false)).toBeUndefined();
  });
});

describe('todoMoveRefusal', () => {
  const plain = { alarms: 0, dueTime: false, priority: false, recurrence: false };
  const timed = { ...plain, dueTime: true };
  // A new reminder named onto a Google list.
  const move = { fromReminders: true, name: 'Errands', stored: false, toReminders: false };

  it('takes a reminder that holds nothing a Google list cannot keep', () => {
    expect(todoMoveRefusal(plain, move)).toBeUndefined();
  });

  it('says what the list would not keep, and where the move is asked', () => {
    expect(todoMoveRefusal(timed, move)).toBe(
      'Moving it to Errands drops the due time. Choose “Task” to move it.',
    );
    expect(
      todoMoveRefusal({ alarms: 2, dueTime: true, priority: true, recurrence: true }, move),
    ).toBe(
      'Moving it to Errands drops the due time, 2 alerts, the priority and the repeat rule. Choose “Task” to move it.',
    );
  });

  it('takes a move that loses nothing: to another Reminders list, or from a Google list', () => {
    expect(todoMoveRefusal(timed, { ...move, toReminders: true })).toBeUndefined();
    expect(todoMoveRefusal(timed, { ...move, fromReminders: false })).toBeUndefined();
  });

  it('leaves a stored reminder to Save, which asks before it moves one', () => {
    expect(todoMoveRefusal(timed, { ...move, stored: true })).toBeUndefined();
  });
});

describe('reminderOnlyAfter', () => {
  const todo: QuickAddItem = { kind: 'task', prefill: { date: '2026-08-28', title: 'Buy stamps' } };
  const fields = { alarms: [-10, -60], repeat: seedRepeatFields(undefined), url: '' };
  const move = { fromReminders: true, name: 'Errands', stored: false, toReminders: false };

  it('counts the alerts a to-do holds, its time after the turn, its priority and its repeat', () => {
    expect(reminderOnlyAfter(fields, todo, undefined)).toEqual({
      alarms: 2,
      dueTime: false,
      priority: false,
      recurrence: false,
    });
    expect(
      reminderOnlyAfter(
        { ...fields, priority: 'high' },
        { kind: 'task', prefill: { ...todo.prefill, time: '08:00' } },
        undefined,
      ),
    ).toMatchObject({ dueTime: true, priority: true });
    expect(reminderOnlyAfter(undefined, todo, undefined)).toMatchObject({ alarms: 0 });
  });

  it('counts the alerts left once the turn took its own off: a move that says "without alerts" loses none', () => {
    const cleared = reminderOnlyAfter(fields, todo, { add: [], clear: true, remove: [] });
    expect(cleared.alarms).toBe(0);
    expect(todoMoveRefusal(cleared, move)).toBeUndefined();
    // One of two taken off: the other would still be dropped.
    const one = reminderOnlyAfter(fields, todo, { add: [], clear: false, remove: [10] });
    expect(one.alarms).toBe(1);
    expect(todoMoveRefusal(one, move)).toBe(
      'Moving it to Errands drops 1 alert. Choose “Task” to move it.',
    );
    // A turn that says nothing of alerts leaves both to lose.
    expect(todoMoveRefusal(reminderOnlyAfter(fields, todo, undefined), move)).toBe(
      'Moving it to Errands drops 2 alerts. Choose “Task” to move it.',
    );
  });
});

describe('turnInvites', () => {
  it('goes by the calendar the turn names, else by the draft’s own', () => {
    expect(turnInvites({ named: undefined, own: true, stored: undefined })).toBe(true);
    expect(turnInvites({ named: undefined, own: false, stored: undefined })).toBe(false);
    expect(turnInvites({ named: true, own: false, stored: undefined })).toBe(true);
    expect(turnInvites({ named: false, own: true, stored: undefined })).toBe(false);
  });

  it('holds a stored event to the calendar it is stored in too: its guests are written there first', () => {
    // "Move it to Work and invite Anna", said to an event stored where no guests are taken.
    expect(turnInvites({ named: true, own: false, stored: false })).toBe(false);
    expect(turnInvites({ named: true, own: true, stored: true })).toBe(true);
    expect(turnInvites({ named: undefined, own: true, stored: true })).toBe(true);
  });
});

/** A to-do on its day, with the rule given. */
const plants = (recurrence?: { readonly freq: 'daily' | 'weekly' }): QuickAddItem => ({
  kind: 'task',
  prefill: {
    date: '2026-08-28',
    title: 'Water the plants',
    ...(recurrence ? { recurrence } : {}),
  },
});

describe('todoRepeatRefusal', () => {
  const KEPT_NOT = 'This list keeps no repeat — a repeat can’t be saved here.';
  const LOCKED = 'How this reminder repeats can’t be changed here.';

  it('refuses a repeat where the list keeps none, a rule it already had or one taken off not', () => {
    const google = { editable: true, kept: false };
    expect(todoRepeatRefusal(plants(), plants({ freq: 'weekly' }), google)).toBe(KEPT_NOT);
    expect(
      todoRepeatRefusal(plants({ freq: 'weekly' }), plants({ freq: 'weekly' }), google),
    ).toBeUndefined();
    expect(todoRepeatRefusal(plants({ freq: 'weekly' }), plants(), google)).toBeUndefined();
    expect(
      todoRepeatRefusal(plants(), plants({ freq: 'weekly' }), { editable: true, kept: true }),
    ).toBeUndefined();
  });

  it('refuses any change to a saved reminder’s rule the form cannot show: Save would never write it', () => {
    // Review: "make it repeat every week" on a reminder repeating on a schedule
    // the form can't edit was taken, shown, and dropped by Save without a word.
    const locked = { editable: false, kept: true };
    expect(todoRepeatRefusal(plants(), plants({ freq: 'weekly' }), locked)).toBe(LOCKED);
    expect(todoRepeatRefusal(plants({ freq: 'daily' }), plants({ freq: 'weekly' }), locked)).toBe(
      LOCKED,
    );
    expect(todoRepeatRefusal(plants(), plants(), locked)).toBeUndefined();
  });
});

describe('todoKeepsRefusal', () => {
  const vitamins = plants({ freq: 'daily' });

  it('holds a to-do to where it lands: a Google list keeps no repeat, a Reminders list does', () => {
    const limits = { alerts: false, editable: true, timed: false };
    expect(todoKeepsRefusal(plants(), vitamins, { ...limits, lands: 'task' })).toBe(
      'This list keeps no repeat — a repeat can’t be saved here.',
    );
    expect(todoKeepsRefusal(plants(), vitamins, { ...limits, lands: 'reminder' })).toBeUndefined();
  });

  it('asks the repeat of where the to-do lands, not of the list the form holds', () => {
    // Codex: on the event form a to-do phrase lands where a new to-do opens
    // (a Google list), though the form still held a Reminders list.
    expect(
      todoKeepsRefusal(plants(), vitamins, {
        alerts: false,
        editable: true,
        lands: 'task',
        timed: true,
      }),
    ).toBe('This list keeps no repeat — a repeat can’t be saved here.');
  });

  it('refuses nothing where the to-do lands as an event, which keeps it all', () => {
    // Review: with no list at all (or none loaded yet), "vitamins every day at
    // 8" was refused for a list that does not exist.
    const timed: QuickAddItem = { kind: 'task', prefill: { ...vitamins.prefill, time: '08:00' } };
    expect(
      todoKeepsRefusal(plants(), timed, {
        alerts: true,
        editable: true,
        lands: 'event',
        timed: false,
      }),
    ).toBeUndefined();
  });
});
