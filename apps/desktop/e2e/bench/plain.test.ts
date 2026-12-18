import {
  buildGeneralChangePrompt,
  buildGeneralPhrasePrompt,
  GENERAL_PHRASE_SCHEMA,
  generalPhraseSchema,
} from '@calendar/ai';
import { describe, expect, it } from 'vite-plus/test';
import type { BenchDraft } from './check.ts';
import { plainResult, plainState } from './plain.ts';

// A Tuesday; the tests only ever compare against it.
const TODAY = '2026-11-10';

const first = (answer: unknown) => plainResult(answer, { draft: undefined, referenceDate: TODAY });

const draftOf = (
  prefill: Partial<Extract<BenchDraft['item'], { kind: 'event' }>['prefill']>,
  rest: Partial<BenchDraft> = {},
): BenchDraft => ({
  choices: [],
  guests: [],
  item: {
    kind: 'event',
    prefill: {
      date: TODAY,
      endTime: '20:00',
      isAllDay: false,
      startTime: '19:00',
      title: 'Dinner',
      ...prefill,
    },
  },
  ...rest,
});

describe('plainResult, a first phrase', () => {
  it('fills what a form would: today, all day without a start, an hour without an end', () => {
    expect(first({ kind: 'event', nothingToSchedule: false, title: 'Offsite' })).toEqual({
      kind: 'parsed',
      prefill: {
        date: TODAY,
        endTime: '01:00',
        isAllDay: true,
        startTime: '00:00',
        title: 'Offsite',
      },
    });
    expect(
      first({
        date: '2026-11-13',
        kind: 'event',
        location: ' Blue Door ',
        nothingToSchedule: false,
        startTime: '9:30',
        timeAssumed: true,
        title: 'Breakfast',
      }),
    ).toEqual({
      kind: 'parsed',
      prefill: {
        assumedTime: true,
        date: '2026-11-13',
        endTime: '10:30',
        isAllDay: false,
        location: 'Blue Door',
        startTime: '09:30',
        title: 'Breakfast',
      },
    });
  });

  it('keeps a stated end, and drops one that is not after the start or not a time', () => {
    const answer = { kind: 'event', nothingToSchedule: false, startTime: '14:00', title: 'Review' };
    expect(first({ ...answer, endTime: '15:30' })).toMatchObject({ prefill: { endTime: '15:30' } });
    expect(first({ ...answer, endTime: '13:00' })).toMatchObject({ prefill: { endTime: '15:00' } });
    expect(first({ ...answer, endTime: '25:00' })).toMatchObject({ prefill: { endTime: '15:00' } });
  });

  it('runs over several days where the answer writes its last day', () => {
    const answer = { kind: 'event', nothingToSchedule: false, title: 'Holiday' };
    // All day, from today through the last day.
    expect(first({ ...answer, endDate: '2026-11-13' })).toMatchObject({
      prefill: { date: TODAY, endDate: '2026-11-13', isAllDay: true, title: 'Holiday' },
    });
    // With times it ends at its end on that day, an hour after its start without one.
    expect(
      first({
        ...answer,
        date: '2026-11-13',
        endDate: '2026-11-15',
        endTime: '12:00',
        startTime: '15:00',
      }),
    ).toMatchObject({
      prefill: { date: '2026-11-13', endDate: '2026-11-15', endTime: '12:00', startTime: '15:00' },
    });
    expect(first({ ...answer, endDate: '2026-11-12', startTime: '09:00' })).toMatchObject({
      prefill: { endDate: '2026-11-12', endTime: '10:00' },
    });
    // A last day that is the first, before it, or no day at all is one day.
    for (const endDate of [TODAY, '2026-11-09', '2026-02-30', 'Friday', 5]) {
      expect(first({ ...answer, endDate })).not.toHaveProperty('prefill.endDate');
    }
    // A length said is kept over it; a to-do is due on one day.
    expect(
      first({ ...answer, endDate: '2026-11-13', lengthMinutes: 90, startTime: '09:00' }),
    ).toMatchObject({ prefill: { endTime: '10:30' } });
    expect(first({ ...answer, endDate: '2026-11-13', kind: 'task' })).toEqual({
      kind: 'task',
      prefill: { date: TODAY, title: 'Holiday' },
    });
  });

  it('takes a date that is none as today', () => {
    const answer = { kind: 'event', nothingToSchedule: false, title: 'Review' };
    expect(first({ ...answer, date: '2026-02-30' })).toMatchObject({ prefill: { date: TODAY } });
    expect(first({ ...answer, date: 'Friday' })).toMatchObject({ prefill: { date: TODAY } });
  });

  it('makes a to-do with its time and its note', () => {
    expect(
      first({
        kind: 'task',
        notes: 'the blue folder',
        nothingToSchedule: false,
        startTime: '17:00',
        title: 'Call the bank',
      }),
    ).toEqual({
      kind: 'task',
      notes: { kind: 'add', text: 'the blue folder' },
      prefill: { date: TODAY, time: '17:00', title: 'Call the bank' },
    });
  });

  it('refuses what was not understood, and an answer without a title', () => {
    expect(first({ kind: 'event', nothingToSchedule: true, title: 'x' }).kind).toBe('rejected');
    expect(first({ kind: 'event', nothingToSchedule: false, title: '  ' }).kind).toBe('rejected');
    expect(first('nonsense').kind).toBe('rejected');
  });

  it('reads a repeat: one weekday of a weekly rule is the date, several are listed', () => {
    const answer = { kind: 'event', nothingToSchedule: false, title: 'Standup' };
    expect(first({ ...answer, repeat: { byDay: ['TH'], freq: 'weekly' } })).toMatchObject({
      prefill: { date: '2026-11-12', recurrence: { freq: 'weekly' } },
    });
    expect(
      first({ ...answer, repeat: { byDay: ['mo', 'WE'], freq: 'weekly', interval: 2 } }),
    ).toMatchObject({
      prefill: {
        date: '2026-11-11',
        recurrence: {
          byDay: [{ weekday: 'MO' }, { weekday: 'WE' }],
          freq: 'weekly',
          interval: 2,
        },
      },
    });
    expect(
      first({ ...answer, repeat: { byDay: ['-1FR'], count: 5, freq: 'monthly', interval: 1 } }),
    ).toMatchObject({
      prefill: {
        recurrence: { byDay: [{ ordinal: -1, weekday: 'FR' }], count: 5, freq: 'monthly' },
      },
    });
    expect(first({ ...answer, repeat: { freq: 'sometimes' } })).not.toHaveProperty(
      'prefill.recurrence',
    );
  });

  it('keeps no rule that repeats once, and no days the editor would refuse', () => {
    const answer = { kind: 'event', nothingToSchedule: false, title: 'Book club' };
    expect(first({ ...answer, repeat: { count: 1, freq: 'weekly' } })).not.toHaveProperty(
      'prefill.recurrence',
    );
    // "Every month on Wednesday" names no week: the rule stays, on the day of the month.
    expect(first({ ...answer, repeat: { byDay: ['WE'], freq: 'monthly' } })).toMatchObject({
      prefill: { date: TODAY, recurrence: { freq: 'monthly' } },
    });
    expect(first({ ...answer, repeat: { byDay: ['WE'], freq: 'monthly' } })).not.toHaveProperty(
      'prefill.recurrence.byDay',
    );
    expect(
      first({ ...answer, repeat: { byDay: ['2TU', 'TH'], freq: 'weekly' } }),
    ).not.toHaveProperty('prefill.recurrence.byDay');
    expect(first({ ...answer, repeat: { byDay: ['MO'], freq: 'daily' } })).toMatchObject({
      prefill: { date: TODAY, recurrence: { freq: 'daily' } },
    });
    // An end that has passed is next year's, as the app reads a model's.
    expect(first({ ...answer, repeat: { freq: 'weekly', untilDate: '2026-01-01' } })).toMatchObject(
      { prefill: { recurrence: { freq: 'weekly', untilDate: '2027-01-01' } } },
    );
  });

  it('passes on who is invited, the notifications and the note', () => {
    expect(
      first({
        invite: ['Ben', ' '],
        kind: 'event',
        notes: 'bring the contract',
        nothingToSchedule: false,
        reminders: [60, 10, -5, 2.5],
        title: 'Review',
        uninvite: [],
      }),
    ).toMatchObject({
      invite: ['Ben'],
      notes: { kind: 'add', text: 'bring the contract' },
      reminders: { add: [60, 10], clear: false, remove: [] },
    });
  });
});

