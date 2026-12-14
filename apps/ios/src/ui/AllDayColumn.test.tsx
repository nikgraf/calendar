import { calendarTaskKey, type TaskRecord } from '@calendar/core';
import { describe, expect, it, vi } from 'vite-plus/test';

vi.mock('react-native', () => ({
  Pressable: 'Pressable',
  StyleSheet: { create: <T,>(styles: T) => styles },
  Text: 'Text',
  View: 'View',
}));
vi.mock('expo-symbols', () => ({ SymbolView: 'SymbolView' }));
vi.mock('react-native-gesture-handler', () => ({ GestureDetector: 'GestureDetector' }));
vi.mock('./NewEventDrafts.tsx', () => ({ LaneHold: 'LaneHold' }));
vi.mock('./TaskCheck.tsx', () => ({ TaskCheck: 'TaskCheck' }));
vi.mock('./useTaskDrag.ts', () => ({ useTaskDragGesture: () => ({}) }));
vi.mock('./theme.ts', () => ({
  BOX_FONT_SCALE: 1.35,
  useStyles: () => ({ taskChipDragging: { opacity: 0.3 } }),
  useTheme: () => ({ colors: {} }),
}));

const { AllDayColumn } = await import('./AllDayColumn.tsx');

interface Rendered {
  readonly props: Readonly<Record<string, unknown>>;
}

/** Every element under `node` with this test ID. */
const byTestID = (node: unknown, testID: string): Array<Rendered> => {
  if (Array.isArray(node)) {
    return node.flatMap((child) => byTestID(child, testID));
  }
  if (typeof node !== 'object' || node === null || !('props' in node)) {
    return [];
  }
  const element = node as Rendered;
  return [
    ...(element.props['testID'] === testID ? [element] : []),
    ...byTestID(element.props['children'], testID),
  ];
};

const task = {
  id: 't1',
  listId: 'l1',
  recurrence: null,
  status: 'needsAction',
  title: 'Water the plants',
} as unknown as TaskRecord;

const taskChip = (draggingKey: string | null): Rendered => {
  const column = AllDayColumn({
    birthdays: [],
    colorOf: () => '#3366ff',
    compact: false,
    draggingKey,
    entries: [{ kind: 'task', task }],
    events: [],
    isTaskReadOnly: () => false,
    laneDraft: {} as never,
    listColorOf: () => undefined,
    maxChips: 3,
    onBirthdayPress: () => {},
    onEventPress: () => {},
    onFoldPress: () => {},
    onShowMore: () => {},
    onTaskPress: () => {},
    onToggleTask: () => {},
    overdueKeys: new Set(),
    taskDrag: {} as never,
    today: '2026-12-14',
    width: 100,
  });
  return byTestID(column, 'task-chip-t1')[0]!;
};

describe('a task chip in the all-day lane', () => {
  it('keeps its native view when its drag dims it, so the drag goes on', () => {
    expect(taskChip(calendarTaskKey(task)).props['style']).toContainEqual({ opacity: 0.3 });
    // Dimmed, it is a stacking context; `collapsable={false}` makes it one
    // at rest too, so the dim moves no child to another native parent.
    expect(taskChip(null).props['collapsable']).toBe(false);
  });
});
