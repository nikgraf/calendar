import { describe, expect, it } from 'vite-plus/test';
import { worked, workedTimes } from '@calendar/ai';
import { asSaid, buildSaidPrompt, type Said, saidOf } from './asSaid.ts';

const other: Said = { day: { how: 'other' }, except: [] };

describe('saidOf', () => {
  it('reads a weekday by its name, and one without its code as said another way', () => {
    expect(saidOf({ except: [], how: 'weekday', weekday: 'TH' })?.day).toEqual({
      how: 'weekday',
      weekday: 'TH',
    });
    expect(saidOf({ except: [], how: 'weekday', weekday: 'Thursday' })?.day).toEqual({
      how: 'other',
    });
  });

  it('holds a second answer to what it may say', () => {
    // No time said: neither a start nor an end.
    expect(saidOf({ dayOfMonth: 14, except: [], how: 'number' })).toMatchObject({
      end: { how: 'other' },
      start: { how: 'other' },
    });
    expect(saidOf({ dayOfMonth: 14, except: [], how: 'number' })).toMatchObject({
      day: { dayOfMonth: 14, how: 'number' },
      except: [],
    });
    expect(saidOf({ dayOfMonth: 14, except: ['SU', 'XX'], how: 'number', month: 3 })).toMatchObject(
      {
        day: { dayOfMonth: 14, how: 'number', month: 3 },
        except: ['SU'],
      },
    );
    expect(saidOf({ amount: 2, except: [], how: 'offset', unit: 'week' })).toMatchObject({
      day: { amount: 2, how: 'offset', unit: 'w' },
      except: [],
    });
    // Counted from the entry: an earlier one below zero.
    expect(saidOf({ amount: 2, except: [], how: 'later', unit: 'week' })?.day).toEqual({
      amount: 2,
      how: 'stretch',
      unit: 'w',
    });
    expect(saidOf({ amount: 3, except: [], how: 'earlier', unit: 'day' })?.day).toEqual({
      amount: -3,
      how: 'stretch',
      unit: 'd',
    });
    // No stretch of nothing.
    expect(saidOf({ amount: 0, except: [], how: 'later', unit: 'week' })?.day).toEqual({
      how: 'other',
    });
  });

  it('reads an answer that lacks its numbers as no day said', () => {
    expect(saidOf({ except: [], how: 'number' })?.day).toEqual({ how: 'other' });
    expect(saidOf({ dayOfMonth: 40, except: [], how: 'number' })?.day).toEqual({ how: 'other' });
    expect(saidOf({ amount: 2, except: [], how: 'offset' })?.day).toEqual({ how: 'other' });
    expect(saidOf({ except: [], how: 'weekday' })?.day).toEqual({ how: 'other' });
    expect(saidOf('number')).toBeUndefined();
  });

  it('drops a year said without its month', () => {
    expect(saidOf({ dayOfMonth: 3, except: [], how: 'number', year: 2027 })?.day).toEqual({
      dayOfMonth: 3,
      how: 'number',
    });
  });
});

