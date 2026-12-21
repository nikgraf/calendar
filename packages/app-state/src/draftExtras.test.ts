import { EventReminders, ReminderOverride } from '@calendar/core';
import { describe, expect, it } from 'vite-plus/test';
import {
  alertMinutesOf,
  applyAlarmChange,
  applyNotesChange,
  applyReminderChange,
  describeAlarmChange,
  describeNotesChange,
  describeReminderChange,
  reminderAlarmLabel,
  reminderLocationAlarmLabel,
  reminderLocationAlarmsNote,
} from './draftExtras.ts';

const popup = (minutes: number) => ReminderOverride.make({ method: 'popup', minutes });
const explicit = (...minutes: ReadonlyArray<number>) =>
  EventReminders.make({ overrides: minutes.map(popup), useDefault: false });
const byDefault = EventReminders.make({ overrides: [], useDefault: true });
const adds = (...add: ReadonlyArray<number>) => ({ add, clear: false, remove: [] });
const only = (...add: ReadonlyArray<number>) => ({ add, clear: true, remove: [] });
const takesOff = (...remove: ReadonlyArray<number>) => ({ add: [], clear: false, remove });

describe('applyNotesChange', () => {
  it('adds a note on its own line, replaces the notes, or clears them', () => {
    expect(applyNotesChange('', { kind: 'add', text: 'bring wine' })).toBe('bring wine');
    expect(applyNotesChange('bring wine', { kind: 'add', text: 'ask about the trip' })).toBe(
      'bring wine\nask about the trip',
    );
    expect(applyNotesChange('bring wine  \n', { kind: 'add', text: 'cash' })).toBe(
      'bring wine\ncash',
    );
    expect(applyNotesChange('bring wine', { kind: 'replace', text: 'call first' })).toBe(
      'call first',
    );
    expect(applyNotesChange('bring wine', { kind: 'clear' })).toBe('');
  });
});

describe('applyReminderChange', () => {
  it('adds popups to the draft’s own, the calendar default given up', () => {
    expect(applyReminderChange(undefined, adds(30))).toEqual({
      added: [30],
      dropped: [],
      invalid: [],
      reminders: explicit(30),
      removed: [],
    });
    expect(applyReminderChange(byDefault, adds(30)).reminders).toEqual(explicit(30));
    expect(applyReminderChange(explicit(15), adds(60)).reminders).toEqual(explicit(15, 60));
    // Sorted like every write; one already there is not added again.
    expect(applyReminderChange(explicit(60), adds(15, 60))).toEqual({
      added: [15],
      dropped: [],
      invalid: [],
      reminders: explicit(15, 60),
      removed: [],
    });
  });

  it('keeps an email reminder through an add', () => {
    const mail = ReminderOverride.make({ method: 'email', minutes: 1440 });
    const current = EventReminders.make({ overrides: [mail, popup(15)], useDefault: false });
    expect(applyReminderChange(current, adds(60)).reminders).toEqual(
      EventReminders.make({ overrides: [mail, popup(15), popup(60)], useDefault: false }),
    );
  });

  it('replaces with only what was said, clears to none, removes the offsets said', () => {
    expect(applyReminderChange(explicit(15, 60), only(10)).reminders).toEqual(explicit(10));
    expect(applyReminderChange(explicit(15), only())).toEqual({
      added: [],
      dropped: [],
      invalid: [],
      reminders: explicit(),
      removed: [],
    });
    expect(applyReminderChange(byDefault, only()).reminders).toEqual(explicit());
    expect(applyReminderChange(explicit(15, 60), takesOff(15))).toEqual({
      added: [],
      dropped: [],
      invalid: [],
      reminders: explicit(60),
      removed: [15],
    });
    // Review: a removal and an addition in one breath both take effect.
    expect(
      applyReminderChange(explicit(15, 30), { add: [60], clear: false, remove: [15] }),
    ).toEqual({
      added: [60],
      dropped: [],
      invalid: [],
      reminders: explicit(30, 60),
      removed: [15],
    });
  });

  it('leaves the draft as it was when nothing takes effect', () => {
    // Nothing of its own to take off: the draft stays on the default.
    expect(applyReminderChange(undefined, takesOff(15)).reminders).toBeUndefined();
    expect(applyReminderChange(byDefault, takesOff(15)).reminders).toBe(byDefault);
    const same = explicit(15);
    expect(applyReminderChange(same, adds(15)).reminders).toBe(same);
    // Review: an offset beyond Google's four weeks is not added, and the
    // calendar default stays — also when it was to replace the rest.
    expect(applyReminderChange(byDefault, adds(50_000))).toEqual({
      added: [],
      dropped: [],
      invalid: [50_000],
      reminders: byDefault,
      removed: [],
    });
    const own = explicit(15);
    expect(applyReminderChange(own, only(50_000)).reminders).toBe(own);
  });

  it('never lets a new offset push one of the draft’s own out', () => {
    // Review: the form allows five; the sixth is dropped, not the largest one.
    const full = explicit(5, 10, 15, 30, 60);
    expect(applyReminderChange(full, adds(0))).toEqual({
      added: [],
      dropped: [0],
      invalid: [],
      reminders: full,
      removed: [],
    });
    expect(applyReminderChange(explicit(5, 10, 15, 30), adds(0, 120))).toEqual({
      added: [0],
      dropped: [120],
      invalid: [],
      reminders: explicit(0, 5, 10, 15, 30),
      removed: [],
    });
  });
});

