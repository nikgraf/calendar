import { CalendarInfo, TaskListInfo } from '@calendar/core';
import { describe, expect, it } from 'vite-plus/test';
import {
  containerChange,
  containerNamed,
  containerNames,
  draftContainers,
} from './draftContainers.ts';

const calendar = (
  accountId: string,
  id: string,
  summary: string,
  accessRole: CalendarInfo['accessRole'] = 'owner',
) =>
  CalendarInfo.make({
    accessRole,
    accountId,
    colorHex: '#123456',
    id,
    isPrimary: false,
    isVisible: true,
    provider: accountId === 'apple-calendar' ? 'apple' : 'google',
    summary,
    timeZone: 'Europe/Vienna',
  });
const list = (accountId: string, id: string, title: string, readOnly = false) =>
  TaskListInfo.make({
    accountId,
    id,
    isVisible: true,
    provider: accountId === 'apple-reminders' ? 'apple' : 'google',
    readOnly,
    title,
  });

const calendars = [
  calendar('acc', 'w', 'Work'),
  calendar('acc', 'f', 'Family'),
  calendar('acc', 'h', 'Holidays', 'reader'),
  calendar('other', 'f2', 'Family'),
  calendar('apple-calendar', 'home', 'Zuhause'),
];
const taskLists = [
  list('acc', 'inbox', 'My Tasks'),
  list('apple-reminders', 'shop', 'Einkäufe'),
  list('apple-reminders', 'shared', 'Shared', true),
];
const containers = draftContainers(calendars, taskLists);

describe('draftContainers', () => {
  it('offers what the pickers offer a new item, in their order', () => {
    expect(containers).toEqual({
      calendars: [
        { key: 'acc:w', name: 'Work' },
        { key: 'acc:f', name: 'Family' },
        { key: 'other:f2', name: 'Family' },
        { key: 'apple-calendar:home', name: 'Zuhause' },
      ],
      lists: [
        { key: 'acc:inbox', name: 'My Tasks' },
        { key: 'apple-reminders:shop', name: 'Einkäufe' },
      ],
    });
  });

  it('gives the reader their names, a shared one as often as it is held', () => {
    // The prompt lists a spelling once (`shownNames`); the lookup below tells the two apart.
    expect(containerNames(containers)).toEqual({
      calendars: ['Work', 'Family', 'Family', 'Zuhause'],
      lists: ['My Tasks', 'Einkäufe'],
    });
  });
});

describe('containerNamed', () => {
  it('finds a calendar by its whole name, case and accents folded', () => {
    expect(containerNamed('work', containers.calendars, undefined)?.key).toBe('acc:w');
    expect(containerNamed(' Einkaufe ', containers.lists, undefined)?.key).toBe(
      'apple-reminders:shop',
    );
  });

  it('finds nothing for a name no calendar carries, or a part of one', () => {
    expect(containerNamed('Sport', containers.calendars, undefined)).toBeUndefined();
    expect(containerNamed('Fam', containers.calendars, undefined)).toBeUndefined();
    expect(containerNamed(undefined, containers.calendars, 'acc:w')).toBeUndefined();
    // A calendar that cannot be written is not offered, so not found.
    expect(containerNamed('Holidays', containers.calendars, undefined)).toBeUndefined();
  });

  it('takes a name two accounts share from the account the draft is in', () => {
    expect(containerNamed('Family', containers.calendars, 'other:x')?.key).toBe('other:f2');
    expect(containerNamed('Family', containers.calendars, 'acc:w')?.key).toBe('acc:f');
    // The one it is in stays; with no account to go by, the first the picker lists.
    expect(containerNamed('Family', containers.calendars, 'other:f2')?.key).toBe('other:f2');
    expect(containerNamed('Family', containers.calendars, undefined)?.key).toBe('acc:f');
    expect(containerNamed('Family', containers.calendars, 'apple-calendar:home')?.key).toBe(
      'acc:f',
    );
  });
});

describe('containerChange', () => {
  it('reads an event’s calendar and a to-do’s list, never the other kind’s', () => {
    expect(containerChange({ calendar: 'Family' }, 'event', containers, 'acc:w')).toEqual({
      key: 'acc:f',
      kind: 'calendar',
      name: 'Family',
    });
    expect(containerChange({ list: 'einkäufe' }, 'task', containers, undefined)).toEqual({
      key: 'apple-reminders:shop',
      kind: 'list',
      name: 'Einkäufe',
    });
    expect(containerChange({ list: 'Einkäufe' }, 'event', containers, 'acc:w')).toBeUndefined();
    expect(containerChange({ calendar: 'Work' }, 'task', containers, undefined)).toBeUndefined();
  });

  it('is nothing without a name, a match, or anything to choose from', () => {
    expect(containerChange({}, 'event', containers, 'acc:w')).toBeUndefined();
    expect(containerChange({ calendar: 'Sport' }, 'event', containers, 'acc:w')).toBeUndefined();
    expect(containerChange({ calendar: 'Work' }, 'event', undefined, 'acc:w')).toBeUndefined();
  });
});
