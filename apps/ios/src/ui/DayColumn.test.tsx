import { Attendee, dayRange, EventRecord, Temporal } from '@calendar/core';
import { describe, expect, it, vi } from 'vite-plus/test';

/** What a drawn event block is told. */
interface BlockProps {
  readonly endsHere: boolean;
  readonly kind: string;
  readonly width: number | string;
}

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  useState: <T,>(value: T) => [value, () => {}],
}));
vi.mock('react-native', () => ({
  StyleSheet: { absoluteFill: {}, create: <T,>(styles: T) => styles, hairlineWidth: 1 },
  Text: 'Text',
  View: 'View',
}));
vi.mock('react-native-gesture-handler', () => ({
  GestureDetector: 'GestureDetector',
  usePanGesture: () => ({}),
}));
vi.mock('react-native-reanimated', () => ({
  default: { View: 'Animated.View' },
  useAnimatedStyle: () => ({}),
  useSharedValue: <T,>(value: T) => ({ value }),
}));
vi.mock('react-native-worklets', () => ({ scheduleOnRN: () => {} }));
vi.mock('./DraggableEventBlock.tsx', () => ({ DraggableEventBlock: 'DraggableEventBlock' }));
vi.mock('./NowIndicator.tsx', () => ({ NowIndicator: 'NowIndicator' }));
vi.mock('./TimedTaskBlock.tsx', () => ({ TimedTaskBlock: 'TimedTaskBlock' }));
vi.mock('./theme.ts', () => ({
  BOX_FONT_SCALE: 1.35,
  useStyles: () => ({}),
  useTheme: () => ({ colors: { canvas: '#ffffff', weekend: '#f8f7f4' } }),
}));

const { DayColumn } = await import('./DayColumn.tsx');

const tuesday = Temporal.PlainDate.from('2026-12-15');
const at = (day: Temporal.PlainDate, hour: number) =>
  day.toZonedDateTime({ plainTime: new Temporal.PlainTime(hour), timeZone: 'UTC' })
    .epochMilliseconds;

/** The event blocks in `date`'s column, `width` points wide. */
const blocksOf = (
  date: Temporal.PlainDate,
  events: ReadonlyArray<EventRecord>,
  width: number,
): Array<BlockProps> => {
  const column = DayColumn({
    colorOf: () => '#3366ff',
    columnIndex: 0,
    columns: { raised: { value: '' } } as never,
    compact: false,
    date,
    divided: false,
    draggingKey: null,
    edgeScroll: {} as never,
    events,
    isEventReadOnly: () => false,
    isTaskReadOnly: () => false,
    isToday: false,
    listColorOf: () => undefined,
    onCommit: () => Promise.resolve(),
    onCreateSlot: () => {},
    onEventPress: () => {},
    onTaskPress: () => {},
    onToggleTask: () => {},
    range: dayRange(date, 'UTC'),
    secondaryZones: [],
    shaded: false,
    taskDrag: {} as never,
    timedTasks: [],
    timeZone: 'UTC',
    width,
  }) as unknown as { props: { children: Array<unknown> } };
  return (column.props.children.flat() as Array<{ props: BlockProps; type: string }>)
    .filter((child) => child?.type === 'DraggableEventBlock')
    .map((child) => child.props);
};

/** The one event block in `date`'s column. */
const blockOn = (date: Temporal.PlainDate, endUtc: number): BlockProps => {
  const event = EventRecord.make({
    accountId: 'acc',
    calendarId: 'cal',
    endUtc,
    etag: '"1"',
    id: 'night',
    isAllDay: false,
    startUtc: at(tuesday, 22),
    status: 'confirmed',
    syncedAt: 1,
    syncStatus: 'synced',
    title: 'Night train',
    updatedAt: 1,
  });
  return blocksOf(date, [event], 300)[0]!;
};

describe('declined events that all run beside one the user attends', () => {
  it('keeps each of them a point wide in a week column, however many share the room', () => {
    const hour = { endUtc: at(tuesday, 10), startUtc: at(tuesday, 9) };
    const record = (id: string, declined: boolean) =>
      EventRecord.make({
        accountId: 'acc',
        ...(declined
          ? {
              attendees: [
                Attendee.make({
                  email: 'me@example.com',
                  isSelf: true,
                  responseStatus: 'declined',
                }),
              ],
            }
          : {}),
        calendarId: 'cal',
        ...hour,
        etag: '"1"',
        id,
        isAllDay: false,
        status: 'confirmed',
        syncedAt: 1,
        syncStatus: 'synced',
        title: id,
        updatedAt: 1,
      });
    const events = [
      record('attended', false),
      ...Array.from({ length: 10 }, (_, index) => record(`declined-${index}`, true)),
    ];
    const blocks = blocksOf(tuesday, events, 48);
    expect(blocks).toHaveLength(11);
    for (const block of blocks.filter((other) => other.kind === 'sliver')) {
      expect(block.width).toBeGreaterThanOrEqual(1);
    }
    expect(blocks.filter((other) => other.kind === 'sliver')).toHaveLength(10);
  });
});

describe('an event over midnight', () => {
  it('ends in the column of its last day only', () => {
    const wednesday = tuesday.add({ days: 1 });
    expect(blockOn(tuesday, at(wednesday, 2)).endsHere).toBe(false);
    expect(blockOn(wednesday, at(wednesday, 2)).endsHere).toBe(true);
  });

  it('ends on the day before when it ends at midnight', () => {
    expect(blockOn(tuesday, at(tuesday.add({ days: 1 }), 0)).endsHere).toBe(true);
  });
});
