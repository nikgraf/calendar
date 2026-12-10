import {
  formatPlainTime,
  priorityMarker,
  REPEAT_MARKER,
  type TaskRecord,
  taskRepeats,
} from '@calendar/core';
import { Pressable, StyleSheet, Text, View, type DimensionValue } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import { TaskCheck } from './TaskCheck.tsx';
import { BOX_FONT_SCALE, type ThemeColors, useStyles } from './theme.ts';
import { type TaskDrag, useTaskDragGesture } from './useTaskDrag.ts';

/**
 * A compact Apple Reminder with no duration. Its body long-presses into the
 * timeline's task drag (`taskDrag`): a ghost follows the finger to another
 * slot, another day, or up into the all-day lane, and the block dims until
 * the drop lands.
 */
export function TimedTaskBlock({
  compact,
  dimmed,
  dueTime,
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
  compact: boolean;
  /** This block is the one being dragged. */
  dimmed: boolean;
  /** The task's time of day, the one its block is placed by. */
  dueTime: string;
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

  return (
    <View
      style={[
        styles.block,
        { left, top, width },
        layerGap !== null && { borderColor: layerGap, borderWidth: 1 },
        dimmed && styles.dimmed,
      ]}
      testID={`timed-task-${task.id}`}
    >
      <Pressable
        accessibilityLabel={
          done ? `Reopen reminder ${task.title}` : `Complete reminder ${task.title}`
        }
        accessibilityRole="button"
        hitSlop={8}
        onPress={onToggle}
        testID={`timed-task-toggle-${task.id}`}
      >
        {({ pressed }) => (
          <TaskCheck checked={done} listColor={listColor} pressed={pressed} size="chip" />
        )}
      </Pressable>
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
            numberOfLines={1}
            style={[styles.title, compact && styles.titleCompact, done && styles.titleDone]}
          >
            {label}
          </Text>
        </Pressable>
      </GestureDetector>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    block: {
      alignItems: 'center',
      backgroundColor: colors.fill,
      borderRadius: 5,
      flexDirection: 'row',
      gap: 4,
      height: 22,
      paddingLeft: 3,
      paddingRight: 4,
      position: 'absolute',
    },
    body: {
      flex: 1,
    },
    dimmed: {
      opacity: 0.3,
    },
    title: {
      color: colors.text,
      fontSize: 13,
      fontWeight: '500',
    },
    titleCompact: {
      fontSize: 11,
    },
    titleDone: {
      color: colors['text-secondary'],
      textDecorationLine: 'line-through',
    },
  });
