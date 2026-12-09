import { describe, expect, it, vi } from 'vite-plus/test';
import { expandRecurringEvent, occurrenceStartNear } from '../recurrence/expand.ts';
import { recurrenceMasterOf } from '../recurrence/window.ts';
import { plainDateToUtcMs, toZonedDateTime } from '../time/convert.ts';
import { daySpanRange } from '../time/ranges.ts';
import { Temporal } from '../time/temporal.ts';
import { EventRecord } from '../types.ts';
import { eventInDateRange } from './query.ts';
import { isNotOver, searchWindow } from './results.ts';
import { seriesOccurrencesIn, seriesSearchOccurrences } from './series.ts';

// The expander as it is, counted: how often a walk asks the rule where its
// next occurrence starts, how many spans it has expanded and how many
// occurrences they draw is what a search costs.
vi.mock(import('../recurrence/expand.ts'), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    expandRecurringEvent: vi.fn(actual.expandRecurringEvent),
    occurrenceStartNear: vi.fn(actual.occurrenceStartNear),
  };
});

const VIENNA = 'Europe/Vienna';
const NEW_YORK = 'America/New_York';
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** The instant a wall-clock time names in a zone. */
const at = (wall: string, zone = VIENNA): number =>
  Temporal.PlainDateTime.from(wall).toZonedDateTime(zone).epochMilliseconds;

// The Saturday evening before Vienna leaves summer time.
const now = at('2026-10-24T18:00');

const master = (start: number, recurrence: ReadonlyArray<string>, minutes = 15) =>
  EventRecord.make({
    accountId: 'acc',
    calendarId: 'cal',
    endUtc: start + minutes * MINUTE,
    etag: null,
    id: 'series',
    isAllDay: false,
    recurrence,
    startTimeZone: VIENNA,
    startUtc: start,
    status: 'confirmed',
    syncedAt: 0,
    syncStatus: 'synced',
    title: 'Series',
    updatedAt: 0,
  });

/** An all-day series from `startDate`, each occurrence `days` long. */
const allDay = (startDate: string, recurrence: ReadonlyArray<string>, days = 1) => {
  const endDate = Temporal.PlainDate.from(startDate).add({ days }).toString();
  return EventRecord.make({
    ...master(0, recurrence),
    endDate,
    endUtc: plainDateToUtcMs(endDate),
    isAllDay: true,
    startDate,
    startTimeZone: undefined,
    startUtc: plainDateToUtcMs(startDate),
  });
};

const occurrences = (
  series: EventRecord,
  options: {
    readonly nowMs?: number;
    readonly slots?: ReadonlySet<number>;
    readonly zone?: string;
  } = {},
) => {
  const nowMs = options.nowMs ?? now;
  const timeZone = options.zone ?? VIENNA;
  const window = searchWindow(nowMs, timeZone);
  return seriesSearchOccurrences(series, options.slots, {
    nowMs,
    rangeEndUtc: window.endUtc,
    rangeStartUtc: window.startUtc,
    timeZone,
  });
};

interface Asked {
  readonly accept?: (occurrence: EventRecord) => boolean;
  readonly from?: string;
  readonly nowMs?: number;
  readonly slots?: ReadonlySet<number>;
  readonly to?: string;
  readonly zone?: string;
}

/**
 * The walk as a search with days asks for it (`searchCalendar`): the range
 * of the days, else from the series' first occurrence to the end of the
 * search window, and each occurrence held to the days. Beside the pick,
 * what the walk cost: how often it asked the rule for its next occurrence,
 * the spans it had expanded and the occurrences they drew.
 */
