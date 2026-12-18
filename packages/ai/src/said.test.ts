import { describe, expect, it } from 'vite-plus/test';
import { saidDate, withoutRuledOut, worked, workedTimes, writtenAmount } from './said.ts';

// A Thursday; every date below is worked out from the day a test passes in.
const TODAY = '2026-11-12';

describe('saidDate', () => {
  it('takes a whole date as it is, and none that no calendar has', () => {
    expect(saidDate('2026-11-20', { from: TODAY })).toBe('2026-11-20');
    expect(saidDate('2025-01-03', { from: TODAY })).toBe('2025-01-03');
    expect(saidDate('2026-02-30', { from: TODAY })).toBeUndefined();
  });

  it('finds the year of a month and day: the next one, today included', () => {
    expect(saidDate('03-14', { from: TODAY })).toBe('2027-03-14');
    expect(saidDate('12-24', { from: TODAY })).toBe('2026-12-24');
    expect(saidDate('11-12', { from: TODAY })).toBe('2026-11-12');
    expect(saidDate('11-11', { from: TODAY })).toBe('2027-11-11');
    expect(saidDate('3-4', { from: TODAY })).toBe('2027-03-04');
    expect(saidDate('02-29', { from: '2026-03-01' })).toBe('2028-02-29');
    expect(saidDate('13-01', { from: TODAY })).toBeUndefined();
    expect(saidDate('04-31', { from: TODAY })).toBeUndefined();
  });

  it('finds the month of a day alone: the next one, today included', () => {
    expect(saidDate('14', { from: TODAY })).toBe('2026-11-14');
    expect(saidDate('12', { from: TODAY })).toBe('2026-11-12');
    expect(saidDate('03', { from: TODAY })).toBe('2026-12-03');
    expect(saidDate(3, { from: TODAY })).toBe('2026-12-03');
    expect(saidDate('31', { from: TODAY })).toBe('2026-12-31');
    expect(saidDate('31', { from: '2027-02-01' })).toBe('2027-03-31');
    expect(saidDate('30', { from: '2027-01-31' })).toBe('2027-03-30');
    expect(saidDate('0', { from: TODAY })).toBeUndefined();
    expect(saidDate('32', { from: TODAY })).toBeUndefined();
  });

  it('keeps a day alone in the month of the draft it changes, while that is still ahead', () => {
    expect(saidDate('15', { from: '2026-10-31', near: '2027-03-14' })).toBe('2027-03-15');
    expect(saidDate('15', { from: '2026-10-31', near: '2026-10-20' })).toBe('2026-11-15');
    expect(saidDate('31', { from: '2026-10-31', near: '2027-02-10' })).toBe('2026-10-31');
  });

  it('counts an amount from the day it is given', () => {
    expect(saidDate('+0d', { from: TODAY })).toBe('2026-11-12');
    expect(saidDate('+3d', { from: TODAY })).toBe('2026-11-15');
    expect(saidDate('+2w', { from: TODAY })).toBe('2026-11-26');
    expect(saidDate('+6m', { from: '2026-06-20' })).toBe('2026-12-20');
    expect(saidDate('+1m', { from: '2027-01-31' })).toBe('2027-02-28');
    expect(saidDate('+1y', { from: TODAY })).toBe('2027-11-12');
  });

  it('counts a stretch said of the entry from the entry’s day, either way', () => {
    const entry = '2026-11-20';
    expect(saidDate('draft+2w', { entry, from: TODAY })).toBe('2026-12-04');
    expect(saidDate('draft-3d', { entry, from: TODAY })).toBe('2026-11-17');
    expect(saidDate('draft+1m', { entry: '2027-01-31', from: TODAY })).toBe('2027-02-28');
    expect(saidDate(' draft+6m ', { entry, from: TODAY })).toBe('2027-05-20');
    // Before today too: the code after this says whether that day may stand.
    expect(saidDate('draft-2w', { entry, from: TODAY })).toBe('2026-11-06');
    // No entry, no day: a first phrase has none to count from.
    expect(saidDate('draft+2w', { from: TODAY })).toBeUndefined();
    for (const value of ['draft+2', 'draft2w', 'draft +2w', 'draft*2w', 'entry+2w', '-2w']) {
      expect(saidDate(value, { entry, from: TODAY })).toBeUndefined();
    }
  });

  it('reads a weekday’s code as the next such day, today included', () => {
    // 2026-11-12 is a Thursday.
    expect(saidDate('TH', { from: TODAY })).toBe('2026-11-12');
    expect(saidDate('th', { from: TODAY })).toBe('2026-11-12');
    expect(saidDate('FR', { from: TODAY })).toBe('2026-11-13');
    expect(saidDate('WE', { from: TODAY })).toBe('2026-11-18');
  });

  it('is nothing for anything else', () => {
    for (const value of [
      'next friday',
      '',
      ' ',
      'FRI',
      'F',
      '+2',
      '2w',
      '2026-11',
      undefined,
      null,
      {},
    ]) {
      expect(saidDate(value, { from: TODAY })).toBeUndefined();
    }
  });
});

