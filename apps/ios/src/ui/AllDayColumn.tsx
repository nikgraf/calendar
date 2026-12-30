import {
  type BirthdayOccurrence,
  birthdayChipLabel,
  calendarTaskKey,
  eventIdentity,
  type EventRecord,
  overdueLabel,
  type TaskBacklogEntry,
  taskChipLabel,
  type TaskFold,
  taskFoldDescription,
  taskFoldKey,
  taskFoldLabel,
  type TaskRecord,
  taskRepeats,
} from '@calendar/core';
import { SymbolView } from 'expo-symbols';
import type { ReactElement } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import { TaskCheck } from './TaskCheck.tsx';
import {
  blockTitle,
  BOX_FONT_SCALE,
  type ThemeColors,
  useEventColors,
  useStyles,
  useTheme,
} from './theme.ts';
import { LaneHold } from './LaneDraft.tsx';
import { ALL_DAY_ROW_HEIGHT } from './timelineLayout.ts';
import type { LaneDraft } from './useLaneDraft.ts';
import { type TaskDrag, useTaskDragGesture } from './useTaskDrag.ts';

/**
 * One day's all-day chips (date-only tasks, today's folded backlog among
 * them, then birthdays and events), one chip per row. Past `maxChips` the column shows the first rows and a
 * "+N more" chip that expands the lane. A task chip's body long-presses
 * into a drag (another day, or a time in the grid); the chip dims while
 * its ghost travels. A hold on any other kind of chip draws a new all-day
 * event, as one on the empty lane does (`LaneHold`): on one day with a chip
 * in every row there is no empty space to hold on.
 */
