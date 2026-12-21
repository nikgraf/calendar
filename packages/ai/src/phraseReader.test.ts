import { describe, expect, it } from 'vite-plus/test';
import type { LanguageModel, ModelStatus } from './model.ts';
import { tunedReader } from './phraseReader.ts';
import { answerResult, type TurnDraft } from './tunedResult.ts';

// A Thursday; every date below is worked out from it.
const TODAY = '2026-11-12';
const ZONE = 'Europe/Vienna';

const modelOf = (
  answer: unknown,
  status: ModelStatus = 'ready',
): { readonly model: LanguageModel; readonly prompts: Array<string> } => {
  const prompts: Array<string> = [];
  return {
    model: {
      generateJson: async ({ prompt }) => {
        prompts.push(prompt);
        return answer;
      },
      status: async () => status,
    },
    prompts,
  };
};

const dinner: TurnDraft = {
  guests: [],
  kind: 'event',
  notes: 'window table',
  prefill: {
    date: '2026-11-13',
    endTime: '20:00',
    isAllDay: false,
    startTime: '19:00',
    title: 'Dinner',
  },
  reminders: [30],
};

/** A first phrase's answer for a party on 13 November, with `answer`'s times. */
const partyOn13th = (answer: Readonly<Record<string, unknown>>) =>
  answerResult(
    { date: '2026-11-13', kind: 'event', title: 'Party', ...answer },
    { draft: undefined, referenceDate: TODAY },
  );

describe('tunedReader, a change, with calendars to choose from', () => {
  it('lists them, and moves the draft to the one the answer names', async () => {
    const { model, prompts } = modelOf({
      calendar: 'Work',
      endTime: '20:00',
      kind: 'event',
      notes: 'window table',
      reminders: [30],
      startTime: '19:00',
      title: 'Dinner',
    });
    const result = await tunedReader(model).change({
      calendars: ['Work', 'Family'],
      draft: dinner,
      referenceDate: TODAY,
      said: ['Dinner tomorrow at 7'],
      timeZone: ZONE,
      utterance: 'move it to the work calendar',
    });
    expect(prompts[0]).toContain('\nCalendars: ["Work","Family"]\nDraft: ');
    expect(result).toEqual({ calendar: 'Work', kind: 'parsed', prefill: dinner.prefill });
  });
});

