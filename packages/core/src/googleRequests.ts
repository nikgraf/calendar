import { Schema } from 'effect';
import { Temporal } from './time/temporal.ts';

/**
 * The Google APIs the apps ask, each with request limits of its own that
 * every install shares (one Google Cloud project). `people` is the API
 * behind Google Contacts.
 */
export const GOOGLE_APIS = ['calendar', 'people', 'tasks'] as const;
export type GoogleApi = (typeof GOOGLE_APIS)[number];

/** One of Google's days, and how many answers each API gave this device on it. */
export const GoogleRequestDay = Schema.Struct({
  calendar: Schema.Finite,
  /** 'YYYY-MM-DD' in Google's zone, not the device's. */
  day: Schema.String,
  people: Schema.Finite,
  tasks: Schema.Finite,
});
export type GoogleRequestDay = typeof GoogleRequestDay.Type;

/**
 * Where Google's day turns: its per-day limits "reset at midnight Pacific
 * Time" (docs.cloud.google.com/docs/quotas/overview, read 2026-12-29), so
 * the counts are kept by that day and can be held against a limit.
 */
const GOOGLE_DAY_ZONE = 'America/Los_Angeles';

/** How many of Google's days the counts are kept for, the running one included. */
export const GOOGLE_REQUEST_DAYS = 7;

export interface GoogleDay {
  /** 'YYYY-MM-DD'. */
  readonly day: string;
  /** The first instant of the next day, in milliseconds since 1970. */
  readonly endsAt: number;
  /** The oldest day still kept beside this one. */
  readonly firstKept: string;
  readonly startsAt: number;
}

/** Google's day at an instant. */
export const googleDayAt = (epochMs: number): GoogleDay => {
  const date = Temporal.Instant.fromEpochMilliseconds(epochMs)
    .toZonedDateTimeISO(GOOGLE_DAY_ZONE)
    .toPlainDate();
  return {
    day: date.toString(),
    endsAt: date.add({ days: 1 }).toZonedDateTime(GOOGLE_DAY_ZONE).epochMilliseconds,
    firstKept: date.subtract({ days: GOOGLE_REQUEST_DAYS - 1 }).toString(),
    startsAt: date.toZonedDateTime(GOOGLE_DAY_ZONE).epochMilliseconds,
  };
};

const isGoogleApi = (api: string): api is GoogleApi => GOOGLE_APIS.some((known) => known === api);

/**
 * The stored counts as the diagnostics show them: one entry per day,
 * newest first. `today` comes first also when nothing was counted on it,
 * and a day outside the kept ones (a device whose clock was wrong for a
 * while) is left out, as is a row of an API this build does not know.
 */
export const googleRequestDays = (
  rows: ReadonlyArray<{ readonly api: string; readonly count: number; readonly day: string }>,
  today: GoogleDay,
): ReadonlyArray<GoogleRequestDay> => {
  const days = new Map<string, Record<GoogleApi, number>>([
    [today.day, { calendar: 0, people: 0, tasks: 0 }],
  ]);
  for (const row of rows) {
    if (row.day < today.firstKept || row.day > today.day || !isGoogleApi(row.api)) {
      continue;
    }
    const counts = days.get(row.day) ?? { calendar: 0, people: 0, tasks: 0 };
    days.set(row.day, { ...counts, [row.api]: counts[row.api] + row.count });
  }
  return [...days]
    .sort(([left], [right]) => (left < right ? 1 : -1))
    .map(([day, counts]) => ({ ...counts, day }));
};

/** "Mon, Dec 28", and "Mon, Dec 28 (so far)" for the day still `running`: a counted day as its row names it. */
export const googleRequestDayLabel = (day: string, running: boolean): string => {
  const label = Temporal.PlainDate.from(day).toLocaleString('en-US', {
    day: 'numeric',
    month: 'short',
    weekday: 'short',
  });
  return running ? `${label} (so far)` : label;
};

const count = (value: number): string => value.toLocaleString('en-US');

/** A day's counts as the Mac's table cells and the iPhone's line show them: Calendar, Tasks, Contacts. */
export const googleRequestCells = (
  day: GoogleRequestDay,
): readonly [calendar: string, tasks: string, contacts: string] => [
  count(day.calendar),
  count(day.tasks),
  count(day.people),
];

/** "Calendar 412 · Tasks 96 · Contacts 4": a day's counts on one line. */
export const googleRequestLine = (day: GoogleRequestDay): string => {
  const [calendar, tasks, contacts] = googleRequestCells(day);
  return `Calendar ${calendar} · Tasks ${tasks} · Contacts ${contacts}`;
};

/** What the numbers are, under the section on either app. */
export const googleRequestsCopy = (device: 'iPhone' | 'Mac'): string =>
  `How many requests from this ${device} Google answered, by day, for the last week. ` +
  'A day here is Google’s: it starts at midnight Pacific Time, when its daily limits start over. ' +
  'Maytide sends these numbers nowhere.';
