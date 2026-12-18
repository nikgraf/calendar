import { describe, expect, it } from 'vite-plus/test';
import { Temporal } from '@calendar/core';
import { MAX_ANSWER_EVENTS, MAX_CAPTURE_EVENTS } from './capture.ts';
import { makeFixtureLanguageModel } from './fixtureModel.ts';
import {
  buildTunedCapturePrompt,
  capturedDay,
  TUNED_CAPTURE_LINE,
  tunedCaptureAnswer,
  tunedCaptureDrafts,
  tunedPiecesDrafts,
} from './tunedCapture.ts';

// A Monday; every date below is relative to it.
const TODAY = '2026-12-07';
const ZONE = 'Europe/Vienna';

const read = (answer: unknown, sourceText = 'Dinner at Figlmüller, offsite at Hotel Sacher') =>
  tunedCaptureDrafts(answer, { referenceDate: TODAY, sourceText, timeZone: ZONE });

describe('buildTunedCapturePrompt', () => {
  it('is its first line, the days and the text, byte for byte', () => {
    expect(
      buildTunedCapturePrompt({ referenceDate: TODAY, text: 'Dinner Friday 19:30\nat home' }),
    ).toBe(
      [
        'Events from a text as JSON.',
        'Days: Mon 2026-12-07 (today), Tue 2026-12-08, Wed 2026-12-09, Thu 2026-12-10, ' +
          'Fri 2026-12-11, Sat 2026-12-12, Sun 2026-12-13, Mon 2026-12-14, Tue 2026-12-15, ' +
          'Wed 2026-12-16, Thu 2026-12-17, Fri 2026-12-18, Sat 2026-12-19, Sun 2026-12-20',
        'Text:',
        'Dinner Friday 19:30',
        'at home',
      ].join('\n'),
    );
    expect(TUNED_CAPTURE_LINE).toBe('Events from a text as JSON.');
  });
});

describe('tunedCaptureAnswer', () => {
  it('writes each event in the draft order, the empty parts and other keys left out', () => {
    expect(
      JSON.stringify(
        tunedCaptureAnswer({
          events: [
            {
              date: '12-11',
              endTime: '90m',
              location: '',
              notes: 'not a capture part',
              startTime: '19:30',
              title: 'Dinner',
            },
            { date: '01-15', endDate: '01-17', location: 'Hotel Sacher', title: 'Offsite' },
          ],
        }),
      ),
    ).toBe(
      '{"events":[{"title":"Dinner","date":"12-11","startTime":"19:30","endTime":"90m"},' +
        '{"title":"Offsite","date":"01-15","endDate":"01-17","location":"Hotel Sacher"}]}',
    );
  });

  it('keeps no more events than an answer lists and drops what is no event', () => {
    const events = Array.from({ length: MAX_ANSWER_EVENTS + 2 }, (_, index) => ({
      date: `12-${String(10 + index)}`,
      title: `Talk ${String(index)}`,
    }));
    expect(tunedCaptureAnswer({ events: ['junk', ...events] })?.events).toHaveLength(
      MAX_ANSWER_EVENTS,
    );
    expect(tunedCaptureAnswer({ events: [] })).toEqual({ events: [] });
    expect(tunedCaptureAnswer({ title: 'Dinner' })).toBeUndefined();
  });
});

const day = (value: unknown, sourceText = '') =>
  capturedDay(value, { referenceDate: TODAY, sourceText });

describe('capturedDay', () => {
  it('reads a month and day as the next one, counted from a month back', () => {
    expect(day('01-15')).toBe('2027-01-15');
    // Last week's mail stays in this year.
    expect(day('11-30')).toBe('2026-11-30');
    // Two months back is next year's.
    expect(day('10-01')).toBe('2027-10-01');
  });

  it("holds a whole date to the text's own year", () => {
    expect(day('2026-12-11')).toBe('2026-12-11');
    expect(day('2026-01-10')).toBe('2027-01-10');
    expect(day('2026-01-10', 'Reunion on 10 January 2026')).toBe('2026-01-10');
  });

  it('counts a day of the month and an amount from today', () => {
    expect(day('14')).toBe('2026-12-14');
    expect(day(3)).toBe('2027-01-03');
    expect(day('+2w')).toBe('2026-12-21');
  });

  it('reads nothing else as a day', () => {
    expect(day('tomorrow')).toBeUndefined();
    expect(day('')).toBeUndefined();
    expect(day(undefined)).toBeUndefined();
    expect(day('02-30')).toBeUndefined();
  });
});

