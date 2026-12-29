import { describe, expect, it } from 'vite-plus/test';
import {
  googleDayAt,
  googleRequestCells,
  googleRequestDayLabel,
  googleRequestDays,
  googleRequestLine,
  googleRequestsCopy,
} from './googleRequests.ts';

const at = (iso: string): number => Date.parse(iso);

describe('googleDayAt', () => {
  it('turns the day at midnight Pacific Time, not at the device’s or at UTC’s', () => {
    expect(googleDayAt(at('2026-12-29T07:59:59Z')).day).toBe('2026-12-28');
    expect(googleDayAt(at('2026-12-29T08:00:00Z')).day).toBe('2026-12-29');
  });

  it('says when the day starts and ends, so a count knows when to look again', () => {
    const day = googleDayAt(at('2026-12-28T20:00:00Z'));
    expect(day.startsAt).toBe(at('2026-12-28T08:00:00Z'));
    expect(day.endsAt).toBe(at('2026-12-29T08:00:00Z'));
  });

  it('follows the Pacific clock change: the day it springs forward has 23 hours', () => {
    const day = googleDayAt(at('2026-03-08T12:00:00Z'));
    expect(day.day).toBe('2026-03-08');
    expect(day.startsAt).toBe(at('2026-03-08T08:00:00Z'));
    expect(day.endsAt).toBe(at('2026-03-09T07:00:00Z'));
  });

  it('keeps a week, the running day included', () => {
    expect(googleDayAt(at('2026-12-28T20:00:00Z')).firstKept).toBe('2026-12-22');
    expect(googleDayAt(at('2027-01-02T20:00:00Z')).firstKept).toBe('2026-12-27');
  });
});

describe('googleRequestDays', () => {
  const today = googleDayAt(at('2026-12-28T20:00:00Z'));

  it('shows the running day alone, at zero, when nothing was counted', () => {
    expect(googleRequestDays([], today)).toEqual([
      { calendar: 0, day: '2026-12-28', people: 0, tasks: 0 },
    ]);
  });

  it('gathers each day’s APIs into one entry, newest day first', () => {
    const rows = [
      { api: 'tasks', count: 96, day: '2026-12-27' },
      { api: 'calendar', count: 412, day: '2026-12-28' },
      { api: 'calendar', count: 380, day: '2026-12-27' },
      { api: 'people', count: 4, day: '2026-12-28' },
      { api: 'calendar', count: 12, day: '2026-12-24' },
    ];
    expect(googleRequestDays(rows, today)).toEqual([
      { calendar: 412, day: '2026-12-28', people: 4, tasks: 0 },
      { calendar: 380, day: '2026-12-27', people: 0, tasks: 96 },
      { calendar: 12, day: '2026-12-24', people: 0, tasks: 0 },
    ]);
  });

  it('leaves out a day older than the week and one after today', () => {
    const rows = [
      { api: 'calendar', count: 1, day: '2026-12-21' },
      { api: 'calendar', count: 2, day: '2026-12-22' },
      { api: 'calendar', count: 3, day: '2026-12-29' },
    ];
    expect(googleRequestDays(rows, today).map((entry) => entry.day)).toEqual([
      '2026-12-28',
      '2026-12-22',
    ]);
  });

  it('leaves out an API this build does not know', () => {
    expect(googleRequestDays([{ api: 'drive', count: 9, day: '2026-12-28' }], today)).toEqual([
      { calendar: 0, day: '2026-12-28', people: 0, tasks: 0 },
    ]);
  });
});

describe('the counts in words', () => {
  const day = { calendar: 1412, day: '2026-12-28', people: 4, tasks: 96 };

  it('names a day by weekday and date, and says which one is still running', () => {
    expect(googleRequestDayLabel('2026-12-28', false)).toBe('Mon, Dec 28');
    expect(googleRequestDayLabel('2026-12-28', true)).toBe('Mon, Dec 28 (so far)');
  });

  it('puts Calendar, Tasks and Contacts in that order', () => {
    expect(googleRequestCells(day)).toEqual(['1,412', '96', '4']);
    expect(googleRequestLine(day)).toBe('Calendar 1,412 · Tasks 96 · Contacts 4');
  });

  it('names the device that asked', () => {
    expect(googleRequestsCopy('Mac')).toContain('from this Mac ');
    expect(googleRequestsCopy('iPhone')).toContain('from this iPhone ');
  });
});
