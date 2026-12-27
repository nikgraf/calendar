import { Account, BackendError, CalendarInfo, type CalendarRemoval } from '@calendar/core';
import { describe, expect, it } from 'vite-plus/test';
import { calendarChangeFailure, removeCalendarQuestion } from './calendarChange.ts';

const account = Account.make({
  contactsEnabled: false,
  createdAt: 1,
  email: 'me@example.com',
  id: 'acc-1',
  provider: 'google',
  status: 'ok',
  tasksEnabled: false,
});
const calendar = (removal: CalendarRemoval | undefined, provider: 'apple' | 'google' = 'google') =>
  CalendarInfo.make({
    accessRole: 'owner',
    accountId: 'acc-1',
    colorHex: '#16a765',
    id: 'team',
    isPrimary: false,
    isVisible: true,
    provider,
    removal,
    summary: 'Team',
    timeZone: 'UTC',
  });
const team = { calendarId: 'team', email: 'me@example.com', kind: 'google' as const };
const other = { calendarId: 'other', email: 'me@example.com', kind: 'google' as const };
const ask = (over: Partial<Parameters<typeof removeCalendarQuestion>[0]> = {}) =>
  removeCalendarQuestion({
    account,
    calendar: calendar('delete'),
    mirrors: [],
    queue: [],
    ...over,
  });

describe('removeCalendarQuestion', () => {
  it('names the calendar and says that deleting is for good and for everyone', () => {
    expect(ask()).toEqual({
      canRemove: true,
      confirmLabel: 'Delete Calendar',
      message:
        'This permanently deletes the calendar and every event in it, for you and everyone it is shared with. It cannot be undone.',
      title: 'Delete “Team”?',
    });
  });

  it('words leaving someone else’s calendar differently', () => {
    expect(ask({ calendar: calendar('unsubscribe') })).toEqual({
      canRemove: true,
      confirmLabel: 'Unsubscribe',
      message:
        'The calendar and its events leave this account on all your devices. They stay for everyone else.',
      title: 'Unsubscribe from “Team”?',
    });
  });

  it('asks nothing about a calendar that can go neither way', () => {
    expect(ask({ calendar: calendar(undefined) })).toBeUndefined();
  });

  it('counts this calendar’s unsynced changes and names the mirrors that use it', () => {
    const op = { accountId: 'acc-1', calendarId: 'team' };
    const message = ask({
      mirrors: [
        { destination: team, name: 'In', sources: [other] },
        { destination: other, name: 'Out', sources: [team] },
        { destination: other, name: 'Apart', sources: [other] },
      ],
      queue: [op, op, { ...op, calendarId: 'other' }, { ...op, accountId: 'acc-2' }],
    })?.message;
    expect(message).toContain(' 2 changes have not reached Google yet and will be lost.');
    expect(message).toContain(' The mirrors “In”, “Out” use it and will stop copying.');
    expect(ask({ queue: [op] })?.message).toContain(' 1 change has not reached Google yet');
  });

  it('cannot go ahead before the unsynced changes are counted, except for Apple’s', () => {
    expect(ask({ queue: 'loading' })?.canRemove).toBe(false);
    expect(ask({ queue: 'failed' })?.canRemove).toBe(false);
    expect(ask({ calendar: calendar('delete', 'apple'), queue: 'loading' })?.canRemove).toBe(true);
  });
});

const failure = (tag: string) => calendarChangeFailure(BackendError.make({ message: 'No.', tag }));

describe('calendarChangeFailure', () => {
  it('offers signing in only where that helps', () => {
    expect(failure('needsSignIn')).toEqual({ message: 'No.', signIn: true });
    expect(failure('failed')).toEqual({ message: 'No.', signIn: false });
  });
});
