import { GeoLocation, plainDateToUtcMs, Temporal, toZonedDateTime } from '@calendar/core';
import { describe, expect, it } from 'vite-plus/test';
import {
  candidatePreviews,
  draftBox,
  draftOccurrences,
  eventDraftFromPrefill,
  prefillError,
  prefillRecurrence,
  previewOfPrefill,
  samePlace,
  todoPreview,
  wasPreview,
} from './draftPreview.ts';

const TZ = 'Europe/Vienna';
const dinner = {
  date: '2026-08-28',
  endTime: '20:00',
  isAllDay: false,
  startTime: '19:00',
  title: 'Dinner with Teo',
};
const wallClock = (date: string, time: string) =>
  Temporal.PlainDate.from(date).toZonedDateTime({
    plainTime: Temporal.PlainTime.from(time),
    timeZone: TZ,
  }).epochMilliseconds;
// A fortnight around the draft, as the grid would ask.
const range = { end: plainDateToUtcMs('2026-09-11'), start: plainDateToUtcMs('2026-08-24') };

describe('previewOfPrefill and draftOccurrences', () => {
  it('draws an event draft once, in its calendar color', () => {
    const preview = previewOfPrefill('d1', dinner, {
      color: '#3b82f6',
      focused: true,
      timeZone: TZ,
    });
    expect(preview).toMatchObject({
      color: '#3b82f6',
      focused: true,
      id: 'd1',
      item: 'event',
      title: 'Dinner with Teo',
    });
    expect(draftOccurrences([preview], range.start, range.end, TZ)).toEqual([
      {
        color: '#3b82f6',
        draftId: 'd1',
        endTime: '20:00',
        endUtc: wallClock('2026-08-28', '20:00'),
        focused: true,
        isAllDay: false,
        item: 'event',
        key: 'd1',
        kind: 'draft',
        repeats: false,
        startTime: '19:00',
        startUtc: wallClock('2026-08-28', '19:00'),
        title: 'Dinner with Teo',
      },
    ]);
  });

  it('draws nothing for a draft whose date or time is mid-edit, rather than throwing', () => {
    // Review: a cleared date field reached buildEventTimes and took the grid down.
    for (const broken of [
      { ...dinner, date: '' },
      { ...dinner, startTime: '' },
      { ...dinner, endTime: '1' },
    ]) {
      const preview = previewOfPrefill('d1', broken, {
        color: '#3b82f6',
        focused: true,
        timeZone: TZ,
      });
      expect(draftOccurrences([preview], range.start, range.end, TZ)).toEqual([]);
    }
  });

  it('leaves out a draft outside the range', () => {
    const preview = previewOfPrefill(
      'd1',
      { ...dinner, date: '2026-10-01' },
      { color: '#3b82f6', focused: false, timeZone: TZ },
    );
    expect(draftOccurrences([preview], range.start, range.end, TZ)).toEqual([]);
  });

  it('draws every occurrence of a repeating draft in the range, with the dates of an all-day one', () => {
    const weekly = previewOfPrefill(
      'd1',
      { ...dinner, recurrence: { freq: 'weekly' } },
      { color: '#3b82f6', focused: false, timeZone: TZ },
    );
    expect(weekly.recurrence).toEqual(['RRULE:FREQ=WEEKLY']);
    const occurrences = draftOccurrences([weekly], range.start, range.end, TZ);
    expect(occurrences.every((occurrence) => occurrence.repeats)).toBe(true);
    expect(occurrences.map((occurrence) => occurrence.key)).toEqual([
      `d1:${String(wallClock('2026-08-28', '19:00'))}`,
      `d1:${String(wallClock('2026-09-04', '19:00'))}`,
    ]);
    expect(
      occurrences.map((occurrence) =>
        toZonedDateTime(occurrence.startUtc, TZ).toPlainDate().toString(),
      ),
    ).toEqual(['2026-08-28', '2026-09-04']);

    const allDay = previewOfPrefill(
      'd2',
      { ...dinner, isAllDay: true, recurrence: { count: 2, freq: 'daily' } },
      { color: '#3b82f6', focused: false, timeZone: TZ },
    );
    expect(draftOccurrences([allDay], range.start, range.end, TZ)).toMatchObject([
      { endDate: '2026-08-29', isAllDay: true, startDate: '2026-08-28' },
      { endDate: '2026-08-30', isAllDay: true, startDate: '2026-08-29' },
    ]);
  });
});

