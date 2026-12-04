import {
  type SearchFieldSuggestion,
  searchFieldSuggestions,
  type SearchState,
  useMarkLesson,
  type useSearchField,
  useToday,
} from '@calendar/app-state';
import {
  type CalendarInfo,
  type EventRecord,
  type EventSearchHit,
  hasSearchFilters,
  isBlankSearchQuery,
  makeColorLookup,
  markMatches,
  queryTerms,
  SEARCH_WINDOW_YEARS,
  searchEventWhen,
  searchQueryKey,
  searchQuerySentence,
  searchTaskWhen,
  type TaskListInfo,
  type TaskRecord,
} from '@calendar/core';
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { LessonBanner } from '../../onboarding/LessonBanner.tsx';
import { TEXT_LINK_CLASS } from '../../ui/buttonStyles.ts';
import { IconButton } from '../../ui/IconButton.tsx';
import {
  CalendarIcon,
  ClockIcon,
  ListIcon,
  MapPinIcon,
  RepeatIcon,
  UsersIcon,
  XIcon,
} from '../../ui/icons.tsx';
import { TaskCheckMark } from '../TaskCheck.tsx';
import { useTint } from '../tint.ts';
import { SearchTokenField } from './SearchTokenField.tsx';

/** What a search cannot find: the window Apple Calendar is read over. */
const WINDOW_NOTE = `Events of any date; Apple Calendar events from ${SEARCH_WINDOW_YEARS} years back to ${SEARCH_WINDOW_YEARS} years ahead.`;

const ROW_CLASS =
  'flex w-full items-start gap-2 rounded-control px-2 py-1.5 text-left outline-none hover:bg-fill';

/** The highlighted row: the fill paired with the focus ring, as a focused row is drawn. */
const HIGHLIGHT_CLASS = 'bg-fill ring-2 ring-focus';

/** One row of the list the arrows walk: a suggestion, then the results. */
type Row =
  | { readonly hit: EventSearchHit; readonly kind: 'event' }
  | { readonly kind: 'suggestion'; readonly suggestion: SearchFieldSuggestion }
  | { readonly kind: 'task'; readonly task: TaskRecord };

/** The text with the letters a search word met set in bold. */
function Marked({ text, words }: { text: string; words: ReadonlyArray<string> }) {
  return (
    <>
      {markMatches(text, words).map((piece, index) =>
        piece.marked ? (
          <mark className="bg-transparent font-semibold text-inherit" key={index}>
            {piece.text}
          </mark>
        ) : (
          piece.text
        ),
      )}
    </>
  );
}

/** One group of rows under its heading; a cut-short group says so. */
function RowGroup({
  children,
  id,
  label,
  shown,
  total,
}: {
  children: ReactNode;
  id: string;
  label: string;
  shown: number;
  total: number;
}) {
  return shown === 0 ? null : (
    <section aria-label={label} className="mb-2" data-testid={`search-group-${id}`} role="group">
      <h3 className="px-2 pb-0.5 text-[11px] font-semibold tracking-wide text-ink-secondary uppercase">
        {label}
      </h3>
      <ul>{children}</ul>
      {total > shown ? (
        <p className="px-2 pt-1 text-[11px] text-ink-secondary" data-testid="search-more">
          The first {shown} of {total}. Add a word or a filter to narrow the search.
        </p>
      ) : null}
    </section>
  );
}

const SUGGESTION_ICON: Record<SearchFieldSuggestion['kind'], ReactNode> = {
  calendar: <CalendarIcon size={13} />,
  dates: <ClockIcon size={13} />,
  list: <ListIcon size={13} />,
  person: <UsersIcon size={13} />,
  place: <MapPinIcon size={13} />,
};

/** What a suggestion is, beside its name: "Person · 4 events", "Calendar". */
const suggestionDetail = (suggestion: SearchFieldSuggestion): string => {
  switch (suggestion.kind) {
    case 'calendar':
      return 'Calendar';
    case 'dates':
      return 'Dates';
    case 'list':
      return 'List';
    case 'person':
    case 'place':
      return `${suggestion.kind === 'person' ? 'Person' : 'Place'} · ${String(suggestion.uses)} ${
        suggestion.uses === 1 ? 'event' : 'events'
      }`;
  }
};