describe('withoutRuledOut', () => {
  it('makes every day but some a weekly rule on the days left', () => {
    expect(withoutRuledOut({ except: ['SU'], freq: 'daily' })).toEqual({
      byDay: ['MO', 'TU', 'WE', 'TH', 'FR', 'SA'],
      freq: 'weekly',
    });
    expect(
      withoutRuledOut({ except: ['sa', 'SU'], freq: 'daily', untilDate: '2027-06-30' }),
    ).toEqual({
      byDay: ['MO', 'TU', 'WE', 'TH', 'FR'],
      freq: 'weekly',
      untilDate: '2027-06-30',
    });
  });

  it('takes the days named off a weekly rule and keeps the rest of it', () => {
    expect(
      withoutRuledOut({
        byDay: ['MO', 'TU', 'WE', 'TH', 'FR'],
        except: ['FR'],
        freq: 'weekly',
        interval: 2,
      }),
    ).toEqual({ byDay: ['MO', 'TU', 'WE', 'TH'], freq: 'weekly', interval: 2 });
  });

  it('lets a rule stand where the days named are none of its own, or all of them', () => {
    expect(withoutRuledOut({ byDay: ['MO', 'WE'], except: ['FR'], freq: 'weekly' })).toEqual({
      byDay: ['MO', 'WE'],
      freq: 'weekly',
    });
    expect(withoutRuledOut({ byDay: ['MO'], except: ['MO'], freq: 'weekly' })).toEqual({
      byDay: ['MO'],
      freq: 'weekly',
    });
    expect(withoutRuledOut({ except: ['FR'], freq: 'weekly' })).toEqual({ freq: 'weekly' });
    expect(withoutRuledOut({ byDay: ['2TU'], except: ['TU'], freq: 'monthly' })).toEqual({
      byDay: ['2TU'],
      freq: 'monthly',
    });
  });

  it('returns a rule without ruled-out days as it is', () => {
    expect(withoutRuledOut({ byDay: ['TU'], freq: 'weekly' })).toEqual({
      byDay: ['TU'],
      freq: 'weekly',
    });
    expect(withoutRuledOut({ except: [], freq: 'daily' })).toEqual({ freq: 'daily' });
  });
});

/** The day `worked` gives "TH" said on TODAY (a Thursday) at `clock`, with or without a start. */
const thursdayAt = (clock: string | undefined, startTime?: string) =>
  (
    worked(
      { date: 'TH', title: 'Team meeting', ...(startTime === undefined ? {} : { startTime }) },
      { clock, referenceDate: TODAY },
    ) as { date?: string }
  ).date;

/** The day `worked` gives "TH" on TODAY at `clock`, as a later turn to a draft on Saturday at 09:00. */
const later = (answer: Record<string, unknown>, clock: string) =>
  (
    worked(answer, {
      clock,
      draftDate: '2026-11-14',
      draftStart: '09:00',
      referenceDate: TODAY,
    }) as { date?: string }
  ).date;

