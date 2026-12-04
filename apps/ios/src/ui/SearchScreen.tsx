import {
  type SearchFieldSuggestion,
  searchFieldSuggestions,
  type SearchState,
  useCalendars,
  useMarkLesson,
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
  markMatches,
  queryTerms,
  REPEAT_MARKER,
  SEARCH_WINDOW_YEARS,
  searchEventWhen,
  searchFilterChips,
  searchQueryFromText,
  searchQueryKey,
  searchQuerySentence,
  searchTaskWhen,
  type TaskListInfo,
  type TaskRecord,
  Temporal,
  withoutSearchFilter,
} from '@calendar/core';
import { Stack, useLocalSearchParams } from 'expo-router';
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { type ReactElement, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, SectionList, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { SearchBarCommands } from 'react-native-screens';
import { useEditorHost } from './EditorHost.tsx';
import { LessonBanner } from './lesson/LessonBanner.tsx';
import { SearchFilterChips } from './SearchFilterChips.tsx';
import { SearchFiltersSheet } from './SearchFiltersSheet.tsx';
import { TaskCheck } from './TaskCheck.tsx';
import { actionText, type ThemeColors, useEventTint, useStyles, useTheme } from './theme.ts';
import { MutationNoticeToast } from './Toast.tsx';

/** What a search cannot find: the window Apple Calendar is read over. */
const WINDOW_NOTE = `Events of any date; Apple Calendar events from ${SEARCH_WINDOW_YEARS} years back to ${SEARCH_WINDOW_YEARS} years ahead.`;

type Row =
  | { readonly hit: EventSearchHit; readonly kind: 'event' }
  | { readonly kind: 'suggestion'; readonly suggestion: SearchFieldSuggestion }
  | { readonly kind: 'task'; readonly task: TaskRecord };

interface Section {
  readonly data: ReadonlyArray<Row>;
  readonly key: 'best' | 'past' | 'suggestions' | 'tasks' | 'upcoming';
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
  const lesson = useSearchLesson(field, (text) => searchBar.current?.setText(text));

  // A token taken or Clear: the native field takes the field's text over
  // (it is not controlled; typing never moves the version).
  const { query, text, version } = field.state;
  useEffect(() => {
    if (version > 0) {
      searchBar.current?.setText(text);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a moved version rewrites the field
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
          <View style={{ gap: 6, paddingBottom: 4 }}>
            {lesson.open ? <LessonBanner id="search" onSkip={lesson.skip} /> : null}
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
        onExactly={field.exactly}
        onTake={field.take}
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

/**
 * The Search lesson, opened from the Getting started card with its words
 * (`phrase`, `lesson` and a fresh `at` per opening, as route params): the
 * words go into the field, whose rows offer the date and the person in
 * them. The person's first change (a word, a token, Clear) ticks the
 * lesson as done; Skip ticks it as skipped.
 */
const useSearchLesson = (
  field: ReturnType<typeof useSearchField>,
  /** The native field is not controlled: the words are put into it directly. */
  showText: (text: string) => void,
): { readonly open: boolean; readonly skip: () => void } => {
  const params = useLocalSearchParams<{ at?: string; lesson?: string; phrase?: string }>();
  const markLesson = useMarkLesson();
  const [open, setOpen] = useState(false);
  const taken = useRef<string | undefined>(undefined);
  const baseline = useRef<string | null>(null);
  const fieldKey = `${field.state.text}|${searchQueryKey(field.state.query)}`;
  const { phrase: words } = params;
  useEffect(() => {
    if (params.lesson !== '1' || !words || !params.at || taken.current === params.at) {
      return;
    }
    taken.current = params.at;
    showText(words);
    field.showQuery(searchQueryFromText(words));
    baseline.current = null;
    setOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one opening per `at`
  }, [params.at, params.lesson, words]);
  useEffect(() => {
    if (!open) {
      return;
    }
    if (baseline.current === null) {
      baseline.current = fieldKey;
    } else if (baseline.current !== fieldKey) {
      setOpen(false);
      void markLesson('search', 'done');
    }
  }, [markLesson, open, fieldKey]);
  return {
    open,
    skip: () => {
      setOpen(false);
      void markLesson('search', 'skipped');
    },
  };
};

/** The text with the letters a search word met set in bold. */
function Marked({ text, words }: { text: string; words: ReadonlyArray<string> }) {
  const styles = useStyles(makeStyles);
  return (
    <>
      {markMatches(text, words).map((piece, index) =>
        piece.marked ? (
          <Text key={index} style={styles.mark}>
            {piece.text}
          </Text>
        ) : (
          piece.text
        ),
      )}
    </>
  );
}

function SearchResultsList({
  header,
  names,
  onExactly,
  onTake,
  search,
  suggestions,
  timeZone,
  typedQuery,
}: {
  header: ReactElement;
  names: ReturnType<typeof useSearchField>['names'];
  onExactly: () => void;
  onTake: (suggestion: SearchFieldSuggestion) => void;
  search: SearchState;
  suggestions: ReadonlyArray<SearchFieldSuggestion>;
  timeZone: string;
  /** The query as it stands now, typed on since `search` settled. */
  typedQuery: ReturnType<typeof useSearchField>['state']['query'];
}) {
  const styles = useStyles(makeStyles);
  const host = useEditorHost();
  const insets = useSafeAreaInsets();
  const today = useToday(timeZone);
  const calendars = useCalendars();
  const taskLists = useTaskLists();
  const colorOf = useMemo(() => makeColorLookup(calendars), [calendars]);
  const lists = useMemo(
    () => new Map(taskLists.map((list) => [`${list.accountId}:${list.id}`, list])),
    [taskLists],
  );
  const { results } = search;
  const sections = useMemo((): ReadonlyArray<Section> => {
    const offered: Section = {
      data: suggestions.map((suggestion) => ({ kind: 'suggestion' as const, suggestion })),
      key: 'suggestions',
      title: 'Add a filter',
      total: suggestions.length,
    };
    if (results === null) {
      return offered.data.length > 0 ? [offered] : [];
    }
    const all: ReadonlyArray<Section> = [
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
  }, [results, suggestions]);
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
              : row.suggestion.id
        }
        ListEmptyComponent={empty}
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
        renderSectionHeader={({ section }) => (
          <Text
            accessibilityRole="header"
            style={styles.sectionLabel}
            testID={`search-section-${section.key}`}
          >
            {section.title}
          </Text>
        )}
        sections={sections}
        stickySectionHeadersEnabled={false}
        testID="search-list"
      />
      {/* A failed write from a result's sheet is told here, above the tab bar:
          the screen runs under the bar, and its bottom inset already holds
          the bar (83 pt on an iPhone 17 Pro, iOS 26.5), so the area ends at
          the bar's top edge. */}
      <View
        pointerEvents="box-none"
        style={[StyleSheet.absoluteFill, styles.toastArea, { bottom: insets.bottom }]}
      >
        <MutationNoticeToast />
      </View>
    </View>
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
  const { colors } = useTheme();
  const detail = suggestionDetail(suggestion);
  return (
    <Pressable
      accessibilityHint="Adds it as a filter"
      accessibilityLabel={`${suggestion.label}, ${detail}`}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.row, styles.suggestion, pressed && styles.rowPressed]}
      testID="search-suggestion"
    >
      <SymbolView
        name={SUGGESTION_SYMBOL[suggestion.kind]}
        size={16}
        style={styles.symbol}
        tintColor={colors['text-secondary']}
      />
      <Text numberOfLines={1} style={[styles.title, styles.rowBody]}>
        {suggestion.label}
      </Text>
      <Text numberOfLines={1} style={styles.meta}>
        {detail}
      </Text>
    </Pressable>
  );
}

function EventRow({
  color,
  hit,
  marks,
  onPress,
  timeZone,
  today,
}: {
  color: string;
  hit: EventSearchHit;
  marks: ReadonlyArray<string>;
  onPress: () => void;
  timeZone: string;
  today: string;
}) {
  const styles = useStyles(makeStyles);
  const tint = useEventTint(color);
  const { event } = hit;
  const when = searchEventWhen(event, timeZone, today);
  const label = [event.title, when, event.location, hit.repeating ? 'repeats' : undefined]
    .filter(Boolean)
    .join(', ');
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
      testID="search-event"
    >
      <View style={[styles.dot, { backgroundColor: tint.edge }]} />
      <View style={styles.rowBody}>
        <Text numberOfLines={1} style={styles.title}>
          <Marked text={event.title} words={marks} />
          {hit.repeating ? <Text style={styles.repeat}> {REPEAT_MARKER}</Text> : null}
        </Text>
        <Text numberOfLines={1} style={styles.meta}>
          {when}
        </Text>
        {event.location ? (
          <Text numberOfLines={1} style={styles.meta}>
            <Marked text={event.location} words={marks} />
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

function TaskRow({
  list,
  marks,
  onPress,
  task,
  today,
}: {
  list: TaskListInfo | undefined;
  marks: ReadonlyArray<string>;
  onPress: () => void;
  task: TaskRecord;
  today: string;
}) {
  const styles = useStyles(makeStyles);
  const done = task.status === 'completed';
  const meta = [searchTaskWhen(task, today), list?.title].filter(Boolean).join(' · ');
  return (
    <Pressable
      accessibilityLabel={[task.title, done ? 'done' : undefined, meta].filter(Boolean).join(', ')}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
      testID="search-task"
    >
      <View style={styles.check}>
        <TaskCheck checked={done} listColor={list?.colorHex} size="agenda" />
      </View>
      <View style={styles.rowBody}>
        <Text numberOfLines={1} style={[styles.title, done && styles.done]}>
          <Marked text={task.title} words={marks} />
        </Text>
        <Text numberOfLines={1} style={styles.meta}>
          {meta}
        </Text>
      </View>
    </Pressable>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    // Centered on the title's first line.
    check: {
      paddingTop: 1,
    },
    content: {
      paddingBottom: 24,
      paddingHorizontal: 16,
    },
    done: {
      color: colors['text-secondary'],
      textDecorationLine: 'line-through',
    },
    dot: {
      borderRadius: 5,
      height: 10,
      marginTop: 6,
      width: 10,
    },
    failed: {
      color: colors.danger,
    },
    mark: {
      fontWeight: '700',
    },
    meta: {
      color: colors['text-secondary'],
      fontSize: 13,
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
    repeat: {
      color: colors['text-secondary'],
    },
    row: {
      alignItems: 'flex-start',
      borderRadius: 10,
      flexDirection: 'row',
      gap: 10,
      paddingHorizontal: 4,
      paddingVertical: 8,
    },
    rowBody: {
      flex: 1,
      gap: 1,
    },
    rowPressed: {
      backgroundColor: colors.fill,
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
    title: {
      color: colors.text,
      fontSize: 16,
      fontWeight: '500',
    },
    // The toast stands on this area's bottom edge: the tab bar's top.
    toastArea: {
      justifyContent: 'flex-end',
    },
  });
