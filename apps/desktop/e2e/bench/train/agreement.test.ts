import { describe, expect, it } from 'vite-plus/test';
import { buildTunedAskPrompt, buildTunedCapturePrompt, buildTunedFinderPrompt } from '@calendar/ai';
import { buildTunedPrompt, buildTunedRefinePrompt } from '../tuned.ts';
import {
  isCapturePrompt,
  promptDates,
  rowAgreement,
  showsContainers,
  totalsOf,
} from './agreement.ts';

// A Thursday; the tests only ever compare against it.
const TODAY = '2026-11-12';
const first = buildTunedPrompt({ phrase: 'haircut on the 23rd', referenceDate: TODAY });
const later = buildTunedRefinePrompt({
  earlier: ['wedding March 14'],
  referenceDate: TODAY,
  state: { date: '2027-03-14', kind: 'event', title: 'Wedding' },
  utterance: 'actually the 15th',
});

describe('rowAgreement at a time of day', () => {
  it('works a weekday code out at the clock the turn was said at', () => {
    const thursday = buildTunedPrompt({
      phrase: 'Team meeting Thursday at 9',
      referenceDate: TODAY,
    });
    const want = { date: 'TH', startTime: '09:00', title: 'Team meeting' };
    const today = { date: TODAY, startTime: '09:00', title: 'Team meeting' };
    // At 14:00 the code is next Thursday: today's date is another day.
    expect(rowAgreement(thursday, want, today, '14:00')).toMatchObject({
      parts: { date: false },
      sameWorked: false,
    });
    expect(
      rowAgreement(thursday, want, { ...today, date: '2026-11-19' }, '14:00')?.sameWorked,
    ).toBe(true);
    // At 08:00 it is today.
    expect(rowAgreement(thursday, want, today, '08:00')?.sameWorked).toBe(true);
  });
});

describe('promptDates', () => {
  it('reads the today of a prompt and the day of the draft it shows', () => {
    expect(promptDates(first)).toEqual({ referenceDate: TODAY });
    expect(promptDates(later)).toMatchObject({ draftDate: '2027-03-14', referenceDate: TODAY });
    expect(promptDates('Phrase: haircut')).toBeUndefined();
  });

  it('reads the last day of a draft of several, which the days an answer keeps count from', () => {
    const fair = buildTunedRefinePrompt({
      earlier: ['fair from the 1st to the 3rd'],
      referenceDate: TODAY,
      state: { date: '2026-12-01', endDate: '2026-12-03', kind: 'event', title: 'Fair' },
      utterance: 'call it trade fair',
    });
    expect(promptDates(fair)?.draftTimes).toEqual({
      date: '2026-12-01',
      endDate: '2026-12-03',
      endTime: '00:00',
      isAllDay: true,
      startTime: '00:00',
    });
    expect(promptDates(later)?.draftTimes).not.toHaveProperty('endDate');
  });
});

describe('showsContainers', () => {
  it('tells a prompt that lists calendars or to-do lists from one that lists none', () => {
    expect(showsContainers(first)).toBe(false);
    expect(showsContainers(later)).toBe(false);
    expect(
      showsContainers(
        buildTunedPrompt({
          calendars: ['Work', 'Family'],
          phrase: 'haircut on the 23rd',
          referenceDate: TODAY,
        }),
      ),
    ).toBe(true);
    expect(
      showsContainers(
        buildTunedRefinePrompt({
          earlier: ['wedding March 14'],
          lists: ['Reminders', 'Shopping'],
          referenceDate: TODAY,
          state: { date: '2027-03-14', kind: 'event', title: 'Wedding' },
          utterance: 'actually the 15th',
        }),
      ),
    ).toBe(true);
    // A phrase that only says the word is no list of names.
    expect(
      showsContainers(
        buildTunedPrompt({ phrase: 'Calendars: ["Work"] review', referenceDate: TODAY }),
      ),
    ).toBe(false);
  });
});