/**
 * The side panel's search: a field with the filters as tokens inside it,
 * and one list under it — rows that turn typed words into a token (a
 * person or place the user's events hold, a calendar or list, a date),
 * then what matches: the best matches when a few stand out, upcoming
 * events, past ones, then tasks, a series once, the letters a word met
 * in bold. An event opens its inspector (with a way back here), a task
 * its editor. The app owns the field and the search (`useSearchField`,
 * `useSearch`), so going back from a result finds the same words, tokens
 * and results, and the list where it was scrolled.
 *
 * The keys stay in the field: ↑↓ walk the list, ↩ acts on the row walked
 * to, or opens the top result as Spotlight does; ⇥ takes the first
 * suggestion; ⌫ in an empty field takes the last token away.
 */
export function SearchPanel({
  calendars,
  field,
  focusSignal,
  lesson,
  onClose,
  onLessonEnd,
  onOpenEvent,
  onOpenTask,
  readScrollTop,
  saveScrollTop,
  search,
  selectText,
  taskLists,
  timeZone,
}: {
  calendars: ReadonlyArray<CalendarInfo>;
  field: ReturnType<typeof useSearchField>;
  /** Changes each time ⌘F or the toolbar asks for the field, which then takes focus. */
  focusSignal: number;
  /**
   * Opened as the Search lesson, numbered per opening: its banner above
   * the field, until the first change or Skip.
   */
  lesson?: number | undefined;
  onClose: () => void;
  /** The lesson's banner is done with: tried, or skipped. */
  onLessonEnd?: (() => void) | undefined;
  onOpenEvent: (event: EventRecord) => void;
  onOpenTask: (task: TaskRecord) => void;
  /** Where the list was scrolled, kept by the app across a visit to a result. */
  readScrollTop: () => number;
  saveScrollTop: (top: number) => void;
  search: SearchState;
  /** Opened by ⌘F or the toolbar: the text is selected, so typing replaces it. */
  selectText: boolean;
  taskLists: ReadonlyArray<TaskListInfo>;
  timeZone: string;
}) {
  const { query, text } = field.state;
  // The Search lesson: the first change to the field (a word, a token,
  // Clear) or a result opened ticks it as done and takes the banner away.
  // Skip, or closing the panel with the banner up, ticks it as skipped.
  const markLesson = useMarkLesson();
  const lessonEnded = useRef(false);
  const lessonBaseline = useRef<{ readonly key: string; readonly opening: number } | null>(null);
  const fieldKey = `${text}|${searchQueryKey(query)}`;
  const endLesson = (mark: 'done' | 'skipped') => {
    if (lesson !== undefined && !lessonEnded.current) {
      lessonEnded.current = true;
      void markLesson('search', mark);
      onLessonEnd?.();
    }
  };
  const settleLesson = useEffectEvent(() => {
    if (lesson === undefined) {
      lessonBaseline.current = null;
      lessonEnded.current = false;
    } else if (lessonBaseline.current?.opening !== lesson) {
      // Opened, or opened again while up: the field as the lesson filled
      // it is the baseline, so starting it over is not a change.
      lessonBaseline.current = { key: fieldKey, opening: lesson };
    } else if (lessonBaseline.current.key !== fieldKey) {
      endLesson('done');
    }
  });
  useEffect(() => settleLesson(), [lesson, fieldKey]);
  const leaveLesson = useEffectEvent(() => {
    if (lesson !== undefined && !lessonEnded.current) {
      void markLesson('search', 'skipped');
    }
  });
  useEffect(() => () => leaveLesson(), []);

  const today = useToday(timeZone);
  const tint = useTint();
  const colorOf = useMemo(() => makeColorLookup(calendars), [calendars]);
  const lists = useMemo(
    () => new Map(taskLists.map((list) => [`${list.accountId}:${list.id}`, list])),
    [taskLists],
  );
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const listId = useId();

  // On open and on every ⌘F; back from a result, the caret goes to the end.
  useEffect(() => {
    const input = inputRef.current;
    input?.focus();
    if (selectText) {
      input?.select();
    } else {
      input?.setSelectionRange(input.value.length, input.value.length);
    }
  }, [focusSignal, selectText]);
  // A token taken or Clear: the field takes its new text, the caret at its end.
  useLayoutEffect(() => {
    const input = inputRef.current;
    input?.focus();
    input?.setSelectionRange(input.value.length, input.value.length);
  }, [field.state.version]);

  // Back from a result: the list where it was. A new query starts at the top.
  useLayoutEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = readScrollTop();
    }
  }, [readScrollTop]);
  const listedQuery = useRef(search.key);
  useLayoutEffect(() => {
    if (listedQuery.current !== search.key) {
      listedQuery.current = search.key;
      saveScrollTop(0);
      if (listRef.current) {
        listRef.current.scrollTop = 0;
      }
    }
  }, [saveScrollTop, search.key]);

  const { results } = search;
  const suggestions = searchFieldSuggestions({
    calendars,
    results,
    state: field.state,
    taskLists,
    today,
  });
  const rows: ReadonlyArray<Row> = [
    ...suggestions.map((suggestion): Row => ({ kind: 'suggestion', suggestion })),
    ...(results?.best ?? []).map((best): Row =>
      best.kind === 'event' ? { hit: best.hit, kind: 'event' } : best,
    ),
    ...(results?.upcoming.hits ?? []).map((hit): Row => ({ hit, kind: 'event' })),
    ...(results?.past.hits ?? []).map((hit): Row => ({ hit, kind: 'event' })),
    ...(results?.tasks.tasks ?? []).map((task): Row => ({ kind: 'task', task })),
  ];
  const firstResult = rows.findIndex((row) => row.kind !== 'suggestion');

  // The row the arrows walked to, for the text and results it was walked
  // over: a new word or a new answer starts again from the field.
  const listing = `${text}|${search.key}|${String(search.stale)}`;
  const [walked, setWalked] = useState<{ readonly index: number; readonly listing: string } | null>(
    null,
  );
  const highlight =
    walked !== null && walked.listing === listing && walked.index < rows.length
      ? walked.index
      : null;

  const reveal = (index: number) => {
    const list = listRef.current;
    const row = document.getElementById(`${listId}-${String(index)}`);
    if (!list || !row) {
      return;
    }
    const shown = list.getBoundingClientRect();
    const box = row.getBoundingClientRect();
    if (box.top < shown.top) {
      list.scrollTop -= shown.top - box.top;
    } else if (box.bottom > shown.bottom) {
      list.scrollTop += box.bottom - shown.bottom;
    }
  };

  const openEvent = (event: EventRecord) => {
    endLesson('done');
    onOpenEvent(event);
  };
  const openTask = (task: TaskRecord) => {
    endLesson('done');
    onOpenTask(task);
  };
  const act = (row: Row) => {
    if (row.kind === 'suggestion') {
      field.take(row.suggestion);
    } else if (row.kind === 'event') {
      openEvent(row.hit.event);
    } else {
      openTask(row.task);
    }
  };

  // Enter pressed while the results still answer an earlier text (the
  // debounce, the lookup) opens the top result of what was typed once its
  // results are in; typing on cancels it.
  const enterWaits = useRef(false);
  const openWaited = useEffectEvent(() => {
    const top = rows[firstResult];
    if (top !== undefined) {
      act(top);
    }
  });
  useEffect(() => {
    if (enterWaits.current && !search.stale) {
      enterWaits.current = false;
      openWaited();
    }
  }, [search.results, search.stale]);

  const onKey = (key: KeyboardEvent<HTMLInputElement>) => {
    if (key.nativeEvent.isComposing) {
      return;
    }
    if (key.key === 'ArrowDown' || key.key === 'ArrowUp') {
      key.preventDefault();
      const next =
        key.key === 'ArrowDown'
          ? Math.min((highlight ?? -1) + 1, rows.length - 1)
          : highlight === null || highlight === 0
            ? null
            : highlight - 1;
      setWalked(next === null || next < 0 ? null : { index: next, listing });
      if (next !== null && next >= 0) {
        reveal(next);
      }
    } else if (key.key === 'Enter') {
      key.preventDefault();
      const walkedTo = highlight === null ? undefined : rows[highlight];
      if (walkedTo !== undefined) {
        act(walkedTo);
      } else if (search.stale) {
        enterWaits.current = true;
      } else if (firstResult !== -1) {
        act(rows[firstResult]!);
      }
    } else if (key.key === 'Tab' && !key.shiftKey && suggestions.length > 0) {
      key.preventDefault();
      field.take(suggestions[0]!);
    } else if (key.key === 'Backspace' && text === '') {
      field.removeLast();
    }
  };

  const marks = [
    ...queryTerms(search.query),
    ...(results?.near ?? []).map((reading) => reading.read),
  ];
  const optionProps = (index: number) => ({
    'aria-selected': index === highlight,
    className: `${ROW_CLASS} ${index === highlight ? HIGHLIGHT_CLASS : ''}`,
    id: `${listId}-${String(index)}`,
    role: 'option' as const,
  });

  const eventRow = (hit: EventSearchHit, index: number) => {
    const { event } = hit;
    return (
      <li key={`${event.accountId}:${event.calendarId}:${event.id}`}>
        <button
          {...optionProps(index)}
          data-search-result
          data-testid="search-event"
          onClick={() => openEvent(event)}
          type="button"
        >
          <span
            aria-hidden
            className="mt-1.5 size-2 shrink-0 rounded-full"
            data-color={colorOf(event)}
            style={{ backgroundColor: tint(colorOf(event)).edge }}
          />
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1">
              <span className="truncate text-sm font-medium" data-testid="search-title">
                <Marked text={event.title} words={marks} />
              </span>
              {hit.repeating ? (
                <span className="shrink-0 text-ink-secondary" data-testid="search-repeats">
                  <RepeatIcon size={12} />
                  <span className="sr-only">, repeats</span>
                </span>
              ) : null}
            </span>
            <span className="block truncate text-xs text-ink-secondary" data-testid="search-when">
              {searchEventWhen(event, timeZone, today)}
            </span>
            {event.location ? (
              <span className="block truncate text-xs text-ink-secondary">
                <Marked text={event.location} words={marks} />
              </span>
            ) : null}
          </span>
        </button>
      </li>
    );
  };

  const taskRow = (task: TaskRecord, index: number) => {
    const done = task.status === 'completed';
    const list = lists.get(`${task.accountId}:${task.listId}`);
    return (
      <li key={`${task.accountId}:${task.listId}:${task.id}`}>
        <button
          {...optionProps(index)}
          data-search-result
          data-testid="search-task"
          onClick={() => openTask(task)}
          type="button"
        >
          {/* Wrapped, so the row's hover does not preview a tick: the row opens the task. */}
          <span className="mt-px shrink-0">
            <TaskCheckMark checked={done} listColor={list?.colorHex} size="row" />
          </span>
          <span className="min-w-0 flex-1">
            <span
              className={`block truncate text-sm ${done ? 'text-ink-secondary line-through' : ''}`}
              data-testid="search-title"
            >
              <Marked text={task.title} words={marks} />
            </span>
            {done ? <span className="sr-only">Done.</span> : null}
            <span className="block truncate text-xs text-ink-secondary" data-testid="search-when">
              {[searchTaskWhen(task, today), list?.title].filter(Boolean).join(' · ')}
            </span>
          </span>
        </button>
      </li>
    );
  };

  const suggestionRow = (suggestion: SearchFieldSuggestion, index: number) => (
    <li key={suggestion.id}>
      <button
        {...optionProps(index)}
        data-kind={suggestion.kind}
        data-testid="search-suggestion"
        onClick={() => field.take(suggestion)}
        // The field keeps the focus: typing goes on after the token.
        onMouseDown={(mouse) => mouse.preventDefault()}
        type="button"
      >
        <span aria-hidden className="mt-0.5 shrink-0 text-ink-secondary">
          {SUGGESTION_ICON[suggestion.kind]}
        </span>
        <span className="min-w-0 flex-1 truncate text-sm">{suggestion.label}</span>
        <span className="shrink-0 text-xs text-ink-secondary">{suggestionDetail(suggestion)}</span>
        {index === 0 ? (
          <kbd className="shrink-0 font-sans text-[10px] text-ink-secondary" title="Tab adds it">
            ⇥
          </kbd>
        ) : null}
      </button>
    </li>
  );

  /** Each result row, numbered by its place in `rows`. */
  const resultRows = (from: number, entries: ReadonlyArray<Row>) =>
    entries.map((row, offset) =>
      row.kind === 'event'
        ? eventRow(row.hit, from + offset)
        : row.kind === 'task'
          ? taskRow(row.task, from + offset)
          : null,
    );

  const blank = isBlankSearchQuery(field.state.query);
  const found =
    results === null ? 0 : results.upcoming.total + results.past.total + results.tasks.total;
  const bestCount = results?.best.length ?? 0;
  const groups = results && {
    best: suggestions.length,
    past: suggestions.length + bestCount + results.upcoming.hits.length,
    tasks: suggestions.length + bestCount + results.upcoming.hits.length + results.past.hits.length,
    upcoming: suggestions.length + bestCount,
  };
  // Read out once the latest query's results are in.
  const status =
    blank || results === null || search.stale
      ? ''
      : found + bestCount === 0
        ? 'No results'
        : `${String(found + bestCount)} ${found + bestCount === 1 ? 'result' : 'results'}`;

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="search-panel">
      {lesson !== undefined ? (
        <div className="px-3 pt-3">
          <LessonBanner id="search" onSkip={() => endLesson('skipped')} />
        </div>
      ) : null}
      <div className="flex items-start gap-2 px-3 pt-3 pb-2">
        <SearchTokenField
          calendars={calendars}
          input={
            <input
              aria-activedescendant={
                highlight === null ? undefined : `${listId}-${String(highlight)}`
              }
              aria-autocomplete="list"
              aria-controls={listId}
              aria-expanded={rows.length > 0}
              aria-label="Search events and tasks"
              autoComplete="off"
              className="min-w-24 flex-1 bg-transparent py-0.5 text-sm text-ink outline-none placeholder:text-ink-secondary"
              data-testid="search-input"
              onChange={(event) => {
                enterWaits.current = false;
                field.setText(event.target.value);
              }}
              onKeyDown={onKey}
              placeholder={hasSearchFilters(query) ? '' : 'Search events and tasks'}
              ref={inputRef}
              role="combobox"
              spellCheck={false}
              type="text"
              value={text}
            />
          }
          names={field.names}
          onChange={field.setQuery}
          onClear={field.clear}
          query={query}
          showClear={!blank}
          taskLists={taskLists}
        />
        <div className="flex h-8 shrink-0 items-center">
          <IconButton data-testid="search-close" label="Close search" onClick={onClose} size="sm">
            <XIcon size={14} />
          </IconButton>
        </div>
        <p aria-live="polite" className="sr-only">
          {status}
        </p>
      </div>
      <div
        aria-busy={search.stale}
        className="min-h-0 flex-1 overflow-y-auto px-1 pb-3"
        data-testid="search-results"
        id={listId}
        onScroll={(event) => saveScrollTop(event.currentTarget.scrollTop)}
        ref={listRef}
        role="listbox"
      >
        <RowGroup id="suggestions" label="Add a filter" shown={suggestions.length} total={0}>
          {suggestions.map(suggestionRow)}
        </RowGroup>
        {blank ? (
          <div className="px-3 py-4 text-sm text-ink-secondary" data-testid="search-hint">
            <p>Search event titles, places, notes and guests, and task titles and notes.</p>
            <p className="mt-2 text-xs">
              Type a name, a place, a calendar or a date to add it as a filter.
            </p>
            <p className="mt-2 text-xs">{WINDOW_NOTE}</p>
          </div>
        ) : search.failed ? (
          <p className="px-3 py-4 text-sm text-danger" data-testid="search-failed">
            The search did not go through. Change the text to try again.
          </p>
        ) : results === null || groups === null || (found + bestCount === 0 && search.stale) ? (
          <p className="px-3 py-4 text-sm text-ink-secondary">Searching…</p>
        ) : found + bestCount === 0 ? (
          <div className="px-3 py-4 text-sm text-ink-secondary" data-testid="search-empty">
            <p>Nothing matches {searchQuerySentence(search.query, field.names)}.</p>
            <p className="mt-2 text-xs">{WINDOW_NOTE}</p>
          </div>
        ) : (
          <>
            {results.near.length > 0 ? (
              <p className="px-2 pb-2 text-xs text-ink-secondary" data-testid="search-near">
                Showing results for “{results.near.map((reading) => reading.read).join(' ')}”.{' '}
                <button className={TEXT_LINK_CLASS} onClick={field.exactly} type="button">
                  Search for “{results.near.map((reading) => reading.typed).join(' ')}”
                </button>
              </p>
            ) : null}
            <RowGroup id="best" label="Best matches" shown={bestCount} total={bestCount}>
              {resultRows(groups.best, rows.slice(groups.best, groups.upcoming))}
            </RowGroup>
            <RowGroup
              id="upcoming"
              label="Upcoming"
              shown={results.upcoming.hits.length}
              total={results.upcoming.total}
            >
              {resultRows(groups.upcoming, rows.slice(groups.upcoming, groups.past))}
            </RowGroup>
            <RowGroup
              id="past"
              label="Past"
              shown={results.past.hits.length}
              total={results.past.total}
            >
              {resultRows(groups.past, rows.slice(groups.past, groups.tasks))}
            </RowGroup>
            <RowGroup
              id="tasks"
              label="Tasks"
              shown={results.tasks.tasks.length}
              total={results.tasks.total}
            >
              {resultRows(groups.tasks, rows.slice(groups.tasks))}
            </RowGroup>
          </>
        )}
      </div>
    </div>
  );
}
