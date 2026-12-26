import type { SearchFieldState, SearchState, useSearchField } from '@calendar/app-state';
import { EventRecord, EventSearchHit, searchQueryKey, type SearchResults } from '@calendar/core';
import type { KeyboardEvent, ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vite-plus/test';

type Input = ReactElement<{
  readonly onKeyDown: (key: KeyboardEvent<HTMLInputElement>) => void;
}>;

interface Effect {
  readonly deps: ReadonlyArray<unknown>;
  readonly run: () => void;
}

const state = vi.hoisted(() => ({
  effects: [] as Array<Effect>,
  input: undefined as Input | undefined,
  ranWith: [] as Array<ReadonlyArray<unknown>>,
  refs: [] as Array<{ current: unknown }>,
  refsRead: 0,
  walked: null as unknown,
}));
// Drawing to a string keeps nothing between renders: the panel's one state
// (the row walked to), its refs and its effects are kept here instead.
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useEffect: (run: () => void, deps: ReadonlyArray<unknown>) => state.effects.push({ deps, run }),
  useEffectEvent: (callback: () => void) => callback,
  useLayoutEffect: (run: () => void, deps: ReadonlyArray<unknown>) =>
    state.effects.push({ deps, run }),
  useRef: (initial: unknown) => (state.refs[state.refsRead++] ??= { current: initial }),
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

const event = (id: string, title: string) =>
  EventRecord.make({
    accountId: 'fixture',
    calendarId: 'work',
    endUtc: 1,
    etag: null,
    id,
    isAllDay: false,
    startUtc: 0,
    status: 'confirmed',
    syncedAt: 0,
    syncStatus: 'synced',
    title,
    updatedAt: 0,
  });
const lunch = event('lunch', 'Lunch with Anna');
const teamLunch = event('team-lunch', 'Team lunch');
const results: SearchResults = {
  best: [],
  near: [],
  past: { hits: [], total: 0 },
  suggestions: [],
  tasks: { tasks: [], total: 0 },
  upcoming: {
    hits: [lunch, teamLunch].map((hit) => EventSearchHit.make({ event: hit, repeating: false })),
    total: 2,
  },
};
const found = (word: string): SearchState => ({
  failed: false,
  key: searchQueryKey({ terms: [word] }),
  query: { terms: [word] },
  results,
  stale: false,
});

const onAsk = vi.fn();
const onOpenEvent = vi.fn();
const nothing = () => {};

let fieldState: SearchFieldState;
/** Any change to the field, as `useSearchField` makes it: a new state, also for the same words. */
const change = (text: string) => {
  fieldState = { labels: new Map(), query: { terms: [text] }, text, version: 0 };
};

/** Draws the panel, `text` in its field, and runs the effects whose inputs changed. */
const draw = (search: SearchState, text = search.query.terms.join(' ')): string => {
  state.effects = [];
  state.refsRead = 0;
  if (fieldState.text !== text) {
    change(text);
  }
  const field: ReturnType<typeof useSearchField> = {
    clear: nothing,
    exactly: nothing,
    names: { calendars: [], taskLists: [], today: '2026-12-23' },
    removeLast: nothing,
    setQuery: nothing,
    setText: nothing,
    showQuery: nothing,
    state: fieldState,
    take: nothing,
    today: '2026-12-23',
  };
  const drawn = renderToStaticMarkup(
    <SearchPanel
      calendars={[]}
      field={field}
      focusSignal={0}
      onAsk={onAsk}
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
  for (const [index, { deps, run }] of state.effects.entries()) {
    const before = state.ranWith[index];
    if (before === undefined || deps.some((dep, at) => !Object.is(dep, before[at]))) {
      state.ranWith[index] = deps;
      run();
    }
  }
  return drawn;
};

/** Presses the keys in the field, `text` in it, the panel drawn anew before each. */
const press = (search: SearchState, keys: ReadonlyArray<string>, text?: string) => {
  for (const key of keys) {
    draw(search, text);
    state.input?.props.onKeyDown({
      key,
      nativeEvent: { isComposing: false },
      preventDefault: nothing,
    } as KeyboardEvent<HTMLInputElement>);
  }
};

const dentistFailed: SearchState = { ...found('dentist'), failed: true, stale: true };

beforeEach(() => {
  change('');
  state.ranWith = [];
  state.refs = [];
  state.walked = null;
  onAsk.mockClear();
  onOpenEvent.mockClear();
  vi.stubGlobal('document', { getElementById: () => null });
});

it('opens the top result with Enter, and the one walked to', () => {
  press(found('lunch'), ['Enter']);
  expect(onOpenEvent).toHaveBeenLastCalledWith(lunch);
  press(found('lunch'), ['ArrowDown', 'ArrowDown', 'ArrowDown', 'Enter']);
  expect(onOpenEvent).toHaveBeenLastCalledWith(teamLunch);
});

// "lunch" was found, then "dentist" failed: the list gave way to the
// message, and the arrows still walked to lunch's rows behind it.
it("does not walk to an earlier search's results once a search failed", () => {
  expect(draw(dentistFailed)).toContain('data-testid="search-failed"');
  press(dentistFailed, ['ArrowDown', 'ArrowDown', 'Enter']);
  expect(onOpenEvent).not.toHaveBeenCalled();
});

// The same words searched again, after an edit or a sync, and failing.
it('neither opens nor counts results a failed repeat of the search took down', () => {
  const search = { ...found('lunch'), failed: true };
  expect(draw(search)).not.toContain('2 results');
  press(search, ['Enter']);
  expect(onOpenEvent).not.toHaveBeenCalled();
});

it('reads a failure out, and is no longer busy', () => {
  const drawn = draw(dentistFailed);
  expect(drawn).toMatch(/aria-live="polite"[^>]*>The search did not go through/);
  expect(drawn).toContain('aria-busy="false"');
});

// A sync runs an open search again: minutes later, "dentist" is found.
it('opens nothing by itself when a failed search is found later', () => {
  press({ ...found('lunch'), stale: true }, ['Enter'], 'dentist');
  draw(dentistFailed);
  draw(found('dentist'));
  expect(onOpenEvent).not.toHaveBeenCalled();
  // Nor when Enter was pressed on the failure itself.
  press(dentistFailed, ['Enter']);
  draw(found('dentist'));
  expect(onOpenEvent).not.toHaveBeenCalled();
});

it('still waits for the results of words typed on after a failure', () => {
  press(dentistFailed, ['Enter'], 'lunch');
  draw({ ...found('lunch'), results: null, stale: true });
  expect(onOpenEvent).not.toHaveBeenCalled();
  draw(found('lunch'));
  expect(onOpenEvent).toHaveBeenCalledExactlyOnceWith(lunch);
});

// "dentist" was still being looked up when "lunch" was typed over it.
it('still waits when the search before the words typed fails meanwhile', () => {
  press({ ...dentistFailed, failed: false }, ['Enter'], 'lunch');
  draw(dentistFailed, 'lunch');
  draw({ ...found('lunch'), results: null, stale: true });
  draw(found('lunch'));
  expect(onOpenEvent).toHaveBeenCalledExactlyOnceWith(lunch);
});

// An arrow pressed right after the last letter: Ask, then the answer comes.
it('keeps the row walked to when the results come in', () => {
  press({ ...found('lunch'), results: null, stale: true }, ['ArrowDown']);
  press(found('lunch'), ['ArrowDown', 'Enter']);
  expect(onAsk).not.toHaveBeenCalled();
  expect(onOpenEvent).toHaveBeenCalledExactlyOnceWith(lunch);
});

it('keeps the row walked to when a sync lists another above it', () => {
  press(found('lunch'), ['ArrowDown', 'ArrowDown']);
  const added = EventSearchHit.make({ event: event('new', 'Lunch talk'), repeating: false });
  const upcoming = { hits: [added, ...results.upcoming.hits], total: 3 };
  press({ ...found('lunch'), results: { ...results, upcoming } }, ['Enter']);
  expect(onOpenEvent).toHaveBeenCalledExactlyOnceWith(lunch);
});

// Walked to Ask, typed on, and deleted back to the same words.
it('starts again from the field once it changed, also back to the same words', () => {
  press(found('lunch'), ['ArrowDown']);
  draw({ ...found('lunch'), stale: true }, 'lunch a');
  press(found('lunch'), ['Enter']);
  expect(onAsk).not.toHaveBeenCalled();
  expect(onOpenEvent).toHaveBeenCalledExactlyOnceWith(lunch);
});

it('opens nothing by itself when a filter changed after Enter', () => {
  press({ ...found('lunch'), results: null, stale: true }, ['Enter']);
  change('lunch');
  draw({ ...found('lunch'), results: null, stale: true });
  draw(found('lunch'));
  expect(onOpenEvent).not.toHaveBeenCalled();
});

/** Lunch's results with a series at their end, `id` the occurrence that stands for it. */
const withStandup = (id: string): SearchState => {
  const standup = EventRecord.make({
    ...event(id, 'Lunch standup'),
    recurringEventId: 'standup',
  });
  const hits = [...results.upcoming.hits, EventSearchHit.make({ event: standup, repeating: true })];
  return { ...found('lunch'), results: { ...results, upcoming: { hits, total: 3 } } };
};

// Its next occurrence is over: the one after it stands for the series now.
it('keeps a series walked to when another occurrence stands for it', () => {
  press(withStandup('standup__1'), ['ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown']);
  press(withStandup('standup__2'), ['Enter']);
  expect(onOpenEvent).toHaveBeenCalledOnce();
  expect(onOpenEvent.mock.lastCall?.[0]).toMatchObject({ id: 'standup__2' });
});

it('opens nothing by itself when a row was walked to after Enter', () => {
  press({ ...found('lunch'), results: null, stale: true }, ['Enter', 'ArrowDown']);
  draw(found('lunch'));
  expect(onOpenEvent).not.toHaveBeenCalled();
});

it('still opens the top result when an arrow after Enter reached no row', () => {
  press({ ...found('lunch'), results: null, stale: true }, ['Enter', 'ArrowUp']);
  draw(found('lunch'));
  expect(onOpenEvent).toHaveBeenCalledExactlyOnceWith(lunch);
});

// The list shows its first 100 px; each row is 40 px high.
it('scrolls to the row walked to when an answer moves it out of view', () => {
  const list = { getBoundingClientRect: () => ({ bottom: 100, top: 0 }), scrollTop: 0 };
  state.refs = [{ current: null }, { current: list }];
  vi.stubGlobal('document', {
    getElementById: (id: string) => {
      const top = Number(id.split('-').at(-1)) * 40 - list.scrollTop;
      return { getBoundingClientRect: () => ({ bottom: top + 40, top }) };
    },
  });
  press(found('lunch'), ['ArrowDown', 'ArrowDown']);
  draw(found('lunch'));
  expect(list.scrollTop).toBe(0);
  const added = ['1', '2', '3'].map((id) =>
    EventSearchHit.make({ event: event(id, 'Lunch talk'), repeating: false }),
  );
  const upcoming = { hits: [...added, ...results.upcoming.hits], total: 5 };
  draw({ ...found('lunch'), results: { ...results, upcoming } });
  // The row is the fifth now: 160 to 200 px.
  expect(list.scrollTop).toBe(100);
});
