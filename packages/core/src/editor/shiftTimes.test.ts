import { describe, expect, it } from 'vite-plus/test';
import { type DraftShift, minutesWithinDay, shiftEditorTimes } from './shiftTimes.ts';

const timed = {
  date: '2026-12-14',
  endDate: '2026-12-14',
  endTime: '10:00',
  isAllDay: false,
  startTime: '09:00',
};
const move = (minutes: number, days = 0): DraftShift => ({ days, kind: 'move', minutes });
const resize = (minutes: number, days = 0): DraftShift => ({ days, kind: 'resize', minutes });

describe('a timed draft', () => {
  it('moves to another time and day with its length', () => {
    expect(shiftEditorTimes(timed, move(30, 2))).toEqual({
      ...timed,
      date: '2026-12-16',
      endDate: '2026-12-16',
      endTime: '10:30',
      startTime: '09:30',
    });
    expect(shiftEditorTimes(timed, move(-45, -1))).toMatchObject({
      date: '2026-12-13',
      endTime: '09:15',
      startTime: '08:15',
    });
  });

  it('keeps the last minute of its last day over several days', () => {
    const long = { ...timed, endDate: '2026-12-15', endTime: '23:59' };
    expect(shiftEditorTimes(long, move(0, 1))).toEqual({
      ...long,
      date: '2026-12-15',
      endDate: '2026-12-16',
    });
    expect(shiftEditorTimes(long, move(-60))).toMatchObject({
      endDate: '2026-12-15',
      endTime: '23:00',
    });
  });

  it('runs over midnight, and back', () => {
    const late = shiftEditorTimes(timed, move(14.5 * 60))!;
    expect(late).toMatchObject({
      date: '2026-12-14',
      endDate: '2026-12-15',
      endTime: '00:30',
      startTime: '23:30',
    });
    expect(shiftEditorTimes(late, move(-14.5 * 60))).toEqual(timed);
  });

  it('keeps its hour where it ends with the day, which has no 24:00', () => {
    const last = shiftEditorTimes(timed, move(14 * 60))!;
    expect(last).toMatchObject({ endDate: '2026-12-14', endTime: '23:59', startTime: '23:00' });
    expect(shiftEditorTimes(last, move(-60))).toMatchObject({
      endTime: '23:00',
      startTime: '22:00',
    });
  });

  it('is resized at its end, to a quarter hour at least', () => {
    expect(shiftEditorTimes(timed, resize(45))).toEqual({ ...timed, endTime: '10:45' });
    expect(shiftEditorTimes(timed, resize(-300))).toEqual({ ...timed, endTime: '09:15' });
  });

  it('is left alone while a field is half typed', () => {
    expect(shiftEditorTimes({ ...timed, date: '' }, move(30))).toBeUndefined();
    expect(shiftEditorTimes({ ...timed, endTime: '' }, move(30))).toBeUndefined();
  });
});

describe('an all-day draft', () => {
  const days = { ...timed, endDate: '2026-12-15', isAllDay: true };

  it('moves by whole days and keeps its times for later', () => {
    expect(shiftEditorTimes(days, move(0, 3))).toEqual({
      ...days,
      date: '2026-12-17',
      endDate: '2026-12-18',
    });
  });

  it('is stretched over more days, and shrinks to its first', () => {
    expect(shiftEditorTimes(days, resize(0, 2))).toEqual({ ...days, endDate: '2026-12-17' });
    expect(shiftEditorTimes(days, resize(0, -4))).toEqual({ ...days, endDate: '2026-12-14' });
  });
});

describe('how far a move goes', () => {
  it('keeps the start on its day', () => {
    expect(minutesWithinDay('01:00', -45)).toBe(-45);
    expect(minutesWithinDay('01:00', -75)).toBe(-60);
    expect(minutesWithinDay('22:30', 60)).toBe(60);
    expect(minutesWithinDay('22:30', 120)).toBe(75);
  });

  it('lets a start after the last row move up only', () => {
    expect(minutesWithinDay('23:50', 15)).toBe(0);
    expect(minutesWithinDay('23:50', -15)).toBe(-15);
  });
});
