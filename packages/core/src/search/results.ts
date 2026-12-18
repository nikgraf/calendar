import { Schema } from 'effect';
import { addDaysToPlainDate, toZonedDateTime } from '../time/convert.ts';
import { daySpanRange, type UtcRange } from '../time/ranges.ts';
import { Temporal } from '../time/temporal.ts';
import { EventRecord, TaskRecord } from '../types.ts';

/**
 * How many years either side of today search reads Apple events and walks
 * an endless series. Stored events are searched whatever their age, but
 * EventKit answers only bounded reads, and a series that never ends needs
 * an end to look for its next occurrence.
 */
export const SEARCH_WINDOW_YEARS = 2;

/** Results per group; a group's `total` says how many matched. */
export const SEARCH_GROUP_LIMIT = 50;

/**
 * Up to this many hits are listed first ("Best matches"), when they match
 * better than every hit below them…
 */
export const SEARCH_BEST_LIMIT = 3;

/** …when a search finds more than this many: a short list is read whole anyway. */
const SEARCH_BEST_FROM = 6;

export class EventSearchHit extends Schema.Class<EventSearchHit, { readonly brand: unique symbol }>(
  'EventSearchHit',
)({
  /** The occurrence to show and open: for a series, its next one, else its latest past one. */
  event: EventRecord,
  /** The event repeats: `event` stands for every matching occurrence of its series. */
  repeating: Schema.Boolean,
}) {}

export const EventSearchGroup = Schema.Struct({
  hits: Schema.Array(EventSearchHit),
  /** Matches before the cap: more than `hits.length` when the group was cut short. */
  total: Schema.Finite,
});
export type EventSearchGroup = typeof EventSearchGroup.Type;

export const TaskSearchGroup = Schema.Struct({
  tasks: Schema.Array(TaskRecord),
  /** Matches before the cap: more than `tasks.length` when the group was cut short. */
  total: Schema.Finite,
});
export type TaskSearchGroup = typeof TaskSearchGroup.Type;

/** One of the best matches: an event hit or a task. */
export const SearchBestHit = Schema.Union([
  Schema.Struct({ hit: EventSearchHit, kind: Schema.Literal('event') }),
  Schema.Struct({ kind: Schema.Literal('task'), task: TaskRecord }),
]);
export type SearchBestHit = typeof SearchBestHit.Type;

/** A person or place the last words typed start, offered as a filter. */
export const SearchSuggestion = Schema.Struct({
  /** How many items hold it. */
  count: Schema.Finite,
  kind: Schema.Literals(['person', 'place']),
  label: Schema.String,
  /** What the filter looks for: a guest's address, a place's text. */
  value: Schema.String,
  /** How many of the last words typed it stands for: taking it removes them. */
  words: Schema.Finite,
});
export type SearchSuggestion = typeof SearchSuggestion.Type;

/** A word typed that matched nothing, and the near spelling searched instead. */
export const SearchNearReading = Schema.Struct({ read: Schema.String, typed: Schema.String });

/**
 * What a search found, in the order the UIs list it: the best matches
 * (when there are many), events not over yet (soonest first), past events
 * (most recent first), then tasks (open ones by due day, undated ones,
 * then completed ones, latest first) — a best match is in no other group.
 * Beside them, the filters the last words typed could stand for, and the
 * words read as a near spelling.
 */
export const SearchResults = Schema.Struct({
  best: Schema.Array(SearchBestHit),
  near: Schema.Array(SearchNearReading),
  past: EventSearchGroup,
  suggestions: Schema.Array(SearchSuggestion),
  tasks: TaskSearchGroup,
  upcoming: EventSearchGroup,
});
export type SearchResults = typeof SearchResults.Type;

export const EMPTY_SEARCH_RESULTS: SearchResults = {
  best: [],
  near: [],
  past: { hits: [], total: 0 },
  suggestions: [],
  tasks: { tasks: [], total: 0 },
  upcoming: { hits: [], total: 0 },
};