const walked = (series: EventRecord, asked: Asked = {}) => {
  const nowMs = asked.nowMs ?? now;
  const timeZone = asked.zone ?? VIENNA;
  const range = {
    rangeEndUtc:
      asked.to === undefined
        ? searchWindow(nowMs, timeZone).endUtc
        : daySpanRange(Temporal.PlainDate.from(asked.to), 1, timeZone).endUtc,
    rangeStartUtc:
      asked.from === undefined
        ? series.startUtc - DAY
        : daySpanRange(Temporal.PlainDate.from(asked.from), 1, timeZone).startUtc,
  };
  const accept = (occurrence: EventRecord) =>
    eventInDateRange(occurrence, asked.from, asked.to, timeZone) &&
    (asked.accept?.(occurrence) ?? true);
  const expander = vi.mocked(expandRecurringEvent);
  const rule = vi.mocked(occurrenceStartNear);
  expander.mockClear();
  rule.mockClear();
  const picked = seriesSearchOccurrences(series, asked.slots, {
    accept,
    nowMs,
    timeZone,
    ...range,
  });
  const spans = expander.mock.results.length;
  // A refused span has no result: it drew nothing a pick could read.
  const drawn = expander.mock.results.reduce(
    (sum, result) => sum + (result.type === 'return' ? result.value.length : 0),
    0,
  );
  return { accept, asks: rule.mock.calls.length, drawn, nowMs, picked, range, spans, timeZone };
};

/**
 * The pick of a search with days, held against the rule itself: of every
 * occurrence in the range that the days accept, the first that is not
 * over, else the latest. Whatever stretch the walk expands, this is the
 * occurrence it has to come back with.
 */
const pickIn = (series: EventRecord, asked: Asked = {}): ReadonlyArray<EventRecord> => {
  const { accept, nowMs, picked, range, timeZone } = walked(series, asked);
  const today = toZonedDateTime(nowMs, timeZone).toPlainDate().toString();
  const all = seriesOccurrencesIn(series, asked.slots, range)
    .filter(accept)
    .sort((a, b) => a.startUtc - b.startUtc);
  const expected =
    all.find((occurrence) => isNotOver(occurrence, nowMs, today)) ??
    all.findLast((occurrence) => !isNotOver(occurrence, nowMs, today));
  expect(picked).toEqual(expected ? [expected] : []);
  return picked;
};

/** The spans the expander refused in the last walk. */
const refusals = () =>
  vi.mocked(expandRecurringEvent).mock.results.filter((result) => result.type === 'throw');

/** Only the occurrence that starts then may stand for the series. */
const only = (startUtc: number) => (occurrence: EventRecord) => occurrence.startUtc === startUtc;

describe('seriesSearchOccurrences', () => {
  it('finds the next occurrence of a series too frequent to expand over the window at once', () => {
    const hourly = master(at('2026-10-03T00:30'), ['RRULE:FREQ=HOURLY']);
    const window = searchWindow(now, VIENNA);
    // The whole window is past the expander's iteration cap...
    expect(() =>
      expandRecurringEvent(recurrenceMasterOf(hourly), window.startUtc, window.endUtc),
    ).toThrow();
    // ...so it is walked from now: 17:30 is over at 18:00, 18:30 is next.
    expect(occurrences(hourly)).toMatchObject([
      { id: `series__${String(at('2026-10-24T18:30'))}`, recurringEventId: 'series' },
    ]);
  });

  it('counts an occurrence under way as the next one', () => {
    const hourly = master(at('2026-10-03T00:30'), ['RRULE:FREQ=HOURLY'], 45);
    // 17:30–18:15 is still on at 18:00.
    expect(occurrences(hourly)).toMatchObject([{ startUtc: at('2026-10-24T17:30') }]);
  });

  it('falls back to the latest occurrence of a series that is over', () => {
    const weekly = master(at('2026-01-05T09:00'), ['RRULE:FREQ=WEEKLY;UNTIL=20260301T000000Z']);
    expect(occurrences(weekly)).toMatchObject([{ startUtc: at('2026-02-23T09:00') }]);
    const hourly = master(at('2025-01-01T00:30'), ['RRULE:FREQ=HOURLY;UNTIL=20250601T000000Z']);
    expect(occurrences(hourly)).toMatchObject([{ startUtc: Date.UTC(2025, 4, 31, 23, 30) }]);
  });

  it('leaves out the slots an override took over', () => {
    // Mondays at ten; Monday the 26th's slot belongs to an override.
    const weekly = master(at('2026-10-05T10:00'), ['RRULE:FREQ=WEEKLY'], 60);
    expect(occurrences(weekly, { slots: new Set([at('2026-10-26T10:00')]) })).toMatchObject([
      // The week after, past the clock change.
      { startUtc: at('2026-11-02T10:00') },
    ]);
  });

  it("keeps today's all-day occurrence in a zone behind UTC until the day ends there", () => {
    const daily = allDay('2026-10-01', ['RRULE:FREQ=DAILY']);
    // 21:00 in New York is already tomorrow in UTC, where today's occurrence ended.
    const evening = at('2026-10-24T21:00', NEW_YORK);
    expect(plainDateToUtcMs('2026-10-25')).toBeLessThan(evening);
    expect(occurrences(daily, { nowMs: evening, zone: NEW_YORK })).toMatchObject([
      { startDate: '2026-10-24' },
    ]);
  });

  it('has nothing to offer for a series without a rule, and throws for a broken one', () => {
    expect(occurrences(master(at('2026-10-05T10:00'), []))).toEqual([]);
    expect(() => occurrences(master(at('2026-10-05T10:00'), ['RRULE:FREQ=NEVER']))).toThrow();
  });
});

