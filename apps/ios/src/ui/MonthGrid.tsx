import { type MonthJump, type MonthWeeks, useLatest, useShadedWeekdays } from '@calendar/app-state';
import {
  type BirthdayOccurrence,
  birthdayChipLabel,
  calendarTaskKey,
  eventIdentity,
  type EventRecord,
  groupByDate,
  groupEventsByDay,
  isShadedDay,
  MONTH_SCROLL_ROWS,
  monthAtScroll,
  monthCellLabel,
  monthScrollBase,
  monthScrollJump,
  monthScrollRow,
  monthScrollWeek,
  monthScrollWindow,
  type MonthWeekChip,
  monthWeekLayout,
  monthWeekSpans,
  partitionCalendarTasks,
  taskCalendarDate,
  taskChipLabel,
  type TaskRecord,
  taskRepeats,
  Temporal,
} from '@calendar/core';
import { memo, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Pressable,
  type StyleProp,
  StyleSheet,
  Text,
  type TextStyle,
  useWindowDimensions,
  View,
} from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import {
  blockTitle,
  BOX_FONT_SCALE,
  type ThemeColors,
  useEventColors,
  useStyles,
  useTheme,
} from './theme.ts';

/** A week's height: the day number and five lines of chips at the default text size. */
const ROW_HEIGHT = 120;
/** Where a week's first line of chips starts, under the day numbers. */
const CHIPS_TOP = 29;
/** A chip's height at the default text size; it grows with the text, up to `BOX_FONT_SCALE`. */
const CHIP_HEIGHT = 15;
const CHIP_GAP = 2;
/** Every row in the list, by index: what the list virtualizes over. */
const ROWS = Array.from({ length: MONTH_SCROLL_ROWS }, (_, index) => index);

// A week's chips: each day's events (all-day first), then birthdays, then
// tasks, as on the Mac. Events lead because they carry the calendar's
// color, so a day full of tasks pushes none of them into "+N". An item on
// several days of the week is one chip across them (core `monthWeek`).
// Chips are read-only summaries: a cell is too narrow for a target of its
// own per chip, so the cell opens the day, where the full chips with
// toggle and editor live.
type WeekItem =
  | { readonly birthday: BirthdayOccurrence; readonly kind: 'birthday' }
  | { readonly event: EventRecord; readonly kind: 'event' }
  | { readonly kind: 'task'; readonly task: TaskRecord };

const weekItemKey = (item: WeekItem): string =>
  item.kind === 'event'
    ? `event:${eventIdentity(item.event)}`
    : item.kind === 'birthday'
      ? `birthday:${item.birthday.record.id}:${item.birthday.date}`
      : calendarTaskKey(item.task);

/** A share of the week's width, for a chip's left edge and its width. */
const columns = (count: number): `${number}%` => `${(count * 100) / 7}%`;

/** What every row reads, grouped once for the days the navigation loads. */
interface MonthData {
  readonly birthdaysByDay: ReadonlyMap<string, ReadonlyArray<BirthdayOccurrence>>;
  /** A chip's height at the current text size. */
  readonly chipHeight: number;
  readonly colorOf: (event: EventRecord) => string;
  readonly eventsByDay: ReadonlyMap<string, ReadonlyArray<EventRecord>>;
  /** The lines of chips a week has room for. */
  readonly lanes: number;
  readonly listColorOf: (task: TaskRecord) => string | undefined;
  /** The month the title names: the days outside it are dimmed. */
  readonly month: Temporal.PlainYearMonth;
  readonly onSelectDay: (date: Temporal.PlainDate) => void;
  readonly overdueKeys: ReadonlySet<string>;
  readonly tasksByDay: ReadonlyMap<string, ReadonlyArray<TaskRecord>>;
  readonly today: string;
  readonly todayTasks: ReadonlyArray<TaskRecord>;
}

