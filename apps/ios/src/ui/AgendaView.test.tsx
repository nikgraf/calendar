import { TaskRecord, Temporal } from '@calendar/core';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test';

const state = vi.hoisted(() => ({ hooks: [] as Array<{ readonly value: unknown }>, next: 0 }));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useMemo: (make: () => unknown) => make(),
  // Kept between renders, as React keeps it.
  useState: (initial: unknown) => {
    const slot = state.next++;
    state.hooks[slot] ??= { value: typeof initial === 'function' ? initial() : initial };
    return [state.hooks[slot].value, () => {}];
  },
}));
vi.mock('react-native', () => ({
  Pressable: 'Pressable',
  SectionList: 'SectionList',
  StyleSheet: { create: <T,>(styles: T) => styles },
  Text: 'Text',
  View: 'View',
}));
vi.mock('./TaskCheck.tsx', () => ({ TaskCheck: 'TaskCheck' }));
vi.mock('./theme.ts', () => ({
  blockTitle: (title: string) => title,
  useEventColors: () => ({}),
  useStyles: () => ({}),
}));
vi.mock('@calendar/app-state', () => ({
  NEXT_ANSWER_MS: 500,
  useListColorLookup: () => () => undefined,
}));

const { AgendaView } = await import('./AgendaView.tsx');

const today = '2026-01-05';
const task = (id: string, completed = false) =>
  TaskRecord.make({
    accountId: 'a',
    ...(completed ? { completedAt: Date.parse(`${today}T10:00:00Z`) } : {}),
    id,
    listId: 'l',
    provider: 'google',
    status: completed ? 'completed' : 'needsAction',
    title: id,
    updatedAt: 1,
  });
const onTaskPress = vi.fn();
const onToggleTask = vi.fn();

interface Drawn {
  readonly accessibilityLabel?: string;
  readonly children?: ReactNode;
  readonly onPress?: (tap: unknown) => void;
}

/** The presses of one drawn row: a task's checkbox, then its title. */
const presses = (node: ReactNode): ReadonlyArray<(tap: unknown) => void> => {
  if (Array.isArray(node)) {
    return node.flatMap(presses);
  }
  if (!isValidElement<Drawn>(node)) {
    return [];
  }
  const { children, onPress } = node.props;
  return onPress ? [onPress] : presses(children);
};

/** Taps what the agenda draws now in today's row `index`, 40 pt apart. */
const tap = (tasks: ReadonlyArray<TaskRecord>, index: number, part: 'check' | 'title') => {
  state.next = 0;
  const list = AgendaView({
    birthdays: [],
    colorOf: () => '',
    days: [Temporal.PlainDate.from(today)],
    events: [],
    onBirthdayPress: () => {},
    onEventPress: () => {},
    onTaskPress,
    onToggleTask,
    overdue: [],
    tasks,
    timeZone: 'UTC',
    today,
  }) as ReactElement<{
    renderItem: (row: { item: unknown }) => ReactElement;
    sections: ReadonlyArray<{ data: ReadonlyArray<unknown> }>;
  }>;
  const row = list.props.renderItem({ item: list.props.sections[0]?.data[index] });
  const Row = row.type as (props: unknown) => ReactNode;
  const press = presses(Row(row.props))[part === 'check' ? 0 : 1];
  expect(press).toBeDefined();
  press?.({ nativeEvent: { pageX: 35, pageY: 200 + 46 * index } });
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['performance'] });
  vi.clearAllMocks();
  state.hooks.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
});

it('ticks one task at a double tap, not the one that comes up in its place', () => {
  tap([task('Bread'), task('Milk'), task('Tea')], 0, 'check');
  // Done, "Bread" stands below the open ones.
  const after = [task('Bread', true), task('Milk'), task('Tea')];
  vi.advanceTimersByTime(200);
  tap(after, 0, 'check');
  tap(after, 0, 'title');
  expect(onToggleTask.mock.calls).toEqual([[expect.objectContaining({ id: 'Bread' })]]);
  expect(onTaskPress).not.toHaveBeenCalled();
  // The next row at once, and the same place a moment later, are taps of their own.
  tap(after, 1, 'check');
  vi.advanceTimersByTime(500);
  tap(after, 0, 'check');
  expect(onToggleTask.mock.calls.slice(1)).toEqual([
    [expect.objectContaining({ id: 'Tea' })],
    [expect.objectContaining({ id: 'Milk' })],
  ]);
  tap(after, 1, 'title');
  expect(onTaskPress).toHaveBeenCalledTimes(1);
});
