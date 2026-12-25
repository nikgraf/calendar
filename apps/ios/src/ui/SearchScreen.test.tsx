import type { SearchState } from '@calendar/app-state';
import { EventRecord, EventSearchHit, type SearchResults } from '@calendar/core';
import { isValidElement, type ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vite-plus/test';

const state = vi.hoisted(() => ({ search: undefined as SearchState | undefined, text: '' }));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useEffect: () => {},
  useEffectEvent: (callback: () => void) => callback,
  useMemo: <T,>(make: () => T) => make(),
  useRef: <T,>(current: T) => ({ current }),
  useState: <T,>(value: T) => [value, () => {}],
}));
vi.mock('react-native', () => ({
  Pressable: 'Pressable',
  SectionList: 'SectionList',
  StyleSheet: { absoluteFill: {}, create: <T,>(styles: T) => styles },
  Text: 'Text',
  View: 'View',
}));
vi.mock('expo-router', () => ({ router: {}, Stack: { SearchBar: 'SearchBar' } }));
vi.mock('expo-symbols', () => ({ SymbolView: 'SymbolView' }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock('./EditorHost.tsx', () => ({ useEditorHost: () => ({}) }));
vi.mock('./SearchFilterChips.tsx', () => ({ SearchFilterChips: 'SearchFilterChips' }));
vi.mock('./SearchFiltersSheet.tsx', () => ({ SearchFiltersSheet: 'SearchFiltersSheet' }));
vi.mock('./searchHandoff.ts', () => ({ useSearchHandoff: () => null }));
vi.mock('./SearchRows.tsx', () => ({ EventRow: 'EventRow', TaskRow: 'TaskRow' }));
vi.mock('./theme.ts', () => ({ useStyles: () => ({}), useTheme: () => ({ colors: {} }) }));
vi.mock('./Toast.tsx', () => ({ MutationNoticeToast: 'MutationNoticeToast' }));
vi.mock('@calendar/app-state', () => ({
  searchFieldSuggestions: () => [],
  useCalendars: () => [],
  useSearch: () => state.search,
  useSearchField: () => ({
    names: { calendars: [], taskLists: [], today: '2026-12-23' },
    state: { query: { terms: [state.text] }, text: state.text, version: 0 },
    today: '2026-12-23',
  }),
  useTaskLists: () => [],
  useTimeZones: () => ({ loaded: true, primary: 'UTC' }),
  useToday: () => '2026-12-23',
}));

const { SearchScreen } = await import('./SearchScreen.tsx');

interface Props {
  readonly children?: ReactNode;
  readonly ListEmptyComponent?: ReactNode;
  readonly ListFooterComponent?: ReactNode;
  readonly sections?: ReadonlyArray<{ readonly key: string }>;
  readonly testID?: string;
}

/** The first element under `node` that `matches`, drawing the screen's own components. */
const find = (node: ReactNode, matches: (props: Props) => boolean): Props | undefined => {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = find(child, matches);
      if (found) {
        return found;
      }
    }
    return undefined;
  }
  if (!isValidElement<Props>(node)) {
    return undefined;
  }
  if (matches(node.props)) {
    return node.props;
  }
  return typeof node.type === 'function'
    ? find((node.type as (props: Props) => ReactNode)(node.props), matches)
    : find(node.props.children, matches);
};

/** What the list draws: its sections, and the note's test id if one shows. */
const shown = () => {
  const list = find(<SearchScreen />, (props) => props.testID === 'search-list');
  const sections = list?.sections?.map((section) => section.key) ?? [];
  const note = sections.length > 0 ? list?.ListFooterComponent : list?.ListEmptyComponent;
  return { note: find(note, () => true)?.testID, sections };
};

const lunch = EventSearchHit.make({
  event: EventRecord.make({
    accountId: 'fixture',
    calendarId: 'work',
    endUtc: 1,
    etag: null,
    id: 'lunch',
    isAllDay: false,
    startUtc: 0,
    status: 'confirmed',
    syncedAt: 0,
    syncStatus: 'synced',
    title: 'Lunch with Anna',
    updatedAt: 0,
  }),
  repeating: false,
});
const lunchResults: SearchResults = {
  best: [],
  near: [],
  past: { hits: [], total: 0 },
  suggestions: [],
  tasks: { tasks: [], total: 0 },
  upcoming: { hits: [lunch], total: 1 },
};
const dentist: SearchState = {
  failed: false,
  key: 'dentist',
  query: { terms: ['dentist'] },
  results: lunchResults,
  stale: true,
};

beforeEach(() => {
  state.text = 'dentist';
});

it('keeps the earlier results up while the next search is on its way', () => {
  state.search = dentist;
  expect(shown()).toEqual({ note: undefined, sections: ['ask', 'upcoming'] });
});

// "lunch" was found, then "dentist" failed: lunch's list stayed up under
// the new words, with nothing to say the search had failed.
it("says a search failed in place of an earlier search's results", () => {
  state.search = { ...dentist, failed: true };
  expect(shown()).toEqual({ note: 'search-failed', sections: ['ask'] });
});