describe('asSaid', () => {
  // 2026-11-12 is a Thursday.
  const thursday = '2026-11-12';
  const named: Said = { day: { how: 'weekday', weekday: 'TH' }, except: [] };

  it('writes a weekday said on that weekday as its code where the code comes to the teacher’s day', () => {
    // Its start still to come: today.
    const early = asSaid({ date: thursday, startTime: '10:30', title: 'Team meeting' }, named, {
      clock: '09:00',
      referenceDate: thursday,
    });
    expect(early.answer['date']).toBe('TH');
    expect(early.forms).toEqual(['weekday']);
    // Passed: a week later.
    const late = asSaid({ date: '2026-11-19', startTime: '10:30', title: 'Team meeting' }, named, {
      clock: '15:00',
      referenceDate: thursday,
    });
    expect(late.answer['date']).toBe('TH');
    expect(worked(late.answer, { clock: '15:00', referenceDate: thursday })).toMatchObject({
      date: '2026-11-19',
    });
    // A teacher's day the code would not come to stays whole.
    expect(
      asSaid({ date: thursday, startTime: '10:30', title: 'Team meeting' }, named, {
        clock: '15:00',
        referenceDate: thursday,
      }).answer['date'],
    ).toBe(thursday);
  });

  it('counts the last day of a span from a first day written as its code', () => {
    // "Conference Thursday 9am to Saturday", said on a Thursday: this Saturday before 9, next one after.
    const toSaturday: Said = { ...named, last: { how: 'other' } };
    const span = (clock: string, date: string, endDate: string) =>
      asSaid({ date, endDate, startTime: '09:00', title: 'Conference' }, toSaturday, {
        clock,
        referenceDate: thursday,
      });
    const early = span('08:00', thursday, '2026-11-14');
    const late = span('14:00', '2026-11-19', '2026-11-21');
    // One label for one prompt, whatever the clock; the code works each out to the teacher's days.
    expect(early).toEqual(late);
    expect(early).toMatchObject({
      answer: { date: 'TH', endDate: '+2d' },
      forms: ['weekday', 'lastLength'],
    });
    expect(worked(early.answer, { clock: '08:00', referenceDate: thursday })).toMatchObject({
      date: thursday,
      endDate: '2026-11-14',
    });
    expect(worked(late.answer, { clock: '14:00', referenceDate: thursday })).toMatchObject({
      date: '2026-11-19',
      endDate: '2026-11-21',
    });
    // A last day said by its date stays where it is, whatever the clock moves: it stays whole.
    const toThe30th: Said = {
      ...named,
      last: { dayOfMonth: 30, how: 'number', month: 11, year: 2026 },
    };
    expect(
      asSaid(
        { date: thursday, endDate: '2026-11-30', startTime: '09:00', title: 'Conference' },
        toThe30th,
        { clock: '08:00', referenceDate: thursday },
      ).answer,
    ).toMatchObject({ date: 'TH', endDate: '2026-11-30' });
    // Nor is one said another way past the week (a holiday, a season) a count.
    expect(span('08:00', thursday, '2026-11-30').answer['endDate']).toBe('2026-11-30');
  });

  it('leaves a weekday that is not today’s whole: the prompt lists its day', () => {
    const { answer, forms } = asSaid(
      { date: '2026-11-13', title: 'Gym' },
      { day: { how: 'weekday', weekday: 'FR' }, except: [] },
      { clock: '09:00', referenceDate: thursday },
    );
    expect(answer['date']).toBe('2026-11-13');
    expect(forms).toEqual([]);
  });

  it('writes a day of the month as said, whichever month the teacher took', () => {
    const answer = { date: '2026-11-14', kind: 'event', title: 'Dentist' };
    const { answer: written, forms } = asSaid(
      answer,
      { day: { dayOfMonth: 14, how: 'number' }, except: [] },
      { referenceDate: '2026-10-17' },
    );
    expect(written).toEqual({ date: '14', kind: 'event', title: 'Dentist' });
    expect(forms).toEqual(['day']);
    // The code's month is the next 14th, not the teacher's.
    expect(worked(written, { referenceDate: '2026-10-17' })).toMatchObject({ date: '2026-11-14' });
  });

  it('writes a month and day as said, and the code puts a date the teacher left behind ahead', () => {
    const { answer: written, forms } = asSaid(
      { date: '2026-06-22', kind: 'event', title: 'Sommerfest Kindergarten' },
      { day: { dayOfMonth: 22, how: 'number', month: 6 }, except: [] },
      { referenceDate: '2026-10-28' },
    );
    expect(written['date']).toBe('06-22');
    expect(forms).toEqual(['monthDay']);
    expect(worked(written, { referenceDate: '2026-10-28' })).toMatchObject({ date: '2027-06-22' });
  });

  it('keeps the teacher’s date where the day said is not the day it is on', () => {
    // "remind me two days before the flight on March 22": the teacher's day is the 20th.
    const answer = { date: '2028-03-20', kind: 'task', title: 'print the boarding pass' };
    expect(
      asSaid(
        answer,
        { day: { dayOfMonth: 22, how: 'number', month: 3 }, except: [] },
        { referenceDate: '2027-08-21' },
      ),
    ).toEqual({ answer, forms: [] });
    expect(
      asSaid(
        { ...answer, date: '2028-04-22' },
        { day: { dayOfMonth: 22, how: 'number', month: 3 }, except: [] },
        { referenceDate: '2027-08-21' },
      ).forms,
    ).toEqual([]);
  });

  it('keeps a date said with its year, a date that is none, and an answer nothing was said about', () => {
    const answer = { date: '2027-11-03', kind: 'event', title: 'Party' };
    const context = { referenceDate: '2026-02-24' };
    expect(
      asSaid(
        answer,
        { day: { dayOfMonth: 3, how: 'number', month: 11, year: 2027 }, except: [] },
        context,
      ),
    ).toEqual({ answer, forms: [] });
    expect(asSaid(answer, other, context)).toEqual({ answer, forms: [] });
    expect(asSaid(answer, undefined, context)).toEqual({ answer, forms: [] });
    const dateless = { kind: 'task', title: 'Pay the bill' };
    expect(
      asSaid(dateless, { day: { dayOfMonth: 3, how: 'number' }, except: [] }, context),
    ).toEqual({ answer: dateless, forms: [] });
  });

  it('writes an amount from today where the sum is the teacher’s date, and not otherwise', () => {
    const context = { referenceDate: '2026-06-20' };
    const halfYear: Said = { day: { amount: 6, how: 'offset', unit: 'm' }, except: [] };
    expect(asSaid({ date: '2026-12-20', title: 'Zahnarzt' }, halfYear, context)).toEqual({
      answer: { date: '+6m', title: 'Zahnarzt' },
      forms: ['offset'],
    });
    expect(asSaid({ date: '2026-12-21', title: 'Zahnarzt' }, halfYear, context).forms).toEqual([]);
  });

  it('writes a later turn’s new day as said', () => {
    const { answer: written } = asSaid(
      { date: '2027-03-15', kind: 'event', title: 'Wedding' },
      { day: { dayOfMonth: 15, how: 'number' }, except: [] },
      { draftDate: '2027-03-14', referenceDate: '2026-10-31' },
    );
    expect(written['date']).toBe('15');
    expect(worked(written, { draftDate: '2027-03-14', referenceDate: '2026-10-31' })).toMatchObject(
      { date: '2027-03-15' },
    );
  });

  it('writes a stretch said of the entry from the draft’s day, or the day a copy was made from', () => {
    const later: Said = { day: { amount: 2, how: 'stretch', unit: 'w' }, except: [] };
    // "Push it back two weeks", said to a draft on the 20th: outside the days the prompt shows.
    const context = { draftDate: '2026-11-20', referenceDate: '2026-11-12' };
    expect(asSaid({ date: '2026-12-04', title: 'Haircut' }, later, context)).toEqual({
      answer: { date: 'draft+2w', title: 'Haircut' },
      forms: ['stretch'],
    });
    // "Two weeks after that", said to a copy waiting on today: from the entry it copies.
    const copy = { draftDate: '2026-11-12', entryDate: '2026-11-03', referenceDate: '2026-11-12' };
    const { answer: written } = asSaid({ date: '2026-11-17', title: 'Haircut' }, later, copy);
    expect(written['date']).toBe('draft+2w');
    expect(worked(written, copy)).toMatchObject({ date: '2026-11-17' });
    // Earlier, by days.
    const earlier: Said = { day: { amount: -3, how: 'stretch', unit: 'd' }, except: [] };
    expect(asSaid({ date: '2026-11-17', title: 'Haircut' }, earlier, context).answer).toEqual({
      date: 'draft-3d',
      title: 'Haircut',
    });
    // A sum that is not the teacher's date: the date stays whole.
    expect(asSaid({ date: '2026-12-05', title: 'Haircut' }, later, context).forms).toEqual([]);
    // No entry to count from (a first phrase): never written so.
    expect(
      asSaid({ date: '2026-11-26', title: 'Haircut' }, later, { referenceDate: '2026-11-12' })
        .forms,
    ).toEqual([]);
  });

  it('puts ruled-out weekdays beside the rule they are taken from', () => {
    const context = { referenceDate: '2026-11-12' };
    const weekdays = asSaid(
      {
        date: '2026-11-12',
        repeat: { byDay: ['MO', 'TU', 'WE', 'TH'], freq: 'weekly', untilDate: '2027-06-30' },
        title: 'Standup',
      },
      { day: { how: 'other' }, except: ['FR'] },
      context,
    );
    expect(weekdays.answer['repeat']).toEqual({
      byDay: ['MO', 'TU', 'WE', 'TH', 'FR'],
      except: ['FR'],
      freq: 'weekly',
      untilDate: '2027-06-30',
    });
    expect(weekdays.forms).toEqual(['except']);
    const everyDay = asSaid(
      {
        date: '2026-11-12',
        repeat: { byDay: ['MO', 'TU', 'WE', 'TH', 'FR', 'SA'], freq: 'weekly' },
        title: 'Yoga',
      },
      { day: { how: 'other' }, except: ['SU'] },
      context,
    );
    expect(everyDay.answer['repeat']).toEqual({ except: ['SU'], freq: 'daily' });
    // A teacher that missed the exception is put right by what was said.
    const missed = asSaid(
      { date: '2026-11-12', repeat: { freq: 'daily' }, title: 'Yoga' },
      { day: { how: 'other' }, except: ['SU'] },
      context,
    );
    expect(worked(missed.answer, context)).toMatchObject({
      repeat: { byDay: ['MO', 'TU', 'WE', 'TH', 'FR', 'SA'], freq: 'weekly' },
    });
    for (const { answer } of [weekdays, everyDay]) {
      expect(worked(answer, context)).toMatchObject({
        repeat: { freq: 'weekly' },
      });
    }
  });

  it('leaves a rule without weekdays of its own, and an answer without a repeat, alone', () => {
    const context = { referenceDate: '2026-11-12' };
    const exceptFriday: Said = { day: { how: 'other' }, except: ['FR'] };
    const monthly = {
      date: '2026-11-12',
      repeat: { byDay: ['2TU'], freq: 'monthly' },
      title: 'Club',
    };
    expect(asSaid(monthly, exceptFriday, context)).toEqual({ answer: monthly, forms: [] });
    const weekly = { date: '2026-11-12', repeat: { freq: 'weekly' }, title: 'Club' };
    expect(asSaid(weekly, exceptFriday, context)).toEqual({ answer: weekly, forms: [] });
    const once = { date: '2026-11-12', title: 'Club' };
    expect(asSaid(once, exceptFriday, context)).toEqual({ answer: once, forms: [] });
  });
});