/**
 * The month as one list of weeks that scrolls up and down (core
 * `monthScroll`): it settles on a week, its title follows the month in
 * view through `onShowMonth`, and a jump scrolls it to the focused day's
 * month (core `monthScrollJump`). Only the rows near the screen are drawn.
 */
export function MonthGrid({
  birthdays,
  colorOf,
  events,
  focused,
  jump,
  listColorOf,
  onSelectDay,
  onShowMonth,
  onWeeks,
  overdue,
  tasks,
  timeZone,
  today: todayIso,
}: {
  birthdays: ReadonlyArray<BirthdayOccurrence>;
  colorOf: (event: EventRecord) => string;
  events: ReadonlyArray<EventRecord>;
  /** The titled day: its month is the one in view. */
  focused: Temporal.PlainDate;
  /** The last time the view was sent to `focused`: the list moves to it (core `monthScrollJump`). */
  jump: MonthJump;
  listColorOf: (task: TaskRecord) => string | undefined;
  onSelectDay: (date: Temporal.PlainDate) => void;
  /** Scrolling brought another month into view: it takes the title. */
  onShowMonth: (month: Temporal.PlainYearMonth) => void;
  /** The weeks on screen changed (the navigation places a new item against them). */
  onWeeks: (weeks: MonthWeeks) => void;
  /** Open tasks due before today; listed on today's cell, not on their past day. */
  overdue: ReadonlyArray<TaskRecord>;
  tasks: ReadonlyArray<TaskRecord>;
  timeZone: string;
  today: string;
}) {
  const styles = useStyles(makeStyles);
  const reduceMotion = useReducedMotion();
  // The chips' text stops growing at BOX_FONT_SCALE, and their boxes grow
  // with it: a larger text size shows fewer lines, never cut ones.
  const { fontScale } = useWindowDimensions();
  const chipHeight = Math.round(CHIP_HEIGHT * Math.min(fontScale, BOX_FONT_SCALE));
  const lanes = Math.max(
    0,
    Math.floor((ROW_HEIGHT - CHIPS_TOP - CHIP_GAP) / (chipHeight + CHIP_GAP)),
  );
  const month = Temporal.PlainYearMonth.from(focused);
  const monthKey = month.toString();

  // The list's first Monday and the row it opens on; a jump past its ends
  // builds a new list (its key is its base).
  const [list, setList] = useState(() => {
    const first = monthScrollBase(focused);
    return { base: first, row: monthScrollRow(first, month) };
  });
  const { base } = list;
  const [viewHeight, setViewHeight] = useState(0);
  const listRef = useRef<FlatList<number>>(null);
  // Where the list is, in rows from the top, and the month it has in view,
  // as it last reported or will once a jump lands: only a change of that
  // is reported, so a scroll that keeps it leaves a picked day's focus.
  const position = useRef(list.row);
  const inView = useRef(monthKey);
  // The offset the list is gliding to: what it passes is not reported.
  const glidingTo = useRef<number | null>(null);
  const onShowMonthLatest = useLatest(onShowMonth);
  const onWeeksLatest = useLatest(onWeeks);
  const weeksKey = useRef('');
  /** Tells the navigation the weeks on screen, when they changed. */
  const sayWeeks = (rows: number) => {
    const top = Math.round(rows);
    const count = Math.max(1, Math.floor(viewHeight / ROW_HEIGHT));
    const key = `${base.toString()}|${String(top)}|${String(count)}`;
    if (viewHeight > 0 && key !== weeksKey.current) {
      weeksKey.current = key;
      onWeeksLatest.current({
        first: monthScrollWeek(base, top),
        last: monthScrollWeek(base, top + count - 1).add({ days: 6 }),
      });
    }
  };
  // The screen passes a new handler each render; the rows keep one, so a
  // render of the screen does not redraw every week.
  const onSelectDayLatest = useLatest(onSelectDay);
  const [selectDay] = useState(() => (date: Temporal.PlainDate) => onSelectDayLatest.current(date));

  /** The title becomes the month the list shows at `rows` rows down. */
  const report = (rows: number) => {
    const seen = monthAtScroll(base, rows);
    if (seen.toString() !== inView.current) {
      inView.current = seen.toString();
      onShowMonthLatest.current(seen);
    }
  };

  const jumpTo = useEffectEvent(() => {
    const rowsInView = Math.max(1, Math.floor(viewHeight / ROW_HEIGHT));
    // Where the list will rest: a glide's end while one runs.
    const resting = glidingTo.current === null ? position.current : glidingTo.current / ROW_HEIGHT;
    const target = monthScrollJump(base, focused, jump.kind, resting, rowsInView);
    if (target.kind === 'stay') {
      // The day is on screen there: the list stays, and the day keeps the
      // focus, its month the title, until a scroll brings another month
      // into view (a picked Jan 1 in December's last row stays Jan 1).
      return;
    }
    inView.current = monthAtScroll(
      target.kind === 'rebuild' ? target.base : base,
      target.row,
    ).toString();
    if (target.kind === 'rebuild') {
      glidingTo.current = null;
      position.current = target.row;
      setList({ base: target.base, row: target.row });
      return;
    }
    const offset = target.row * ROW_HEIGHT;
    // Already there: no scroll would come to end the glide.
    if (Math.abs(offset - position.current * ROW_HEIGHT) < 1) {
      glidingTo.current = null;
      return;
    }
    glidingTo.current = offset;
    listRef.current?.scrollToOffset({
      animated: target.kind === 'glide' && !reduceMotion,
      offset,
    });
  });
  const handledJump = useRef(jump.count);
  useEffect(() => {
    if (jump.count !== handledJump.current) {
      handledJump.current = jump.count;
      jumpTo();
    }
  }, [jump.count]);

  const onScroll = ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
    const offset = nativeEvent.contentOffset.y;
    position.current = offset / ROW_HEIGHT;
    if (glidingTo.current !== null) {
      if (Math.abs(offset - glidingTo.current) >= 1) {
        return;
      }
      glidingTo.current = null;
    }
    report(position.current);
    sayWeeks(position.current);
  };
  // A list that opened, was rebuilt or changed height scrolls nothing.
  const sayWeeksNow = useEffectEvent(() => sayWeeks(position.current));
  useEffect(() => {
    sayWeeksNow();
  }, [list, viewHeight]);

  // One pass over each kind for the days the navigation loads, not one per
  // cell, nor one per row scrolled into view.
  const { days: windowDays, first: windowFirst } = monthScrollWindow(month);
  const windowKey = windowFirst.toString();
  const eventsByDay = useMemo(
    () =>
      groupEventsByDay(
        events,
        Array.from({ length: windowDays }, (_, index) =>
          Temporal.PlainDate.from(windowKey).add({ days: index }),
        ),
        timeZone,
      ),
    [events, timeZone, windowDays, windowKey],
  );
  const taskData = useMemo(() => {
    const calendarTasks = partitionCalendarTasks([...tasks, ...overdue], todayIso, timeZone);
    return {
      overdueKeys: new Set(calendarTasks.overdue.map(calendarTaskKey)),
      tasksByDay: groupByDate(calendarTasks.allDay.concat(calendarTasks.timed), (task) =>
        taskCalendarDate(task, todayIso, timeZone),
      ),
      // Overdue and undated tasks lead today's cell until they are done.
      todayTasks: calendarTasks.overdue.concat(calendarTasks.undated),
    };
  }, [overdue, tasks, timeZone, todayIso]);
  const birthdaysByDay = useMemo(
    () => groupByDate(birthdays, (birthday) => birthday.date),
    [birthdays],
  );
  const data: MonthData = useMemo(
    () => ({
      birthdaysByDay,
      chipHeight,
      colorOf,
      eventsByDay,
      lanes,
      listColorOf,
      month: Temporal.PlainYearMonth.from(monthKey),
      onSelectDay: selectDay,
      today: todayIso,
      ...taskData,
    }),
    [
      birthdaysByDay,
      chipHeight,
      colorOf,
      eventsByDay,
      lanes,
      listColorOf,
      monthKey,
      selectDay,
      taskData,
      todayIso,
    ],
  );

  return (
    <View style={styles.container}>
      <View style={styles.weekdayRow}>
        {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((label, index) => (
          <Text key={index} maxFontSizeMultiplier={BOX_FONT_SCALE} style={styles.weekdayLabel}>
            {label}
          </Text>
        ))}
      </View>
      <FlatList
        data={ROWS}
        decelerationRate="fast"
        extraData={data}
        getItemLayout={(_, index) => ({ index, length: ROW_HEIGHT, offset: ROW_HEIGHT * index })}
        initialNumToRender={8}
        initialScrollIndex={list.row}
        key={base.toString()}
        keyExtractor={String}
        maxToRenderPerBatch={8}
        onLayout={({ nativeEvent }) => setViewHeight(nativeEvent.layout.height)}
        onScroll={onScroll}
        onScrollBeginDrag={() => {
          // A finger takes a glide over: what it shows is reported again.
          glidingTo.current = null;
        }}
        ref={listRef}
        renderItem={({ item }) => (
          <WeekRow data={data} monday={monthScrollWeek(base, item).toString()} />
        )}
        scrollEventThrottle={16}
        // The status bar's tap would send it to the list's first row, ten
        // years back.
        scrollsToTop={false}
        showsVerticalScrollIndicator={false}
        snapToInterval={ROW_HEIGHT}
        testID="month-list"
        windowSize={5}
      />
    </View>
  );
}

