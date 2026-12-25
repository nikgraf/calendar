import {
  type SearchFieldSuggestion,
  searchFieldSuggestions,
  type SearchState,
  useCalendars,
  useSearch,
  useSearchField,
  useTaskLists,
  useTimeZones,
  useToday,
} from '@calendar/app-state';
import {
  type EventSearchHit,
  isBlankSearchQuery,
  makeColorLookup,
  queryTerms,
  SEARCH_WINDOW_YEARS,
  searchFilterChips,
  searchQuerySentence,
  type TaskRecord,
  Temporal,
  withoutSearchFilter,
} from '@calendar/core';
import { router, Stack } from 'expo-router';
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { type ReactElement, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { Pressable, SectionList, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { SearchBarCommands } from 'react-native-screens';
import { useKeyboardInset } from './assistant/useKeyboardInset.ts';
import { useEditorHost } from './EditorHost.tsx';
import { SearchFilterChips } from './SearchFilterChips.tsx';
import { SearchFiltersSheet } from './SearchFiltersSheet.tsx';
import { useSearchHandoff } from './searchHandoff.ts';
import { EventRow, makeRowStyles, TaskRow } from './SearchRows.tsx';
import { actionText, type ThemeColors, useStyles, useTheme } from './theme.ts';
import { NoticeStack } from './Toast.tsx';

/** What a search cannot find: the window Apple Calendar is read over. */
const WINDOW_NOTE = `Events of any date; Apple Calendar events from ${SEARCH_WINDOW_YEARS} years back to ${SEARCH_WINDOW_YEARS} years ahead.`;

type Row =
  | { readonly kind: 'ask'; readonly question: string }
  | { readonly hit: EventSearchHit; readonly kind: 'event' }
  | { readonly kind: 'suggestion'; readonly suggestion: SearchFieldSuggestion }
  | { readonly kind: 'task'; readonly task: TaskRecord };

interface Section {
  readonly data: ReadonlyArray<Row>;
  readonly key: 'ask' | 'best' | 'past' | 'suggestions' | 'tasks' | 'upcoming';
  readonly title: string;
  readonly total: number;
}

const SUGGESTION_SYMBOL: Record<SearchFieldSuggestion['kind'], SymbolViewProps['name']> = {
  calendar: 'calendar',
  dates: 'clock',
  list: 'list.bullet',
  person: 'person',
  place: 'mappin',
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
 * The Search tab: the system search field (the tab's stack header, which
 * iOS 26 moves into the tab bar for the search role), the tokens as chips
 * under it (the system field cannot hold them), and one list: rows that
 * turn typed words into a token (a person or place the user's events
 * hold, a calendar or list, a date), then what matches — the best
 * matches when a few stand out, upcoming events, past ones, then tasks, a
 * series once, the letters a word met in bold. An event opens its detail
 * sheet, a task its editor; both come from the editor host, so an edit or
 * a delete there updates the list (`useSearch` re-runs on it).
 */
export function SearchScreen() {
  const zones = useTimeZones();
  const timeZone = zones.loaded ? zones.primary : Temporal.Now.timeZoneId();
  const calendars = useCalendars();
  const taskLists = useTaskLists();
  const field = useSearchField({ calendars, taskLists, timeZone });
  const search = useSearch(field.state.query, timeZone);
  const { colors } = useTheme();
  const searchBar = useRef<SearchBarCommands>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  // What an answer of Ask looked for, handed back: its words and tokens here.
  const handoff = useSearchHandoff();
  const takenHandoff = useRef(handoff?.at);
  const takeHandoff = useEffectEvent(() => {
    if (handoff !== null && takenHandoff.current !== handoff.at) {
      takenHandoff.current = handoff.at;
      field.showQuery(handoff.query);
    }
  });
  // One hand-over per `at`.
  useEffect(() => takeHandoff(), [handoff]);

  // A token taken or Clear: the native field takes the field's text over
  // (it is not controlled; typing never moves the version).
  const { query, text, version } = field.state;
  const rewriteField = useEffectEvent(() => searchBar.current?.setText(text));
  // Only a moved version rewrites the field.
  useEffect(() => {
    if (version > 0) {
      rewriteField();
    }
  }, [version]);

  const suggestions = searchFieldSuggestions({
    calendars,
    results: search.results,
    state: field.state,
    taskLists,
    today: field.today,
  });

  return (
    <>
      <Stack.SearchBar
        autoCapitalize="none"
        hideWhenScrolling={false}
        onCancelButtonPress={field.clear}
        onChangeText={(event) => field.setText(event.nativeEvent.text)}
        placeholder="Events and tasks"
        ref={searchBar}
        textColor={colors.text}
        tintColor={colors.primary}
      />
      <SearchResultsList
        header={
          <View style={{ paddingBottom: 4 }}>
            <SearchFilterChips
              chips={searchFilterChips(query, field.names)}
              onClear={field.clear}
              onOpenFilters={() => setFiltersOpen(true)}
              onRemove={(chip) => field.setQuery(withoutSearchFilter(query, chip.field, chip.key))}
              showClear={!isBlankSearchQuery(query)}
            />
          </View>
        }
        names={field.names}
        onAsk={(question) =>
          router.push({
            // `at` makes every opening a new one: the screen asks each once.
            params: { at: String(Date.now()), q: question },
            pathname: '/search/ask',
          })
        }
        onExactly={field.exactly}
        onTake={field.take}
        question={text.trim()}
        search={search}
        suggestions={suggestions}
        timeZone={timeZone}
        typedQuery={query}
      />
      {filtersOpen ? (
        <SearchFiltersSheet
          calendars={calendars}
          onChange={field.setQuery}
          onClose={() => setFiltersOpen(false)}
          query={query}
          taskLists={taskLists}
          timeZone={timeZone}
          today={field.today}
        />
      ) : null}
    </>
  );
}

function SearchResultsList({
  header,
  names,
  onAsk,
  onExactly,
  onTake,
  question,
  search,
  suggestions,
  timeZone,
  typedQuery,
}: {
  header: ReactElement;
  names: ReturnType<typeof useSearchField>['names'];
  /** The typed words asked as a question: Ask your calendar. */
  onAsk: (question: string) => void;
  onExactly: () => void;
  onTake: (suggestion: SearchFieldSuggestion) => void;
  /** The words typed, which the Ask row heads the list with. */
  question: string;
  search: SearchState;
  suggestions: ReadonlyArray<SearchFieldSuggestion>;
  timeZone: string;
  /** The query as it stands now, typed on since `search` settled. */
  typedQuery: ReturnType<typeof useSearchField>['state']['query'];
}) {
  const styles = useStyles(makeStyles);
  const host = useEditorHost();
  const today = useToday(timeZone);
  const calendars = useCalendars();
  const taskLists = useTaskLists();
  const colorOf = useMemo(() => makeColorLookup(calendars), [calendars]);
  const lists = useMemo(
    () => new Map(taskLists.map((list) => [`${list.accountId}:${list.id}`, list])),
    [taskLists],
  );
  // A failed search says so in the list's place, never under an earlier query's results.
  const results = search.failed ? null : search.results;
  const sections = useMemo((): ReadonlyArray<Section> => {
    const asks: ReadonlyArray<Section> =
      question === ''
        ? []
        : [{ data: [{ kind: 'ask' as const, question }], key: 'ask', title: '', total: 1 }];
    const offered: Section = {
      data: suggestions.map((suggestion) => ({ kind: 'suggestion' as const, suggestion })),
      key: 'suggestions',
      title: 'Add a filter',
      total: suggestions.length,
    };
    if (results === null) {
      return [...asks, ...(offered.data.length > 0 ? [offered] : [])];
    }
    const all: ReadonlyArray<Section> = [
      ...asks,
      offered,
      {
        data: results.best.map((best) =>
          best.kind === 'event' ? { hit: best.hit, kind: 'event' as const } : best,
        ),
        key: 'best',
        title: 'Best matches',
        total: results.best.length,
      },
      {
        data: results.upcoming.hits.map((hit) => ({ hit, kind: 'event' as const })),
        key: 'upcoming',
        title: 'Upcoming',
        total: results.upcoming.total,
      },
      {
        data: results.past.hits.map((hit) => ({ hit, kind: 'event' as const })),
        key: 'past',
        title: 'Past',
        total: results.past.total,
      },
      {
        data: results.tasks.tasks.map((task) => ({ kind: 'task' as const, task })),
        key: 'tasks',
        title: 'Tasks',
        total: results.tasks.total,
      },
    ];
    return all.filter((section) => section.data.length > 0);
  }, [question, results, suggestions]);
  const marks = [
    ...queryTerms(search.query),
    ...(results?.near ?? []).map((reading) => reading.read),
  ];

  const empty = isBlankSearchQuery(typedQuery) ? (
    <View style={styles.note} testID="search-hint">
      <Text style={styles.noteText}>
        Search event titles, places, notes and guests, and task titles and notes.
      </Text>
      <Text style={styles.noteSmall}>
        Type a name, a place, a calendar or a date to add it as a filter.
      </Text>
      <Text style={styles.noteSmall}>{WINDOW_NOTE}</Text>
    </View>
  ) : search.failed ? (
    <View style={styles.note} testID="search-failed">
      <Text style={[styles.noteText, styles.failed]}>
        The search did not go through. Change the text to try again.
      </Text>
    </View>
  ) : results === null || search.stale ? (
    <View style={styles.note}>
      <Text style={styles.noteText}>Searching…</Text>
    </View>
  ) : (
    <View style={styles.note} testID="search-empty">
      <Text style={styles.noteText}>
        Nothing matches {searchQuerySentence(search.query, names)}.
      </Text>
      <Text style={styles.noteSmall}>{WINDOW_NOTE}</Text>
    </View>
  );
  // The Ask row and the offers head the list: the note below them still says what was found.
  const offersOnly =
    sections.length > 0 &&
    sections.every((section) => section.key === 'ask' || section.key === 'suggestions');
  const near =
    results !== null && results.near.length > 0 && !search.stale ? (
      <Text style={styles.near} testID="search-near">
        Showing results for “{results.near.map((reading) => reading.read).join(' ')}”.{' '}
        <Text accessibilityRole="button" onPress={onExactly} style={styles.nearAction}>
          Search for “{results.near.map((reading) => reading.typed).join(' ')}”
        </Text>
      </Text>
    ) : null;

  return (
    <View style={styles.screen} testID="search-screen">
      <SectionList<Row, Section>
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        keyExtractor={(row) =>
          row.kind === 'event'
            ? `event:${row.hit.event.accountId}:${row.hit.event.calendarId}:${row.hit.event.id}`
            : row.kind === 'task'
              ? `task:${row.task.accountId}:${row.task.listId}:${row.task.id}`
              : row.kind === 'ask'
                ? 'ask'
                : row.suggestion.id
        }
        ListEmptyComponent={empty}
        ListFooterComponent={offersOnly ? empty : undefined}
        ListHeaderComponent={
          <>
            {header}
            {near}
          </>
        }
        renderItem={({ item }) =>
          item.kind === 'event' ? (
            <EventRow
              color={colorOf(item.hit.event)}
              hit={item.hit}
              marks={marks}
              onPress={() => host.openEvent(item.hit.event)}
              timeZone={timeZone}
              today={today}
            />
          ) : item.kind === 'task' ? (
            <TaskRow
              list={lists.get(`${item.task.accountId}:${item.task.listId}`)}
              marks={marks}
              onPress={() => host.openTask(item.task)}
              task={item.task}
              today={today}
            />
          ) : item.kind === 'ask' ? (
            <AskRow onPress={() => onAsk(item.question)} question={item.question} />
          ) : (
            <SuggestionRow onPress={() => onTake(item.suggestion)} suggestion={item.suggestion} />
          )
        }
        renderSectionFooter={({ section }) =>
          section.total > section.data.length ? (
            <Text style={styles.more} testID="search-more">
              The first {section.data.length} of {section.total}. Add a word or a filter to narrow
              the search.
            </Text>
          ) : null
        }
        renderSectionHeader={({ section }) =>
          section.key === 'ask' ? null : (
            <Text
              accessibilityRole="header"
              style={styles.sectionLabel}
              testID={`search-section-${section.key}`}
            >
              {section.title}
            </Text>
          )
        }
        sections={sections}
        stickySectionHeadersEnabled={false}
        testID="search-list"
      />
      <SearchNotices />
    </View>
  );
}

/** The system search field over the keyboard, with the space around it. */
const FIELD_ROOM = 62;

/**
 * A failed or rejected change is told here, above the tab bar: the screen
 * runs under the bar, and its bottom inset already holds the bar (83 pt on
 * an iPhone 17 Pro, iOS 26.5), so the area ends at the bar's top edge. The
 * tab opens with its field active, though: then the area ends above the
 * field, which stands on the keyboard. A component of its own, so the
 * keyboard's moves don't draw the results again.
 */
function SearchNotices() {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardInset();
  return (
    <View
      pointerEvents="box-none"
      style={[
        StyleSheet.absoluteFill,
        styles.toastArea,
        { bottom: keyboard > 0 ? keyboard + FIELD_ROOM : insets.bottom },
      ]}
    >
      <NoticeStack />
    </View>
  );
}

/** "Ask “…”": the words typed, asked as a question on the Ask screen. */
function AskRow({ onPress, question }: { onPress: () => void; question: string }) {
  const styles = useStyles(makeStyles);
  const rows = useStyles(makeRowStyles);
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityHint="Asks your calendar"
      accessibilityLabel={`Ask “${question}”`}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [rows.row, styles.suggestion, pressed && rows.rowPressed]}
      testID="search-ask"
    >
      <SymbolView
        name="sparkles"
        size={16}
        style={styles.symbol}
        tintColor={colors['text-secondary']}
      />
      <Text numberOfLines={1} style={[rows.title, rows.rowBody]}>
        Ask “{question}”
      </Text>
    </Pressable>
  );
}

function SuggestionRow({
  onPress,
  suggestion,
}: {
  onPress: () => void;
  suggestion: SearchFieldSuggestion;
}) {
  const styles = useStyles(makeStyles);
  const rows = useStyles(makeRowStyles);
  const { colors } = useTheme();
  const detail = suggestionDetail(suggestion);
  return (
    <Pressable
      accessibilityHint="Adds it as a filter"
      accessibilityLabel={`${suggestion.label}, ${detail}`}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [rows.row, styles.suggestion, pressed && rows.rowPressed]}
      testID="search-suggestion"
    >
      <SymbolView
        name={SUGGESTION_SYMBOL[suggestion.kind]}
        size={16}
        style={styles.symbol}
        tintColor={colors['text-secondary']}
      />
      <Text numberOfLines={1} style={[rows.title, rows.rowBody]}>
        {suggestion.label}
      </Text>
      <Text numberOfLines={1} style={rows.meta}>
        {detail}
      </Text>
    </Pressable>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    content: {
      paddingBottom: 24,
      paddingHorizontal: 16,
    },
    failed: {
      color: colors.danger,
    },
    more: {
      color: colors['text-secondary'],
      fontSize: 12,
      paddingBottom: 8,
      paddingTop: 4,
    },
    near: {
      color: colors['text-secondary'],
      fontSize: 13,
      paddingTop: 8,
    },
    nearAction: {
      ...actionText(colors),
    },
    note: {
      gap: 8,
      paddingHorizontal: 4,
      paddingVertical: 24,
    },
    noteSmall: {
      color: colors['text-secondary'],
      fontSize: 13,
    },
    noteText: {
      color: colors['text-secondary'],
      fontSize: 15,
    },
    screen: {
      backgroundColor: colors.canvas,
      flex: 1,
    },
    sectionLabel: {
      color: colors['text-secondary'],
      fontSize: 12,
      fontWeight: '600',
      letterSpacing: 0.4,
      paddingBottom: 4,
      paddingTop: 16,
      textTransform: 'uppercase',
    },
    // A suggestion's symbol, name and kind share one line.
    suggestion: {
      alignItems: 'center',
    },
    symbol: {
      height: 18,
      width: 18,
    },
    // The toast stands on this area's bottom edge: the tab bar's top.
    toastArea: {
      justifyContent: 'flex-end',
    },
  });