const said = (over: Partial<Said>): Said => ({ ...other, ...over });

describe('asSaid, no day and times', () => {
  it('reads the second answer’s times: an amount later or earlier, a length, nothing else', () => {
    expect(
      saidOf({ end: 'other', except: [], how: 'none', start: 'later', startMinutes: 30 }),
    ).toEqual({
      day: { how: 'none' },
      end: { how: 'other' },
      except: [],
      noAlert: false,
      start: { how: 'shift', minutes: 30 },
    });
    expect(
      saidOf({ end: 'shorter', endMinutes: 15, except: [], how: 'other', start: 'clock' }),
    ).toMatchObject({ end: { how: 'shift', minutes: -15 }, start: { how: 'other' } });
    expect(
      saidOf({ end: 'length', endMinutes: 45, except: [], how: 'other', start: 'other' }),
    ).toMatchObject({ end: { how: 'length', minutes: 45 } });
    // An amount without its minutes, or a day or more, is no amount.
    expect(
      saidOf({ end: 'length', except: [], how: 'other', start: 'earlier', startMinutes: 1440 }),
    ).toMatchObject({ end: { how: 'other' }, start: { how: 'other' } });
  });

  it('leaves the day out where none was said and the teacher’s is the one the code takes', () => {
    const lunch = { date: '2026-11-13', kind: 'event', startTime: '13:00', title: 'Lunch' };
    const first = asSaid(lunch, said({ day: { how: 'none' } }), { referenceDate: '2026-11-13' });
    expect(first.answer).toEqual({ kind: 'event', startTime: '13:00', title: 'Lunch' });
    expect(first.forms).toEqual(['noDay']);
    // A teacher that put an unsaid day elsewhere keeps it: the code would not find it.
    const elsewhere = asSaid(lunch, said({ day: { how: 'none' } }), {
      referenceDate: '2026-11-12',
    });
    expect(elsewhere.answer).toEqual(lunch);
    // A later turn: the draft's day.
    const later = asSaid(lunch, said({ day: { how: 'none' } }), {
      draftDate: '2026-11-13',
      referenceDate: '2026-11-01',
    });
    expect(later.answer).not.toHaveProperty('date');
    // A day said is kept, even today.
    expect(asSaid(lunch, other, { referenceDate: '2026-11-13' }).answer).toEqual(lunch);
  });

  it('writes a shift of a later turn as said, the end with it where it moved as far', () => {
    const draftTimes = { endTime: '18:00', startTime: '17:00' };
    const moved = {
      date: '2026-11-13',
      endTime: '18:30',
      kind: 'event',
      startTime: '17:30',
      title: 'Call',
    };
    const { answer, forms } = asSaid(moved, said({ start: { how: 'shift', minutes: 30 } }), {
      draftDate: '2026-11-13',
      draftTimes,
      referenceDate: '2026-11-13',
    });
    expect(answer).toMatchObject({ endTime: '+30m', startTime: '+30m' });
    expect(forms).toEqual(['shift']);
    // The code moves the draft's times back to the teacher's.
    expect(
      workedTimes(answer, { draft: { date: '2026-11-13', isAllDay: false, ...draftTimes } }),
    ).toMatchObject({ endTime: '18:30', startTime: '17:30' });
    // An amount that is not the teacher's move stays a clock time.
    const wrong = asSaid(moved, said({ start: { how: 'shift', minutes: 60 } }), {
      draftTimes,
      referenceDate: '2026-11-13',
    });
    expect(wrong.answer).toEqual(moved);
  });

  it('writes a length after the start, and an end moved with the start kept', () => {
    const first = asSaid(
      { endTime: '17:45', kind: 'event', startTime: '17:00', title: 'Run' },
      said({ end: { how: 'length', minutes: 45 } }),
      { referenceDate: '2026-11-13' },
    );
    expect(first.answer).toMatchObject({ endTime: '45m', startTime: '17:00' });
    expect(first.forms).toEqual(['length']);
    const longer = asSaid(
      { endTime: '18:10', kind: 'event', startTime: '17:00', title: 'Run' },
      said({ end: { how: 'shift', minutes: 10 } }),
      { draftTimes: { endTime: '18:00', startTime: '17:00' }, referenceDate: '2026-11-13' },
    );
    expect(longer.answer).toMatchObject({ endTime: '+10m', startTime: '17:00' });
    // A length the teacher's times do not span stays a clock time.
    const off = asSaid(
      { endTime: '18:00', kind: 'event', startTime: '17:00', title: 'Run' },
      said({ end: { how: 'length', minutes: 45 } }),
      { referenceDate: '2026-11-13' },
    );
    expect(off.answer['endTime']).toBe('18:00');
  });
});