describe('plainResult, a calendar or a list named', () => {
  const names = { calendars: ['Work', 'Family'], lists: ['Reminders', 'Shopping'] };

  it('takes the one the answer names among the names shown', () => {
    expect(
      plainResult(
        { calendar: 'Work', kind: 'event', title: 'Review' },
        { ...names, draft: undefined, referenceDate: TODAY },
      ),
    ).toMatchObject({ calendar: 'Work', kind: 'parsed' });
    expect(
      plainResult(
        { kind: 'task', list: 'shopping', title: 'Milk' },
        { ...names, draft: undefined, referenceDate: TODAY },
      ),
    ).toMatchObject({ kind: 'task', list: 'Shopping' });
    // Without names shown there is none to take.
    expect(first({ calendar: 'Work', kind: 'event', title: 'Review' })).not.toHaveProperty(
      'calendar',
    );
  });

  it('moves a draft by a later answer', () => {
    expect(
      plainResult(
        {
          calendar: 'Family',
          endTime: '20:00',
          kind: 'event',
          startTime: '19:00',
          title: 'Dinner',
        },
        { ...names, draft: draftOf({}), referenceDate: TODAY },
      ),
    ).toMatchObject({ calendar: 'Family', kind: 'parsed' });
  });
});

describe('plainResult, a change to the draft', () => {
  const draft = draftOf({ location: 'Blue Door' }, { notes: 'window table', reminders: [30] });
  const kept = {
    date: TODAY,
    endTime: '20:00',
    kind: 'event',
    location: 'Blue Door',
    notes: 'window table',
    nothingToSchedule: false,
    reminders: [30],
    startTime: '19:00',
    title: 'Dinner',
  };
  const change = (answer: unknown) => plainResult(answer, { draft, referenceDate: '2026-11-01' });

  it('changes nothing when the answer is the draft', () => {
    expect(change(kept)).toEqual({
      kind: 'parsed',
      prefill: {
        date: TODAY,
        endTime: '20:00',
        isAllDay: false,
        location: 'Blue Door',
        startTime: '19:00',
        title: 'Dinner',
      },
    });
  });

  it('keeps the day of the draft when the answer names none', () => {
    const { date: _date, ...rest } = kept;
    expect(change(rest)).toMatchObject({ prefill: { date: TODAY } });
  });

  it('removes what the answer leaves out', () => {
    const { location: _location, notes: _notes, reminders: _reminders, ...rest } = kept;
    const result = change(rest);
    expect(result).toMatchObject({
      notes: { kind: 'clear' },
      // An answer with none takes them all off, one the model was never shown too.
      reminders: { add: [], clear: true, remove: [] },
    });
    expect(result).not.toHaveProperty('prefill.location');
  });

  it('replaces the note, and adds the notifications the answer has anew', () => {
    expect(change({ ...kept, notes: 'by the door', reminders: [30, 60] })).toMatchObject({
      notes: { kind: 'replace', text: 'by the door' },
      reminders: { add: [60], clear: false, remove: [] },
    });
  });
});