describe('tunedCaptureDrafts', () => {
  it('reads each event as a first phrase: a length ends it, a span is all day to its last day', () => {
    expect(
      read({
        events: [
          { date: '01-15', endDate: '01-17', location: 'Hotel Sacher', title: 'Offsite' },
          {
            date: '12-11',
            endTime: '90m',
            location: 'Figlmüller',
            startTime: '19:30',
            title: 'Dinner',
          },
        ],
      }),
    ).toEqual([
      {
        date: '2026-12-11',
        endTime: '21:00',
        isAllDay: false,
        location: 'Figlmüller',
        startTime: '19:30',
        title: 'Dinner',
      },
      {
        date: '2027-01-15',
        endDate: '2027-01-17',
        endTime: '01:00',
        isAllDay: true,
        location: 'Hotel Sacher',
        startTime: '00:00',
        title: 'Offsite',
      },
    ]);
  });

  it('moves a span’s last day with its first when the year the text left out is worked out', () => {
    // Codex round 1: the first day went to next year, the last stayed and the span was lost.
    expect(
      read(
        { events: [{ date: '2026-01-15', endDate: '2026-01-17', title: 'Holiday' }] },
        'Holiday from 15 to 17 January',
      ),
    ).toEqual([
      {
        date: '2027-01-15',
        endDate: '2027-01-17',
        endTime: '01:00',
        isAllDay: true,
        startTime: '00:00',
        title: 'Holiday',
      },
    ]);
  });

  it('ends an event at 24:00 at the start of the next day', () => {
    // Review: a poster's "20 bis 24 Uhr" was read as one hour.
    expect(
      read(
        { events: [{ date: '12-12', endTime: '24:00', startTime: '20:00', title: 'Party' }] },
        'Party, Sa 12.12., 20 bis 24 Uhr',
      ),
    ).toEqual([
      {
        date: '2026-12-12',
        endDate: '2026-12-13',
        endTime: '00:00',
        isAllDay: false,
        startTime: '20:00',
        title: 'Party',
      },
    ]);
  });

  it('drops an event without a day instead of putting it on today', () => {
    expect(read({ events: [{ startTime: '19:30', title: 'Dinner' }] })).toEqual([]);
    expect(read({ events: [{ date: 'soon', title: 'Dinner' }] })).toEqual([]);
  });

  it('keeps a place only where the text has its words, however they are written there', () => {
    const [kept] =
      read({ events: [{ date: '12-11', location: 'figlmuller', title: 'Dinner' }] }) ?? [];
    expect(kept?.location).toBe('figlmuller');
    const [made] =
      read({ events: [{ date: '12-11', location: 'Plachutta', title: 'Dinner' }] }) ?? [];
    expect(made).toBeDefined();
    expect(made?.location).toBeUndefined();
  });

  it('reads only what a capture writes: no to-do, repeat or guests', () => {
    const [draft] =
      read({
        events: [
          {
            date: '12-11',
            invite: ['Anna'],
            kind: 'task',
            list: 'Errands',
            repeat: { freq: 'weekly' },
            title: 'Dinner',
          },
        ],
      }) ?? [];
    expect(draft).toEqual({
      date: '2026-12-11',
      endTime: '01:00',
      isAllDay: true,
      startTime: '00:00',
      title: 'Dinner',
    });
  });

  it('drops an event whose times cannot be worked out', () => {
    // A shift needs a draft to move; a capture has none.
    expect(read({ events: [{ date: '12-11', startTime: '+1h', title: 'Dinner' }] })).toEqual([]);
    expect(read({ events: [{ date: '12-11', title: '' }] })).toEqual([]);
  });

  it('lists each event once, in order, no more than a capture makes', () => {
    const drafts = read({
      events: [
        { date: '12-12', startTime: '10:00', title: 'Talk' },
        { date: '12-11', startTime: '10:00', title: 'Talk' },
        { date: '12-11', startTime: '10:00', title: 'talk' },
        ...Array.from({ length: MAX_CAPTURE_EVENTS }, (_, index) => ({
          date: Temporal.PlainDate.from('2026-12-13').add({ days: index }).toString(),
          title: `Day ${String(index)}`,
        })),
      ],
    });
    expect(drafts).toHaveLength(MAX_CAPTURE_EVENTS);
    expect(drafts?.slice(0, 3).map((draft) => draft.date)).toEqual([
      '2026-12-11',
      '2026-12-12',
      '2026-12-13',
    ]);
  });

  it('tells a text without events from an answer that is no reading', () => {
    expect(read({ events: [] })).toEqual([]);
    expect(read({ title: 'Dinner' })).toBeUndefined();
    expect(read('Dinner')).toBeUndefined();
  });
});