describe('rowAgreement', () => {
  it('holds a day written as said and the same day written whole to agree', () => {
    const row = rowAgreement(
      first,
      { date: '23', kind: 'event', title: 'Haircut' },
      { date: '2026-11-23', kind: 'event', title: 'Haircut' },
    );
    expect(row).toMatchObject({
      parts: { date: true, kind: true, title: true },
      same: false,
      sameWorked: true,
      span: 'listed',
      writtenAsSaid: true,
    });
  });

  it('holds a last day written as said to agree with the day it comes to', () => {
    // "From the 23rd to the 2nd": the 2nd after the 23rd, whichever way it is written.
    const said = { date: '23', endDate: '2', kind: 'event', title: 'Fair' };
    const whole = { date: '2026-11-23', endDate: '2026-12-02', kind: 'event', title: 'Fair' };
    expect(rowAgreement(first, said, whole)).toMatchObject({
      parts: { date: true, endDate: true, title: true },
      sameWorked: true,
    });
    // One day against several is no agreement, and with times the last day written is the end's.
    expect(rowAgreement(first, { ...said, endDate: undefined }, whole)?.parts).toMatchObject({
      endDate: false,
    });
    // With times the last day written is the end's, as the app takes it: a night that ends at
    // two is the next day, the same clock times with a later last day are not that night.
    const night = {
      date: '2026-11-23',
      endTime: '02:00',
      kind: 'event',
      startTime: '22:00',
      title: 'Fair',
    };
    expect(rowAgreement(first, night, { ...night, endDate: '2026-11-25' })).toMatchObject({
      parts: { endDate: false, endTime: true },
      sameWorked: false,
    });
    expect(rowAgreement(first, night, { ...night, endDate: '2026-11-24' })).toMatchObject({
      parts: { endDate: true },
      sameWorked: true,
    });
  });

  it('holds a draft’s last day left unwritten and written back to agree, all day and with times', () => {
    const renamed = (state: Record<string, unknown>) =>
      buildTunedRefinePrompt({
        earlier: ['fair from the 1st to the 3rd'],
        referenceDate: TODAY,
        state: {
          date: '2026-12-01',
          endDate: '2026-12-03',
          kind: 'event',
          title: 'Fair',
          ...state,
        },
        utterance: 'call it trade fair',
      });
    const label = { kind: 'event', title: 'Trade fair' };
    // All day: the app keeps the days either way.
    expect(rowAgreement(renamed({}), label, { ...label, endDate: '2026-12-03' })).toMatchObject({
      parts: { endDate: true, title: true },
      sameWorked: true,
      // Nothing in the label is written as said: its last day is the code's, not its own.
      writtenAsSaid: false,
    });
    // One day again is another draft, whichever of the two says it.
    expect(rowAgreement(renamed({}), { ...label, endDate: '2026-12-01' }, label)).toMatchObject({
      parts: { endDate: false },
      sameWorked: false,
    });
    expect(rowAgreement(renamed({}), label, { ...label, endDate: '2026-12-01' })).toMatchObject({
      parts: { endDate: false },
      sameWorked: false,
    });
    // With times the same holds, and the label is still not one written as said.
    const timed = { endTime: '17:00', startTime: '09:00' };
    const times = { ...label, ...timed };
    expect(rowAgreement(renamed(timed), times, { ...times, endDate: '2026-12-03' })).toMatchObject({
      parts: { endDate: true },
      sameWorked: true,
      writtenAsSaid: false,
    });
    // A day said by its number still is.
    expect(
      rowAgreement(renamed({}), { ...label, endDate: '04' }, { ...label, endDate: '2026-12-04' }),
    ).toMatchObject({ parts: { endDate: true }, sameWorked: true, writtenAsSaid: true });
  });

  it('counts a day the calendar does not have as an answer apart, and works nothing out from it', () => {
    const renamed = (state: Record<string, unknown>) =>
      buildTunedRefinePrompt({
        earlier: ['fair from the 1st to the 3rd'],
        referenceDate: TODAY,
        state: {
          date: '2026-12-01',
          endDate: '2026-12-03',
          kind: 'event',
          title: 'Fair',
          ...state,
        },
        utterance: 'call it trade fair',
      });
    const label = { kind: 'event', title: 'Trade fair' };
    // Written like a date and none: the days a draft keeps cannot be counted on from it.
    for (const date of ['2027-02-30', '2027-13-01', '0000-00-00']) {
      expect(rowAgreement(renamed({}), label, { ...label, date })).toMatchObject({
        parts: { date: false, title: true },
        sameWorked: false,
      });
    }
    // A last day that is none is not the draft's own left unwritten.
    for (const endDate of ['2026-12-32', 'friday', 5]) {
      expect(rowAgreement(renamed({}), label, { ...label, endDate })).toMatchObject({
        parts: { endDate: false, title: true },
        sameWorked: false,
      });
    }
    const timed = { endTime: '17:00', startTime: '09:00' };
    expect(
      rowAgreement(
        renamed(timed),
        { ...label, ...timed },
        { ...label, ...timed, date: '2027-02-30' },
      ),
    ).toMatchObject({ parts: { date: false }, sameWorked: false });
  });

  it('works a later turn’s day out beside the draft’s, and says which parts differ', () => {
    const row = rowAgreement(
      later,
      { date: '15', kind: 'event', title: 'Wedding' },
      { date: '2026-11-15', kind: 'event', location: 'Porto', title: 'Wedding' },
    );
    expect(row).toMatchObject({
      parts: { date: false, kind: true, location: false, title: true },
      sameWorked: false,
      span: 'beyond',
    });
  });

  it('works times said as amounts out from the draft’s, as the app does', () => {
    const call = buildTunedRefinePrompt({
      earlier: ['call at 5'],
      referenceDate: TODAY,
      state: { date: TODAY, endTime: '18:00', kind: 'event', startTime: '17:00', title: 'Call' },
      utterance: 'half an hour later',
    });
    const agreed = rowAgreement(
      call,
      { endTime: '+30m', kind: 'event', startTime: '+30m', title: 'Call' },
      { endTime: '18:30', kind: 'event', startTime: '17:30', title: 'Call' },
    );
    expect(agreed?.sameWorked).toBe(true);
    expect(agreed?.parts).toEqual({ endTime: true, kind: true, startTime: true, title: true });
  });

  it('holds a length said apart from a clock time that only reads the same', () => {
    // From 09:00, "20h" ends at 05:00 the next day; "05:00" written as a clock is an hour (no night).
    const shift = buildTunedPrompt({ phrase: 'shift from 9 for 20 hours', referenceDate: TODAY });
    const row = rowAgreement(
      shift,
      { endTime: '20h', kind: 'event', startTime: '09:00', title: 'Shift' },
      { endTime: '05:00', kind: 'event', startTime: '09:00', title: 'Shift' },
    );
    expect(row?.sameWorked).toBe(false);
    expect(row?.parts).toMatchObject({ endDate: false, endTime: false });
    const same = rowAgreement(
      shift,
      { endTime: '20h', kind: 'event', startTime: '09:00', title: 'Shift' },
      { endTime: '1200m', kind: 'event', startTime: '09:00', title: 'Shift' },
    );
    expect(same?.sameWorked).toBe(true);
  });

  it('counts an answer that is no draft as agreeing on nothing', () => {
    const row = rowAgreement(first, { date: '2026-11-13', title: 'Haircut' }, 'no');
    expect(row).toMatchObject({
      parts: { date: false, title: false },
      same: false,
      sameWorked: false,
      writtenAsSaid: false,
    });
    expect(rowAgreement('no prompt', {}, {})).toBeUndefined();
  });

  it('holds a finder sentence’s answer as written, field by field', () => {
    const prompt = buildTunedFinderPrompt({ phrase: 'an hour tomorrow', referenceDate: TODAY });
    const row = rowAgreement(
      prompt,
      { durationMinutes: 60, windowEndDate: '2026-11-13', windowStartDate: '2026-11-13' },
      { durationMinutes: 90, windowEndDate: '2026-11-13', windowStartDate: '2026-11-13' },
    );
    expect(row).toMatchObject({
      parts: { durationMinutes: false, windowEndDate: true, windowStartDate: true },
      same: false,
      sameWorked: false,
      writtenAsSaid: false,
    });
  });

  it('holds a question’s plan as written, field by field, though its prompt shows no today', () => {
    const prompt = buildTunedAskPrompt({ question: 'how often did I see Anna this year?' });
    const row = rowAgreement(
      prompt,
      { answer: 'count', when: 'this year', words: 'anna' },
      { answer: 'list', when: 'this year', words: 'anna' },
    );
    expect(row).toMatchObject({
      parts: { answer: false, when: true, words: true },
      same: false,
      sameWorked: false,
      span: 'none',
      writtenAsSaid: false,
    });
  });

  it('does not mind the order an answer’s parts come in', () => {
    const row = rowAgreement(
      first,
      { date: '2026-11-13', repeat: { byDay: ['MO'], freq: 'weekly' }, title: 'Haircut' },
      // As a model writes it: the tuned arm's order, not the alphabet's.
      JSON.parse(
        '{"title":"Haircut","date":"2026-11-13","repeat":{"freq":"weekly","byDay":["MO"]}}',
      ),
    );
    expect(row).toMatchObject({ same: true, sameWorked: true });
  });
});

