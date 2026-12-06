import {
  type EventSearchHit,
  markMatches,
  REPEAT_MARKER,
  searchEventWhen,
  searchTaskWhen,
  type TaskListInfo,
  type TaskRecord,
} from '@calendar/core';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { TaskCheck } from './TaskCheck.tsx';
import { type ThemeColors, useEventTint, useStyles } from './theme.ts';

/**
 * A search result's row, as Search lists it and an answer of Ask your
 * calendar stands on: an event's dot in its calendar's color, title, when
 * and place; a task's check, title, due day and list. The letters a word
 * met are bold.
 */

/** The text with the letters a search word met set in bold. */
export function Marked({ text, words }: { text: string; words: ReadonlyArray<string> }) {
  const styles = useStyles(makeRowStyles);
  return (
    <>
      {markMatches(text, words).map((piece, index) =>
        piece.marked ? (
          <Text key={index} style={styles.mark}>
            {piece.text}
          </Text>
        ) : (
          piece.text
        ),
      )}
    </>
  );
}

export function EventRow({
  color,
  hit,
  marks,
  onPress,
  timeZone,
  today,
}: {
  color: string;
  hit: EventSearchHit;
  marks: ReadonlyArray<string>;
  onPress: () => void;
  timeZone: string;
  today: string;
}) {
  const styles = useStyles(makeRowStyles);
  const tint = useEventTint(color);
  const { event } = hit;
  const when = searchEventWhen(event, timeZone, today);
  const label = [event.title, when, event.location, hit.repeating ? 'repeats' : undefined]
    .filter(Boolean)
    .join(', ');
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
      testID="search-event"
    >
      <View style={[styles.dot, { backgroundColor: tint.edge }]} />
      <View style={styles.rowBody}>
        <Text numberOfLines={1} style={styles.title}>
          <Marked text={event.title} words={marks} />
          {hit.repeating ? <Text style={styles.repeat}> {REPEAT_MARKER}</Text> : null}
        </Text>
        <Text numberOfLines={1} style={styles.meta}>
          {when}
        </Text>
        {event.location ? (
          <Text numberOfLines={1} style={styles.meta}>
            <Marked text={event.location} words={marks} />
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

export function TaskRow({
  list,
  marks,
  onPress,
  task,
  today,
}: {
  list: TaskListInfo | undefined;
  marks: ReadonlyArray<string>;
  onPress: () => void;
  task: TaskRecord;
  today: string;
}) {
  const styles = useStyles(makeRowStyles);
  const done = task.status === 'completed';
  const meta = [searchTaskWhen(task, today), list?.title].filter(Boolean).join(' · ');
  return (
    <Pressable
      accessibilityLabel={[task.title, done ? 'done' : undefined, meta].filter(Boolean).join(', ')}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
      testID="search-task"
    >
      <View style={styles.check}>
        <TaskCheck checked={done} listColor={list?.colorHex} size="agenda" />
      </View>
      <View style={styles.rowBody}>
        <Text numberOfLines={1} style={[styles.title, done && styles.done]}>
          <Marked text={task.title} words={marks} />
        </Text>
        <Text numberOfLines={1} style={styles.meta}>
          {meta}
        </Text>
      </View>
    </Pressable>
  );
}

/** A row's parts, for Search's suggestion rows too. */
export const makeRowStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    // Centered on the title's first line.
    check: {
      paddingTop: 1,
    },
    done: {
      color: colors['text-secondary'],
      textDecorationLine: 'line-through',
    },
    dot: {
      borderRadius: 5,
      height: 10,
      marginTop: 6,
      width: 10,
    },
    mark: {
      fontWeight: '700',
    },
    meta: {
      color: colors['text-secondary'],
      fontSize: 13,
    },
    repeat: {
      color: colors['text-secondary'],
    },
    row: {
      alignItems: 'flex-start',
      borderRadius: 10,
      flexDirection: 'row',
      gap: 10,
      paddingHorizontal: 4,
      paddingVertical: 8,
    },
    rowBody: {
      flex: 1,
      gap: 1,
    },
    rowPressed: {
      backgroundColor: colors.fill,
    },
    title: {
      color: colors.text,
      fontSize: 16,
      fontWeight: '500',
    },
  });