describe('worked', () => {
  // TODAY, 2026-11-12, is a Thursday.
  it('keeps a weekday said on that weekday today while its start is to come, else next week', () => {
    expect(thursdayAt('09:00', '10:30')).toBe('2026-11-12');
    expect(thursdayAt('10:30', '10:30')).toBe('2026-11-19');
    expect(thursdayAt('14:00', '10:30')).toBe('2026-11-19');
    // No time said: all day, today. No clock known: today.
    expect(thursdayAt('14:00')).toBe('2026-11-12');
    expect(thursdayAt(undefined, '10:30')).toBe('2026-11-12');
  });

  it('holds a later turn’s weekday to the start the entry ends up with', () => {
    // The start kept as the draft's, written out: passed at 15:00, still to come at 08:00.
    expect(later({ date: 'TH', startTime: '09:00', title: 'Dentist' }, '15:00')).toBe('2026-11-19');
    expect(later({ date: 'TH', startTime: '09:00', title: 'Dentist' }, '08:00')).toBe('2026-11-12');
    // A start written as a shift is the draft's moved: 10:00, passed at 15:00, to come at 09:30.
    expect(later({ date: 'TH', startTime: '+1h', title: 'Dentist' }, '15:00')).toBe('2026-11-19');
    expect(later({ date: 'TH', startTime: '+1h', title: 'Dentist' }, '09:30')).toBe('2026-11-12');
    // No start written: the entry is all day now, which has not passed, whatever the draft's start.
    expect(later({ date: 'TH', title: 'Dentist' }, '15:00')).toBe('2026-11-12');
  });

  it('moves no day the words gave whole, whatever the clock', () => {
    expect(
      worked(
        { date: TODAY, startTime: '10:00', title: 'Call' },
        { clock: '18:00', referenceDate: TODAY },
      ),
    ).toEqual({ date: TODAY, startTime: '10:00', title: 'Call' });
  });

  it('works out the day, the ruled-out days and a repeat’s end', () => {
    expect(
      worked(
        {
          date: '03',
          kind: 'event',
          repeat: { except: ['SU'], freq: 'daily', untilDate: '06-30' },
          title: 'Yoga',
        },
        { referenceDate: TODAY },
      ),
    ).toEqual({
      date: '2026-12-03',
      kind: 'event',
      repeat: {
        byDay: ['MO', 'TU', 'WE', 'TH', 'FR', 'SA'],
        freq: 'weekly',
        untilDate: '2027-06-30',
      },
      title: 'Yoga',
    });
  });

  it('works out a last day from the day it starts on', () => {
    // "From the 28th to the 2nd": the next 2nd on or after the 28th, not the one before it.
    expect(worked({ date: '28', endDate: '2', title: 'Trip' }, { referenceDate: TODAY })).toEqual({
      date: '2026-11-28',
      endDate: '2026-12-02',
      title: 'Trip',
    });
    expect(
      worked({ date: '2026-12-20', endDate: '01-03', title: 'Skiing' }, { referenceDate: TODAY }),
    ).toEqual({ date: '2026-12-20', endDate: '2027-01-03', title: 'Skiing' });
    // No day of its own: counted from the draft's day, then from today.
    expect(
      worked({ endDate: '+3d', title: 'Fair' }, { draftDate: '2026-12-01', referenceDate: TODAY }),
    ).toEqual({ endDate: '2026-12-04', title: 'Fair' });
    expect(worked({ endDate: '+1w', title: 'Holiday' }, { referenceDate: TODAY })).toEqual({
      endDate: '2026-11-19',
      title: 'Holiday',
    });
    // Beside a repeat too, and one it cannot read is left for the code after it to turn down.
    expect(
      worked(
        { date: '2026-12-01', endDate: '3', repeat: { freq: 'yearly' }, title: 'Fair' },
        { referenceDate: TODAY },
      ),
    ).toMatchObject({ date: '2026-12-01', endDate: '2026-12-03', repeat: { freq: 'yearly' } });
    expect(worked({ endDate: 'later', title: 'Fair' }, { referenceDate: TODAY })).toEqual({
      endDate: 'later',
      title: 'Fair',
    });
  });

  it('reads a later turn’s day beside the draft’s', () => {
    expect(
      worked({ date: '15', title: 'Wedding' }, { draftDate: '2027-03-14', referenceDate: TODAY }),
    ).toEqual({ date: '2027-03-15', title: 'Wedding' });
  });

  it('counts a stretch said of the entry from the draft, or from the entry a copy waits for', () => {
    const later = { date: 'draft+2w', title: 'Haircut' };
    // "Two weeks later", said to a draft on its own day.
    expect(worked(later, { draftDate: '2026-11-20', referenceDate: TODAY })).toEqual({
      date: '2026-12-04',
      title: 'Haircut',
    });
    // "Two weeks after that", said to a copy waiting on today: from the entry it copies.
    expect(
      worked(later, { draftDate: TODAY, entryDate: '2026-11-06', referenceDate: TODAY }),
    ).toEqual({ date: '2026-11-20', title: 'Haircut' });
    // "In two weeks" still counts from today, whatever the draft.
    expect(
      worked(
        { date: '+2w', title: 'Haircut' },
        { draftDate: TODAY, entryDate: '2026-11-06', referenceDate: TODAY },
      ),
    ).toEqual({ date: '2026-11-26', title: 'Haircut' });
    // A first phrase has no entry: left as written, and the reader asks for the day.
    expect(worked(later, { referenceDate: TODAY })).toEqual(later);
    // A last day said of the entry counts from it too.
    expect(
      worked(
        { endDate: 'draft+3d', title: 'Fair' },
        { draftDate: '2026-12-01', referenceDate: TODAY },
      ),
    ).toEqual({ endDate: '2026-12-04', title: 'Fair' });
  });

  it('leaves a whole date, a day it cannot read and an answer that is no draft alone', () => {
    const whole = { date: '2026-11-20', repeat: { freq: 'weekly' }, title: 'Standup' };
    expect(worked(whole, { referenceDate: TODAY })).toEqual(whole);
    expect(worked({ date: 'soon', title: 'Call' }, { referenceDate: TODAY })).toEqual({
      date: 'soon',
      title: 'Call',
    });
    expect(worked('no', { referenceDate: TODAY })).toBe('no');
  });
});