describe('eventDraftFromPrefill', () => {
  it('builds the create the way Save would, with the rule the repeat fields give', () => {
    expect(
      eventDraftFromPrefill(
        { ...dinner, location: "Luigi's", recurrence: { count: 3, freq: 'weekly' } },
        { accountId: 'acc', calendarId: 'cal', timeZone: TZ },
      ),
    ).toEqual({
      accountId: 'acc',
      calendarId: 'cal',
      endUtc: wallClock('2026-08-28', '20:00'),
      isAllDay: false,
      location: "Luigi's",
      recurrence: ['RRULE:FREQ=WEEKLY;COUNT=3'],
      startTimeZone: TZ,
      startUtc: wallClock('2026-08-28', '19:00'),
      title: 'Dinner with Teo',
    });
    expect(prefillRecurrence(dinner, TZ)).toBeUndefined();
    expect(
      eventDraftFromPrefill(
        { ...dinner, isAllDay: true },
        { accountId: 'acc', calendarId: 'cal', timeZone: TZ },
      ),
    ).toMatchObject({ endDate: '2026-08-29', isAllDay: true, startDate: '2026-08-28' });
    // What the form held beyond the fields goes with the draft; guests only where the calendar can invite.
    const extras = {
      attendees: [{ email: 'anna@example.com' }],
      description: ' bring slides ',
      reminders: undefined,
    };
    expect(
      eventDraftFromPrefill(dinner, {
        accountId: 'acc',
        calendarId: 'cal',
        canInvite: true,
        extras,
        timeZone: TZ,
      }),
    ).toMatchObject({ attendees: [{ email: 'anna@example.com' }], description: 'bring slides' });
    expect(
      eventDraftFromPrefill(dinner, { accountId: 'acc', calendarId: 'cal', extras, timeZone: TZ }),
    ).not.toHaveProperty('attendees');
    expect(
      eventDraftFromPrefill(dinner, {
        accountId: 'acc',
        calendarId: 'cal',
        extras: { ...extras, visibility: 'private' },
        timeZone: TZ,
      }),
    ).toMatchObject({ visibility: 'private' });
    // A link carried in from a to-do: in a Google event's description, an Apple event's own.
    const linked = { ...extras, url: 'https://example.com/42' };
    const google = eventDraftFromPrefill(dinner, {
      accountId: 'acc',
      calendarId: 'cal',
      extras: linked,
      timeZone: TZ,
    });
    expect(google.description).toBe('bring slides\n\nhttps://example.com/42');
    expect(google).not.toHaveProperty('url');
    expect(
      eventDraftFromPrefill(dinner, {
        accountId: 'acc',
        calendarId: 'cal',
        extras: linked,
        provider: 'apple',
        timeZone: TZ,
      }),
    ).toMatchObject({ description: 'bring slides', url: 'https://example.com/42' });
    // Review: picked coordinates go with the draft, only while they match its text.
    const geo = GeoLocation.make({ lat: 48.2, lng: 16.4, source: "Luigi's" });
    const placed = { ...dinner, location: "Luigi's" };
    expect(
      eventDraftFromPrefill(placed, {
        accountId: 'acc',
        calendarId: 'cal',
        extras: { ...extras, geo },
        timeZone: TZ,
      }),
    ).toMatchObject({ geo: { lat: 48.2, lng: 16.4, source: "Luigi's" } });
    expect(
      eventDraftFromPrefill(
        { ...placed, location: 'Elsewhere' },
        {
          accountId: 'acc',
          calendarId: 'cal',
          extras: { ...extras, geo },
          timeZone: TZ,
        },
      ),
    ).not.toHaveProperty('geo');
  });

  it('says why a draft cannot be written, as Save would', () => {
    // Review: "Add all" wrote drafts Save would have refused.
    const context = { calendarKey: 'acc:cal', timeZone: TZ };
    expect(prefillError(dinner, context)).toBeUndefined();
    expect(prefillError({ ...dinner, title: ' ' }, context)).toBe(
      'A title and calendar are required.',
    );
    expect(prefillError({ ...dinner, endTime: '18:00' }, context)).toBeTruthy();
    expect(
      prefillError({ ...dinner, recurrence: { freq: 'weekly', untilDate: '2026-08-01' } }, context),
    ).toBe('The repeat must end on or after its first day.');
  });
});