const WeekRow = memo(function WeekRow({ data, monday }: { data: MonthData; monday: string }) {
  const styles = useStyles(makeStyles);
  const shaded = useShadedWeekdays();
  const first = Temporal.PlainDate.from(monday);

  const days = Array.from({ length: 7 }, (_, index) => {
    const date = first.add({ days: index });
    const iso = date.toString();
    const isToday = iso === data.today;
    return {
      birthdays: data.birthdaysByDay.get(iso) ?? [],
      date,
      events: data.eventsByDay.get(iso) ?? [],
      iso,
      isToday,
      tasks: (isToday ? data.todayTasks : []).concat(data.tasksByDay.get(iso) ?? []),
    };
  });
  const { chips, more } = monthWeekLayout(
    monthWeekSpans(
      days.map((day): ReadonlyArray<WeekItem> => [
        ...day.events.map((event): WeekItem => ({ event, kind: 'event' })),
        ...day.birthdays.map((birthday): WeekItem => ({ birthday, kind: 'birthday' })),
        ...day.tasks.map((task): WeekItem => ({ kind: 'task', task })),
      ]),
      weekItemKey,
    ),
    data.lanes,
  );
  /** Whether an event is also on a day of the week before or after: its chip's end stays square there. */
  const onDay = (date: Temporal.PlainDate, event: EventRecord): boolean => {
    const key = eventIdentity(event);
    return (data.eventsByDay.get(date.toString()) ?? []).some(
      (other) => eventIdentity(other) === key,
    );
  };
  const slot = data.chipHeight + CHIP_GAP;

  return (
    <View style={styles.weekRow}>
      {days.map(({ birthdays, date, events, iso, isToday, tasks }) => {
        const inMonth = date.month === data.month.month && date.year === data.month.year;
        const weekend = isShadedDay(shaded, date);
        return (
          <Pressable
            accessibilityLabel={monthCellLabel(date, {
              birthdays: birthdays.length,
              events: events.length,
              tasks: tasks.length,
            })}
            accessibilityRole="button"
            key={iso}
            onPress={() => data.onSelectDay(date)}
            style={[styles.dayCell, weekend && styles.weekend]}
            testID={weekend ? `month-weekend-${iso}` : undefined}
          >
            <View style={[styles.dayNumberWrap, isToday && styles.todayWrap]}>
              <Text
                maxFontSizeMultiplier={BOX_FONT_SCALE}
                style={[
                  styles.dayNumber,
                  !inMonth && styles.outsideMonth,
                  isToday && styles.todayText,
                ]}
              >
                {date.day}
              </Text>
            </View>
          </Pressable>
        );
      })}
      {/* Over the cells and out of the way of their taps; VoiceOver reads
          a cell's counts and opens the day, not a column's cut titles. */}
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        pointerEvents="none"
        style={StyleSheet.absoluteFill}
      >
        {chips.map((chip) => (
          <View
            key={`${weekItemKey(chip.item)}:${String(chip.first)}`}
            style={[
              styles.chipSlot,
              {
                height: data.chipHeight,
                left: columns(chip.first),
                top: CHIPS_TOP + chip.lane * slot,
                width: columns(chip.last - chip.first + 1),
              },
            ]}
          >
            <WeekChip
              chip={chip}
              data={data}
              // A span the week before or after carries on: that end is square.
              fromBefore={
                chip.item.kind === 'event' &&
                chip.first === 0 &&
                onDay(first.subtract({ days: 1 }), chip.item.event)
              }
              intoNext={
                chip.item.kind === 'event' &&
                chip.last === 6 &&
                onDay(first.add({ days: 7 }), chip.item.event)
              }
            />
          </View>
        ))}
        {more.map((count, column) =>
          count > 0 ? (
            <View
              key={`more:${String(column)}`}
              style={[
                styles.chipSlot,
                {
                  height: data.chipHeight,
                  left: columns(column),
                  top: CHIPS_TOP + (data.lanes - 1) * slot,
                  width: columns(1),
                },
              ]}
            >
              <View style={styles.chip}>
                <Text
                  ellipsizeMode="clip"
                  maxFontSizeMultiplier={BOX_FONT_SCALE}
                  numberOfLines={1}
                  style={[styles.chipText, styles.moreText]}
                >
                  +{count}
                </Text>
              </View>
            </View>
          ) : null,
        )}
      </View>
    </View>
  );
});

