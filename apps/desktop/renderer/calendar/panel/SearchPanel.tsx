import {
  type SearchFieldState,
  type SearchFieldSuggestion,
  searchFieldSuggestions,
  type SearchState,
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
  queryTerms,
  SEARCH_WINDOW_YEARS,
  searchQueryKey,
  searchQuerySentence,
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
import { TEXT_LINK_CLASS } from '../../ui/buttonStyles.ts';
import { IconButton } from '../../ui/IconButton.tsx';
import {
  CalendarIcon,
  ClockIcon,
  ListIcon,
  MapPinIcon,
  SparkleIcon,
  UsersIcon,
  XIcon,
} from '../../ui/icons.tsx';
import {
  EventResultRow,
  HIGHLIGHT_CLASS,
  ROW_CLASS,
  type RowButtonProps,
  TaskResultRow,
} from './SearchRows.tsx';
import { SearchTokenField } from './SearchTokenField.tsx';

/** What a search cannot find: the window Apple Calendar is read over. */
const WINDOW_NOTE = `Events of any date; Apple Calendar events from ${SEARCH_WINDOW_YEARS} years back to ${SEARCH_WINDOW_YEARS} years ahead.`;

const FAILED_NOTE = 'The search did not go through. Change the text to try again.';

/** One row of the list the arrows walk: Ask, a suggestion, then the results. */
type Row =
  | { readonly kind: 'ask'; readonly question: string }
  | { readonly hit: EventSearchHit; readonly kind: 'event' }
  | { readonly kind: 'suggestion'; readonly suggestion: SearchFieldSuggestion }
  | { readonly kind: 'task'; readonly task: TaskRecord };

/** What a row is, wherever the next answer lists it: a series, whichever occurrence stands for it. */
const rowId = (row: Row): string => {
  switch (row.kind) {
    case 'ask':
      return 'ask';
    case 'event': {
      const { accountId, calendarId, id, recurringEventId } = row.hit.event;
      return `event:${accountId}:${calendarId}:${recurringEventId ?? id}`;
    }
    case 'suggestion':
      return row.suggestion.id;
    case 'task':
      return `task:${row.task.accountId}:${row.task.listId}:${row.task.id}`;
  }
};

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
 * Typed words can be asked as a question instead: the Ask row heads the
 * list, and ⌘↩ asks too (`onAsk`, which turns the panel into Ask your
 * calendar).
 *
 * The keys stay in the field: ↑↓ walk the list, ↩ acts on the row walked
 * to, or opens the top result as Spotlight does; ⌘↩ asks; ⇥ takes the
 * first suggestion; ⌫ in an empty field takes the last token away.
 */
export function SearchPanel({
  calendars,
  field,
  focusSignal,
  onAsk,
  onClose,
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
  /** The typed words asked as a question. */
  onAsk: (question: string) => void;
  onClose: () => void;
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

  const today = useToday(timeZone);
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

  // A failed search says so in the list's place: the keys and the read-out
  // must not reach an earlier answer's results, which are not on screen.
  const results = search.failed ? null : search.results;
  // The failure is of the words as they stand, not of ones typed on since.
  const failedAsTyped = search.failed && search.key === searchQueryKey(query);
  const suggestions = searchFieldSuggestions({
    calendars,
    results: search.results,
    state: field.state,
    taskLists,
    today,
  });
  const question = text.trim();
  const asks: ReadonlyArray<Row> = question === '' ? [] : [{ kind: 'ask', question }];
  const rows: ReadonlyArray<Row> = [
    ...asks,
    ...suggestions.map((suggestion): Row => ({ kind: 'suggestion', suggestion })),
    ...(results?.best ?? []).map((best): Row =>
      best.kind === 'event' ? { hit: best.hit, kind: 'event' } : best,
    ),
    ...(results?.upcoming.hits ?? []).map((hit): Row => ({ hit, kind: 'event' })),
    ...(results?.past.hits ?? []).map((hit): Row => ({ hit, kind: 'event' })),
    ...(results?.tasks.tasks ?? []).map((task): Row => ({ kind: 'task', task })),
  ];
  const firstResult = rows.findIndex((row) => row.kind === 'event' || row.kind === 'task');

  // The row the arrows walked to: it stays with that row when an answer or
  // a sync moves it. Any change to the field starts again from the field,
  // also one that comes back to the same words: its state is then a new one.
  const [walked, setWalked] = useState<{
    readonly field: SearchFieldState;
    readonly id: string;
  } | null>(null);
  const walkedIndex =
    walked?.field === field.state ? rows.findIndex((row) => rowId(row) === walked.id) : -1;
  const highlight = walkedIndex === -1 ? null : walkedIndex;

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

  // An answer or a sync that moves the row walked to brings it into view:
  // Enter opens it. After the scroll to a new query's top, above.
  const revealWalked = useEffectEvent(() => {
    if (highlight !== null) {
      reveal(highlight);
    }
  });
  useLayoutEffect(() => revealWalked(), [highlight, search.key]);

  const openEvent = onOpenEvent;
  const openTask = onOpenTask;
  const act = (row: Row) => {
    if (row.kind === 'ask') {
      onAsk(row.question);
    } else if (row.kind === 'suggestion') {
      field.take(row.suggestion);
    } else if (row.kind === 'event') {
      openEvent(row.hit.event);
    } else {
      openTask(row.task);
    }
  };

  // Enter pressed while the results still answer an earlier text (the
  // debounce, the lookup) opens the top result of what was typed once its
  // results are in. It waits for the field as it was then: typing on or a
  // changed filter cancels it, and so do an arrow, which picks a row, and a
  // failure of those words: a sync may run the search again much later.
  const enterWaits = useRef<SearchFieldState | null>(null);
  const openWaited = useEffectEvent(() => {
    const top = rows[firstResult];
    if (top !== undefined) {
      act(top);
    }
  });
  useEffect(() => {
    if (failedAsTyped || enterWaits.current !== field.state) {
      enterWaits.current = null;
    } else if (!search.stale) {
      enterWaits.current = null;
      openWaited();
    }
  }, [failedAsTyped, field.state, search.results, search.stale]);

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
      const row = next === null ? undefined : rows[next];
      setWalked(row === undefined ? null : { field: field.state, id: rowId(row) });
      if (next !== null && row !== undefined) {
        enterWaits.current = null;
        reveal(next);
      }
    } else if (key.key === 'Enter' && key.metaKey) {
      key.preventDefault();
      if (question !== '') {
        onAsk(question);
      }
    } else if (key.key === 'Enter') {
      key.preventDefault();
      const walkedTo = highlight === null ? undefined : rows[highlight];
      const top = rows[firstResult];
      if (walkedTo !== undefined) {
        act(walkedTo);
      } else if (search.stale && !failedAsTyped) {
        enterWaits.current = field.state;
      } else if (top !== undefined) {
        act(top);
      }
    } else if (key.key === 'Tab' && !key.shiftKey && suggestions[0] !== undefined) {
      key.preventDefault();
      field.take(suggestions[0]);
    } else if (key.key === 'Backspace' && text === '') {
      field.removeLast();
    }
  };

  const marks = [
    ...queryTerms(search.query),
    ...(results?.near ?? []).map((reading) => reading.read),
  ];
  const optionProps = (index: number): RowButtonProps => ({
    'aria-selected': index === highlight,
    className: `${ROW_CLASS} ${index === highlight ? HIGHLIGHT_CLASS : ''}`,
    id: `${listId}-${String(index)}`,
    role: 'option',
  });

  const eventRow = (hit: EventSearchHit, index: number) => (
    <EventResultRow
      button={optionProps(index)}
      color={colorOf(hit.event)}
      hit={hit}
      key={`${hit.event.accountId}:${hit.event.calendarId}:${hit.event.id}`}
      marks={marks}
      onOpen={openEvent}
      timeZone={timeZone}
      today={today}
    />
  );

  const taskRow = (task: TaskRecord, index: number) => (
    <TaskResultRow
      button={optionProps(index)}
      key={`${task.accountId}:${task.listId}:${task.id}`}
      list={lists.get(`${task.accountId}:${task.listId}`)}
      marks={marks}
      onOpen={openTask}
      task={task}
      today={today}
    />
  );

  const askRow = (index: number) => (
    <li key="ask">
      <button
        {...optionProps(index)}
        data-testid="search-ask"
        onClick={() => onAsk(question)}
        type="button"
      >
        <span aria-hidden className="mt-0.5 shrink-0 text-ink-secondary">
          <SparkleIcon size={13} />
        </span>
        <span className="min-w-0 flex-1 truncate text-sm">Ask “{question}”</span>
        <kbd
          className="shrink-0 font-sans text-[10px] text-ink-secondary"
          title="Command-Return asks"
        >
          ⌘↩
        </kbd>
      </button>
    </li>
  );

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
        {index === asks.length ? (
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
  const listed = asks.length + suggestions.length;
  const groups = results && {
    best: listed,
    past: listed + bestCount + results.upcoming.hits.length,
    tasks: listed + bestCount + results.upcoming.hits.length + results.past.hits.length,
    upcoming: listed + bestCount,
  };
  // Read out once the latest query's results are in, or it failed.
  const status = blank
    ? ''
    : search.failed
      ? FAILED_NOTE
      : results === null || search.stale
        ? ''
        : found + bestCount === 0
          ? 'No results'
          : `${String(found + bestCount)} ${found + bestCount === 1 ? 'result' : 'results'}`;

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="search-panel">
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
              onChange={(event) => field.setText(event.target.value)}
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
        aria-busy={search.stale && !failedAsTyped}
        className="min-h-0 flex-1 overflow-y-auto px-1 pb-3"
        data-testid="search-results"
        id={listId}
        onScroll={(event) => saveScrollTop(event.currentTarget.scrollTop)}
        ref={listRef}
        role="listbox"
      >
        {asks.length > 0 ? <ul className="mb-2">{askRow(0)}</ul> : null}
        <RowGroup id="suggestions" label="Add a filter" shown={suggestions.length} total={0}>
          {suggestions.map((suggestion, index) => suggestionRow(suggestion, asks.length + index))}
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
            {FAILED_NOTE}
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