describe('plainResult, a change to a draft of several days', () => {
  const week = draftOf({
    endDate: '2026-11-13',
    endTime: '01:00',
    isAllDay: true,
    startTime: '00:00',
    title: 'Holiday',
  });
  const shown = { date: TODAY, endDate: '2026-11-13', kind: 'event', title: 'Holiday' };
  const change = (answer: unknown, draft: BenchDraft = week) =>
    plainResult(
      { nothingToSchedule: false, ...(answer as object) },
      { draft, referenceDate: '2026-11-01' },
    );

  it('shows the model the last day, and none where a draft only runs past midnight', () => {
    expect(plainState(week)).toEqual(shown);
    // Friday 09:00 to Sunday 17:00 is several days; 23:00 to 01:00 is one night.
    const long = draftOf({ endDate: '2026-11-12', endTime: '17:00', startTime: '09:00' });
    expect(plainState(long)).toMatchObject({ endDate: '2026-11-12', endTime: '17:00' });
    const night = draftOf({ endDate: '2026-11-11', endTime: '01:00', startTime: '23:00' });
    expect(plainState(night)).not.toHaveProperty('endDate');
    expect(plainState(draftOf({}))).not.toHaveProperty('endDate');
  });

  it('keeps the days when the answer is the draft, and moves the last day it writes anew', () => {
    expect(change(shown)).toMatchObject({ prefill: { date: TODAY, endDate: '2026-11-13' } });
    expect(change({ ...shown, title: 'Vacation' })).toMatchObject({
      prefill: { endDate: '2026-11-13', title: 'Vacation' },
    });
    expect(change({ ...shown, endDate: '2026-11-15' })).toMatchObject({
      prefill: { date: TODAY, endDate: '2026-11-15', isAllDay: true },
    });
    // The first day moved past the last one written: the draft's length moves with it.
    expect(change({ ...shown, date: '2026-11-20' })).toMatchObject({
      prefill: { date: '2026-11-20', endDate: '2026-11-23' },
    });
  });

  it('takes a last day at its word beside a first day that moved, and across all day and timed', () => {
    // "Wednesday to Friday" and "Monday to Friday" to a draft that ends on Friday the 13th.
    expect(change({ ...shown, date: '2026-11-11' })).toMatchObject({
      prefill: { date: '2026-11-11', endDate: '2026-11-13' },
    });
    expect(change({ ...shown, date: '2026-11-09' })).toMatchObject({
      prefill: { date: '2026-11-09', endDate: '2026-11-13' },
    });
    // "It starts at 9": the days stay, written with the times.
    expect(change({ ...shown, startTime: '09:00' })).toMatchObject({
      prefill: { endDate: '2026-11-13', endTime: '10:00', isAllDay: false, startTime: '09:00' },
    });
    // Tuesday 09:00 to Thursday 17:00, "make it all day": through Thursday.
    const long = draftOf({ endDate: '2026-11-12', endTime: '17:00', startTime: '09:00' });
    expect(
      change({ date: TODAY, endDate: '2026-11-12', kind: 'event', title: 'Dinner' }, long),
    ).toMatchObject({ prefill: { date: TODAY, endDate: '2026-11-12', isAllDay: true } });
    // Its start an hour later, the end written as it was: the end stays where it was written.
    expect(
      change(
        {
          date: TODAY,
          endDate: '2026-11-12',
          endTime: '17:00',
          kind: 'event',
          startTime: '10:00',
          title: 'Dinner',
        },
        long,
      ),
    ).toMatchObject({ prefill: { endDate: '2026-11-12', endTime: '17:00', startTime: '10:00' } });
  });

  it('moves the last day with a first day its repeat moves', () => {
    // Tuesday to Friday, "every week on Thursdays": the rule starts it on Thursday, four days still.
    const weekly = change({ ...shown, repeat: { byDay: ['TH'], freq: 'weekly' } });
    expect(weekly).toMatchObject({
      prefill: { date: '2026-11-12', endDate: '2026-11-15', recurrence: { freq: 'weekly' } },
    });
    // A first phrase too: "Fair from Tuesday to Thursday, every first Friday of the month".
    expect(
      first({
        date: TODAY,
        endDate: '2026-11-12',
        kind: 'event',
        nothingToSchedule: false,
        repeat: { byDay: ['1FR'], freq: 'monthly' },
        title: 'Fair',
      }),
    ).toMatchObject({ prefill: { date: '2026-12-04', endDate: '2026-12-06' } });
  });

  it('is one day again where the answer writes the first day as the last', () => {
    const one = change({ ...shown, endDate: TODAY });
    expect(one).toMatchObject({ prefill: { date: TODAY, isAllDay: true } });
    expect(one).not.toHaveProperty('prefill.endDate');
    // "Just Friday": the draft's own last day, as its first and only one.
    const friday = change({ ...shown, date: '2026-11-13', endDate: '2026-11-13' });
    expect(friday).toMatchObject({ prefill: { date: '2026-11-13', isAllDay: true } });
    expect(friday).not.toHaveProperty('prefill.endDate');
    const long = draftOf({ endDate: '2026-11-12', endTime: '17:00', startTime: '09:00' });
    const timed = change(
      {
        date: TODAY,
        endDate: TODAY,
        endTime: '17:00',
        kind: 'event',
        startTime: '09:00',
        title: 'Dinner',
      },
      long,
    );
    expect(timed).toMatchObject({ prefill: { endTime: '17:00', startTime: '09:00' } });
    expect(timed).not.toHaveProperty('prefill.endDate');
    // A draft of one day has none to take: its night past midnight stays one.
    const night = draftOf({ endDate: '2026-11-11', endTime: '01:00', startTime: '23:00' });
    expect(
      change(
        {
          date: TODAY,
          endDate: TODAY,
          endTime: '01:00',
          kind: 'event',
          startTime: '23:00',
          title: 'Dinner',
        },
        night,
      ),
    ).toMatchObject({ prefill: { endDate: '2026-11-11', endTime: '01:00' } });
  });

  it('keeps the days under an answer that writes no last day: a model never shown one writes none', () => {
    const { endDate: _endDate, ...without } = shown;
    expect(change({ ...without, title: 'Vacation' })).toMatchObject({
      prefill: { date: TODAY, endDate: '2026-11-13', title: 'Vacation' },
    });
  });
});