describe('tunedReader, a first phrase', () => {
  it('asks nothing of a model that is not ready, and says so', async () => {
    const { model, prompts } = modelOf({}, 'not-ready');
    await expect(
      tunedReader(model).first({ phrase: 'Lunch at 1', referenceDate: TODAY, timeZone: ZONE }),
    ).rejects.toMatchObject({ _tag: 'ModelUnavailableError' });
    expect(prompts).toEqual([]);
  });

  it('puts an answer that writes no day on the day on show', async () => {
    const { model } = modelOf({ kind: 'event', startTime: '13:00', title: 'Lunch' });
    const result = await tunedReader(model).first({
      fallbackDate: '2026-11-20',
      phrase: 'Lunch at 1',
      referenceDate: TODAY,
      timeZone: ZONE,
    });
    expect(result).toMatchObject({ kind: 'parsed', prefill: { date: '2026-11-20' } });
  });

  it('keeps a day the answer writes: today where the words said it, another day', async () => {
    const today = modelOf({ date: TODAY, kind: 'event', startTime: '13:00', title: 'Lunch' });
    await expect(
      tunedReader(today.model).first({
        fallbackDate: '2026-11-20',
        phrase: 'Lunch today at 1',
        referenceDate: TODAY,
        timeZone: ZONE,
      }),
    ).resolves.toMatchObject({ prefill: { date: TODAY } });
    const friday = modelOf({ date: '2026-11-13', kind: 'event', title: 'Lunch' });
    await expect(
      tunedReader(friday.model).first({
        fallbackDate: '2026-11-20',
        phrase: 'Lunch on Friday',
        referenceDate: TODAY,
        timeZone: ZONE,
      }),
    ).resolves.toMatchObject({ prefill: { date: '2026-11-13' } });
  });

  it('asks for the day where the answer counts from an entry a first phrase has none of', async () => {
    // "draft+2w" needs an entry's day; put on today, it would be a day nobody said.
    for (const answer of [
      { date: 'draft+2w', kind: 'event', startTime: '10:00', title: 'Haircut' },
      { date: '2026-11-20', endDate: 'draft+3d', kind: 'event', title: 'Fair' },
    ]) {
      const { model } = modelOf(answer);
      await expect(
        tunedReader(model).first({
          fallbackDate: '2026-11-20',
          phrase: 'Haircut two weeks later',
          referenceDate: TODAY,
          timeZone: ZONE,
        }),
      ).resolves.toEqual({
        kind: 'rejected',
        reason: 'Which day? Say a date, like “on the 21st”.',
      });
    }
  });
  it('lists the calendars and lists it is given, and takes the one the answer names', async () => {
    const { model, prompts } = modelOf({ calendar: 'Family', kind: 'event', title: 'Dinner' });
    const result = await tunedReader(model).first({
      calendars: ['Work', 'Family'],
      lists: ['Reminders', 'Shopping'],
      phrase: 'Dinner, in the family calendar',
      referenceDate: TODAY,
      timeZone: ZONE,
    });
    expect(prompts[0]?.split('\n').slice(2)).toEqual([
      'Calendars: ["Work","Family"]',
      'Lists: ["Reminders","Shopping"]',
      'Phrase: Dinner, in the family calendar',
    ]);
    expect(result).toMatchObject({ calendar: 'Family', kind: 'parsed' });
  });

  it('starts words that give only a last day today, not on the day on show', async () => {
    // "Vacation until Friday", the Friday looked up from today: the days counted run from today.
    const until = modelOf({ endDate: '2026-11-13', kind: 'event', title: 'Vacation' });
    const result = await tunedReader(until.model).first({
      fallbackDate: '2026-12-10',
      phrase: 'Vacation until Friday',
      referenceDate: TODAY,
      timeZone: ZONE,
    });
    expect(result).toMatchObject({
      kind: 'parsed',
      prefill: { date: TODAY, endDate: '2026-11-13', isAllDay: true },
    });
    // Written as said, the amount is counted from today too.
    const days = modelOf({ endDate: '+2d', kind: 'event', title: 'Conference' });
    await expect(
      tunedReader(days.model).first({
        fallbackDate: '2026-12-10',
        phrase: 'Conference for three days',
        referenceDate: TODAY,
        timeZone: ZONE,
      }),
    ).resolves.toMatchObject({ prefill: { date: TODAY, isAllDay: true } });
    // A last day the code will not take (none it can read, no day of any calendar, one that has
    // passed, today itself)
    // says nothing of when it starts: the day on show, as for any phrase without a day.
    for (const endDate of ['Friday', '2026-11-31', '2026-11-05', TODAY]) {
      const none = modelOf({ endDate, kind: 'event', title: 'Vacation' });
      const lost = await tunedReader(none.model).first({
        fallbackDate: '2026-12-10',
        phrase: 'Vacation',
        referenceDate: TODAY,
        timeZone: ZONE,
      });
      expect(lost).toMatchObject({ prefill: { date: '2026-12-10', isAllDay: true } });
      expect(lost).not.toHaveProperty('prefill.endDate');
    }
  });

  it('starts a repeat and ends a night from the day on show', async () => {
    const gym = modelOf({
      kind: 'event',
      repeat: { byDay: ['TU', 'TH'], freq: 'weekly' },
      startTime: '19:00',
      title: 'Gym',
    });
    const repeat = await tunedReader(gym.model).first({
      fallbackDate: '2026-11-15',
      phrase: 'Gym every Tuesday and Thursday at 7',
      referenceDate: TODAY,
      timeZone: ZONE,
    });
    // The Sunday on show is no day of the rule: it starts on the Tuesday after.
    expect(repeat).toMatchObject({ prefill: { date: '2026-11-17' } });
    const party = modelOf({
      endTime: '02:00',
      kind: 'event',
      startTime: '22:00',
      title: 'Party',
    });
    await expect(
      tunedReader(party.model).first({
        fallbackDate: '2026-11-15',
        phrase: 'Party 10pm to 2am',
        referenceDate: TODAY,
        timeZone: ZONE,
      }),
    ).resolves.toMatchObject({ prefill: { date: '2026-11-15', endDate: '2026-11-16' } });
  });
});

