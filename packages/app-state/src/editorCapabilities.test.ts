import { CalendarInfo } from '@calendar/core';
import { describe, expect, it } from 'vite-plus/test';
import { editorCapabilities } from './eventForm.ts';
import { recurringTimesError, repeatScopeError, updateSendsTimes } from './eventSave.ts';

const calendar = (provider: 'apple' | 'google', accessRole: CalendarInfo['accessRole'] = 'owner') =>
  CalendarInfo.make({
    accessRole,
    accountId: provider === 'apple' ? 'apple-calendar' : 'acc-1',
    colorHex: '#1badf8',
    id: `${provider}-${accessRole}`,
    isPrimary: false,
    isVisible: true,
    provider,
    summary: 'x',
    timeZone: 'UTC',
  });

const base = {
  hasOwnAttendee: false,
  isExisting: true,
  isRecurring: false,
  scope: 'instance' as const,
  sourceCalendar: calendar('google'),
  targetCalendar: calendar('google'),
};

describe('editorCapabilities', () => {
  it('offers guests only where the picked calendar can invite', () => {
    expect(editorCapabilities(base).canInvite).toBe(true);
    expect(editorCapabilities({ ...base, targetCalendar: calendar('apple') }).canInvite).toBe(
      false,
    );
  });

  it('offers no guests for an event stored where none are taken, whatever calendar is picked', () => {
    // Save writes a stored event's changes where it is stored, then moves it.
    const stored = { ...base, sourceCalendar: calendar('apple') };
    expect(editorCapabilities(stored).canInvite).toBe(false);
    // A new event has no calendar of its own yet: the picked one decides.
    expect(editorCapabilities({ ...stored, isExisting: false }).canInvite).toBe(true);
  });

  it('offers "calendar default" reminders only on Google calendars', () => {
    expect(editorCapabilities(base).canUseDefaultReminders).toBe(true);
    expect(
      editorCapabilities({ ...base, targetCalendar: calendar('apple') }).canUseDefaultReminders,
    ).toBe(false);
  });

  it('offers RSVP only for a Google event the user is invited to', () => {
    expect(editorCapabilities({ ...base, hasOwnAttendee: true }).canRsvp).toBe(true);
    expect(
      editorCapabilities({ ...base, hasOwnAttendee: true, sourceCalendar: calendar('apple') })
        .canRsvp,
    ).toBe(false);
  });

  it('opens events of calendars we cannot write as viewers that cannot move', () => {
    const viewer = editorCapabilities({ ...base, sourceCalendar: calendar('apple', 'reader') });
    expect(viewer.readOnly).toBe(true);
    expect(viewer.canMoveCalendar).toBe(false);
  });

  it('moves a recurring event only when the whole series is edited', () => {
    expect(editorCapabilities({ ...base, isRecurring: true }).canMoveCalendar).toBe(false);
    expect(
      editorCapabilities({ ...base, isRecurring: true, scope: 'following' }).canMoveCalendar,
    ).toBe(false);
    expect(
      editorCapabilities({ ...base, isRecurring: true, scope: 'series' }).canMoveCalendar,
    ).toBe(true);
    expect(editorCapabilities({ ...base, isExisting: false }).canMoveCalendar).toBe(false);
  });
});

const dates = (date: string, endDate = date) => ({ date, endDate });