/** [start of the day SEARCH_WINDOW_YEARS back, start of the day after as far ahead) in `timeZone`. */
export const searchWindow = (nowMs: number, timeZone: string): UtcRange => {
  const today = toZonedDateTime(nowMs, timeZone).toPlainDate();
  const first = today.subtract({ years: SEARCH_WINDOW_YEARS });
  const last = today.add({ years: SEARCH_WINDOW_YEARS });
  return daySpanRange(first, first.until(last).days + 1, timeZone);
};

type Timing = Pick<EventRecord, 'endDate' | 'endUtc' | 'isAllDay' | 'startDate' | 'startUtc'>;

/**
 * Not over yet, which makes an event or occurrence upcoming: an all-day one
 * until its last day ends in the zone whose date `today` is (its UTC
 * instants are midnight UTC, hours off the zone's day), a timed one until
 * it ends — one under way is the next occurrence, not a past one.
 */
export const isNotOver = (event: Timing, nowMs: number, today: string): boolean =>
  event.isAllDay && event.startDate !== undefined
    ? (event.endDate ?? addDaysToPlainDate(event.startDate, 1)) > today
    : event.endUtc > nowMs || event.startUtc >= nowMs;

/**
 * The instant `isNotOver` turns false: a timed event's end (its start,
 * for one that ends before it starts), an all-day one's last day's end
 * in `timeZone`.
 */
const overAt = (event: Timing, timeZone: string): number =>
  event.isAllDay && event.startDate !== undefined
    ? Temporal.PlainDate.from(
        event.endDate ?? addDaysToPlainDate(event.startDate, 1),
      ).toZonedDateTime({ timeZone }).epochMilliseconds
    : Math.max(event.endUtc, event.startUtc + 1);

/**
 * When results stop matching the clock: the soonest moment an event they
 * list as not over yet is over. It then belongs under Past, or its series
 * to its next occurrence, so a list left open looks again then. Every
 * Upcoming hit was not over when the results were built: one already over
 * at `nowMs` (it ended on the way) gives a moment already gone, to look
 * again at once. The best matches mix both kinds, so only those still
 * ahead of `nowMs` count. Undefined when none listed is upcoming.
 */
export const searchResultsExpireAt = (
  results: SearchResults,
  nowMs: number,
  timeZone: string,
): number | undefined => {
  const ends = [
    ...results.upcoming.hits.map((hit) => overAt(hit.event, timeZone)),
    ...results.best
      .flatMap((entry) => (entry.kind === 'event' ? [overAt(entry.hit.event, timeZone)] : []))
      .filter((end) => end > nowMs),
  ];
  return ends.length === 0 ? undefined : Math.min(...ends);
};

/** When the event starts on the zone's clock: an all-day one at its first day's start there. */
const startKey = (event: Timing, timeZone: string): number =>
  event.isAllDay && event.startDate !== undefined
    ? Temporal.PlainDate.from(event.startDate).toZonedDateTime({ timeZone }).epochMilliseconds
    : event.startUtc;

/** Case-insensitive first, then exact: the same order on every machine (no locale). */
const compareText = (a: string, b: string): number => {
  const left = a.toLowerCase();
  const right = b.toLowerCase();
  return left < right ? -1 : left > right ? 1 : a < b ? -1 : a > b ? 1 : 0;
};

/** The same event under one account and calendar: the last tie-break. */
const compareIdentity = (a: EventRecord, b: EventRecord): number =>
  compareText(a.accountId, b.accountId) ||
  compareText(a.calendarId, b.calendarId) ||
  compareText(a.id, b.id);

/** All occurrences of one series share their master: Google's or EventKit's series id. */
const seriesKey = (event: EventRecord): string | undefined =>
  event.recurringEventId === undefined
    ? undefined
    : `${event.accountId}\u0000${event.calendarId}\u0000${event.recurringEventId}`;

const DONE = 2;
const UNDATED = 1;
const DATED = 0;

