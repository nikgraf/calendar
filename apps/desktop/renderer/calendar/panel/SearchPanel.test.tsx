import type { SearchState, useSearchField } from '@calendar/app-state';
import { EventRecord, EventSearchHit, type SearchResults } from '@calendar/core';
import type { KeyboardEvent, ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vite-plus/test';

type Input = ReactElement<{
  readonly onKeyDown: (key: KeyboardEvent<HTMLInputElement>) => void;
}>;

const state = vi.hoisted(() => ({
  input: undefined as Input | undefined,
  walked: null as unknown,
}));
// The panel's one state, the row walked to, kept across renders to a string.
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: () => [state.walked, (next: unknown) => (state.walked = next)],
}));
vi.mock('@calendar/app-state', () => ({
  searchFieldSuggestions: () => [],
  useToday: () => '2026-12-23',
}));
vi.mock('../../ui/IconButton.tsx', () => ({ IconButton: () => null }));
vi.mock('./SearchRows.tsx', () => ({
  EventResultRow: ({ hit }: { readonly hit: EventSearchHit }) => <li>{hit.event.title}</li>,
  HIGHLIGHT_CLASS: '',
  ROW_CLASS: '',
  TaskResultRow: () => null,
}));
vi.mock('./SearchTokenField.tsx', () => ({
  SearchTokenField: ({ input }: { readonly input: Input }) => {
    state.input = input;
    return null;
  },
}));

const { SearchPanel } = await import('./SearchPanel.tsx');

const lunch = EventRecord.make({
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
});
const results: SearchResults = {
  best: [],
  near: [],
  past: { hits: [], total: 0 },
  suggestions: [],
  tasks: { tasks: [], total: 0 },
  upcoming: { hits: [EventSearchHit.make({ event: lunch, repeating: false })], total: 1 },
};
const found = (word: string): SearchState => ({
  failed: false,
  key: word,
  query: { terms: [word] },
  results,
  stale: false,
});

const onOpenEvent = vi.fn();
const nothing = () => {};

const draw = (search: SearchState): string => {
  const text = search.query.terms.join(' ');
  const field: ReturnType<typeof useSearchField> = {
    clear: nothing,
    exactly: nothing,
    names: { calendars: [], taskLists: [], today: '2026-12-23' },
    removeLast: nothing,
    setQuery: nothing,
    setText: nothing,
    showQuery: nothing,
    state: { labels: new Map(), query: search.query, text, version: 0 },
    take: nothing,
    today: '2026-12-23',
  };
  return renderToStaticMarkup(
    <SearchPanel
      calendars={[]}
      field={field}
      focusSignal={0}
      onAsk={nothing}
      onClose={nothing}
      onOpenEvent={onOpenEvent}
      onOpenTask={nothing}
      readScrollTop={() => 0}
      saveScrollTop={nothing}
      search={search}
      selectText={false}
      taskLists={[]}
      timeZone="UTC"
    />,
  );
};

/** Presses the keys in the field, the panel drawn anew before each. */
const press = (search: SearchState, ...keys: ReadonlyArray<string>) => {
  for (const key of keys) {
    draw(search);
    state.input?.props.onKeyDown({
      key,
      nativeEvent: { isComposing: false },
      preventDefault: nothing,
    } as KeyboardEvent<HTMLInputElement>);
  }
};

beforeEach(() => {
  state.walked = null;
  onOpenEvent.mockClear();
  vi.stubGlobal('document', { getElementById: () => null });
});

it('opens the top result with Enter, and the one walked to', () => {
  press(found('lunch'), 'Enter');
  expect(onOpenEvent).toHaveBeenCalledExactlyOnceWith(lunch);
  press(found('lunch'), 'ArrowDown', 'ArrowDown', 'Enter');
  expect(onOpenEvent).toHaveBeenCalledTimes(2);
});

// "lunch" was found, then "dentist" failed: the list gave way to the
// message, and the arrows still walked to lunch's rows behind it.
it("does not walk to an earlier search's results once a search failed", () => {
  const search = { ...found('dentist'), failed: true, stale: true };
  expect(draw(search)).toContain('data-testid="search-failed"');
  press(search, 'ArrowDown', 'ArrowDown', 'Enter');
  expect(onOpenEvent).not.toHaveBeenCalled();
});

// The same words searched again, after an edit or a sync, and failing.
it('neither opens nor counts results a failed repeat of the search took down', () => {
  const search = { ...found('lunch'), failed: true };
  expect(draw(search)).not.toContain('1 result');
  press(search, 'Enter');
  expect(onOpenEvent).not.toHaveBeenCalled();
});