describe('asSaid, the last day of several', () => {
  // A Wednesday.
  const TODAY = '2026-10-28';

  it('reads how the last day was said, and nothing from an answer to the older question', () => {
    expect(saidOf({ except: [], how: 'other', last: 'number', lastDayOfMonth: 9 })?.last).toEqual({
      dayOfMonth: 9,
      how: 'number',
    });
    expect(
      saidOf({ except: [], how: 'other', last: 'number', lastDayOfMonth: 3, lastMonth: 1 })?.last,
    ).toEqual({ dayOfMonth: 3, how: 'number', month: 1 });
    expect(saidOf({ except: [], how: 'other', last: 'length' })?.last).toEqual({ how: 'length' });
    // A number that is none reads as said another way.
    expect(saidOf({ except: [], how: 'other', last: 'number' })?.last).toEqual({ how: 'other' });
    expect(saidOf({ except: [], how: 'other' })?.last).toBeUndefined();
  });

  it('writes a last day by its number, counted on from the first day', () => {
    // "trade fair from the 30th to the 2nd"
    const { answer, forms } = asSaid(
      { date: '2026-10-30', endDate: '2026-11-02', kind: 'event', title: 'Trade fair' },
      {
        day: { dayOfMonth: 30, how: 'number' },
        except: [],
        last: { dayOfMonth: 2, how: 'number' },
      },
      { referenceDate: TODAY },
    );
    expect(answer).toEqual({ date: '30', endDate: '02', kind: 'event', title: 'Trade fair' });
    expect(forms).toEqual(['day', 'lastDay']);
    expect(worked(answer, { referenceDate: TODAY })).toMatchObject({
      date: '2026-10-30',
      endDate: '2026-11-02',
    });
  });

  it('writes a last day with its month, and follows a first day the code puts ahead', () => {
    // "skiing from December 20 to January 3"
    const skiing = asSaid(
      { date: '2026-12-20', endDate: '2027-01-03', kind: 'event', title: 'Skiing' },
      {
        day: { dayOfMonth: 20, how: 'number', month: 12 },
        except: [],
        last: { dayOfMonth: 3, how: 'number', month: 1 },
      },
      { referenceDate: TODAY },
    );
    expect(skiing.answer).toMatchObject({ date: '12-20', endDate: '01-03' });
    expect(skiing.forms).toEqual(['monthDay', 'lastMonthDay']);
    // The teacher left both days behind in June: the code's year holds for both.
    const camp = asSaid(
      { date: '2026-06-22', endDate: '2026-06-25', kind: 'event', title: 'Camp' },
      {
        day: { dayOfMonth: 22, how: 'number', month: 6 },
        except: [],
        last: { dayOfMonth: 25, how: 'number', month: 6 },
      },
      { referenceDate: TODAY },
    );
    expect(worked(camp.answer, { referenceDate: TODAY })).toMatchObject({
      date: '2027-06-22',
      endDate: '2027-06-25',
    });
    // Counted from the code's first day, not the teacher's: left behind in 2027, "02-27" to
    // "03-01" is two days; put ahead into 2028 it would be three, so both days stay whole.
    const fair = { date: '2027-02-27', endDate: '2027-03-01', kind: 'event', title: 'Fair' };
    const leap = asSaid(
      fair,
      {
        day: { dayOfMonth: 27, how: 'number', month: 2 },
        except: [],
        last: { dayOfMonth: 1, how: 'number', month: 3 },
      },
      { referenceDate: '2027-10-01' },
    );
    expect(leap.answer).toEqual(fair);
    expect(leap.forms).toEqual([]);
  });

  it('writes a last day said as a length as the teacher’s count of days after the first', () => {
    // "offsite from March 14 for three days": the first day and two more.
    const { answer, forms } = asSaid(
      { date: '2027-03-14', endDate: '2027-03-16', kind: 'event', title: 'Offsite' },
      {
        day: { dayOfMonth: 14, how: 'number', month: 3 },
        except: [],
        last: { how: 'length' },
      },
      { referenceDate: TODAY },
    );
    expect(answer).toMatchObject({ date: '03-14', endDate: '+2d' });
    expect(forms).toEqual(['monthDay', 'lastLength']);
    expect(worked(answer, { referenceDate: TODAY })).toMatchObject({
      date: '2027-03-14',
      endDate: '2027-03-16',
    });
  });

  it('counts a later turn’s last day from the draft’s first day', () => {
    // A draft from 1 December; "until the 5th", which names no first day.
    const until = asSaid(
      { date: '2026-12-01', endDate: '2026-12-05', kind: 'event', title: 'Fair' },
      { day: { how: 'none' }, except: [], last: { dayOfMonth: 5, how: 'number' } },
      { draftDate: '2026-12-01', referenceDate: TODAY },
    );
    expect(until.answer).toEqual({ endDate: '05', kind: 'event', title: 'Fair' });
    expect(until.forms).toEqual(['noDay', 'lastDay']);
    expect(worked(until.answer, { draftDate: '2026-12-01', referenceDate: TODAY })).toMatchObject({
      endDate: '2026-12-05',
    });
  });

  it('keeps the first day whole beside a last day left whole, where the code would start elsewhere', () => {
    // "camp from June 22 until the Friday after": the teacher left both days behind in June.
    const behind = { date: '2026-06-22', endDate: '2026-06-26', kind: 'event', title: 'Camp' };
    const june = { dayOfMonth: 22, how: 'number', month: 6 } as const;
    expect(
      asSaid(behind, { day: june, except: [], last: { how: 'other' } }, { referenceDate: TODAY }),
    ).toEqual({ answer: behind, forms: [] });
    // Where the code starts on the teacher's day, the first day is as said and the last whole.
    const ahead = { ...behind, date: '2027-06-22', endDate: '2027-06-25' };
    expect(
      asSaid(ahead, { day: june, except: [], last: { how: 'other' } }, { referenceDate: TODAY }),
    ).toEqual({ answer: { ...ahead, date: '06-22' }, forms: ['monthDay'] });
  });

  it('keeps the teacher’s last day where the code would come to another', () => {
    const fair = { date: '2026-12-01', endDate: '2026-12-05', kind: 'event', title: 'Fair' };
    // The number said is not the teacher's last day.
    expect(
      asSaid(
        fair,
        { day: { how: 'other' }, except: [], last: { dayOfMonth: 6, how: 'number' } },
        { referenceDate: TODAY },
      ),
    ).toEqual({ answer: fair, forms: [] });
    // Said with its year, another way, or not asked: a whole date.
    for (const last of [
      { dayOfMonth: 5, how: 'number', month: 12, year: 2026 },
      { how: 'other' },
      { how: 'none' },
      undefined,
    ] as const) {
      expect(
        asSaid(fair, { day: { how: 'other' }, except: [], last }, { referenceDate: TODAY }).answer,
      ).toEqual(fair);
    }
    // One day: nothing to write.
    const day = { date: '2026-12-01', kind: 'event', title: 'Fair' };
    expect(
      asSaid(
        day,
        { day: { how: 'other' }, except: [], last: { how: 'length' } },
        { referenceDate: TODAY },
      ).answer,
    ).toEqual(day);
  });
});