describe('todoPreview', () => {
  const bank = { date: '2026-08-28', time: '10:15', title: 'Call the bank' };
  const shown = { color: undefined, focused: false, keepsTime: false, undated: false };

  it('draws a to-do on its day, as a stored to-do is, without a color on a list that has none', () => {
    const preview = todoPreview('d1', bank, shown)!;
    expect(preview).toMatchObject({ isAllDay: true, item: 'todo', kind: 'draft' });
    expect(preview).not.toHaveProperty('color');
    expect(draftOccurrences([preview], range.start, range.end, TZ)).toMatchObject([
      { endDate: '2026-08-29', isAllDay: true, item: 'todo', startDate: '2026-08-28' },
    ]);
  });

  it('draws it at its time, in the slot a stored reminder takes, where its list keeps one', () => {
    const preview = todoPreview('d1', bank, { ...shown, color: '#ff9500', keepsTime: true })!;
    expect(preview).toMatchObject({
      color: '#ff9500',
      endTime: '11:00',
      isAllDay: false,
      startTime: '10:15',
    });
    expect(draftOccurrences([preview], range.start, range.end, TZ)).toMatchObject([
      {
        endUtc: wallClock('2026-08-28', '11:00'),
        startUtc: wallClock('2026-08-28', '10:15'),
      },
    ]);
    // A reminder late in the day sits in the day's last slot, as its
    // stored block does, and still says its own time.
    const late = todoPreview('d2', { ...bank, time: '23:50' }, { ...shown, keepsTime: true })!;
    expect([late.startTime, late.endTime, late.dueTime]).toEqual(['23:15', '23:59', '23:50']);
    expect(draftOccurrences([late], range.start, range.end, TZ)).toMatchObject([
      { due: { date: '2026-08-28', time: '23:50' }, startUtc: wallClock('2026-08-28', '23:15') },
    ]);
  });

  it('puts a reminder’s row at its wall-clock time, as its stored block, even where the zone skips it', () => {
    // 02:15 on the spring-forward night does not exist in Vienna: an
    // instant would land at 03:15, the stored reminder's row sits at 02:15.
    const night = { end: plainDateToUtcMs('2026-04-01'), start: plainDateToUtcMs('2026-03-27') };
    const gap = todoPreview(
      'd1',
      { date: '2026-03-29', time: '02:15', title: 'Bank' },
      { ...shown, keepsTime: true },
    )!;
    const [occurrence] = draftOccurrences([gap], night.start, night.end, TZ);
    const day = Temporal.PlainDate.from('2026-03-29');
    expect(draftBox(occurrence!, 'k', day, TZ)).toEqual({
      endMinute: 180,
      id: 'k',
      startMinute: 135,
    });
    expect(draftBox(occurrence!, 'k', day.add({ days: 1 }), TZ)).toBeUndefined();
    // An event draft is placed by its instants, as a stored event is.
    const [event] = draftOccurrences(
      [previewOfPrefill('d2', dinner, { color: '#000', focused: false, timeZone: TZ })],
      range.start,
      range.end,
      TZ,
    );
    expect(draftBox(event!, 'e', Temporal.PlainDate.from('2026-08-28'), TZ)).toEqual({
      endMinute: 20 * 60,
      id: 'e',
      startMinute: 19 * 60,
    });
  });

  it('draws nothing for a to-do without a due day', () => {
    expect(todoPreview('d1', bank, { ...shown, undated: true })).toBeUndefined();
  });
});

describe('wasPreview', () => {
  it('is the draft as it stood, once, keyed apart from the draft itself', () => {
    const weekly = { ...dinner, recurrence: { freq: 'weekly' as const } };
    const was = wasPreview(
      previewOfPrefill('d1', weekly, { color: '#3b82f6', focused: true, timeZone: TZ }),
    );
    expect(was).toMatchObject({ focused: false, id: 'd1', kind: 'was', startTime: '19:00' });
    // Not at every occurrence of the repeat it had.
    expect(was).not.toHaveProperty('recurrence');
    expect(draftOccurrences([was], range.start, range.end, TZ)).toMatchObject([
      { draftId: 'd1', key: 'd1:was', kind: 'was', startUtc: wallClock('2026-08-28', '19:00') },
    ]);
  });

  it('is a to-do where it stood, on its day', () => {
    const was = wasPreview(
      todoPreview(
        'd2',
        { date: '2026-08-28', title: 'Bank' },
        { color: undefined, focused: true, keepsTime: false, undated: false },
      )!,
    );
    expect(draftOccurrences([was], range.start, range.end, TZ)).toMatchObject([
      { isAllDay: true, item: 'todo', key: 'd2:was', kind: 'was', startDate: '2026-08-28' },
    ]);
  });
});