describe('the words of a change', () => {
  it('say what the turn did', () => {
    expect(describeNotesChange({ kind: 'add', text: 'x' })).toBe('adds a note');
    expect(describeNotesChange({ kind: 'replace', text: 'x' })).toBe('replaces the notes');
    expect(describeNotesChange({ kind: 'clear' })).toBe('clears the notes');
    const said = (change: Parameters<typeof applyReminderChange>[1], isAllDay = false) =>
      describeReminderChange(change, applyReminderChange(explicit(15), change), isAllDay);
    expect(said(adds(30, 60))).toEqual(['notifies 30 minutes before, 1 hour before']);
    expect(said(adds(0))).toEqual(['notifies at time of event']);
    expect(said(adds(1440), true)).toEqual(['notifies 1 day before']);
    expect(said(only(10))).toEqual(['notifies only 10 minutes before']);
    expect(said(takesOff(15))).toEqual(['no longer notifies 15 minutes before']);
    expect(said(only())).toEqual(['no notifications']);
    expect(said({ add: [60], clear: false, remove: [15] })).toEqual([
      'notifies 1 hour before',
      'no longer notifies 15 minutes before',
    ]);
    // Nothing happened: nothing said, but an offset without room is named.
    expect(said(adds(15))).toEqual([]);
    expect(
      describeReminderChange(
        adds(0),
        applyReminderChange(explicit(5, 10, 15, 30, 60), adds(0)),
        false,
      ),
    ).toEqual(['at most 5 notifications']);
    // A replacement with nothing fit to stand in clears nothing and says why.
    expect(said(only(50_000))).toEqual(['at most 4 weeks before']);
  });
});

const alertsSaid = (
  current: ReadonlyArray<number>,
  change: Parameters<typeof applyAlarmChange>[1],
): ReadonlyArray<string> => describeAlarmChange(applyAlarmChange(current, change));

describe('a to-do’s alerts', () => {
  it('shows the model the alerts before the due time, as minutes before', () => {
    expect(alertMinutesOf(undefined)).toBeUndefined();
    expect(alertMinutesOf([])).toBeUndefined();
    // An alert after the due time has no words in minutes before: left out.
    expect(alertMinutesOf([-10, 0, 30, -1440])).toEqual([10, 0, 1440]);
  });

  it('adds, takes off and clears alerts as Reminders alarms', () => {
    expect(applyAlarmChange([], adds(10))).toEqual({
      added: [10],
      alarms: [-10],
      cleared: false,
      removed: [],
    });
    expect(applyAlarmChange([-15], adds(60, 15)).alarms).toEqual([-15, -60]);
    expect(applyAlarmChange([-15, -60], takesOff(15))).toEqual({
      added: [],
      alarms: [-60],
      cleared: false,
      removed: [15],
    });
    // At the due time is 0, never -0.
    expect(Object.is(applyAlarmChange([], adds(0)).alarms[0], 0)).toBe(true);
    // A removal leaves an alert after the due time; a clearing takes it too.
    expect(applyAlarmChange([-15, 30], takesOff(15)).alarms).toEqual([30]);
    expect(applyAlarmChange([-15, 30], only())).toEqual({
      added: [],
      alarms: [],
      cleared: true,
      removed: [],
    });
    expect(applyAlarmChange([-15], only(5)).alarms).toEqual([-5]);
  });

  it('leaves the alerts as they were when nothing takes effect', () => {
    const alarms = [-15];
    expect(applyAlarmChange(alarms, adds(15)).alarms).toBe(alarms);
    expect(applyAlarmChange(alarms, takesOff(60)).alarms).toBe(alarms);
    expect(applyAlarmChange([], only()).cleared).toBe(false);
    expect(applyAlarmChange(alarms, adds(-5, 2.5)).alarms).toBe(alarms);
  });

  it('says what the turn did to them', () => {
    expect(alertsSaid([], adds(10))).toEqual(['alerts 10 minutes before']);
    expect(alertsSaid([], adds(0, 1440))).toEqual(['alerts at the due time, 1 day before']);
    expect(alertsSaid([-15], only(60))).toEqual(['alerts only 1 hour before']);
    expect(alertsSaid([-15], takesOff(15))).toEqual(['no longer alerts 15 minutes before']);
    expect(alertsSaid([-15], only())).toEqual(['no alerts']);
    expect(alertsSaid([-15], adds(15))).toEqual([]);
  });

  it('names an alert as the form does', () => {
    expect(reminderAlarmLabel(0)).toBe('At time');
    expect(reminderAlarmLabel(-10)).toBe('10 minutes before');
    expect(reminderAlarmLabel(-120)).toBe('2 hours before');
    expect(reminderAlarmLabel(-1440)).toBe('1 day before');
    expect(reminderAlarmLabel(30)).toBe('30 minutes after');
  });

  it('names an alert at a place in Reminders’ words, never as one at the time', () => {
    expect(reminderLocationAlarmLabel({ proximity: 'enter', title: 'Home' })).toBe(
      'Arriving at Home',
    );
    expect(reminderLocationAlarmLabel({ proximity: 'leave', title: ' Office ' })).toBe(
      'Leaving Office',
    );
    expect(reminderLocationAlarmLabel({ proximity: 'enter', title: '' })).toBe(
      'Arriving at a place',
    );
    expect(reminderLocationAlarmsNote(undefined)).toBeNull();
    expect(reminderLocationAlarmsNote([])).toBeNull();
    expect(reminderLocationAlarmsNote([{ proximity: 'enter', title: 'Home' }])).toBe(
      'This reminder alerts when arriving at Home — change it in Reminders.',
    );
    expect(
      reminderLocationAlarmsNote([
        { proximity: 'enter', title: 'Home' },
        { proximity: 'leave', title: 'Office' },
      ]),
    ).toBe(
      'This reminder alerts when arriving at Home and leaving Office — change them in Reminders.',
    );
  });
});