describe('asSaid, notifications', () => {
  const lunch = { kind: 'event', startTime: '13:00', title: 'Lunch' };

  it('writes an empty list where the words ask for no notification, and only there', () => {
    const none = asSaid(lunch, said({ noAlert: true }), { referenceDate: '2026-11-13' });
    expect(none.answer).toEqual({ ...lunch, reminders: [] });
    expect(none.forms).toEqual(['noAlert']);
    // A teacher's empty list for words that say nothing about notifications goes.
    expect(
      asSaid({ ...lunch, reminders: [] }, other, { referenceDate: '2026-11-13' }).answer,
    ).toEqual(lunch);
    expect(
      asSaid({ ...lunch, reminders: [] }, undefined, { referenceDate: '2026-11-13' }).answer,
    ).toEqual(lunch);
    // A list the teacher filled stays, whatever the second answer says.
    expect(
      asSaid({ ...lunch, reminders: [30] }, said({ noAlert: true }), {
        referenceDate: '2026-11-13',
      }).answer,
    ).toEqual({ ...lunch, reminders: [30] });
  });
});

describe('buildSaidPrompt', () => {
  it('asks about a first phrase, and about what is said now beside what was said before', () => {
    const first = buildSaidPrompt({ earlier: [], text: 'haircut on the 23rd', toDraft: false });
    expect(first.endsWith('Phrase: haircut on the 23rd')).toBe(true);
    expect(first).not.toContain('Said before');
    // A first phrase has no entry a stretch could be counted from.
    expect(first).not.toContain('counted from the day the entry is on');
    const later = buildSaidPrompt({
      earlier: ['haircut on the 23rd'],
      text: 'make it the 24th',
      toDraft: true,
    });
    expect(later).toContain('Said before: ["haircut on the 23rd"]');
    expect(later).toContain('counted from the day the entry is on');
    expect(later.endsWith('Now: make it the 24th')).toBe(true);
  });

  it('asks about words said to an entry made before the thread as about a later turn', () => {
    const saved = buildSaidPrompt({ earlier: [], text: 'two weeks after that', toDraft: true });
    expect(saved).toContain('counted from the day the entry is on');
    expect(saved).toContain('Said before: []');
    expect(saved.endsWith('Now: two weeks after that')).toBe(true);
  });
});