describe('workedTimes', () => {
  const draft = { date: TODAY, endTime: '18:00', isAllDay: false, startTime: '17:00' };

  it('moves a start or an end written as a shift from the draft’s, and keeps how long it runs', () => {
    expect(workedTimes({ endTime: '+30m', startTime: '+30m' }, { draft })).toEqual({
      endTime: '18:30',
      lengthMinutes: 60,
      startTime: '17:30',
    });
    expect(workedTimes({ endTime: '-1h', startTime: '-1h' }, { draft })).toEqual({
      endTime: '17:00',
      lengthMinutes: 60,
      startTime: '16:00',
    });
    expect(workedTimes({ endTime: '+1h30m', startTime: '17:00' }, { draft })).toEqual({
      endTime: '19:30',
      lengthMinutes: 150,
      startTime: '17:00',
    });
    // An end shifted to before the start is no length: left to the clock times.
    expect(workedTimes({ endTime: '-2h', startTime: '17:00' }, { draft })).toEqual({
      endTime: '16:00',
      startTime: '17:00',
    });
  });

  it('counts a draft’s days when its end is shifted', () => {
    const night = { ...draft, endDate: '2026-11-13', endTime: '08:00', startTime: '09:00' };
    expect(workedTimes({ endTime: '+1h', startTime: '09:00' }, { draft: night })).toEqual({
      endTime: '09:00',
      lengthMinutes: 24 * 60,
      startTime: '09:00',
    });
    // A start or a day of the answer's own: the clock times as written.
    expect(workedTimes({ endTime: '+1h', startTime: '10:00' }, { draft: night })).toEqual({
      endTime: '09:00',
      startTime: '10:00',
    });
    expect(
      workedTimes({ date: '2026-11-20', endTime: '+1h', startTime: '09:00' }, { draft: night }),
    ).toEqual({ date: '2026-11-20', endTime: '09:00', startTime: '09:00' });
  });

  it('reads minutes written as "min" too', () => {
    expect(workedTimes({ endTime: '+30min', startTime: '+30min' }, { draft })).toEqual({
      endTime: '18:30',
      lengthMinutes: 60,
      startTime: '17:30',
    });
  });

  it('ends a length after the start: the draft’s, one written or one moved', () => {
    expect(workedTimes({ endTime: '45m', startTime: '17:00' }, { draft })).toEqual({
      endTime: '17:45',
      lengthMinutes: 45,
      startTime: '17:00',
    });
    expect(workedTimes({ endTime: '2h', startTime: '09:30' }, {})).toEqual({
      endTime: '11:30',
      lengthMinutes: 120,
      startTime: '09:30',
    });
    expect(workedTimes({ endTime: '90m', startTime: '+1h' }, { draft })).toEqual({
      endTime: '19:30',
      lengthMinutes: 90,
      startTime: '18:00',
    });
  });

  it('moves the day with a start moved past midnight', () => {
    const late = { date: TODAY, endTime: '23:59', isAllDay: false, startTime: '23:30' };
    expect(workedTimes({ endTime: '+1h', startTime: '+1h' }, { draft: late })).toEqual({
      date: '2026-11-13',
      endTime: '00:59',
      lengthMinutes: 29,
      startTime: '00:30',
    });
    // A day as a shift is no time this reads: turned down.
    expect(workedTimes({ date: '2026-11-20', startTime: '-1d' }, { draft: late })).toBeUndefined();
    const early = { ...late, endTime: '01:00', startTime: '00:30' };
    expect(workedTimes({ startTime: '-1h' }, { draft: early })).toEqual({
      date: '2026-11-11',
      startTime: '23:30',
    });
  });

  it('turns down an amount it cannot work out', () => {
    // A shift without a timed draft, a length without a start, a start as a length, a day or more.
    expect(workedTimes({ startTime: '+30m' }, {})).toBeUndefined();
    expect(
      workedTimes({ startTime: '+30m' }, { draft: { ...draft, isAllDay: true } }),
    ).toBeUndefined();
    expect(workedTimes({ endTime: '45m' }, { draft })).toBeUndefined();
    expect(workedTimes({ startTime: '30m' }, { draft })).toBeUndefined();
    expect(workedTimes({ endTime: '+24h', startTime: '17:00' }, { draft })).toBeUndefined();
    expect(workedTimes({ endTime: '0m', startTime: '17:00' }, { draft })).toBeUndefined();
    // A shift that reads as none is no time: turned down, not all day.
    expect(workedTimes({ endTime: '+1.5h', startTime: '+1.5h' }, { draft })).toBeUndefined();
    expect(workedTimes({ startTime: '+1h 30m' }, { draft })).toBeUndefined();
  });

  it('leaves clock times, other words and an answer that is no draft alone', () => {
    expect(workedTimes({ endTime: '18:00', startTime: '17:00' }, { draft })).toEqual({
      endTime: '18:00',
      startTime: '17:00',
    });
    expect(workedTimes({ startTime: 'noon' }, { draft })).toEqual({ startTime: 'noon' });
    expect(workedTimes(['+30m'], { draft })).toEqual(['+30m']);
  });
});

describe('writtenAmount', () => {
  it('writes whole hours in hours and anything else in minutes, a shift with its sign', () => {
    expect(writtenAmount(60, { shift: true })).toBe('+1h');
    expect(writtenAmount(-120, { shift: true })).toBe('-2h');
    expect(writtenAmount(30, { shift: true })).toBe('+30m');
    expect(writtenAmount(90, { shift: false })).toBe('90m');
    expect(writtenAmount(45, { shift: false })).toBe('45m');
  });
});
