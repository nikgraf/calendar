import {
  calendarKey,
  daySpanRange,
  engineZoneId,
  type EventRecord,
  queryTerms,
  SEARCH_WINDOW_YEARS,
  searchQueryFromText,
  type SearchQuery,
  searchWindow,
  taskListKeyOf,
  type TaskRecord,
  Temporal,
} from '@calendar/core';
import { searchCalendar } from '@calendar/sync/search';
import { Clock, Effect } from 'effect';
import type { ToolInput } from '../contract.ts';
import { type EventDto, type TaskDto, toEventDto, toTaskDto } from '../dto.ts';
import { canSeeDetails } from '../policy.ts';
import { type Directory, resolveCalendarFilter, resolveTaskListFilter } from '../resolve.ts';
import { isIsoDate } from '../times.ts';
import { invalid } from './limits.ts';
import { zoneFor } from './read.ts';

/** Each word of a query scans the index's whole vocabulary on the main thread. */
const MAX_QUERY = 200;

/** What `search` answers: the app's groups, as the shapes agents read. */
export interface SearchAnswer {
  readonly best: ReadonlyArray<{ readonly event: EventDto } | { readonly task: TaskDto }>;
  readonly past: ReadonlyArray<EventDto>;
  readonly tasks: ReadonlyArray<TaskDto>;
  readonly timeZone: string;
  /** A group held more than it lists. */
  readonly truncated?: true;
  readonly upcoming: ReadonlyArray<EventDto>;
}

/**
 * The app's search (`searchCalendar`, the text index over everything
 * stored) held to one agent's grant. The index knows no caller: its
 * corpus is every visible calendar and list, so everything it answers
 * that was computed over the whole corpus would tell an agent about text
 * it may not read. Three things keep that out:
 *
 * - The calendars and lists the agent may read in full go into the query
 *   itself, so hits, the one hit per series, the best matches and the
 *   totals are all computed over those alone. An empty set never reaches
 *   the query, where it would mean "any": that side is not searched.
 * - Words are met as typed (`exact`). A near spelling is tried only for a
 *   word no item of the corpus holds, and read as the spelling most items
 *   hold: which hits come back would depend on words in calendars the
 *   grant hides.
 * - `suggestions` and `near` are counted over the whole corpus and are
 *   not returned.
 */
export const search = (directory: Directory, input: ToolInput<'search'>) =>
  Effect.gen(function* () {
    const timeZone = yield* zoneFor(input.timeZone, directory);
    for (const day of [input.fromDate, input.toDate]) {
      if (day !== undefined && !isIsoDate(day)) {
        return yield* invalid('fromDate and toDate must be real dates in YYYY-MM-DD form.');
      }
    }
    if (
      input.fromDate !== undefined &&
      input.toDate !== undefined &&
      input.toDate < input.fromDate
    ) {
      return yield* invalid('toDate must not be before fromDate.');
    }
    // Days stop at the search window's end. The cap on a last day dates from
    // a walk from now to it (fifty weekly series far off took four seconds);
    // since #411 a walk goes only as far as its answer. Without a last day a
    // series is looked for up to that end, so a first day past it would
    // answer without any repeating event: refused too.
    const zone = engineZoneId(timeZone);
    const now = yield* Clock.currentTimeMillis;
    const windowEnd = searchWindow(now, zone).endUtc;
    for (const day of [input.fromDate, input.toDate]) {
      if (
        day !== undefined &&
        daySpanRange(Temporal.PlainDate.from(day), 1, zone).endUtc > windowEnd
      ) {
        return yield* invalid(
          `fromDate and toDate may be at most ${SEARCH_WINDOW_YEARS} years from today. Without them every day is searched, for a repeating event up to ${SEARCH_WINDOW_YEARS} years ahead.`,
        );
      }
    }
    if (input.query.length > MAX_QUERY) {
      return yield* invalid(`query may be at most ${MAX_QUERY} characters.`);
    }
    const words = searchQueryFromText(input.query);
    if (queryTerms(words).length === 0) {
      return yield* invalid('query must hold at least one word (letters or digits).');
    }

    // Free/busy-only calendars never yield details, even when named in the filter.
    const calendars = (yield* resolveCalendarFilter(directory, input.calendars))
      .filter((entry) => canSeeDetails(entry.level))
      .map((entry) => entry.calendar);
    const lists = (yield* resolveTaskListFilter(directory, input.lists))
      .filter((entry) => canSeeDetails(entry.level))
      .map((entry) => entry.list);
    // As in the app's search: calendars pick events and lists pick tasks,
    // so naming only one of the two leaves the other kind out.
    const events =
      input.kind !== 'task' &&
      (input.calendars !== undefined || input.lists === undefined) &&
      calendars.length > 0;
    const tasks =
      input.kind !== 'event' &&
      (input.lists !== undefined || input.calendars === undefined) &&
      lists.length > 0;
    if (!events && !tasks) {
      const nothing: SearchAnswer = { best: [], past: [], tasks: [], timeZone, upcoming: [] };
      return nothing;
    }
    const query: SearchQuery = {
      ...(events ? { calendars: calendars.map(calendarKey) } : {}),
      exact: true,
      ...(input.fromDate === undefined ? {} : { from: input.fromDate }),
      ...(events && tasks ? {} : { kind: events ? ('event' as const) : ('task' as const) }),
      ...(tasks ? { lists: lists.map(taskListKeyOf) } : {}),
      terms: words.terms,
      ...(input.toDate === undefined ? {} : { to: input.toDate }),
    };
    const found = yield* searchCalendar(query, timeZone);

    // The query names a calendar or list by an "account:id" text key. Each
    // hit is checked by the pair itself before it goes out, so none goes out
    // on a key that reads like a granted one. The best matches and the totals
    // are counted before this check, by those keys: no account id holds a
    // colon, so two keys cannot read alike today.
    const readableEvent = (event: EventRecord): boolean =>
      events &&
      calendars.some(
        (calendar) => calendar.accountId === event.accountId && calendar.id === event.calendarId,
      );
    const readableTask = (task: TaskRecord): boolean =>
      tasks && lists.some((list) => list.accountId === task.accountId && list.id === task.listId);
    const eventsOf = (group: typeof found.upcoming): ReadonlyArray<EventDto> =>
      group.hits
        .filter((hit) => readableEvent(hit.event))
        .map((hit) => toEventDto(hit.event, timeZone));

    const answer: SearchAnswer = {
      best: found.best.flatMap((entry): SearchAnswer['best'] => {
        if (entry.kind === 'event') {
          return readableEvent(entry.hit.event)
            ? [{ event: toEventDto(entry.hit.event, timeZone) }]
            : [];
        }
        return readableTask(entry.task) ? [{ task: toTaskDto(entry.task) }] : [];
      }),
      past: eventsOf(found.past),
      tasks: found.tasks.tasks.filter(readableTask).map(toTaskDto),
      timeZone,
      ...(found.upcoming.total > found.upcoming.hits.length ||
      found.past.total > found.past.hits.length ||
      found.tasks.total > found.tasks.tasks.length
        ? { truncated: true as const }
        : {}),
      upcoming: eventsOf(found.upcoming),
    };
    return answer;
  });
