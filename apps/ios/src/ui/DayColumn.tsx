import {
  calendarTaskKey,
  eventIdentity,
  type EventRecord,
  formatPlainTime,
  isDeclinedBySelf,
  layoutDayColumn,
  minuteOfDay,
  moveEventTimes,
  type PositionedBox,
  resizeEventEnd,
  slotFromHold,
  type SlotRange,
  slotTimes,
  type TaskRecord,
  Temporal,
  type TimedBox,
  timedEventBox,
  timedTaskSlot,
  type UtcRange,
} from '@calendar/core';
import { useState } from 'react';
import { StyleSheet, Text, View, type DimensionValue } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { DraggableEventBlock, type HeadPlace } from './DraggableEventBlock.tsx';
import { NowIndicator } from './NowIndicator.tsx';
import { TimedTaskBlock } from './TimedTaskBlock.tsx';
import { BOX_FONT_SCALE, type ThemeColors, useStyles, useTheme } from './theme.ts';
import { blockHeights, HEAD_MINUTES, HOLD_TO_CREATE_MS, HOUR_HEIGHT } from './timelineLayout.ts';
import type { DayColumns } from './useDayColumns.ts';
import type { EdgeScroll } from './useEdgeScroll.ts';
import type { TaskDrag } from './useTaskDrag.ts';

/** What a rail leaves free to its right, so two side by side stay two. */
const RAIL_GAP = 2;

/** A rail's head in the column's points; none for a block or a stripe. */
const headPlace = (box: PositionedBox, width: number, ground: string): HeadPlace | null => {
  if (box.head === undefined) {
    return null;
  }
  return {
    clearHeight: box.head.clearHeight * 24 * HOUR_HEIGHT,
    earlierEnds: box.head.earlierEnds.map((end) => end * 24 * HOUR_HEIGHT),
    ground,
    height: box.head.height * 24 * HOUR_HEIGHT,
    joined: box.head.joined,
    layer: box.head.layer,
    left: box.head.left * width,
    most: (1 - box.left) * width - 3,
    rank: box.head.rank,
    width: box.head.width * width - 3,
  };
};

/**
 * Writes a shared value from a gesture callback; a helper keeps the write
 * off a hook-owned local, which the React Compiler treats as immutable.
 */
const setShared = (shared: SharedValue<number>, value: number) => {
  'worklet';
  shared.value = value;
};