describe('seriesSearchOccurrences, inside the days of a search', () => {
  // Every morning at nine since 2018.
  const daily = master(at('2018-10-01T09:00'), ['RRULE:FREQ=DAILY']);

  it('finds days years back by the occurrence there: the latest one inside them', () => {
    expect(pickIn(daily, { from: '2020-03-10', to: '2020-03-10' })).toMatchObject([
      { startUtc: at('2020-03-10T09:00') },
    ]);
    expect(pickIn(daily, { from: '2020-03-01', to: '2020-03-31' })).toMatchObject([
      { startUtc: at('2020-03-31T09:00') },
    ]);
    // No first day: everything up to the last one.
    expect(pickIn(daily, { to: '2020-03-10' })).toMatchObject([
      { startUtc: at('2020-03-10T09:00') },
    ]);
  });

  it('finds days ahead by the first occurrence inside them', () => {
    expect(pickIn(daily, { from: '2028-05-17', to: '2028-05-17' })).toMatchObject([
      { startUtc: at('2028-05-17T09:00') },
    ]);
    expect(pickIn(daily, { from: '2027-01-01' })).toMatchObject([
      { startUtc: at('2027-01-01T09:00') },
    ]);
    // A last day years ahead, and one decades ahead (too many mornings to
    // hold the pick against): still the next one from now.
    expect(pickIn(daily, { to: '2036-12-07' })).toMatchObject([
      { startUtc: at('2026-10-25T09:00') },
    ]);
    expect(walked(daily, { to: '2106-12-07' }).picked).toMatchObject([
      { startUtc: at('2026-10-25T09:00') },
    ]);
    expect(pickIn(daily, { from: '2106-12-07', to: '2106-12-07' })).toMatchObject([
      { startUtc: at('2106-12-07T09:00') },
    ]);
  });

  it('finds the next one in days around now, and the latest once they are over', () => {
    // Today's at nine is over at six in the evening: tomorrow's is next.
    expect(pickIn(daily, { from: '2026-10-20', to: '2026-10-30' })).toMatchObject([
      { startUtc: at('2026-10-25T09:00') },
    ]);
    // Days that end today hold nothing ahead.
    expect(pickIn(daily, { from: '2026-10-20', to: '2026-10-24' })).toMatchObject([
      { startUtc: at('2026-10-24T09:00') },
    ]);
    // Days that ended at midnight, less than a day ago.
    expect(pickIn(daily, { from: '2026-10-20', to: '2026-10-23' })).toMatchObject([
      { startUtc: at('2026-10-23T09:00') },
    ]);
    expect(pickIn(daily, { from: '2026-10-25', to: '2026-10-25' })).toMatchObject([
      { startUtc: at('2026-10-25T09:00') },
    ]);
  });

  it('counts an occurrence that began inside past days and is still under way as the next one', () => {
    // From June the first for two hundred days, every year: this year's runs until December.
    const season = master(at('2018-06-01T09:00'), ['RRULE:FREQ=YEARLY'], 200 * 24 * 60);
    const under = { endUtc: at('2026-06-01T09:00') + 200 * DAY, startUtc: at('2026-06-01T09:00') };
    expect(under.endUtc).toBeGreaterThan(now);
    expect(pickIn(season, { from: '2026-06-01', to: '2026-06-01' })).toMatchObject([under]);
    expect(pickIn(season, { from: '2026-07-01', to: '2026-07-31' })).toMatchObject([under]);
    // A year earlier it is over.
    expect(pickIn(season, { from: '2025-06-01', to: '2025-06-30' })).toMatchObject([
      { startUtc: at('2025-06-01T09:00') },
    ]);

    // Three days long, every morning: the one still under way that touches
    // days ending the day before yesterday.
    const overlapping = master(at('2026-01-01T09:00'), ['RRULE:FREQ=DAILY'], 3 * 24 * 60);
    expect(pickIn(overlapping, { to: '2026-10-22' })).toMatchObject([
      { startUtc: at('2026-10-22T09:00') },
    ]);
    // Of the two that touch days ending yesterday, the earlier.
    expect(pickIn(overlapping, { from: '2026-10-01', to: '2026-10-23' })).toMatchObject([
      { startUtc: at('2026-10-22T09:00') },
    ]);
    // Days all of whose occurrences ended: the latest.
    expect(pickIn(overlapping, { from: '2026-10-01', to: '2026-10-20' })).toMatchObject([
      { startUtc: at('2026-10-20T09:00') },
    ]);
  });

  it('finds nothing in days the series does not reach', () => {
    const ended = master(at('2026-01-05T09:00'), ['RRULE:FREQ=WEEKLY;UNTIL=20260301T000000Z']);
    expect(pickIn(ended, { from: '2026-05-04', to: '2026-05-04' })).toEqual([]);
    expect(pickIn(ended, { from: '2027-05-03', to: '2027-05-09' })).toEqual([]);
    // Days it ended in: its last occurrence.
    expect(pickIn(ended, { from: '2026-02-01', to: '2026-06-01' })).toMatchObject([
      { startUtc: at('2026-02-23T09:00') },
    ]);
    // Days before it began, with and without a first day.
    expect(pickIn(ended, { from: '2025-12-01', to: '2025-12-31' })).toEqual([]);
    expect(pickIn(ended, { to: '2025-12-31' })).toEqual([]);
    // A weekly series on a day of the week it skips.
    expect(pickIn(daily, { from: '2020-03-10', to: '2020-03-09' })).toEqual([]);
    const mondays = master(at('2018-10-01T09:00'), ['RRULE:FREQ=WEEKLY']);
    expect(pickIn(mondays, { from: '2020-03-10', to: '2020-03-10' })).toEqual([]);
    expect(pickIn(mondays, { from: '2106-12-07', to: '2106-12-07' })).toEqual([]);
  });

  it('reads an all-day series by its dates in a zone behind UTC, and in one ahead', () => {
    const journal = allDay('2018-10-01', ['RRULE:FREQ=DAILY']);
    for (const zone of [NEW_YORK, 'Pacific/Auckland', 'Pacific/Honolulu']) {
      const evening = at('2026-10-24T21:00', zone);
      const day = (date: string) => pickIn(journal, { from: date, nowMs: evening, to: date, zone });
      expect(day('2020-03-10')).toMatchObject([{ startDate: '2020-03-10' }]);
      expect(day('2026-10-23')).toMatchObject([{ startDate: '2026-10-23' }]);
      // Today's is not over until the day ends there.
      expect(day('2026-10-24')).toMatchObject([{ startDate: '2026-10-24' }]);
      expect(day('2026-10-25')).toMatchObject([{ startDate: '2026-10-25' }]);
      expect(day('2028-05-17')).toMatchObject([{ startDate: '2028-05-17' }]);
      expect(
        pickIn(journal, { from: '2020-03-01', nowMs: evening, to: '2020-03-31', zone }),
      ).toMatchObject([{ startDate: '2020-03-31' }]);
      expect(pickIn(journal, { nowMs: evening, to: '2026-10-22', zone })).toMatchObject([
        { startDate: '2026-10-22' },
      ]);
    }
    // Three days long, weekly from a Thursday: the one that began the day
    // before yesterday still runs today, and stands for the days it began in.
    const retreat = allDay('2018-10-04', ['RRULE:FREQ=WEEKLY'], 3);
    const evening = at('2026-10-24T21:00', NEW_YORK);
    expect(
      pickIn(retreat, { from: '2026-10-22', nowMs: evening, to: '2026-10-22', zone: NEW_YORK }),
    ).toMatchObject([{ endDate: '2026-10-25', startDate: '2026-10-22' }]);
    expect(
      pickIn(retreat, { from: '2026-10-15', nowMs: evening, to: '2026-10-15', zone: NEW_YORK }),
    ).toMatchObject([{ startDate: '2026-10-15' }]);
  });

  it('leaves out the slots an override took over, wherever the days lie', () => {
    const slots = new Set([at('2020-03-10T09:00'), at('2028-05-17T09:00')]);
    expect(pickIn(daily, { from: '2020-03-10', slots, to: '2020-03-10' })).toEqual([]);
    expect(pickIn(daily, { from: '2020-03-08', slots, to: '2020-03-10' })).toMatchObject([
      { startUtc: at('2020-03-09T09:00') },
    ]);
    expect(pickIn(daily, { from: '2028-05-17', slots, to: '2028-05-17' })).toEqual([]);
    expect(pickIn(daily, { from: '2028-05-17', slots, to: '2028-05-20' })).toMatchObject([
      { startUtc: at('2028-05-18T09:00') },
    ]);
    // A fortnight of slots taken from tomorrow on: the walk goes on past them.
    const fortnight = new Set(
      Array.from(
        { length: 14 },
        (_, index) =>
          Temporal.PlainDate.from('2026-10-25')
            .add({ days: index })
            .toZonedDateTime({ plainTime: '09:00', timeZone: VIENNA }).epochMilliseconds,
      ),
    );
    expect(pickIn(daily, { slots: fortnight })).toMatchObject([
      { startUtc: at('2026-11-08T09:00') },
    ]);
    // And back past them, when the days end with the fortnight.
    expect(pickIn(daily, { from: '2026-10-25', slots: fortnight, to: '2026-11-07' })).toEqual([]);
    const before = new Set(
      Array.from(
        { length: 14 },
        (_, index) =>
          Temporal.PlainDate.from('2020-03-10')
            .subtract({ days: index })
            .toZonedDateTime({ plainTime: '09:00', timeZone: VIENNA }).epochMilliseconds,
      ),
    );
    expect(pickIn(daily, { slots: before, to: '2020-03-10' })).toMatchObject([
      { startUtc: at('2020-02-25T09:00') },
    ]);
  });

  it('reads an hourly series whose days are past the expander’s cap', () => {
    const hourly = master(at('2024-01-01T00:30'), ['RRULE:FREQ=HOURLY']);
    const upTo = daySpanRange(Temporal.PlainDate.from('2025-06-30'), 1, VIENNA).endUtc;
    expect(() => expandRecurringEvent(recurrenceMasterOf(hourly), hourly.startUtc, upTo)).toThrow();
    expect(pickIn(hourly, { to: '2025-06-30' })).toMatchObject([
      { startUtc: at('2025-06-30T23:30') },
    ]);
    expect(pickIn(hourly, { from: '2025-06-30', to: '2025-06-30' })).toMatchObject([
      { startUtc: at('2025-06-30T23:30') },
    ]);
    expect(pickIn(hourly, { from: '2028-05-17', to: '2028-05-17' })).toMatchObject([
      { startUtc: at('2028-05-17T00:30') },
    ]);
    // Eighty years of hours are too many to hold the pick against: the next one from now.
    expect(walked(hourly, { to: '2106-12-07' }).picked).toMatchObject([
      { startUtc: at('2026-10-24T18:30') },
    ]);
  });

  it('walks on in shorter spans once the expander refuses one', () => {
    // Only one occurrence may stand for the series, most of a year away.
    // The spans grow until one holds more hours than the expander draws;
    // it is retried a quarter as long, and the walk gets there in spans of
    // that length: refused once, and never again.
    const hourly = master(at('2024-10-01T00:30'), ['RRULE:FREQ=HOURLY']);
    const ahead = at('2027-10-09T12:30');
    expect(walked(hourly, { accept: only(ahead), from: '2026-10-24' }).picked).toMatchObject([
      { startUtc: ahead },
    ]);
    expect(refusals()).toHaveLength(1);
    const back = at('2025-11-09T12:30');
    expect(walked(hourly, { accept: only(back), to: '2026-10-24' }).picked).toMatchObject([
      { startUtc: back },
    ]);
    expect(refusals()).toHaveLength(1);
  });

  it('walks a rule that cannot name its next occurrence', () => {
    // No February has a thirtieth: the series is its first occurrence alone,
    // and asking the rule for the one after runs past the iteration cap.
    const once = master(at('2018-10-01T09:00'), ['RRULE:FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30']);
    for (const side of ['next', 'previous'] as const) {
      expect(() => occurrenceStartNear(recurrenceMasterOf(once), now, side)).toThrow();
    }
    expect(pickIn(once)).toMatchObject([{ startUtc: at('2018-10-01T09:00') }]);
    expect(pickIn(once, { from: '2018-10-01', to: '2018-10-01' })).toMatchObject([
      { startUtc: at('2018-10-01T09:00') },
    ]);
    expect(pickIn(once, { from: '2020-03-10', to: '2020-03-10' })).toEqual([]);
  });

  it('meets an occurrence without a length that starts where one span ends and the next begins', () => {
    // Midnight, no length, every day. The days begin at a midnight in
    // January 2028; the first is left out as the views leave it out (it
    // ends as the days begin), and the next seven belong to overrides. The
    // first span is eight days long: the one that may stand for the series
    // starts exactly on its far end.
    const midnight = master(at('2018-10-01T00:00'), ['RRULE:FREQ=DAILY'], 0);
    const slots = new Set(
      Array.from({ length: 7 }, (_, index) => at(`2028-01-${String(11 + index)}T00:00`)),
    );
    expect(pickIn(midnight, { from: '2028-01-10', slots, to: '2028-02-29' })).toMatchObject([
      { endUtc: at('2028-01-18T00:00'), startUtc: at('2028-01-18T00:00') },
    ]);
    // Back from the end of past days, the same seam.
    const past = new Set(
      Array.from({ length: 7 }, (_, index) => at(`2020-01-${String(24 + index)}T00:00`)),
    );
    expect(pickIn(midnight, { from: '2020-01-01', slots: past, to: '2020-01-30' })).toMatchObject([
      { startUtc: at('2020-01-23T00:00') },
    ]);
  });

  it('keeps to the range whatever `accept` lets through', () => {
    // Seventy days long, every month: two are under way now, both begun
    // after the range ended. Neither is inside it.
    const long = master(at('2018-10-01T09:00'), ['RRULE:FREQ=MONTHLY'], 70 * 24 * 60);
    const range = { rangeEndUtc: at('2026-07-01T00:00'), rangeStartUtc: at('2026-06-01T00:00') };
    expect(
      seriesSearchOccurrences(long, undefined, { nowMs: now, timeZone: VIENNA, ...range }),
    ).toMatchObject([{ startUtc: at('2026-06-01T09:00') }]);
    // An empty range holds nothing, and one that ends before it starts.
    for (const rangeEndUtc of [range.rangeStartUtc, range.rangeStartUtc - DAY]) {
      expect(
        seriesSearchOccurrences(daily, undefined, {
          nowMs: now,
          rangeEndUtc,
          rangeStartUtc: range.rangeStartUtc,
          timeZone: VIENNA,
        }),
      ).toEqual([]);
    }
  });
});