describe('tunedReader, a later turn', () => {
  const input = {
    draft: dinner,
    referenceDate: TODAY,
    said: ['Dinner tomorrow at 7'],
    timeZone: ZONE,
  };
  const { date: _day, ...undated } = dinner.prefill;

  it('marks a turn whose answer writes the day, even where it is the draft’s', async () => {
    const { model } = modelOf({
      ...dinner.prefill,
      kind: 'event',
      notes: 'window table',
      reminders: [30],
    });
    await expect(
      tunedReader(model).change({ ...input, utterance: 'on Friday' }),
    ).resolves.toMatchObject({ saidDay: true });
    const none = modelOf({ ...undated, kind: 'event', notes: 'window table', reminders: [30] });
    const withTeo = await tunedReader(none.model).change({ ...input, utterance: 'with Teo' });
    expect(withTeo).not.toHaveProperty('saidDay');
    // No day written keeps the draft's.
    expect(withTeo).toMatchObject({ prefill: { date: dinner.prefill.date } });
  });

  it('holds a turn whose day the model worked out: a whole date past the days it is shown', async () => {
    // Shown: 2026-11-12 to 2026-11-25. "In two weeks" is the 26th; v5 wrote a day four weeks out.
    const worked = modelOf({ ...undated, date: '2026-12-10', kind: 'event' });
    await expect(
      tunedReader(worked.model).change({ ...input, utterance: 'another one in two weeks' }),
    ).resolves.toEqual({
      kind: 'rejected',
      reason: 'Which day? Say a date, like “on the 21st”.',
    });
    // The same day is taken where the words hold its year, in four digits or two.
    for (const utterance of ['on 10 December 2026', 'am 10.12.26']) {
      await expect(
        tunedReader(worked.model).change({ ...input, utterance }),
      ).resolves.toMatchObject({ prefill: { date: '2026-12-10' }, saidDay: true });
    }
    // Written as it was said, code works the day out: that is the way there.
    const said = modelOf({ ...undated, date: '+2w', kind: 'event' });
    await expect(
      tunedReader(said.model).change({ ...input, utterance: 'another one in two weeks' }),
    ).resolves.toMatchObject({ prefill: { date: '2026-11-26' }, saidDay: true });
  });

  it('counts a stretch said of the entry from the day of the entry a copy waits for', async () => {
    // A copy of an entry on 6 November waits on today: "two weeks after that" is the 20th,
    // where today's two weeks would be the 26th.
    const copy: TurnDraft = {
      ...dinner,
      entryDate: '2026-11-06',
      prefill: { ...dinner.prefill, date: TODAY },
    };
    const stretch = modelOf({ ...undated, date: 'draft+2w', kind: 'event' });
    await expect(
      tunedReader(stretch.model).change({
        ...input,
        draft: copy,
        utterance: 'two weeks after that',
      }),
    ).resolves.toMatchObject({ prefill: { date: '2026-11-20' }, saidDay: true });
  });

  it('takes a whole date that is shown, or the draft’s own, however far off', async () => {
    const shown = modelOf({ ...undated, date: '2026-11-25', kind: 'event' });
    await expect(
      tunedReader(shown.model).change({ ...input, utterance: 'the Wednesday after next' }),
    ).resolves.toMatchObject({ prefill: { date: '2026-11-25' }, saidDay: true });
    const far: TurnDraft = { ...dinner, prefill: { ...dinner.prefill, date: '2027-03-14' } };
    const own = modelOf({ ...far.prefill, kind: 'event' });
    await expect(
      tunedReader(own.model).change({ ...input, draft: far, utterance: 'at 8' }),
    ).resolves.toMatchObject({ prefill: { date: '2027-03-14' } });
  });

  it('works out times written as amounts from the draft’s', async () => {
    const later = modelOf({ ...undated, endTime: '+30m', kind: 'event', startTime: '+30m' });
    await expect(
      tunedReader(later.model).change({ ...input, utterance: '30 minutes later' }),
    ).resolves.toMatchObject({ prefill: { endTime: '20:30', startTime: '19:30' } });
    const shorter = modelOf({ ...undated, endTime: '45m', kind: 'event', startTime: '19:00' });
    await expect(
      tunedReader(shorter.model).change({ ...input, utterance: 'make it 45 minutes' }),
    ).resolves.toMatchObject({ prefill: { endTime: '19:45', startTime: '19:00' } });
    // A draft that only runs past midnight is no span of days: moved or shortened, it gains no day.
    const late = {
      ...dinner,
      prefill: { ...dinner.prefill, endDate: '2026-11-14', endTime: '00:30', startTime: '23:30' },
    };
    const { date: _late, endDate: _end, ...lateTimes } = late.prefill;
    const pushed = modelOf({ ...lateTimes, endTime: '+1h', kind: 'event', startTime: '+1h' });
    await expect(
      tunedReader(pushed.model).change({ ...input, draft: late, utterance: 'an hour later' }),
    ).resolves.toMatchObject({
      prefill: { date: '2026-11-14', endTime: '01:30', startTime: '00:30' },
    });
    const short = modelOf({ ...lateTimes, endTime: '45m', kind: 'event', startTime: '23:30' });
    const shortened = await tunedReader(short.model).change({
      ...input,
      draft: late,
      utterance: 'make it 45 minutes',
    });
    expect(shortened).toMatchObject({ prefill: { date: '2026-11-13', endTime: '00:15' } });
    expect(shortened).toMatchObject({ prefill: { endDate: '2026-11-14' } });
    // A length said is kept whatever day it ends on: past midnight, or no longer a span of days.
    const trip = {
      ...dinner,
      prefill: { ...dinner.prefill, endDate: '2026-11-14', endTime: '10:00', startTime: '09:00' },
    };
    const { date: _trip, endDate: _tripEnd, ...tripTimes } = trip.prefill;
    const brief = modelOf({ ...tripTimes, endTime: '45m', kind: 'event', startTime: '09:00' });
    const briefer = await tunedReader(brief.model).change({
      ...input,
      draft: trip,
      utterance: 'make it 45 minutes',
    });
    expect(briefer).toMatchObject({ prefill: { endTime: '09:45', startTime: '09:00' } });
    expect(briefer).not.toHaveProperty('prefill.endDate');
    // A shifted end keeps the day it falls on, the draft's days counted.
    const night = {
      ...dinner,
      prefill: { ...dinner.prefill, endDate: '2026-11-14', endTime: '08:00', startTime: '09:00' },
    };
    const { date: _night, endDate: _nightEnd, ...nightTimes } = night.prefill;
    const longer = modelOf({ ...nightTimes, endTime: '+1h', kind: 'event', startTime: '09:00' });
    await expect(
      tunedReader(longer.model).change({ ...input, draft: night, utterance: 'an hour longer' }),
    ).resolves.toMatchObject({
      prefill: { date: '2026-11-13', endDate: '2026-11-14', endTime: '09:00', startTime: '09:00' },
    });
    const days = {
      ...dinner,
      prefill: { ...dinner.prefill, endDate: '2026-11-15', endTime: '00:30', startTime: '23:30' },
    };
    const { date: _days, endDate: _daysEnd, ...daysTimes } = days.prefill;
    const moved = modelOf({ ...daysTimes, endTime: '+1h', kind: 'event', startTime: '+1h' });
    await expect(
      tunedReader(moved.model).change({ ...input, draft: days, utterance: 'an hour later' }),
    ).resolves.toMatchObject({
      prefill: { date: '2026-11-14', endDate: '2026-11-15', endTime: '01:30', startTime: '00:30' },
    });
    const long = modelOf({ endTime: '20h', kind: 'event', startTime: '09:00', title: 'Shift' });
    await expect(
      tunedReader(long.model).first({
        phrase: 'shift from 9 for 20 hours',
        referenceDate: TODAY,
        timeZone: ZONE,
      }),
    ).resolves.toMatchObject({ prefill: { endDate: '2026-11-13', endTime: '05:00' } });
    // A shift of a draft with no times is turned down, not made a day long.
    const allDay = { ...dinner, prefill: { ...dinner.prefill, isAllDay: true } };
    await expect(
      tunedReader(later.model).change({ ...input, draft: allDay, utterance: '30 minutes later' }),
    ).resolves.toMatchObject({ kind: 'rejected' });
  });

  it('shows no long notes, so the answer’s lack of them changes nothing', async () => {
    const long = { ...dinner, notes: 'x'.repeat(400) };
    const { model, prompts } = modelOf({ ...dinner.prefill, kind: 'event', reminders: [30] });
    const result = await tunedReader(model).change({
      draft: long,
      referenceDate: TODAY,
      said: [],
      timeZone: ZONE,
      utterance: 'at 8',
    });
    expect(prompts[0]).not.toContain('xxxx');
    expect(result).not.toHaveProperty('notes');
    // Notes it was not shown can only be added to: replacing or clearing a long description is the Form's.
    const added = modelOf({ ...dinner.prefill, kind: 'event', notes: 'parking at the back' });
    await expect(
      tunedReader(added.model).change({
        draft: long,
        referenceDate: TODAY,
        said: [],
        timeZone: ZONE,
        utterance: 'add a note: parking at the back',
      }),
    ).resolves.toMatchObject({ notes: { kind: 'add', text: 'parking at the back' } });
  });

  it('shows the newest earlier turns only', async () => {
    const { model, prompts } = modelOf({ ...dinner.prefill, kind: 'event' });
    await tunedReader(model).change({
      draft: dinner,
      referenceDate: TODAY,
      said: ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'],
      timeZone: ZONE,
      utterance: 'at 8',
    });
    expect(prompts[0]).toContain('Said before: ["three","four","five","six","seven","eight"]');
  });
});