describe('recurringTimesError', () => {
  const opened = {
    date: '2026-07-04',
    endDate: '2026-07-04',
    isAllDay: true,
    otherDayInOwnZone: false,
    switchesByOccurrence: false,
  };

  it('switches one occurrence freely, and a series on the days it has', () => {
    for (const isAllDay of [true, false]) {
      const kind = { ...opened, isAllDay: !isAllDay };
      expect(
        recurringTimesError({
          timesChanged: true,
          ...dates('2026-07-05'),
          isAllDay,
          opened: kind,
          scope: 'instance',
        }),
      ).toBeUndefined();
      for (const scope of ['following', 'series'] as const) {
        expect(
          recurringTimesError({
            timesChanged: true,
            ...dates('2026-07-04', '2026-07-06'),
            isAllDay,
            opened: kind,
            scope,
          }),
        ).toBeUndefined();
        expect(
          recurringTimesError({
            timesChanged: true,
            ...dates('2026-07-05'),
            isAllDay,
            opened: kind,
            scope,
          }),
        ).toMatch(/on the days it has/);
      }
    }
  });

  it('switches a series whose rule names dates or hours one occurrence at a time', () => {
    const listing = { ...opened, switchesByOccurrence: true };
    expect(
      recurringTimesError({
        timesChanged: true,
        ...dates('2026-07-04'),
        isAllDay: false,
        opened: listing,
        scope: 'series',
      }),
    ).toMatch(/dates or hours of its own/);
    expect(
      recurringTimesError({
        timesChanged: true,
        ...dates('2026-07-04'),
        isAllDay: false,
        opened: listing,
        scope: 'instance',
      }),
    ).toBeUndefined();
  });

  it('lets untouched times be, from an occurrence of the other kind', () => {
    // Review (Codex): an all-day occurrence of a timed series whose rule
    // switches one at a time refused a title-only save for all events,
    // which sends no times and switches nothing.
    const timedSeries = { ...opened, isAllDay: false, switchesByOccurrence: true };
    expect(
      recurringTimesError({
        ...dates('2026-07-04'),
        isAllDay: true,
        opened: timedSeries,
        scope: 'series',
        timesChanged: false,
      }),
    ).toBeUndefined();
    expect(
      recurringTimesError({
        ...dates('2026-07-04'),
        isAllDay: true,
        opened: timedSeries,
        scope: 'series',
        timesChanged: true,
      }),
    ).toMatch(/dates or hours of its own/);
  });

  it('turns a series all-day only where its days are the ones the user sees', () => {
    // Review (Codex): the series keeps its own zone's days, so a day the
    // user sees differently would be saved as another than the form shows.
    const elsewhere = { ...opened, isAllDay: false, otherDayInOwnZone: true };
    expect(
      recurringTimesError({
        ...dates('2026-07-04'),
        isAllDay: true,
        opened: elsewhere,
        scope: 'series',
        timesChanged: true,
      }),
    ).toMatch(/falls on other days than you see/);
    expect(
      recurringTimesError({
        ...dates('2026-07-04'),
        isAllDay: true,
        opened: elsewhere,
        scope: 'instance',
        timesChanged: true,
      }),
    ).toBeUndefined();
  });

  it('moves an all-day occurrence only on its own', () => {
    expect(
      recurringTimesError({
        timesChanged: true,
        ...dates('2026-07-05'),
        isAllDay: true,
        opened,
        scope: 'series',
      }),
    ).toMatch(/one occurrence at a time/);
    expect(
      recurringTimesError({
        timesChanged: true,
        ...dates('2026-07-05'),
        isAllDay: true,
        opened,
        scope: 'instance',
      }),
    ).toBeUndefined();
    expect(
      recurringTimesError({
        timesChanged: true,
        ...dates('2026-07-04'),
        isAllDay: true,
        opened,
        scope: 'series',
      }),
    ).toBeUndefined();
  });

  it('changes an all-day occurrence’s last day only on its own', () => {
    expect(
      recurringTimesError({
        timesChanged: true,
        ...dates('2026-07-04', '2026-07-06'),
        isAllDay: true,
        opened,
        scope: 'following',
      }),
    ).toMatch(/one occurrence at a time/);
    expect(
      recurringTimesError({
        timesChanged: true,
        ...dates('2026-07-04', '2026-07-06'),
        isAllDay: true,
        opened,
        scope: 'instance',
      }),
    ).toBeUndefined();
  });

  it('lets a timed series move by its wall-clock delta', () => {
    expect(
      recurringTimesError({
        timesChanged: true,
        ...dates('2026-07-05', '2026-07-06'),
        isAllDay: false,
        opened: { ...opened, isAllDay: false },
        scope: 'series',
      }),
    ).toBeUndefined();
  });
});

describe('repeatScopeError', () => {
  it('asks for a series scope only once the rule was edited on an occurrence', () => {
    expect(repeatScopeError({ dirty: true, isRecurring: true, scope: 'instance' })).toMatch(
      /entire series/,
    );
    expect(repeatScopeError({ dirty: true, isRecurring: true, scope: 'series' })).toBeUndefined();
    expect(
      repeatScopeError({ dirty: true, isRecurring: true, scope: 'following' }),
    ).toBeUndefined();
    expect(
      repeatScopeError({ dirty: false, isRecurring: true, scope: 'instance' }),
    ).toBeUndefined();
    // A new event's rule is not scoped at all.
    expect(
      repeatScopeError({ dirty: true, isRecurring: false, scope: 'instance' }),
    ).toBeUndefined();
  });
});

describe('updateSendsTimes', () => {
  it('leaves untouched times out of an update', () => {
    expect(updateSendsTimes({ changed: false, isRecurring: false, scope: 'instance' })).toBe(false);
    expect(updateSendsTimes({ changed: false, isRecurring: true, scope: 'instance' })).toBe(false);
    expect(updateSendsTimes({ changed: false, isRecurring: true, scope: 'series' })).toBe(false);
    expect(updateSendsTimes({ changed: true, isRecurring: true, scope: 'series' })).toBe(true);
  });

  it('always sends them for a split, which starts the new series at the occurrence as shown', () => {
    // A moved occurrence would otherwise start the new series at its original slot.
    expect(updateSendsTimes({ changed: false, isRecurring: true, scope: 'following' })).toBe(true);
  });
});
