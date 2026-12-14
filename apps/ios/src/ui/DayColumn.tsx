import {
  calendarTaskKey,
  eventIdentity,
  type EventRecord,
  layoutDayColumn,
  moveEventTimes,
  type PositionedBox,
  resizeEventEnd,
  type TaskRecord,
  Temporal,
  timedEventBox,
  timedTaskSlot,
} from '@calendar/core';
import { StyleSheet, View, type DimensionValue } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { DraggableEventBlock, type HeadPlace } from './DraggableEventBlock.tsx';
import { NowIndicator } from './NowIndicator.tsx';
import { TimedTaskBlock } from './TimedTaskBlock.tsx';
import { type ThemeColors, useStyles, useTheme } from './theme.ts';
import { blockHeights, HEAD_MINUTES, HOUR_HEIGHT } from './timelineLayout.ts';
import type { DayColumns } from './useDayColumns.ts';
import type { EdgeScroll } from './useEdgeScroll.ts';
import { type SlotDraft, useSlotDraftGesture } from './useSlotDraft.ts';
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
  onEventPress,
  onTaskPress,
  onToggleTask,
  secondaryZones,
  shaded,
  slotDraft,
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
  /** A draft block tapped: the editor focuses it (a free slot: moves the draft there). */
  onEventPress: (event: EventRecord) => void;
  onTaskPress: (task: TaskRecord) => void;
  onToggleTask: (task: TaskRecord) => void;
  /** The non-primary zones; a tall block adds their start–end as a third line. */
  secondaryZones: ReadonlyArray<string>;
  /** A weekend column: drawn on the weekend's ground, not the canvas. */
  shaded: boolean;
  /** The new event a hold on empty space places. */
  slotDraft: SlotDraft;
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
      .map((event) => timedEventBox(event, eventIdentity(event), date, timeZone))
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

  const createPan = useSlotDraftGesture(slotDraft);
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
            compact={compact}
            edgeScroll={edgeScroll}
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
            width={rail ? box.width * width - RAIL_GAP : (`${box.width * 100}%` as DimensionValue)}
          />
        );
      })}

      {isToday ? <NowIndicator date={date} timeZone={timeZone} /> : null}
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
  });
