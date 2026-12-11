import { type MonthJump, type MonthWeeks, useLatest, useShadedWeekdays } from '@calendar/app-state';
import {
  BIRTHDAY_ACCENT,
  type BirthdayOccurrence,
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
  partitionCalendarTasks,
  taskCalendarDate,
  type TaskRecord,
  Temporal,
} from '@calendar/core';
import { memo, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Pressable,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { BOX_FONT_SCALE, type ThemeColors, useStyles, useTheme } from './theme.ts';

const MAX_DOTS = 4;
/** A week's height: the day number and a row of dots, with room around them. */
const ROW_HEIGHT = 60;
/** Every row in the list, by index: what the list virtualizes over. */
const ROWS = Array.from({ length: MONTH_SCROLL_ROWS }, (_, index) => index);

// A cell's dots: the day's events, then birthdays, then tasks. Events
// lead the rest
// because they carry the calendar's color and are what the grid showed
// before; there is no "+N more" here, so a day full of tasks must not
// push them out. Dots are read-only summaries — the cell opens the day,
// where the full chips with toggle and editor live.
type Dot = { readonly key: string; readonly style: ViewStyle };

/** What every row reads, grouped once for the days the navigation loads. */
interface MonthData {
  readonly birthdaysByDay: ReadonlyMap<string, ReadonlyArray<BirthdayOccurrence>>;
  readonly colorOf: (event: EventRecord) => string;
  readonly eventsByDay: ReadonlyMap<string, ReadonlyArray<EventRecord>>;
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
  /** Open tasks due before today; dotted on today's cell, not on their past day. */
  overdue: ReadonlyArray<TaskRecord>;
  tasks: ReadonlyArray<TaskRecord>;
  timeZone: string;
  today: string;
}) {
  const styles = useStyles(makeStyles);
  const reduceMotion = useReducedMotion();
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
      colorOf,
      eventsByDay,
      listColorOf,
      month: Temporal.PlainYearMonth.from(monthKey),
      onSelectDay: selectDay,
      today: todayIso,
      ...taskData,
    }),
    [birthdaysByDay, colorOf, eventsByDay, listColorOf, monthKey, selectDay, taskData, todayIso],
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
        initialNumToRender={14}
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
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const shaded = useShadedWeekdays();
  const first = Temporal.PlainDate.from(monday);

  // An outlined ring, like the lane's task checkbox: a task is not a
  // calendar color. The ring takes the Reminders list color where the lane
  // draws that accent; Google lists stay neutral. Done tasks fade; an
  // overdue task on today's cell rings red like its chip.
  const taskDot = (task: TaskRecord): ViewStyle => ({
    backgroundColor: 'transparent',
    borderColor:
      task.status === 'completed'
        ? colors['text-secondary']
        : data.overdueKeys.has(calendarTaskKey(task))
          ? colors.danger
          : (data.listColorOf(task) ?? colors['text-secondary']),
    borderWidth: 1,
  });

  return (
    <View style={styles.weekRow}>
      {Array.from({ length: 7 }, (_, index) => {
        const date = first.add({ days: index });
        const iso = date.toString();
        const isToday = iso === data.today;
        const inMonth = date.month === data.month.month && date.year === data.month.year;
        const dayEvents = data.eventsByDay.get(iso) ?? [];
        const dayBirthdays = data.birthdaysByDay.get(iso) ?? [];
        const dayTasks = (isToday ? data.todayTasks : []).concat(data.tasksByDay.get(iso) ?? []);
        const weekend = isShadedDay(shaded, date);
        const dots: Array<Dot> = [
          ...dayEvents.map((event) => ({
            key: eventIdentity(event),
            style: { backgroundColor: data.colorOf(event) },
          })),
          ...dayBirthdays.map((birthday) => ({
            key: `birthday:${birthday.record.id}`,
            style: styles.birthdayDot,
          })),
          ...dayTasks.map((task) => ({
            key: calendarTaskKey(task),
            style: taskDot(task),
          })),
        ];
        return (
          <Pressable
            accessibilityLabel={monthCellLabel(date, {
              birthdays: dayBirthdays.length,
              events: dayEvents.length,
              tasks: dayTasks.length,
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
            <View style={styles.dotsRow}>
              {dots.slice(0, MAX_DOTS).map((dot) => (
                <View key={dot.key} style={[styles.dot, dot.style]} />
              ))}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
});

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    birthdayDot: {
      backgroundColor: BIRTHDAY_ACCENT,
    },
    container: {
      flex: 1,
      paddingHorizontal: 4,
    },
    dayCell: {
      alignItems: 'center',
      flex: 1,
      gap: 3,
      justifyContent: 'center',
    },
    dayNumber: {
      color: colors.text,
      fontSize: 15,
      fontWeight: '500',
    },
    dayNumberWrap: {
      alignItems: 'center',
      borderRadius: 14,
      height: 28,
      justifyContent: 'center',
      width: 28,
    },
    dot: {
      borderRadius: 2.5,
      height: 5,
      width: 5,
    },
    dotsRow: {
      flexDirection: 'row',
      gap: 3,
      height: 6,
    },
    outsideMonth: {
      color: colors['text-secondary'],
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
    weekRow: {
      flexDirection: 'row',
      height: ROW_HEIGHT,
    },
  });