describe('the fixture model on the capture prompt', () => {
  it('answers each line of its grammar as an event, a span with its last day', async () => {
    const text = ['Lunch | +2 | 13:00-14:00 | Figlmüller', 'Offsite | +3..+5', 'no bars here'].join(
      '\n',
    );
    const answer = await makeFixtureLanguageModel().generateJson({
      jsonSchema: undefined,
      prompt: buildTunedCapturePrompt({ referenceDate: TODAY, text }),
    });
    expect(answer).toEqual({
      events: [
        {
          date: '2026-12-09',
          endTime: '14:00',
          location: 'Figlmüller',
          startTime: '13:00',
          title: 'Lunch',
        },
        { date: '2026-12-10', endDate: '2026-12-12', title: 'Offsite' },
        { title: 'no bars here' },
      ],
    });
    expect(
      tunedCaptureDrafts(answer, { referenceDate: TODAY, sourceText: text, timeZone: ZONE }),
    ).toEqual([
      {
        date: '2026-12-09',
        endTime: '14:00',
        isAllDay: false,
        location: 'Figlmüller',
        startTime: '13:00',
        title: 'Lunch',
      },
      {
        date: '2026-12-10',
        endDate: '2026-12-12',
        endTime: '01:00',
        isAllDay: true,
        startTime: '00:00',
        title: 'Offsite',
      },
    ]);
  });
});

const ends = (events: ReadonlyArray<Record<string, string>>) =>
  read({ events: events.map((event) => ({ date: '12-11', ...event })) })?.map(
    (draft) => `${draft.startTime}–${draft.endTime} ${draft.title}`,
  );

describe('slotEnds', () => {
  it("ends a schedule's rows where the next one starts, the last an hour on", () => {
    expect(
      ends([
        { startTime: '09:00', title: 'Keynote' },
        { startTime: '09:45', title: 'Talk' },
        { endTime: '10:30', startTime: '10:15', title: 'Lightning' },
        { startTime: '10:15', title: 'Workshop' },
        { startTime: '11:00', title: 'Lunch' },
      ]),
    ).toEqual([
      '09:00–09:45 Keynote',
      '09:45–10:15 Talk',
      // A said end stays; two rows at one time end at the next later start.
      '10:15–10:30 Lightning',
      '10:15–11:00 Workshop',
      '11:00–12:00 Lunch',
    ]);
  });

  it('leaves a day of one or two events, and a row the next one is hours after, an hour long', () => {
    expect(
      ends([
        { startTime: '09:00', title: 'Dentist' },
        { startTime: '10:00', title: 'Call' },
      ]),
    ).toEqual(['09:00–10:00 Dentist', '10:00–11:00 Call']);
    expect(
      ends([
        { startTime: '09:00', title: 'Dentist' },
        { startTime: '14:00', title: 'Meeting' },
        { startTime: '15:00', title: 'Review' },
      ]),
    ).toEqual(['09:00–10:00 Dentist', '14:00–15:00 Meeting', '15:00–16:00 Review']);
  });

  it('counts an event read from two pieces once', () => {
    // The ceremony stands in the text's first lines, which every piece carries.
    const ceremony = { date: '12-11', startTime: '14:00', title: 'Ceremony' };
    const drafts = tunedPiecesDrafts(
      [
        { answer: { events: [ceremony] }, text: 'Ceremony' },
        {
          answer: { events: [ceremony, { date: '12-11', startTime: '15:30', title: 'Reception' }] },
          text: 'Ceremony Reception',
        },
      ],
      { referenceDate: TODAY, timeZone: ZONE },
    );
    expect(drafts?.map((draft) => `${draft.startTime}–${draft.endTime} ${draft.title}`)).toEqual([
      '14:00–15:00 Ceremony',
      '15:30–16:30 Reception',
    ]);
  });

  it('reads the pieces of a text together: a row ends at the first one of the next piece', () => {
    const drafts = tunedPiecesDrafts(
      [
        {
          answer: {
            events: [
              { date: '12-11', startTime: '09:00', title: 'Keynote' },
              { date: '12-11', startTime: '09:30', title: 'Talk' },
            ],
          },
          text: 'Keynote Talk',
        },
        { answer: 'no reading', text: 'Panel' },
        {
          answer: { events: [{ date: '12-11', startTime: '10:00', title: 'Panel' }] },
          text: 'Panel',
        },
      ],
      { referenceDate: TODAY, timeZone: ZONE },
    );
    expect(drafts?.map((draft) => `${draft.startTime}–${draft.endTime}`)).toEqual([
      '09:00–09:30',
      '09:30–10:00',
      '10:00–11:00',
    ]);
    expect(
      tunedPiecesDrafts([{ answer: 'no reading', text: '' }], {
        referenceDate: TODAY,
        timeZone: ZONE,
      }),
    ).toBeUndefined();
  });
});
