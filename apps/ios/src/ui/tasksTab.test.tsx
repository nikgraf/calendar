import { TaskRecord } from '@calendar/core';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test';

const state = vi.hoisted(() => ({
  completeTask: vi.fn(),
  hooks: [] as Array<{ readonly value: unknown }>,
  next: 0,
  noDate: [] as ReadonlyArray<unknown>,
  openTask: vi.fn(),
  reorderTask: vi.fn(),
}));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  // Kept between renders, as React keeps it.
  useState: (initial: unknown) => {
    const slot = state.next++;
    state.hooks[slot] ??= { value: typeof initial === 'function' ? initial() : initial };
    return [state.hooks[slot].value, () => {}];
  },
}));
vi.mock('react-native', () => ({
  Pressable: 'Pressable',
  ScrollView: 'ScrollView',
  StyleSheet: { create: <T,>(styles: T) => styles },
  Text: 'Text',
  View: 'View',
}));
vi.mock('react-native-gesture-handler', () => ({ Pressable: 'SwipePressable' }));
vi.mock('react-native-gesture-handler/ReanimatedSwipeable', () => ({ default: 'Swipeable' }));
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'SafeAreaView' }));
vi.mock('expo-status-bar', () => ({ StatusBar: 'StatusBar' }));
vi.mock('./AccountButton.tsx', () => ({ AccountButton: 'AccountButton' }));
vi.mock('./AddButton.tsx', () => ({ AddButton: 'AddButton' }));
vi.mock('./EditorHost.tsx', () => ({ useEditorHost: () => ({ openTask: state.openTask }) }));
vi.mock('./TaskCheck.tsx', () => ({ TaskCheck: 'TaskCheck' }));
vi.mock('./theme.ts', () => ({ useStyles: () => ({}) }));
vi.mock('./Toast.tsx', () => ({ NoticeStack: 'NoticeStack' }));
vi.mock('@calendar/app-state', () => ({
  getLastUsedTaskListKey: () => null,
  NEXT_ANSWER_MS: 500,
  useGuardedMutations: () => ({
    completeTask: state.completeTask,
    reorderTask: state.reorderTask,
  }),
  useListColorLookup: () => () => undefined,
  useTaskInbox: () => ({
    completedToday: [],
    noDate: state.noDate,
    overdue: [],
    today: [],
    upcoming: [],
  }),
  useTaskLists: () => [],
  useTaskReadOnlyLookup: () => () => false,
  useTimeZones: () => ({ loaded: true, primary: 'UTC', secondary: [] }),
  useToday: () => '2026-01-05',
}));

const { default: TasksScreen } = await import('../../app/(tabs)/tasks.tsx');

interface Drawn {
  readonly accessibilityLabel?: string;
  readonly children?: ReactNode;
  readonly onPress?: (tap: unknown) => void;
  readonly renderLeftActions?: (a: unknown, b: unknown, row: unknown) => ReactNode;
  readonly testID?: string;
}

/** Every element with a press, by its label or test id; a swiped row's button among them. */
const presses = (node: ReactNode, found = new Map<string, (tap: unknown) => void>()) => {
  if (Array.isArray(node)) {
    for (const child of node) {
      presses(child, found);
    }
  } else if (isValidElement<Drawn>(node)) {
    const { accessibilityLabel, children, onPress, renderLeftActions, testID } = node.props;
    const name = accessibilityLabel ?? testID;
    if (onPress && name !== undefined) {
      found.set(name, onPress);
    }
    presses(renderLeftActions?.({}, {}, { close: () => {} }), found);
    presses(children, found);
  }
  return found;
};

/** Taps what the tab draws now under `name`, at a point of the screen. */
const tap = (name: string, pageX: number, pageY: number) => {
  state.next = 0;
  const body = TasksScreen() as ReactElement<{ timeZone: string }>;
  const Body = body.type as (props: { timeZone: string }) => ReactNode;
  const press = presses(Body(body.props)).get(name);
  expect(press, name).toBeDefined();
  press?.({ nativeEvent: { pageX, pageY } });
};

const task = (id: string, parentId?: string) =>
  TaskRecord.make({
    accountId: 'a',
    id,
    listId: 'l',
    ...(parentId === undefined ? {} : { parentId, position: '1' }),
    provider: 'google',
    status: 'needsAction',
    title: id,
    updatedAt: 1,
  });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['performance'] });
  vi.clearAllMocks();
  state.hooks.length = 0;
  state.noDate = [task('Bread'), task('Milk'), task('Tea')];
});
afterEach(() => {
  vi.useRealTimers();
});

it('ticks one task at a double tap, not the one that comes up in its place', () => {
  tap('Complete Bread', 28, 200);
  state.noDate = [task('Milk'), task('Tea')];
  vi.advanceTimersByTime(200);
  tap('Complete Milk', 30, 203);
  expect(state.completeTask.mock.calls).toEqual([[expect.objectContaining({ taskId: 'Bread' })]]);
  // The next row at once, and the same place a moment later, are taps of their own.
  tap('Complete Tea', 28, 246);
  vi.advanceTimersByTime(500);
  tap('Complete Milk', 28, 200);
  expect(state.completeTask).toHaveBeenCalledTimes(3);
});

it('leaves a task open when Indent is tapped twice and its checkbox comes up there', () => {
  tap('task-indent-Milk', 62, 246);
  state.noDate = [task('Bread'), task('Milk', 'Bread'), task('Tea')];
  vi.advanceTimersByTime(200);
  tap('Complete Milk', 62, 246);
  tap('task-outdent-Milk', 62, 246);
  tap('Milk, subtask of Bread', 62, 246);
  expect(state.reorderTask).toHaveBeenCalledTimes(1);
  expect(state.completeTask).not.toHaveBeenCalled();
  expect(state.openTask).not.toHaveBeenCalled();
});