describe('totalsOf', () => {
  it('counts the rows, each part, and the date by where the day to learn lies', () => {
    const rows = [
      rowAgreement(first, { date: '23', title: 'Haircut' }, { date: '23', title: 'Haircut' }),
      rowAgreement(
        first,
        { date: '03-14', title: 'Party' },
        { date: '2026-03-14', title: 'Party' },
      ),
      rowAgreement(first, { title: 'Call' }, { title: 'Call mum' }),
    ].flatMap((row) => row ?? []);
    expect(totalsOf(rows)).toEqual({
      byPart: { date: { agree: 1, rows: 2 }, title: { agree: 2, rows: 3 } },
      bySpan: {
        beyond: { agree: 0, rows: 1 },
        listed: { agree: 1, rows: 1 },
        none: { agree: 1, rows: 1 },
        past: { agree: 0, rows: 0 },
      },
      rows: 3,
      same: 1,
      sameWorked: 1,
      writtenAsSaid: { rows: 2, sameWorked: 1 },
    });
  });
});

describe('rowAgreement — capture', () => {
  const text =
    'Dinner at Café Mira on Friday the 13th at 7:30, the summit on 15 January in Rotterdam.';
  const prompt = buildTunedCapturePrompt({ referenceDate: TODAY, text });

  it('holds the events as the app reads them, so a day written two ways agrees', () => {
    expect(isCapturePrompt(prompt)).toBe(true);
    expect(isCapturePrompt(first)).toBe(false);
    const want = {
      events: [
        { date: '11-13', location: 'Café Mira', startTime: '19:30', title: 'Dinner' },
        { date: '01-15', location: 'Rotterdam', title: 'Summit' },
      ],
    };
    const got = {
      events: [
        { date: '2026-11-13', location: 'Café Mira', startTime: '19:30', title: 'Dinner' },
        { date: '2027-01-15', location: 'Rotterdam', title: 'Summit' },
      ],
    };
    expect(rowAgreement(prompt, want, got)).toEqual({
      parts: {
        date: true,
        endDate: true,
        events: true,
        location: true,
        times: true,
        title: true,
      },
      same: false,
      sameWorked: true,
      span: 'none',
      writtenAsSaid: false,
    });
  });

  it('counts an event missed, and a place the text does not hold is none', () => {
    const want = { events: [{ date: '01-15', location: 'Rotterdam', title: 'Summit' }] };
    const row = rowAgreement(prompt, want, {
      events: [{ date: '01-15', location: 'Amsterdam', title: 'Summit' }, { title: 'Dinner' }],
    });
    // The second has no day and is no event; Amsterdam is nowhere in the text.
    expect(row?.parts).toMatchObject({ events: true, location: false });
    expect(rowAgreement(prompt, want, { events: [] })?.parts).toMatchObject({ events: false });
  });
});