/** One chip of a week, by what it stands for. */
function WeekChip({
  chip,
  data,
  fromBefore,
  intoNext,
}: {
  chip: MonthWeekChip<WeekItem>;
  data: MonthData;
  fromBefore: boolean;
  intoNext: boolean;
}) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const { item } = chip;
  if (item.kind === 'event') {
    return (
      <EventChip
        color={data.colorOf(item.event)}
        event={item.event}
        // A span reads as one line only when it is filled; a timed event
        // on one day is a dot and its title, as on the Mac.
        filled={item.event.isAllDay || chip.last > chip.first}
        fromBefore={fromBefore}
        intoNext={intoNext}
      />
    );
  }
  if (item.kind === 'birthday') {
    // No calendar color: the lane's neutral text on its fixed accent.
    return (
      <View style={[styles.chip, styles.birthdayChip]}>
        <ChipText style={styles.filledText}>{birthdayChipLabel(item.birthday)}</ChipText>
      </View>
    );
  }
  const { task } = item;
  const done = task.status === 'completed';
  const overdue = data.overdueKeys.has(calendarTaskKey(task));
  return (
    <View style={styles.chip}>
      {/* An outlined ring, like the lane's task checkbox: a task is not a
          calendar color. It takes the Reminders list color where the lane
          draws that accent; Google lists stay neutral. Done tasks fade; an
          overdue task on today's cell rings red like its chip. */}
      <View
        style={[
          styles.taskRing,
          {
            borderColor: done
              ? colors['text-secondary']
              : overdue
                ? colors.danger
                : (data.listColorOf(task) ?? colors['text-secondary']),
          },
        ]}
      />
      <ChipText style={[overdue && styles.overdueText, done && styles.doneText]}>
        {taskChipLabel(task, { overdue, repeats: taskRepeats(task) })}
      </ChipText>
    </View>
  );
}