const taskRank = (task: TaskRecord): number =>
  task.status === 'completed' ? DONE : task.dueDate === undefined ? UNDATED : DATED;

/**
 * Open tasks by due day (timed before untimed on a day, as the views list
 * them), then the undated ones, then completed ones, latest first.
 */
const compareTasks = (a: TaskRecord, b: TaskRecord): number => {
  const rank = taskRank(a) - taskRank(b);
  if (rank !== 0) {
    return rank;
  }
  const order =
    taskRank(a) === DATED
      ? compareText(a.dueDate ?? '', b.dueDate ?? '') ||
        Number(a.dueTime === undefined) - Number(b.dueTime === undefined) ||
        compareText(a.dueTime ?? '', b.dueTime ?? '')
      : taskRank(a) === DONE
        ? (b.completedAt ?? Number.NEGATIVE_INFINITY) - (a.completedAt ?? Number.NEGATIVE_INFINITY)
        : 0;
  return (
    order ||
    compareText(a.title, b.title) ||
    compareText(a.accountId, b.accountId) ||
    compareText(a.listId, b.listId) ||
    compareText(a.id, b.id)
  );
};

/** A task's day on the zone's clock, for nearness to today: undated ones are farthest. */
const taskDayKey = (task: TaskRecord, timeZone: string): number =>
  task.dueDate === undefined
    ? Number.POSITIVE_INFINITY
    : Temporal.PlainDate.from(task.dueDate).toZonedDateTime({ timeZone }).epochMilliseconds;

type Entry =
  | { readonly hit: EventSearchHit; readonly kind: 'event'; readonly start: number }
  | { readonly kind: 'task'; readonly start: number; readonly task: TaskRecord };

/**
 * Orders, collapses and caps what matched a search. All matching
 * occurrences of one series become one hit: the next occurrence not over
 * yet, else the latest past one. A hit is upcoming until it is over
 * (`isNotOver`), in `timeZone` for all-day ones. When more than
 * SEARCH_BEST_FROM match, the few that score better than the rest
 * (`eventScore`, `taskScore`: higher is better, 0 is no score) come
 * first, and leave their groups.
 */