describe('the general phrase prompts', () => {
  it('give the phrase, today and the conventions', () => {
    const prompt = buildGeneralPhrasePrompt({
      phrase: 'Dinner Friday',
      referenceDate: TODAY,
      timeZone: 'Europe/Vienna',
    });
    expect(prompt).toContain('Phrase: Dinner Friday');
    expect(prompt).toContain(`Tue ${TODAY} (today)`);
    expect(prompt).toContain('Fri 2026-11-13');
    // A notification asked for in German is no to-do cue.
    expect(prompt).toContain('"erinnere mich eine Stunde vorher" are 60');
    expect(prompt).not.toContain('"erinnere mich …"');
  });

  it('give a change the draft in the terms of the answer, and what was said before', () => {
    const state = plainState(
      draftOf(
        {
          isAllDay: true,
          recurrence: { byDay: [{ ordinal: 2, weekday: 'TU' }], freq: 'monthly' },
        },
        { guests: [{ email: 'ben@example.com' }], notes: 'window table', reminders: [30] },
      ),
    );
    expect(state).toEqual({
      date: TODAY,
      guests: ['ben@example.com'],
      kind: 'event',
      notes: 'window table',
      reminders: [30],
      repeat: { byDay: ['2TU'], freq: 'monthly' },
      title: 'Dinner',
    });
    const prompt = buildGeneralChangePrompt({
      earlier: ['Dinner tonight'],
      referenceDate: TODAY,
      state: state!,
      timeZone: 'Europe/Vienna',
      utterance: 'make it 8',
    });
    expect(prompt).toContain(`Draft: ${JSON.stringify(state)}`);
    expect(prompt).toContain('Said before: ["Dinner tonight"]');
    expect(prompt).toContain('Now: make it 8');
  });

  it('state the calendars and lists only where a turn has some to choose from', () => {
    const turn = { phrase: 'Dinner Friday', referenceDate: TODAY, timeZone: 'Europe/Vienna' };
    const plain = buildGeneralPhrasePrompt(turn);
    // No names, or no choice of them: the prompt the labels so far were made with, to the byte.
    expect(buildGeneralPhrasePrompt({ ...turn, calendars: [], lists: ['Reminders'] })).toBe(plain);
    expect(plain).not.toContain('- calendar:');
    expect(plain).not.toContain('- list:');
    const named = buildGeneralPhrasePrompt({
      ...turn,
      calendars: ['Work', 'Family'],
      lists: ['Reminders', 'Shopping'],
    });
    expect(named).toContain('- calendar: the user\'s calendars are ["Work","Family"].');
    expect(named).toContain('- list: the user\'s to-do lists are ["Reminders","Shopping"].');
    expect(named.split('\n').at(-1)).toBe('Phrase: Dinner Friday');
    // The rest is the plain prompt: the two lines sit right before the phrase.
    expect(named.split('\n').filter((line) => !/^- (?:calendar|list): /u.test(line))).toEqual(
      plain.split('\n'),
    );
    expect(buildGeneralPhrasePrompt({ ...turn, calendars: ['Work', 'Family'] })).not.toContain(
      '- list:',
    );
  });

  it('tell a change what names said now do, and only where there are names', () => {
    const state = plainState(draftOf({}))!;
    const turn = {
      earlier: ['Dinner tonight'],
      referenceDate: TODAY,
      state,
      timeZone: 'Europe/Vienna',
      utterance: 'put it in Family',
    };
    const plain = buildGeneralChangePrompt(turn);
    expect(plain).not.toContain('calendar and list');
    const named = buildGeneralChangePrompt({ ...turn, calendars: ['Work', 'Family'] });
    expect(named).toContain('- calendar: the user\'s calendars are ["Work","Family"].');
    expect(named).toContain('- calendar and list: only for words said now');
    expect(named.split('\n').filter((line) => !/^- calendar(?: and list)?: /u.test(line))).toEqual(
      plain.split('\n'),
    );
  });

  it('tell a change to a draft nothing was said of that it is an entry or a copy of one', () => {
    const state = plainState(draftOf({}))!;
    const turn = {
      referenceDate: TODAY,
      state,
      timeZone: 'Europe/Vienna',
      utterance: 'the same again next week',
    };
    const again = buildGeneralChangePrompt({ ...turn, earlier: [] });
    expect(again).toContain('- Nothing was said before: the draft is an entry');
    expect(again).toContain('Said before: []');
    // A thread's own later turn is asked as it always was.
    expect(buildGeneralChangePrompt({ ...turn, earlier: ['Dinner'] })).not.toContain(
      'Nothing was said before',
    );
    // A copy waiting on today names the entry's day, which a stretch counts from.
    expect(again).not.toContain('The draft is a copy of an entry on');
    const copy = buildGeneralChangePrompt({ ...turn, earlier: [], entryDate: '2026-11-03' });
    expect(copy).toContain(
      '- The draft is a copy of an entry on 2026-11-03, put on today until it is given a day of its own: a stretch said of the entry ("two weeks after that", "a month later") counts from 2026-11-03.',
    );
  });

  it('ask for a calendar or a list among the names shown, and for neither without them', () => {
    expect(generalPhraseSchema({})).toBe(GENERAL_PHRASE_SCHEMA);
    expect(generalPhraseSchema({ calendars: ['Work'], lists: [] })).toBe(GENERAL_PHRASE_SCHEMA);
    expect(
      generalPhraseSchema({ calendars: ['Work', 'Family'], lists: ['Reminders'] }),
    ).toMatchObject({
      properties: {
        calendar: { enum: ['Work', 'Family'], type: 'string' },
        title: { type: 'string' },
      },
      required: ['kind', 'nothingToSchedule', 'title'],
    });
    expect(generalPhraseSchema({ calendars: ['Work', 'Family'] })).not.toHaveProperty(
      'properties.list',
    );
    expect(generalPhraseSchema({ lists: ['Reminders', 'Shopping'] })).toMatchObject({
      properties: { list: { enum: ['Reminders', 'Shopping'], type: 'string' } },
    });
  });

  it('reads a to-do as the event it would be, and says it is one', () => {
    const state = plainState({
      choices: [],
      guests: [],
      item: { kind: 'task', prefill: { date: TODAY, time: '17:00', title: 'Call the bank' } },
    });
    expect(state).toEqual({
      date: TODAY,
      endTime: '18:00',
      kind: 'task',
      startTime: '17:00',
      title: 'Call the bank',
    });
  });
});
