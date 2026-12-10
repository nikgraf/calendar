import type { TaskRecord } from '@calendar/core';
import { describe, expect, it, vi } from 'vite-plus/test';

vi.mock('react-native', () => ({
  Pressable: 'Pressable',
  StyleSheet: { create: <T,>(styles: T) => styles },
  Text: 'Text',
  useWindowDimensions: () => ({ fontScale: 1 }),
  View: 'View',
}));
vi.mock('react-native-gesture-handler', () => ({ GestureDetector: 'GestureDetector' }));
vi.mock('./TaskCheck.tsx', () => ({ TaskCheck: 'TaskCheck' }));
vi.mock('./theme.ts', () => ({
  BOX_FONT_SCALE: 1.35,
  // Every color is its own name.
  useStyles: <T,>(make: (colors: Record<string, string>) => T) =>
    make(new Proxy({}, { get: (_target, key) => String(key) })),
}));
vi.mock('./useTaskDrag.ts', () => ({ useTaskDragGesture: () => ({}) }));

const { taskTitleLines, TimedTaskBlock } = await import('./TimedTaskBlock.tsx');

/** What the block renders, as the mocks leave it: elements with a string type. */
interface Rendered {
  readonly props: Record<string, unknown> & { readonly children?: unknown };
  readonly type: string;
}

/** Every element of `type` under `node`, outermost first. */
const elementsOf = (node: unknown, type: string): Array<Rendered> => {
  if (Array.isArray(node)) {
    return node.flatMap((child) => elementsOf(child, type));
  }
  if (typeof node !== 'object' || node === null || !('props' in node)) {
    return [];
  }
  const element = node as Rendered;
  return [...(element.type === type ? [element] : []), ...elementsOf(element.props.children, type)];
};

/** A style prop's entries merged, later ones winning. */
const flat = (style: unknown): Record<string, unknown> =>
  Array.isArray(style)
    ? Object.assign({}, ...style.map(flat))
    : typeof style === 'object' && style !== null
      ? (style as Record<string, unknown>)
      : {};

/** A reminder's block, 42 pt tall: three quarters of an hour. */
const block = (clearHeight = 42) =>
  TimedTaskBlock({
    clearHeight,
    compact: false,
    dimmed: false,
    dueTime: '13:00',
    height: 42,
    layer: 0,
    layerGap: null,
    left: 0,
    listColor: undefined,
    onPress: () => {},
    onToggle: () => {},
    readOnly: false,
    task: {
      id: 't1',
      priority: 0,
      status: 'needsAction',
      title: 'Dentist: confirm the appointment',
    } as unknown as TaskRecord,
    taskDrag: {} as never,
    top: 0,
    width: '50%',
  });

const toggle = (rendered: unknown): Rendered =>
  elementsOf(rendered, 'Pressable').find(
    (pressable) => pressable.props['testID'] === 'timed-task-toggle-t1',
  )!;
const title = (rendered: unknown): Rendered => elementsOf(rendered, 'Text')[0]!;

describe('TimedTaskBlock', () => {
  it('writes the title on two lines, the first after the box', () => {
    const text = title(block());
    expect(text.props['numberOfLines']).toBe(2);
    const [spacer, words] = text.props.children as [Rendered, string];
    expect(spacer.type).toBe('View');
    expect(flat(spacer.props['style'])['width']).toBe(20);
    // A word joiner first: the first word stays on the box's line.
    expect(words).toBe('\u2060Dentist: confirm the appointment');
  });

  it('writes the one line a block lying over it leaves clear', () => {
    expect(title(block(28)).props['numberOfLines']).toBe(1);
  });

  it("keeps the box's tap off the title's second line", () => {
    const pressable = toggle(block());
    const { top } = flat(pressable.props['style']) as { top: number };
    const slop = pressable.props['hitSlop'] as { bottom: number; left: number; top: number };
    // The box is 16 pt; the second line starts a 17-pt line under the
    // block's 2 pt of padding, and a tap there opens the reminder.
    expect(top + 16 + slop.bottom).toBeLessThanOrEqual(2 + 17);
    // It still reaches up and out to the block's corner.
    expect(slop.top).toBeGreaterThan(0);
    expect(slop.left).toBeGreaterThan(0);
  });
});

describe('taskTitleLines', () => {
  it('fills the room no later block covers, inside the padding', () => {
    expect(taskTitleLines(40, false, 1)).toBe(2);
    expect(taskTitleLines(27, false, 1)).toBe(1);
    expect(taskTitleLines(40, true, 1)).toBe(2);
    expect(taskTitleLines(43, true, 1)).toBe(3);
  });

  it('takes the text size setting into account, and always keeps one line', () => {
    expect(taskTitleLines(40, false, 1.35)).toBe(1);
    expect(taskTitleLines(10, false, 1.35)).toBe(1);
  });
});