describe('answerResult', () => {
  it('keeps the alerts a first phrase sets on a to-do, as minutes before its due time', () => {
    expect(
      answerResult(
        {
          date: '2026-11-14',
          kind: 'task',
          reminders: [10],
          startTime: '09:00',
          title: 'Call the bank',
        },
        { draft: undefined, referenceDate: TODAY },
      ),
    ).toEqual({
      kind: 'task',
      prefill: { date: '2026-11-14', time: '09:00', title: 'Call the bank' },
      reminders: { add: [10], clear: false, remove: [] },
    });
  });

  it('keeps the repeat a first phrase gives a to-do, from the first day its rule falls on', () => {
    const plants = answerResult(
      {
        date: TODAY,
        kind: 'task',
        repeat: { byDay: ['MO'], freq: 'weekly' },
        title: 'Water the plants',
      },
      { draft: undefined, referenceDate: TODAY },
    );
    // A Thursday: the first Monday is the 16th, and its one weekday is the date's own.
    expect(plants).toEqual({
      kind: 'task',
      prefill: { date: '2026-11-16', recurrence: { freq: 'weekly' }, title: 'Water the plants' },
    });
    expect(
      answerResult(
        {
          date: TODAY,
          kind: 'task',
          repeat: { freq: 'daily', interval: 2 },
          startTime: '08:00',
          title: 'Vitamins',
        },
        { draft: undefined, referenceDate: TODAY },
      ),
    ).toMatchObject({
      prefill: { date: TODAY, recurrence: { freq: 'daily', interval: 2 }, time: '08:00' },
    });
    // A repeat held to the editor's rules, as an event's is: "repeats once" is none.
    expect(
      answerResult(
        { date: TODAY, kind: 'task', repeat: { count: 1, freq: 'weekly' }, title: 'Vitamins' },
        { draft: undefined, referenceDate: TODAY },
      ),
    ).toEqual({ kind: 'task', prefill: { date: TODAY, title: 'Vitamins' } });
  });

  it('moves no day for the draft’s own rule a later turn writes back: only a new rule starts on its first day', () => {
    // Review: a reminder due Tuesday the 17th that repeats on Mondays (the
    // form and Reminders make one) moved to Monday the 23rd through a rename.
    const onMonday = { byDay: [{ weekday: 'MO' as const }], freq: 'weekly' as const, interval: 1 };
    const plants: TurnDraft = {
      guests: [],
      kind: 'task',
      prefill: {
        date: '2026-11-17',
        endTime: '00:00',
        isAllDay: true,
        recurrence: onMonday,
        startTime: '00:00',
        title: 'Water the plants',
      },
    };
    const turn = (repeat: Record<string, unknown>, title = 'Water the plants') =>
      answerResult(
        { date: '2026-11-17', kind: 'task', repeat, title },
        { draft: plants, referenceDate: TODAY },
      );
    expect(turn({ byDay: ['MO'], freq: 'weekly', interval: 1 }, 'Water the ferns')).toMatchObject({
      kind: 'parsed',
      prefill: { date: '2026-11-17', recurrence: onMonday, title: 'Water the ferns' },
    });
    // A rule the turn changes still starts on the first day it falls on: Friday the 20th.
    expect(turn({ byDay: ['FR'], freq: 'weekly' })).toMatchObject({
      prefill: { date: '2026-11-20', recurrence: { freq: 'weekly' } },
    });
  });

  it('keeps the end of the draft’s own rule written back, though the day moves past it', () => {
    // Codex: a reminder repeating daily until the 20th, moved to the 21st,
    // came back repeating until the 20th of next year, and Save wrote that.
    const until20th = { freq: 'daily' as const, untilDate: '2026-11-20' };
    const vitamins: TurnDraft = {
      guests: [],
      kind: 'task',
      prefill: {
        date: '2026-11-19',
        endTime: '00:00',
        isAllDay: true,
        recurrence: until20th,
        startTime: '00:00',
        title: 'Vitamins',
      },
    };
    expect(
      answerResult(
        {
          date: '2026-11-21',
          kind: 'task',
          repeat: { freq: 'daily', untilDate: '2026-11-20' },
          title: 'Vitamins',
        },
        { draft: vitamins, referenceDate: TODAY },
      ),
    ).toMatchObject({ prefill: { date: '2026-11-21', recurrence: until20th } });
  });

  it('gives up the calendar’s default for a first phrase’s empty list, and keeps it for none', () => {
    const lunch = { kind: 'event', startTime: '13:00', title: 'Lunch' };
    expect(
      answerResult({ ...lunch, reminders: [] }, { draft: undefined, referenceDate: TODAY }),
    ).toMatchObject({ reminders: { add: [], clear: true, remove: [] } });
    expect(answerResult(lunch, { draft: undefined, referenceDate: TODAY })).not.toHaveProperty(
      'reminders',
    );
    // A list of nothing readable says nothing: the default stays.
    expect(
      answerResult({ ...lunch, reminders: ['10', -5] }, { draft: undefined, referenceDate: TODAY }),
    ).not.toHaveProperty('reminders');
  });

  it('takes off and adds notifications one by one, never clearing what it was not shown', () => {
    const result = answerResult(
      { ...dinner.prefill, kind: 'event', reminders: [60] },
      { draft: dinner, referenceDate: TODAY },
    );
    expect(result).toMatchObject({ reminders: { add: [60], clear: false, remove: [30] } });
  });

  it('takes every notification off for an answer that has none, an unseen email one too', () => {
    expect(
      answerResult({ ...dinner.prefill, kind: 'event' }, { draft: dinner, referenceDate: TODAY }),
    ).toMatchObject({ reminders: { add: [], clear: true, remove: [] } });
  });

  it('shows a calendar’s default notifications as the draft’s, and puts the answer’s in their place', async () => {
    const byDefault: TurnDraft = { ...dinner, defaultReminders: [10], reminders: undefined };
    const unchanged = answerResult(
      { ...dinner.prefill, kind: 'event', reminders: [10] },
      { draft: byDefault, referenceDate: TODAY },
    );
    expect(unchanged).not.toHaveProperty('reminders');
    expect(
      answerResult(
        { ...dinner.prefill, kind: 'event' },
        { draft: byDefault, referenceDate: TODAY },
      ),
    ).toMatchObject({ reminders: { add: [], clear: true, remove: [] } });
    expect(
      answerResult(
        { ...dinner.prefill, kind: 'event', reminders: [10, 60] },
        { draft: byDefault, referenceDate: TODAY },
      ),
    ).toMatchObject({ reminders: { add: [10, 60], clear: true, remove: [] } });
    const { model, prompts } = modelOf({ ...dinner.prefill, kind: 'event', reminders: [10] });
    await tunedReader(model).change({
      draft: byDefault,
      referenceDate: TODAY,
      said: [],
      timeZone: ZONE,
      utterance: 'at 8',
    });
    expect(prompts[0]).toContain('"reminders":[10]');
  });

  it('moves a span of days with its start, and lets it go for new times', () => {
    const span: TurnDraft = {
      ...dinner,
      prefill: {
        ...dinner.prefill,
        endDate: '2026-11-15',
        endTime: '01:00',
        isAllDay: true,
        startTime: '00:00',
      },
    };
    const moved = answerResult(
      { date: '2026-11-20', kind: 'event', title: 'Dinner' },
      { draft: span, referenceDate: TODAY },
    );
    expect(moved).toMatchObject({ prefill: { date: '2026-11-20', endDate: '2026-11-22' } });
    const timed = answerResult(
      { date: '2026-11-20', kind: 'event', startTime: '19:00', title: 'Dinner' },
      { draft: span, referenceDate: TODAY },
    );
    expect(timed).not.toHaveProperty('prefill.endDate');
  });
  it('keeps an overnight draft’s span through a turn that leaves its times alone', () => {
    const overnight: TurnDraft = {
      ...dinner,
      prefill: { ...dinner.prefill, endDate: '2026-11-14', endTime: '02:00', startTime: '22:00' },
    };
    const renamed = answerResult(
      { date: '2026-11-13', endTime: '02:00', kind: 'event', startTime: '22:00', title: 'Party' },
      { draft: overnight, referenceDate: TODAY },
    );
    expect(renamed).toMatchObject({
      prefill: { date: '2026-11-13', endDate: '2026-11-14', endTime: '02:00', startTime: '22:00' },
    });
    const moved = answerResult(
      { date: '2026-11-20', endTime: '02:00', kind: 'event', startTime: '22:00', title: 'Party' },
      { draft: overnight, referenceDate: TODAY },
    );
    expect(moved).toMatchObject({ prefill: { date: '2026-11-20', endDate: '2026-11-21' } });
  });

  it('reads an end before the start as past midnight, and one at the start as no end', () => {
    expect(
      answerResult(
        { date: '2026-11-13', endTime: '02:00', kind: 'event', startTime: '22:00', title: 'Party' },
        { draft: undefined, referenceDate: TODAY },
      ),
    ).toMatchObject({ prefill: { endDate: '2026-11-14', endTime: '02:00' } });
    const same = answerResult(
      { date: '2026-11-13', endTime: '09:00', kind: 'event', startTime: '09:00', title: 'Call' },
      { draft: undefined, referenceDate: TODAY },
    );
    expect(same).toMatchObject({ prefill: { endTime: '10:00' } });
    expect(same).not.toHaveProperty('prefill.endDate');
  });

  it('reads an end at 24:00 as the end of its day, of the last day where there are several', () => {
    // Review: "20 bis 24 Uhr" was read as one hour, from 20:00 to 21:00.
    expect(partyOn13th({ endTime: '24:00', startTime: '20:00' })).toMatchObject({
      prefill: { date: '2026-11-13', endDate: '2026-11-14', endTime: '00:00', startTime: '20:00' },
    });
    expect(partyOn13th({ endTime: '24:00', startTime: '00:00' })).toMatchObject({
      prefill: { endDate: '2026-11-14', endTime: '00:00', isAllDay: false, startTime: '00:00' },
    });
    expect(
      partyOn13th({ endDate: '2026-11-15', endTime: '24:00', startTime: '20:00' }),
    ).toMatchObject({
      prefill: { endDate: '2026-11-16', endTime: '00:00' },
    });
    // A day with no time stays one day.
    const allDay = partyOn13th({ endTime: '24:00' });
    expect(allDay).toMatchObject({ prefill: { isAllDay: true } });
    expect(allDay).not.toHaveProperty('prefill.endDate');
  });

  it('keeps a draft’s length when only its start moves, across midnight too', () => {
    const moved = answerResult(
      { date: '2026-11-13', endTime: '20:00', kind: 'event', startTime: '23:30', title: 'Dinner' },
      { draft: dinner, referenceDate: TODAY },
    );
    expect(moved).toMatchObject({
      prefill: { endDate: '2026-11-14', endTime: '00:30', startTime: '23:30' },
    });
    const night: TurnDraft = {
      ...dinner,
      prefill: { ...dinner.prefill, endDate: '2026-11-14', endTime: '08:00', startTime: '18:00' },
    };
    const later = answerResult(
      { date: '2026-11-13', endTime: '09:00', kind: 'event', startTime: '19:00', title: 'Shift' },
      { draft: night, referenceDate: TODAY },
    );
    // A draft that crossed midnight keeps crossing it, past the twelve hours.
    expect(later).toMatchObject({ prefill: { endDate: '2026-11-14', endTime: '09:00' } });
  });

  it('keeps a timed span of days when both of its times move', () => {
    const trip: TurnDraft = {
      ...dinner,
      prefill: { ...dinner.prefill, endDate: '2026-11-14', endTime: '10:00', startTime: '09:00' },
    };
    const later = answerResult(
      { date: '2026-11-13', endTime: '11:00', kind: 'event', startTime: '10:00', title: 'Trip' },
      { draft: trip, referenceDate: TODAY },
    );
    expect(later).toMatchObject({
      prefill: { date: '2026-11-13', endDate: '2026-11-14', endTime: '11:00', startTime: '10:00' },
    });
    // Times given to a span of whole days make it a timed day of its own.
    const days: TurnDraft = {
      ...dinner,
      prefill: { ...dinner.prefill, endDate: '2026-11-15', isAllDay: true, startTime: '00:00' },
    };
    const timed = answerResult(
      { date: '2026-11-13', endTime: '11:00', kind: 'event', startTime: '10:00', title: 'Trip' },
      { draft: days, referenceDate: TODAY },
    );
    expect(timed).not.toHaveProperty('prefill.endDate');
  });
});