export function AllDayColumn({
  birthdays,
  colorOf,
  compact,
  draggingKey,
  entries,
  events,
  isTaskReadOnly,
  laneDraft,
  listColorOf,
  maxChips,
  onBirthdayPress,
  onEventPress,
  onFoldPress,
  onShowMore,
  onTaskPress,
  onToggleTask,
  overdueKeys,
  taskDrag,
  today,
  width,
}: {
  /** Birthdays falling on this day. */
  birthdays: ReadonlyArray<BirthdayOccurrence>;
  colorOf: (event: EventRecord) => string;
  compact: boolean;
  /** The task being dragged, if any: its source chip dims. */
  draggingKey: string | null;
  /** Date-only tasks on this day, as the lane draws them: today's backlog folds (`foldTaskBacklog`). */
  entries: ReadonlyArray<TaskBacklogEntry>;
  /** All-day events on this day. */
  events: ReadonlyArray<EventRecord>;
  isTaskReadOnly: (task: TaskRecord) => boolean;
  laneDraft: LaneDraft;
  listColorOf: (task: TaskRecord) => string | undefined;
  maxChips: number;
  onBirthdayPress: (birthday: BirthdayOccurrence) => void;
  /** A draft chip tapped: the editor focuses that draft. */
  onEventPress: (event: EventRecord) => void;
  /** A fold chip tapped: its list, with the tasks it holds. */
  onFoldPress: (fold: TaskFold, tasks: ReadonlyArray<TaskRecord>) => void;
  onShowMore: () => void;
  onTaskPress: (task: TaskRecord) => void;
  onToggleTask: (task: TaskRecord) => void;
  /** Task keys drawn here because their due day has passed (today's column only). */
  overdueKeys: ReadonlySet<string>;
  taskDrag: TaskDrag;
  today: string;
  width: number;
}) {
  const styles = useStyles(makeStyles);
  const total = entries.length + birthdays.length + events.length;
  // A column that fits shows everything; one that overflows gives its
  // last row to the "+N more" chip.
  const limit = total > maxChips ? maxChips - 1 : total;
  const visibleTasks = entries.slice(0, limit);
  const visibleBirthdays = birthdays.slice(0, Math.max(limit - visibleTasks.length, 0));
  const visibleEvents = events.slice(
    0,
    Math.max(limit - visibleTasks.length - visibleBirthdays.length, 0),
  );
  const hidden = total - visibleTasks.length - visibleBirthdays.length - visibleEvents.length;
  return (
    // Only the chips take touches: what is empty is the lane's own to hold on.
    <View pointerEvents="box-none" style={[styles.allDayColumn, { width }]}>
      {visibleTasks.map((entry) => {
        if (entry.kind === 'fold') {
          return (
            <FoldChip
              compact={compact}
              entry={entry}
              key={taskFoldKey(entry.fold)}
              laneDraft={laneDraft}
              onPress={onFoldPress}
            />
          );
        }
        const { task } = entry;
        const key = calendarTaskKey(task);
        const done = task.status === 'completed';
        const overdue = overdueKeys.has(key);
        const repeats = taskRepeats(task);
        const facts = [
          ...(overdue ? [overdueLabel(task, today)] : []),
          ...(repeats ? ['repeats'] : []),
        ];
        const listColor = listColorOf(task);
        return (
          <View
            // Dimming a view makes it a stacking context, and Fabric then moves
            // its children to a new parent: the title's drag would be cancelled
            // the moment it starts.
            collapsable={false}
            key={calendarTaskKey(task)}
            pointerEvents="box-none"
            style={[
              styles.allDayChip,
              styles.taskChip,
              styles.taskChipWithCheck,
              draggingKey === key && styles.taskChipDragging,
            ]}
            testID={`task-chip-${task.id}`}
          >
            {/* Side-by-side Pressables — no nested-press arbitration. The
                labels double as stable e2e handles: a created task's id
                swaps from local- to the server id as soon as its op
                pushes, so id-based selectors go stale mid-flow — the
                title does not. The verb says what a tap does, so the
                check's state is readable (VoiceOver, flows). */}
            <Pressable
              accessibilityLabel={done ? `Reopen ${task.title}` : `Complete ${task.title}`}
              accessibilityRole="button"
              hitSlop={8}
              onPress={() => onToggleTask(task)}
              testID={`task-chip-toggle-${task.id}`}
            >
              {/* Reminders lists have colors; the box takes it, which tells them apart from Google tasks. */}
              {({ pressed }) => (
                <TaskCheck
                  checked={done}
                  listColor={listColor}
                  overdue={overdue}
                  pressed={pressed}
                  size="chip"
                />
              )}
            </Pressable>
            <LaneTaskDrag readOnly={isTaskReadOnly(task)} task={task} taskDrag={taskDrag}>
              <Pressable
                accessibilityLabel={
                  facts.length > 0 ? `${task.title}, ${facts.join(', ')}` : undefined
                }
                hitSlop={4}
                onPress={() => onTaskPress(task)}
                style={styles.taskBody}
                testID={`task-chip-body-${task.id}`}
              >
                <Text
                  maxFontSizeMultiplier={BOX_FONT_SCALE}
                  numberOfLines={1}
                  style={[
                    styles.allDayText,
                    compact && styles.allDayTextCompact,
                    styles.taskText,
                    overdue && styles.taskTextOverdue,
                    done && styles.taskTextDone,
                  ]}
                >
                  {taskChipLabel(task, { overdue, repeats })}
                </Text>
              </Pressable>
            </LaneTaskDrag>
          </View>
        );
      })}
      {visibleBirthdays.map((birthday) => {
        const label = birthdayChipLabel(birthday);
        // Birthdays carry no calendar color: the neutral task treatment
        // with a fixed accent says "not an event".
        return (
          <LaneHold draft={laneDraft} key={`birthday:${birthday.record.id}`}>
            <Pressable
              accessibilityLabel={label}
              accessibilityRole="button"
              hitSlop={4}
              onPress={() => onBirthdayPress(birthday)}
              style={[styles.allDayChip, styles.taskChip, styles.birthdayChip]}
              testID="birthday-chip"
            >
              <Text
                maxFontSizeMultiplier={BOX_FONT_SCALE}
                numberOfLines={1}
                style={[styles.allDayText, compact && styles.allDayTextCompact, styles.taskText]}
              >
                {label}
              </Text>
            </Pressable>
          </LaneHold>
        );
      })}
      {visibleEvents.map((event) => (
        <AllDayEventChip
          color={colorOf(event)}
          compact={compact}
          event={event}
          key={eventIdentity(event)}
          laneDraft={laneDraft}
          onPress={onEventPress}
        />
      ))}
      {hidden > 0 ? (
        <LaneHold draft={laneDraft}>
          <Pressable
            accessibilityLabel={`${String(hidden)} more all-day items, show all`}
            accessibilityRole="button"
            hitSlop={4}
            onPress={onShowMore}
            style={[styles.allDayChip, styles.moreChip]}
            testID="all-day-more"
          >
            <Text
              maxFontSizeMultiplier={BOX_FONT_SCALE}
              numberOfLines={1}
              style={[styles.allDayText, styles.moreText]}
            >
              +{hidden} more
            </Text>
          </Pressable>
        </LaneHold>
      ) : null}
    </View>
  );
}

/**
 * Today's overdue or undated backlog folded into one chip: the count
 * leads, so a week-narrow column still shows it; a tap opens the list.
 */