describe('what a walk costs', () => {
  const daily = master(at('2018-10-01T09:00'), ['RRULE:FREQ=DAILY']);
  const hourly = master(at('2018-10-01T00:30'), ['RRULE:FREQ=HOURLY']);
  const ended = master(at('2018-10-01T09:00'), ['RRULE:FREQ=DAILY;UNTIL=20231201T000000Z']);

  it('draws no more for days years away than for a search without days', () => {
    const plain = walked(daily);
    expect(plain.picked).toMatchObject([{ startUtc: at('2026-10-25T09:00') }]);
    // One span from yesterday evening on: a week and a day of mornings.
    expect(plain).toMatchObject({ asks: 1, drawn: 8, spans: 1 });
    // Expanded whole, as the walk once did, the same days are years of mornings.
    expect(
      expandRecurringEvent(recurrenceMasterOf(daily), at('2020-03-11T00:00'), now - DAY).length,
    ).toBeGreaterThan(2000);

    const asked: ReadonlyArray<Asked> = [
      { from: '2020-03-10', to: '2020-03-10' },
      { from: '2020-03-01', to: '2020-03-31' },
      { to: '2020-03-10' },
      { from: '2019-01-01', to: '2025-12-31' },
      { from: '2028-05-17', to: '2028-05-17' },
      { from: '2106-12-07', to: '2106-12-07' },
      { to: '2106-12-07' },
    ];
    for (const days of asked) {
      const cost = walked(daily, days);
      expect(cost.picked, JSON.stringify(days)).toHaveLength(1);
      // The walk for one not over, and for past days the walk back.
      expect(cost.spans, JSON.stringify(days)).toBeLessThanOrEqual(2);
      expect(cost.drawn, JSON.stringify(days)).toBeLessThanOrEqual(plain.drawn);
    }
    // One day is one span whatever the rule would name: it is not asked.
    expect(walked(daily, { from: '2020-03-10', to: '2020-03-10' })).toMatchObject({
      asks: 0,
      drawn: 1,
      spans: 2,
    });
    expect(walked(daily, { from: '2028-05-17', to: '2028-05-17' })).toMatchObject({
      asks: 0,
      drawn: 1,
      spans: 1,
    });
  });

  it('draws days of an hourly series, not the years between them and now', () => {
    // A week and a day of hours.
    const least = 8 * 24;
    const plain = walked(hourly);
    expect(plain.picked).toMatchObject([{ startUtc: at('2026-10-24T18:30') }]);
    expect(plain.drawn).toBeLessThanOrEqual(least);
    for (const days of [
      { from: '2020-03-10', to: '2020-03-10' },
      { to: '2020-03-10' },
      { from: '2028-05-17', to: '2028-05-17' },
      { to: '2106-12-07' },
    ]) {
      const cost = walked(hourly, days);
      expect(cost.picked, JSON.stringify(days)).toHaveLength(1);
      expect(cost.spans, JSON.stringify(days)).toBeLessThanOrEqual(2);
      expect(cost.drawn, JSON.stringify(days)).toBeLessThanOrEqual(least);
    }
  });

  it('goes straight to the last occurrence of a series that ended years ago', () => {
    const plain = walked(ended);
    expect(plain.picked).toMatchObject([{ startUtc: at('2023-11-30T09:00') }]);
    // Nothing ahead, confirmed by one span; then the one span that holds its last morning.
    expect(plain).toMatchObject({ asks: 2, drawn: 1, spans: 2 });
    expect(walked(ended, { from: '2019-01-01', to: '2025-12-31' })).toMatchObject({
      drawn: 1,
      spans: 2,
    });
    // Days it does not reach: two spans that draw nothing.
    expect(walked(ended, { from: '2025-03-10', to: '2025-03-10' })).toMatchObject({
      drawn: 0,
      picked: [],
      spans: 2,
    });
    // Days ahead of now hold nothing that is over: no walk back at all.
    expect(walked(ended, { from: '2028-05-17', to: '2028-05-17' })).toMatchObject({
      drawn: 0,
      picked: [],
      spans: 1,
    });
  });

  it('reaches a rare occurrence in one span, and gets past a run of taken slots in few', () => {
    // Once a year: the span ends just past the next one, wherever it lies.
    const yearly = master(at('2018-06-01T09:00'), ['RRULE:FREQ=YEARLY']);
    expect(walked(yearly)).toMatchObject({
      drawn: 1,
      picked: [{ startUtc: at('2027-06-01T09:00') }],
      spans: 1,
    });
    expect(walked(yearly, { to: '2026-10-01' })).toMatchObject({
      drawn: 1,
      picked: [{ startUtc: at('2026-06-01T09:00') }],
      spans: 2,
    });
    // Forty mornings from tomorrow on belong to overrides. Each span the
    // walk goes on with is four times as long as the last: a week and a
    // day, a month, then the one that holds the first morning left.
    const taken = new Set(
      Array.from(
        { length: 40 },
        (_, index) =>
          Temporal.PlainDate.from('2026-10-25')
            .add({ days: index })
            .toZonedDateTime({ plainTime: '09:00', timeZone: VIENNA }).epochMilliseconds,
      ),
    );
    expect(walked(daily, { slots: taken })).toMatchObject({
      picked: [{ startUtc: at('2026-12-04T09:00') }],
      spans: 3,
    });
  });
});