/** An event's chip in its calendar's tint: a component of its own, since the tint is a hook. */
function EventChip({
  color,
  event,
  filled,
  fromBefore,
  intoNext,
}: {
  color: string;
  event: EventRecord;
  filled: boolean;
  fromBefore: boolean;
  intoNext: boolean;
}) {
  const styles = useStyles(makeStyles);
  const tint = useEventColors(event, color);
  const title = blockTitle(event.title, tint.awaiting);
  if (!filled) {
    return (
      <View style={styles.chip}>
        <View style={[styles.eventDot, { backgroundColor: tint.edge }]} />
        <ChipText>{title}</ChipText>
      </View>
    );
  }
  return (
    <View
      style={[
        styles.chip,
        { backgroundColor: tint.fill },
        fromBefore && styles.chipFromBefore,
        intoNext && styles.chipIntoNext,
      ]}
    >
      <ChipText style={[styles.filledText, { color: tint.text }]}>{title}</ChipText>
    </View>
  );
}

/** A chip's one line, cut at the chip's edge: an ellipsis would cost a column two of its letters. */
function ChipText({
  children,
  style,
}: {
  children: string;
  style?: StyleProp<TextStyle> | undefined;
}) {
  const styles = useStyles(makeStyles);
  return (
    <Text
      ellipsizeMode="clip"
      maxFontSizeMultiplier={BOX_FONT_SCALE}
      numberOfLines={1}
      style={[styles.chipText, style]}
    >
      {children}
    </Text>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    birthdayChip: {
      backgroundColor: colors['event-blush'],
    },
    chip: {
      alignItems: 'center',
      borderRadius: 4,
      flex: 1,
      flexDirection: 'row',
      gap: 3,
      overflow: 'hidden',
      paddingHorizontal: 3,
    },
    chipFromBefore: {
      borderBottomLeftRadius: 0,
      borderTopLeftRadius: 0,
    },
    chipIntoNext: {
      borderBottomRightRadius: 0,
      borderTopRightRadius: 0,
    },
    // A chip's place in the week: the lane sets its top, the columns its
    // left edge and width, a point of air on either side.
    chipSlot: {
      paddingHorizontal: 1,
      position: 'absolute',
    },
    chipText: {
      color: colors.text,
      flexShrink: 1,
      fontSize: 10,
      fontWeight: '500',
    },
    container: {
      flex: 1,
      paddingHorizontal: 4,
    },
    dayCell: {
      alignItems: 'center',
      flex: 1,
      paddingTop: 3,
    },
    dayNumber: {
      color: colors.text,
      fontSize: 13,
      fontWeight: '500',
    },
    dayNumberWrap: {
      alignItems: 'center',
      borderRadius: 12,
      height: 24,
      justifyContent: 'center',
      width: 24,
    },
    doneText: {
      color: colors['text-secondary'],
      textDecorationLine: 'line-through',
    },
    eventDot: {
      borderRadius: 2.5,
      height: 5,
      width: 5,
    },
    filledText: {
      fontWeight: '600',
    },
    moreText: {
      color: colors['text-secondary'],
      fontWeight: '600',
    },
    outsideMonth: {
      color: colors['text-secondary'],
    },
    overdueText: {
      color: colors.danger,
    },
    taskRing: {
      borderRadius: 3.5,
      borderWidth: 1,
      height: 7,
      width: 7,
    },
    todayText: {
      color: colors['on-primary'],
    },
    todayWrap: {
      backgroundColor: colors.primary,
    },
    weekdayLabel: {
      color: colors['text-secondary'],
      flex: 1,
      fontSize: 11,
      fontWeight: '600',
      textAlign: 'center',
    },
    weekdayRow: {
      flexDirection: 'row',
      paddingVertical: 6,
    },
    weekend: {
      backgroundColor: colors.weekend,
    },
    // The hairline is the weeks' only rule: with five lines of titles a
    // week needs an edge the dots never did.
    weekRow: {
      borderTopColor: colors.border,
      borderTopWidth: StyleSheet.hairlineWidth,
      flexDirection: 'row',
      height: ROW_HEIGHT,
    },
  });