export const buildSearchResults = ({
  events,
  eventScore = () => 0,
  limit = SEARCH_GROUP_LIMIT,
  near = [],
  nowMs,
  suggestions = [],
  tasks,
  taskScore = () => 0,
  timeZone,
}: {
  readonly events: ReadonlyArray<EventRecord>;
  readonly eventScore?: (event: EventRecord) => number;
  readonly limit?: number;
  readonly near?: SearchResults['near'];
  readonly nowMs: number;
  readonly suggestions?: SearchResults['suggestions'];
  readonly tasks: ReadonlyArray<TaskRecord>;
  readonly taskScore?: (task: TaskRecord) => number;
  readonly timeZone: string;
}): SearchResults => {
  const today = toZonedDateTime(nowMs, timeZone).toPlainDate().toString();
  const keyed = events.map((event) => ({
    event,
    start: startKey(event, timeZone),
    upcoming: isNotOver(event, nowMs, today),
  }));
  type Keyed = (typeof keyed)[number];
  const soonestFirst = (a: Keyed, b: Keyed): number =>
    a.start - b.start ||
    Number(b.event.isAllDay) - Number(a.event.isAllDay) ||
    compareText(a.event.title, b.event.title) ||
    compareIdentity(a.event, b.event);
  const latestFirst = (a: Keyed, b: Keyed): number =>
    b.start - a.start ||
    compareText(a.event.title, b.event.title) ||
    compareIdentity(a.event, b.event);

  const hits: Array<{ readonly entry: Keyed; readonly repeating: boolean }> = [];
  const series = new Map<string, Array<Keyed>>();
  for (const entry of keyed) {
    const key = seriesKey(entry.event);
    if (key === undefined) {
      hits.push({ entry, repeating: false });
    } else {
      const occurrences = series.get(key);
      if (occurrences) {
        occurrences.push(entry);
      } else {
        series.set(key, [entry]);
      }
    }
  }
  for (const occurrences of series.values()) {
    const next = occurrences.filter((entry) => entry.upcoming).sort(soonestFirst)[0];
    const chosen = next ?? [...occurrences].sort(latestFirst)[0];
    if (chosen) {
      hits.push({ entry: chosen, repeating: true });
    }
  }

  const best = bestOf({
    entries: [
      ...hits.map(({ entry, repeating }): Entry => ({
        hit: EventSearchHit.make({ event: entry.event, repeating }),
        kind: 'event',
        start: entry.start,
      })),
      ...tasks.map((task): Entry => ({ kind: 'task', start: taskDayKey(task, timeZone), task })),
    ],
    eventScore,
    nowMs,
    taskScore,
  });
  const inBest = new Set(
    best.map((entry) => (entry.kind === 'event' ? entry.hit.event : entry.task)),
  );

  const group = (
    entries: ReadonlyArray<{ readonly entry: Keyed; readonly repeating: boolean }>,
  ): EventSearchGroup => ({
    hits: entries
      .slice(0, limit)
      .map(({ entry, repeating }) => EventSearchHit.make({ event: entry.event, repeating })),
    total: entries.length,
  });
  const rest = hits.filter(({ entry }) => !inBest.has(entry.event));
  const sortedTasks = tasks.filter((task) => !inBest.has(task)).sort(compareTasks);
  return {
    best: best.map((entry) =>
      entry.kind === 'event'
        ? { hit: entry.hit, kind: 'event' }
        : { kind: 'task', task: entry.task },
    ),
    near,
    past: group(
      rest.filter(({ entry }) => !entry.upcoming).sort((a, b) => latestFirst(a.entry, b.entry)),
    ),
    suggestions,
    tasks: { tasks: sortedTasks.slice(0, limit), total: sortedTasks.length },
    upcoming: group(
      rest.filter(({ entry }) => entry.upcoming).sort((a, b) => soonestFirst(a.entry, b.entry)),
    ),
  };
};

/**
 * The entries that match better than all the rest, when there are more
 * than SEARCH_BEST_FROM: the longest run of the best-scored, up to
 * SEARCH_BEST_LIMIT, that the next entry does not equal. When every hit
 * matches alike ("lunch" in every title) none stands out, and the groups'
 * own order says enough. Nearest now first among them.
 */
const bestOf = ({
  entries,
  eventScore,
  nowMs,
  taskScore,
}: {
  readonly entries: ReadonlyArray<Entry>;
  readonly eventScore: (event: EventRecord) => number;
  readonly nowMs: number;
  readonly taskScore: (task: TaskRecord) => number;
}): ReadonlyArray<Entry> => {
  if (entries.length <= SEARCH_BEST_FROM) {
    return [];
  }
  const scored = entries
    .map((entry) => ({
      entry,
      score: entry.kind === 'event' ? eventScore(entry.hit.event) : taskScore(entry.task),
    }))
    .sort((a, b) => b.score - a.score);
  let size = Math.min(SEARCH_BEST_LIMIT, scored.length);
  while (size > 0) {
    const kept = scored[size - 1];
    if (kept === undefined || (scored[size]?.score ?? 0) < kept.score) {
      break;
    }
    size -= 1;
  }
  const title = (entry: Entry) =>
    entry.kind === 'event' ? entry.hit.event.title : entry.task.title;
  // An undated task is farthest from now, after every dated entry.
  const distance = (entry: Entry) =>
    Number.isFinite(entry.start) ? Math.abs(entry.start - nowMs) : Number.MAX_VALUE;
  return scored
    .slice(0, size)
    .sort(
      (a, b) =>
        b.score - a.score ||
        distance(a.entry) - distance(b.entry) ||
        compareText(title(a.entry), title(b.entry)),
    )
    .map(({ entry }) => entry);
};