describe('seriesOccurrencesIn', () => {
  it('keeps an occurrence without a length that starts where one span ends and the next begins', () => {
    // Every midnight from June 2024. The range is expanded a year (366
    // days) at a time, and its second span begins on midnight, 1 January 2025.
    const midnight = master(at('2024-06-01T00:00'), ['RRULE:FREQ=DAILY'], 0);
    const range = { rangeEndUtc: at('2026-01-01T00:00'), rangeStartUtc: at('2024-01-01T00:00') };
    const starts = seriesOccurrencesIn(midnight, undefined, range).map(({ startUtc }) => startUtc);
    expect(starts).toContain(at('2025-01-01T00:00'));
    // 214 days of 2024 and all of 2025, each once.
    expect(starts).toHaveLength(214 + 365);
    expect(new Set(starts).size).toBe(starts.length);

    // Every half hour: a year of it is past the expander's cap, so the
    // spans are a quarter as long (91.5 days), each begun on a half hour.
    const halfHourly = master(at('2024-01-10T00:00'), ['RRULE:FREQ=MINUTELY;INTERVAL=30'], 0);
    const year = {
      rangeEndUtc: at('2024-01-01T00:00') + 366 * DAY,
      rangeStartUtc: at('2024-01-01T00:00'),
    };
    const drawn = seriesOccurrencesIn(halfHourly, undefined, year).map(({ startUtc }) => startUtc);
    expect(drawn).toContain(at('2024-01-01T00:00') + 91.5 * DAY);
    expect(drawn).toHaveLength((year.rangeEndUtc - at('2024-01-10T00:00')) / (30 * MINUTE));
    expect(refusals().length).toBeGreaterThan(0);
  });
});