/** One day's timed events, sized against that day's own range. */
export function DayColumn({
  colorOf,
  columnIndex,
  columns,
  compact,
  date,
  divided,
  draggingKey,
  edgeScroll,
  events,
  isEventReadOnly,
  isTaskReadOnly,
  isToday,
  listColorOf,
  onCommit,
  onCreateSlot,
  onEventPress,
  onTaskPress,
  onToggleTask,
  range,
  secondaryZones,
  shaded,
  taskDrag,
  timedTasks,
  timeZone,
  width,
}: {
  colorOf: (event: EventRecord) => string;
  /** This column's place in the strip. */
  columnIndex: number;
  /** The strip's columns, for an event dragged to another day. */
  columns: DayColumns;
  /** Week-narrow column: smaller block text, no slot time label. */
  compact: boolean;
  date: Temporal.PlainDate;
  /** One of several columns: draws the left divider. */
  divided: boolean;
  /** The task being dragged, if any: its source block dims. */
  draggingKey: string | null;
  /** Scrolls the grid while an event's drag is held near its top or bottom edge. */
  edgeScroll: EdgeScroll;
  /** Timed events touching this day. */
  events: ReadonlyArray<EventRecord>;
  isEventReadOnly: (event: EventRecord) => boolean;
  isTaskReadOnly: (task: TaskRecord) => boolean;
  isToday: boolean;
  listColorOf: (task: TaskRecord) => string | undefined;
  onCommit: (event: EventRecord, changes: { endUtc?: number; startUtc?: number }) => Promise<void>;
  /** A slot drawn by holding on empty space (and dragging to stretch it). */
  onCreateSlot: (
    date: Temporal.PlainDate,
    times: { readonly endTime: string; readonly startTime: string },
  ) => void;
  /** A draft block tapped: the editor focuses it (a free slot: moves the draft there). */
  onEventPress: (event: EventRecord) => void;
  onTaskPress: (task: TaskRecord) => void;
  onToggleTask: (task: TaskRecord) => void;
  /** The day's start and end. */
  range: UtcRange;
  /** The non-primary zones; a tall block adds their start–end as a third line. */
  secondaryZones: ReadonlyArray<string>;
  /** A weekend column: drawn on the weekend's ground, not the canvas. */
  shaded: boolean;
  taskDrag: TaskDrag;
  timedTasks: ReadonlyArray<TaskRecord>;
  timeZone: string;
  width: number;
}) {
  const styles = useStyles(makeStyles);
  const { colors } = useTheme();
  // The column's own color: the line around a block that lies over others.
  const ground = shaded ? colors.weekend : colors.canvas;
  const boxes = layoutDayColumn(
    events
      .map((event): TimedBox => ({
        ...timedEventBox(event, eventIdentity(event), range, timeZone),
        yields: isDeclinedBySelf(event, undefined),
      }))
      .concat(
        timedTasks.flatMap((task) => {
          const slot = timedTaskSlot(task);
          return slot === undefined ? [] : [{ ...slot, id: calendarTaskKey(task) }];
        }),
      ),
    width,
    HEAD_MINUTES,
  );
  const byId = new Map(events.map((event) => [eventIdentity(event), event]));
  const tasksById = new Map(timedTasks.map((task) => [calendarTaskKey(task), task]));

  // The slot being drawn. React state only changes when the snapped slot
  // does, so a stretch re-renders this column at most once per quarter hour.
  const [selection, setSelection] = useState<SlotRange | null>(null);
  const anchor = useSharedValue(0);
  const shownStart = useSharedValue(-1);
  const shownEnd = useSharedValue(-1);

  const clearSelection = () => setSelection(null);
  const createSlot = (startMinute: number, endMinute: number) => {
    setSelection(null);
    onCreateSlot(date, slotTimes({ endMinute, startMinute }));
  };

  // Hold on empty space, then drag to stretch. A finger that moves before
  // the hold completes fails this gesture, so the timeline scrolls and the
  // day swipe pages exactly as before — the arrangement the event blocks'
  // own long-press drag relies on. Blocks are drawn above this layer, so a
  // touch on an event never reaches it.
  const createPan = usePanGesture({
    activateAfterLongPress: HOLD_TO_CREATE_MS,
    onActivate: (start) => {
      const slot = slotFromHold(anchor.value, minuteOfDay(start.y, HOUR_HEIGHT));
      setShared(shownStart, slot.startMinute);
      setShared(shownEnd, slot.endMinute);
      scheduleOnRN(setSelection, slot);
    },
    // The anchor is where the finger touched down, not where it rests once
    // the hold completes: the recognizer tolerates a few points of drift
    // during the hold, which is a couple of minutes on this grid.
    onBegin: (begin) => {
      setShared(anchor, minuteOfDay(begin.y, HOUR_HEIGHT));
    },
    // Create exactly the slot on screen, not one recomputed from where the
    // finger lifts: lifting drifts too.
    onDeactivate: (end) => {
      if (!end.canceled && shownStart.value >= 0) {
        scheduleOnRN(createSlot, shownStart.value, shownEnd.value);
      }
    },
    onFinalize: () => {
      setShared(shownStart, -1);
      setShared(shownEnd, -1);
      scheduleOnRN(clearSelection);
    },
    onUpdate: (update) => {
      const slot = slotFromHold(anchor.value, minuteOfDay(update.y, HOUR_HEIGHT));
      if (slot.startMinute !== shownStart.value || slot.endMinute !== shownEnd.value) {
        setShared(shownStart, slot.startMinute);
        setShared(shownEnd, slot.endMinute);
        scheduleOnRN(setSelection, slot);
      }
    },
  });
  // The column a block is dragged out of is drawn over its neighbours.
  const iso = date.toString();
  const { raised } = columns;
  const raisedStyle = useAnimatedStyle(() => ({
    zIndex: raised.value.startsWith(`${iso}/`) ? 1 : 0,
  }));

  return (
    <Animated.View
      style={[styles.dayColumn, divided && styles.dayColumnDivided, { width }, raisedStyle]}
    >
      <GestureDetector gesture={createPan}>
        <View style={StyleSheet.absoluteFill} />
      </GestureDetector>

      {boxes.map((box) => {
        const task = tasksById.get(box.id);
        if (task?.dueTime !== undefined) {
          return (
            <TimedTaskBlock
              clearHeight={blockHeights(box).clearHeight}
              compact={compact}
              dimmed={draggingKey === box.id}
              dueTime={task.dueTime}
              height={blockHeights(box).height}
              key={box.id}
              layer={box.layer}
              layerGap={box.layer > 0 ? ground : null}
              left={`${box.left * 100}%` as DimensionValue}
              listColor={listColorOf(task)}
              onPress={() => onTaskPress(task)}
              onToggle={() => onToggleTask(task)}
              readOnly={isTaskReadOnly(task)}
              task={task}
              taskDrag={taskDrag}
              top={box.top * 24 * HOUR_HEIGHT}
              width={`${box.width * 100}%` as DimensionValue}
            />
          );
        }
        const event = byId.get(box.id);
        if (event === undefined) {
          return null;
        }
        // A rail keeps a gap to its neighbour: its place is in points.
        const rail = box.kind !== 'block';
        const heights = blockHeights(box);
        return (
          <DraggableEventBlock
            clearHeight={heights.clearHeight}
            color={colorOf(event)}
            columnDate={iso}
            columnIndex={columnIndex}
            columns={columns}
            // A slim column writes like a week's: small, and the title alone.
            compact={compact || box.slim === true}
            edgeScroll={edgeScroll}
            endsHere={event.endUtc <= range.endUtc}
            event={event}
            head={headPlace(box, width, ground)}
            height={heights.height}
            key={box.id}
            kind={box.kind}
            layer={box.layer}
            layerGap={box.layer > 0 ? ground : null}
            left={rail ? box.left * width : (`${box.left * 100}%` as DimensionValue)}
            onCommitMove={(deltaMinutes, deltaDays) =>
              onCommit(event, moveEventTimes(event, timeZone, deltaMinutes, deltaDays))
            }
            onCommitResize={(deltaMinutes) =>
              onCommit(event, resizeEventEnd(event, timeZone, deltaMinutes))
            }
            onPress={() => onEventPress(event)}
            readOnly={isEventReadOnly(event)}
            secondaryZones={secondaryZones}
            timeZone={timeZone}
            top={box.top * 24 * HOUR_HEIGHT}
            // A point at least: many slivers can share a narrow column's room.
            width={
              rail
                ? Math.max(box.width * width - RAIL_GAP, 1)
                : (`${box.width * 100}%` as DimensionValue)
            }
          />
        );
      })}

      {isToday ? <NowIndicator date={date} timeZone={timeZone} /> : null}

      {selection ? (
        <View
          pointerEvents="none"
          style={[
            styles.slot,
            {
              height: ((selection.endMinute - selection.startMinute) / 60) * HOUR_HEIGHT,
              top: (selection.startMinute / 60) * HOUR_HEIGHT,
            },
          ]}
          testID="slot-selection"
        >
          {compact ? null : (
            <Text maxFontSizeMultiplier={BOX_FONT_SCALE} numberOfLines={1} style={styles.slotLabel}>
              {formatPlainTime(slotTimes(selection).startTime)} –{' '}
              {formatPlainTime(slotTimes(selection).endTime)}
            </Text>
          )}
        </View>
      ) : null}
    </Animated.View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    dayColumn: {
      height: 24 * HOUR_HEIGHT,
    },
    dayColumnDivided: {
      borderLeftColor: colors.border,
      borderLeftWidth: StyleSheet.hairlineWidth,
    },
    slot: {
      backgroundColor: colors.selection,
      borderColor: colors.primary,
      borderRadius: 6,
      borderWidth: 1,
      left: 2,
      paddingHorizontal: 4,
      position: 'absolute',
      right: 2,
      zIndex: 20,
    },
    slotLabel: {
      color: colors['primary-hover'],
      fontSize: 11,
      fontWeight: '600',
    },
  });