function FoldChip({
  compact,
  entry,
  laneDraft,
  onPress,
}: {
  compact: boolean;
  entry: Extract<TaskBacklogEntry, { kind: 'fold' }>;
  laneDraft: LaneDraft;
  onPress: (fold: TaskFold, tasks: ReadonlyArray<TaskRecord>) => void;
}) {
  const styles = useStyles(makeStyles);
  const { colors } = useTheme();
  const count = entry.tasks.length;
  const overdue = entry.fold === 'overdue';
  return (
    <LaneHold draft={laneDraft}>
      <Pressable
        accessibilityLabel={`${taskFoldDescription(entry.fold, count)}, show the list`}
        accessibilityRole="button"
        hitSlop={4}
        onPress={() => onPress(entry.fold, entry.tasks)}
        style={[styles.allDayChip, styles.taskChip]}
        testID={`all-day-fold-${entry.fold}`}
      >
        {/* The overdue label carries its own warning marker. */}
        {overdue ? null : (
          <SymbolView name="list.bullet" size={11} tintColor={colors.text} weight="semibold" />
        )}
        <Text
          maxFontSizeMultiplier={BOX_FONT_SCALE}
          numberOfLines={1}
          // Shrinks beside the icon, so a week-narrow chip cuts the label
          // inside itself instead of running into the next column.
          style={[
            styles.allDayText,
            compact && styles.allDayTextCompact,
            styles.taskText,
            styles.taskBody,
            overdue && styles.taskTextOverdue,
          ]}
        >
          {taskFoldLabel(entry.fold, count)}
        </Text>
      </Pressable>
    </LaneHold>
  );
}

/** A lane chip's body under the task drag: a component per chip, since its pan is a hook. */
function LaneTaskDrag({
  children,
  readOnly,
  task,
  taskDrag,
}: {
  children: ReactElement;
  readOnly: boolean;
  task: TaskRecord;
  taskDrag: TaskDrag;
}) {
  const gesture = useTaskDragGesture(taskDrag, task, 'lane', readOnly);
  return <GestureDetector gesture={gesture}>{children}</GestureDetector>;
}

/** An all-day event in its calendar's tint: a Pressable like the task chip body, so it opens on the phone the way it does on desktop. */
function AllDayEventChip({
  color,
  compact,
  event,
  laneDraft,
  onPress,
}: {
  color: string;
  compact: boolean;
  event: EventRecord;
  laneDraft: LaneDraft;
  onPress: (event: EventRecord) => void;
}) {
  const styles = useStyles(makeStyles);
  const tint = useEventColors(event, color);
  return (
    <LaneHold draft={laneDraft}>
      <Pressable
        accessibilityLabel={event.title}
        accessibilityRole="button"
        hitSlop={4}
        onPress={() => onPress(event)}
        style={[styles.allDayChip, { backgroundColor: tint.fill }]}
        testID="all-day-event-chip"
      >
        <Text
          maxFontSizeMultiplier={BOX_FONT_SCALE}
          numberOfLines={1}
          style={[
            styles.allDayText,
            compact && styles.allDayTextCompact,
            { color: tint.text },
            tint.struck,
          ]}
        >
          {blockTitle(event.title, tint.awaiting)}
        </Text>
      </Pressable>
    </LaneHold>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    allDayChip: {
      borderRadius: 5,
      height: ALL_DAY_ROW_HEIGHT - 4,
      justifyContent: 'center',
      paddingHorizontal: 6,
    },
    allDayColumn: {
      gap: 4,
      paddingHorizontal: 2,
      paddingVertical: 2,
    },
    allDayText: {
      fontSize: 13,
      fontWeight: '500',
    },
    allDayTextCompact: {
      fontSize: 11,
    },
    birthdayChip: {
      backgroundColor: colors['event-blush'],
    },
    moreChip: {
      backgroundColor: colors.fill,
    },
    moreText: {
      color: colors['text-secondary'],
      fontSize: 11,
    },
    taskBody: {
      flexShrink: 1,
    },
    // A row: the box leads at the chip's start, like an event's title,
    // rather than centering with the text (the base chip centers a column).
    taskChip: {
      alignItems: 'center',
      backgroundColor: colors.fill,
      flexDirection: 'row',
      gap: 4,
      justifyContent: 'flex-start',
    },
    taskChipDragging: {
      opacity: 0.3,
    },
    // The box sits close to the edge; a birthday's text keeps the base inset.
    taskChipWithCheck: {
      paddingLeft: 3,
    },
    taskText: {
      color: colors.text,
    },
    taskTextDone: {
      color: colors['text-secondary'],
      textDecorationLine: 'line-through',
    },
    taskTextOverdue: {
      color: colors.danger,
    },
  });