/** Dinner's draft with some fields changed. */
const dinnerAt = (fields: Partial<typeof dinner> & { endDate?: string }) =>
  previewOfPrefill('d1', { ...dinner, ...fields }, { color: '#000', focused: false, timeZone: TZ });

/** A reminder at a time, on a list that keeps one. */
const reminderAt = (time: string) =>
  todoPreview(
    'd2',
    { date: '2026-08-28', time, title: 'Bank' },
    { color: undefined, focused: false, keepsTime: true, undated: false },
  );

describe('samePlace', () => {
  it('is the same days and, timed, the same hours, whatever else differs', () => {
    expect(samePlace(dinnerAt({}), dinnerAt({ title: 'Supper' }))).toBe(true);
    expect(samePlace(dinnerAt({}), dinnerAt({ startTime: '18:00' }))).toBe(false);
    expect(samePlace(dinnerAt({}), dinnerAt({ date: '2026-08-29' }))).toBe(false);
    expect(
      samePlace(dinnerAt({ isAllDay: true }), dinnerAt({ isAllDay: true, startTime: '08:00' })),
    ).toBe(true);
    expect(
      samePlace(dinnerAt({ isAllDay: true }), dinnerAt({ endDate: '2026-08-29', isAllDay: true })),
    ).toBe(false);
  });

  it('tells two late reminders apart that share the day’s last half hour', () => {
    expect(samePlace(reminderAt('23:40'), reminderAt('23:50'))).toBe(false);
    expect(samePlace(reminderAt('23:50'), reminderAt('23:50'))).toBe(true);
  });

  it('holds two items drawn nowhere as one place, and one drawn nowhere apart from any other', () => {
    expect(samePlace(undefined, undefined)).toBe(true);
    expect(samePlace(undefined, dinnerAt({}))).toBe(false);
  });
});

describe('candidatePreviews', () => {
  const slots = [
    { date: '2026-08-28', endTime: '10:30', startTime: '10:00' },
    { date: '2026-08-28', endTime: '11:30', startTime: '11:00' },
    { date: '2026-08-29', endTime: '09:30', startTime: '09:00' },
  ];
  const draft = {
    id: 'd1',
    item: { kind: 'event' as const, prefill: { ...dinner, endTime: '10:30', startTime: '10:00' } },
    slots,
  };

  it('offers every slot but the one the form sits in, titled as the form is', () => {
    const previews = candidatePreviews(
      draft,
      { ...draft.item.prefill, title: 'Focus' },
      { color: '#123456' },
    );
    expect(previews.map((preview) => preview.startTime)).toEqual(['11:00', '09:00']);
    expect(previews[0]).toMatchObject({
      color: '#123456',
      date: '2026-08-28',
      focused: false,
      id: 'd1',
      isAllDay: false,
      kind: 'candidate',
      slot: slots[1],
      title: 'Focus',
    });
  });

  it('offers them all once the form moved off every slot', () => {
    expect(candidatePreviews(draft, dinner, { color: '#123456' })).toHaveLength(3);
  });

  it('is nothing for a draft without slots', () => {
    expect(candidatePreviews({ id: 'd2', item: draft.item }, dinner, { color: '#123456' })).toEqual(
      [],
    );
  });

  it('draws as blocks keyed by slot, the slot carried for the click', () => {
    const previews = candidatePreviews(draft, draft.item.prefill, { color: '#123456' });
    const occurrences = draftOccurrences(
      previews,
      plainDateToUtcMs('2026-08-27'),
      plainDateToUtcMs('2026-08-30'),
      TZ,
    );
    expect(occurrences.map((occurrence) => occurrence.key)).toEqual([
      'd1:slot:2026-08-28T11:00',
      'd1:slot:2026-08-29T09:00',
    ]);
    expect(occurrences[0]).toMatchObject({
      draftId: 'd1',
      focused: false,
      kind: 'candidate',
      slot: slots[1],
    });
    expect(occurrences[0]?.startUtc).toBe(wallClock('2026-08-28', '11:00'));
  });
});
