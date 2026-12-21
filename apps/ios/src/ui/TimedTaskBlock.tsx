import {
  formatPlainTime,
  priorityMarker,
  REPEAT_MARKER,
  type TaskRecord,
  taskRepeats,
} from '@calendar/core';
import {
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type DimensionValue,
} from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import { TaskCheck } from './TaskCheck.tsx';
import { BOX_FONT_SCALE, type ThemeColors, useStyles } from './theme.ts';
import { layerZ } from './timelineLayout.ts';
import { type TaskDrag, useTaskDragGesture } from './useTaskDrag.ts';

/** The title's line heights, before the text size setting scales them. */
const TITLE_LINE = 17;
const TITLE_LINE_COMPACT = 13;
/**
 * How far past the box its tap reaches: up and out to the block's corner
 * and a little into the first line's gap, never down, where the title's
 * second line starts and a tap opens the reminder.
 */
const CHECK_SLOP = { bottom: 0, left: 8, right: 4, top: 8 };
/** U+2060: no line break on either side of it. */
const WORD_JOINER = '\u2060';
/** The box and the gap after it: what the title's first line leaves free at its start. */
const CHECK_ROOM = 20;

/**
 * How many lines of title fit in the `room` no later block covers, inside
 * the block's 2-pt padding. Always one: a block too short for it clips it.
 */
export const taskTitleLines = (room: number, compact: boolean, fontScale: number): number =>
  Math.max(1, Math.floor((room - 4) / ((compact ? TITLE_LINE_COMPACT : TITLE_LINE) * fontScale)));

/**
 * An Apple Reminder with no duration, as tall as the slot the layout gives
 * it: its box, and its title beside the box and on under it, so a narrow
 * block spends its second line's whole width on letters. Its body
 * long-presses into the timeline's task drag (`taskDrag`): a ghost follows
 * the finger to another slot, another day, or up into the all-day lane,
 * and the block dims until the drop lands.
 */
export function TimedTaskBlock({
  clearHeight,
  compact,
  dimmed,
  dueTime,
  height,
  layer,
  layerGap,
  left,
  listColor,
  onPress,
  onToggle,
  readOnly,
  task,
  taskDrag,
  top,
  width,
}: {
  /** How much of the block, from its top, no later block lies over. */
  clearHeight: number;
  compact: boolean;
  /** This block is the one being dragged. */
  dimmed: boolean;
  /** The task's time of day, the one its block is placed by. */
  dueTime: string;
  height: number;
  /** How many blocks deep it lies over earlier ones: its place in the column's stacking. */
  layer: number;
  /** The column's color when the block lies over earlier ones: a line of it sets the block apart. */
  layerGap: string | null;
  left: DimensionValue;
  listColor: string | undefined;
  onPress: () => void;
  onToggle: () => void;
  /** In a list we cannot write: opens on tap, offers no drag. */
  readOnly: boolean;
  task: TaskRecord;
  taskDrag: TaskDrag;
  top: number;
  width: DimensionValue;
}) {
  const styles = useStyles(makeStyles);
  const gesture = useTaskDragGesture(taskDrag, task, 'grid', readOnly);
  const done = task.status === 'completed';
  const marker = priorityMarker(task.priority);
  const repeats = taskRepeats(task);
  const label = `${marker ? `${marker} ` : ''}${task.title}${repeats ? ` ${REPEAT_MARKER}` : ''}`;
  const dueLabel = formatPlainTime(dueTime);
  const fontScale = Math.min(useWindowDimensions().fontScale, BOX_FONT_SCALE);
  // What the words have: the part nothing covers.
  const room = Math.min(height - 2, clearHeight - (clearHeight < height ? 1 : 0));

  return (
    <View
      style={[
        styles.block,
        { height: height - 2, left, top, width, zIndex: layerZ(layer) },
        layerGap !== null && { borderColor: layerGap, borderWidth: 1 },
        dimmed && styles.dimmed,
      ]}
      testID={`timed-task-${task.id}`}
    >
      <GestureDetector gesture={gesture}>
        <Pressable
          accessibilityLabel={`${task.title}, due ${dueLabel}${repeats ? ', repeats' : ''}`}
          accessibilityRole="button"
          hitSlop={4}
          onPress={onPress}
          style={styles.body}
          testID={`timed-task-body-${task.id}`}
        >
          <Text
            maxFontSizeMultiplier={BOX_FONT_SCALE}
            numberOfLines={taskTitleLines(room, compact, fontScale)}
            style={[styles.title, compact && styles.titleCompact, done && styles.titleDone]}
          >
            {/* Where the box is drawn: the first line starts after it,
                the next ones under it. The word joiner keeps the first
                word on the box's line: a word too long for what is left
                of it would otherwise move down whole, leave that line
                empty, and iOS draws an empty line no taller than the
                spacer, so the title landed on the box. */}
            <View style={styles.checkRoom} />
            {`${WORD_JOINER}${label}`}
          </Text>
        </Pressable>
      </GestureDetector>
      {/* After the body, so it is on top: the box takes its own tap. */}
      <Pressable
        accessibilityLabel={
          done ? `Reopen reminder ${task.title}` : `Complete reminder ${task.title}`
        }
        accessibilityRole="button"
        hitSlop={CHECK_SLOP}
        onPress={onToggle}
        style={styles.check}
        testID={`timed-task-toggle-${task.id}`}
      >
        {({ pressed }) => (
          <TaskCheck checked={done} listColor={listColor} pressed={pressed} size="chip" />
        )}
      </Pressable>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    block: {
      backgroundColor: colors.fill,
      borderRadius: 5,
      overflow: 'hidden',
      position: 'absolute',
    },
    body: {
      flex: 1,
      paddingLeft: 3,
      paddingRight: 4,
      paddingVertical: 2,
    },
    check: {
      left: 3,
      position: 'absolute',
      top: 2,
    },
    checkRoom: {
      height: 1,
      width: CHECK_ROOM,
    },
    dimmed: {
      opacity: 0.3,
    },
    title: {
      color: colors.text,
      fontSize: 13,
      fontWeight: '500',
      lineHeight: TITLE_LINE,
    },
    titleCompact: {
      fontSize: 11,
      lineHeight: TITLE_LINE_COMPACT,
    },
    titleDone: {
      color: colors['text-secondary'],
      textDecorationLine: 'line-through',
    },
  });
