import {
  useGuardedMutations,
  useShadedWeekdays,
  useUpdateViewPreferences,
  useViewPreferences,
} from '@calendar/app-state';
import {
  type BirthdayOccurrence,
  bufferedDays,
  calendarTaskKey,
  clampSwipeOffset,
  dayStarts,
  type EventRecord,
  expandedAllDayRows,
  foldTaskBacklog,
  groupByDate,
  groupEventsByDay,
  interpolatePages,
  isShadedDay,
  MAX_ALL_DAY_ROWS,
  type NonEmpty,
  pageMaxima,
  partitionCalendarTasks,
  taskCalendarDate,
  TIMED_TASK_LAYOUT_MINUTES,
  swipeLag,
  swipeReleaseColumns,
  type TaskBacklogEntry,
  taskChipLabel,
  type TaskFold,
  type TaskRecord,
  Temporal,
  zoneHourLabel,
  zoneSlug,
} from '@calendar/core';
import { SymbolView } from 'expo-symbols';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ScrollViewInstance,
  type ViewInstance,
} from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  scrollTo,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import { AllDayColumn } from './AllDayColumn.tsx';
import { DayColumn } from './DayColumn.tsx';
import { LaneDraftChip, LaneHold } from './LaneDraft.tsx';
import { BOX_FONT_SCALE, type ThemeColors, useStyles, useTheme, zoneColor } from './theme.ts';
import { useDayColumns } from './useDayColumns.ts';
import { useEdgeScroll } from './useEdgeScroll.ts';
import { useLaneDraft } from './useLaneDraft.ts';
import { useTaskDrag } from './useTaskDrag.ts';
import { WeekStripCell } from './WeekStrip.tsx';
import { ZoneCities } from './ZoneCities.tsx';
import {
  ALL_DAY_ROW_HEIGHT,
  EDGE_INSET,
  gutterWidth,
  HOUR_HEIGHT,
  revealOffset,
} from './timelineLayout.ts';

/**
 * Writes a shared value from a worklet or callback. Going through a helper
 * keeps the write off a hook-owned local, which the React Compiler treats as
 * immutable.
 */
const setShared = <A,>(shared: SharedValue<A>, value: A) => {
  'worklet';
  shared.value = value;
};

/** How much of the first chip below a scrolling lane's edge shows: half of its 20 pt. */
const LANE_PEEK = 10;

/** How long the grid takes to glide to a revealed hour. */
const REVEAL_MS = 300;

/**
 * The horizontal pan that pages the strip by whole columns. Not compiled:
 * its callbacks go to a hook, so the compiler would key its memo on the
 * shared values' `.value`s and read them during every render.
 */
const useDaySwipe = ({
  buffer,
  columnWidth,
  navigatedPx,
  onSwipe,
  panStart,
  panX,
  pending,
  swipedPx,
}: {
  buffer: number;
  columnWidth: number;
  navigatedPx: SharedValue<number>;
  /** A swipe's page change: the columns it moved and the strip's offset after it. */
  onSwipe: (commit: number, px: number) => void;
  panStart: SharedValue<number>;
  panX: SharedValue<number>;
  pending: SharedValue<number>;
  swipedPx: number;
}) => {
  'use no memo';
  // Navigates by `commit` columns now, keeping the strip where it is.
  const navigate = (commit: number) => {
    'worklet';
    setShared(navigatedPx, navigatedPx.value + commit * columnWidth);
    setShared(panX, panX.value + commit * columnWidth);
    scheduleOnRN(onSwipe, commit, navigatedPx.value);
  };

  return usePanGesture({
    // Only clearly horizontal movement pans; vertical stays with the ScrollView,
    // and event blocks win the arena via their long-press activation.
    activeOffsetX: [-15, 15],
    failOffsetY: [-12, 12],
    onActivate: () => {
      // A second swipe inside the first one's commit animation: the first
      // still counts. Its page is taken now, and this swipe carries on
      // from wherever the strip is.
      cancelAnimation(panX);
      if (pending.value !== 0) {
        const commit = pending.value;
        setShared(pending, 0);
        navigate(commit);
      }
      setShared(panStart, panX.value);
    },
    onDeactivate: (end) => {
      // Snap to the nearest column boundary: whole columns crossed, plus
      // the flick / quarter rule on the remainder. A cancelled pan (the
      // system took the touch) commits nothing.
      const commit = !end.canceled
        ? swipeReleaseColumns(
            panStart.value,
            end.translationX,
            end.velocityX,
            columnWidth,
            buffer,
            swipeLag(navigatedPx.value, swipedPx, columnWidth),
          )
        : 0;
      if (commit === 0) {
        setShared(panX, withTiming(0, { duration: 160 }));
        return;
      }
      setShared(pending, commit);
      setShared(
        panX,
        withTiming(-commit * columnWidth, { duration: 180 }, (finished) => {
          if (finished && pending.value === commit) {
            setShared(pending, 0);
            navigate(commit);
          }
        }),
      );
    },
    onUpdate: (update) => {
      setShared(
        panX,
        clampSwipeOffset(
          panStart.value + update.translationX,
          columnWidth,
          buffer,
          swipeLag(navigatedPx.value, swipedPx, columnWidth),
        ),
      );
    },
  });
};

/**
 * The timed grid for one day, two days or one week: `days` are the visible columns,
 * `buffer` neighbours on each side stay drawn so a swipe reveals content.
 * The strip follows the finger and a release commits the columns crossed —
 * one day at a time in the week view too, which is why the week's day
 * headers live here, panning in lockstep with the columns.
 */
export function DayTimeline({
  birthdays,
  buffer,
  colorOf,
  days,
  events,
  isEventReadOnly,
  isTaskReadOnly,
  listColorOf,
  onBirthdayPress,
  onCreateAllDay,
  onCreateSlot,
  onEventPress,
  onFoldPress,
  onNavigate,
  onSelectDay,
  onTaskPress,
  onToggleTask,
  overdue,
  revealKey,
  revealMinute,
  secondaryZones,
  selected,
  tasks,
  timeZone,
  today: todayIso,
}: {
  birthdays: ReadonlyArray<BirthdayOccurrence>;
  buffer: number;
  colorOf: (event: EventRecord) => string;
  days: NonEmpty<Temporal.PlainDate>;
  events: ReadonlyArray<EventRecord>;
  /** An event in a calendar we cannot write opens on tap but never drags. */
  isEventReadOnly: (event: EventRecord) => boolean;
  isTaskReadOnly: (task: TaskRecord) => boolean;
  listColorOf: (task: TaskRecord) => string | undefined;
  onBirthdayPress: (birthday: BirthdayOccurrence) => void;
  /** Days drawn by holding in the all-day lane, first and last. */
  onCreateAllDay: (first: Temporal.PlainDate, last: Temporal.PlainDate) => void;
  /** A slot drawn by holding on empty timeline space. */
  onCreateSlot: (
    date: Temporal.PlainDate,
    times: { readonly endTime: string; readonly startTime: string },
  ) => void;
  /** A draft tapped: the editor focuses it (a free slot: moves the draft there). */
  onEventPress: (event: EventRecord) => void;
  /** A fold chip tapped: today's overdue or undated tasks, as a list. */
  onFoldPress: (fold: TaskFold, tasks: ReadonlyArray<TaskRecord>) => void;
  /** A swipe committed: whole days crossed, positive forward in time. */
  onNavigate: (dayCount: number) => void;
  /** A tap on a week-view day header. */
  onSelectDay: (date: Temporal.PlainDate) => void;
  onTaskPress: (task: TaskRecord) => void;
  onToggleTask: (task: TaskRecord) => void;
  /** Open tasks due before today; drawn as overdue chips in today's column. */
  overdue: ReadonlyArray<TaskRecord>;
  /**
   * The focused draft and its start (id, date, time): the scroll runs
   * again whenever it changes — another draft focused at the same minute
   * on another day still comes into view after the grid was scrolled
   * away — and only then, so paging the calendar leaves the grid alone.
   */
  revealKey?: string | undefined;
  /**
   * The open editor's focused draft starts at this minute of its day: the
   * grid scrolls it near the top behind the editor's sheet, so the item
   * is in view once it is saved and the sheet has gone.
   */
  revealMinute?: number | undefined;
  /** The non-primary zones: a line each under every hour label, one joined line on tall event blocks. */
  secondaryZones: ReadonlyArray<string>;
  /** The focused day, ringed in the week header. */
  selected: Temporal.PlainDate;
  tasks: ReadonlyArray<TaskRecord>;
  timeZone: string;
  /** Today's ISO date (rolls at local midnight). */
  today: string;
}) {
  const styles = useStyles(makeStyles);
  const { colors } = useTheme();
  const scrollRef = useAnimatedRef<ScrollView>();
  const containerRef = useRef<ViewInstance>(null);
  const { updateEvent, updateRecurring } = useGuardedMutations();
  const updateViewPreferences = useUpdateViewPreferences();
  const [pageWidth, setPageWidth] = useState(0);
  // The collapsed lane is a device setting (shared with desktop); expanded by default.
  const collapsed = useViewPreferences()?.allDayLaneCollapsed ?? false;
  const setCollapsed = (value: boolean) => updateViewPreferences({ allDayLaneCollapsed: value });
  const panX = useSharedValue(0);
  // Columns get a divider whenever there is more than one; the dense text
  // treatment only once they are week-narrow (two columns fit the day layout).
  const divided = days.length > 1;
  const compact = days.length > 2;
  const columnWidth = pageWidth / days.length;

  // `panX` is measured from the page navigated to. A swipe navigates on
  // the UI thread first: `navigatedPx` adds up every column it moved, and
  // the swipe hands that sum to React with the page change (`swiped`). The
  // strips sit `swiped.px` along, so the render that draws a swipe's page
  // moves them forward by exactly as much as its new days move them back:
  // no drawn column moves when React catches up, whichever frame its mount
  // lands in. (A UI-thread reset after the render raced the mount, and a
  // frame showed the strip a column off.) `pending` is a released swipe's
  // commit while its animation runs: the page changes when the animation
  // ends, so the re-render never competes with it.
  const navigatedPx = useSharedValue(0);
  const [swiped, setSwiped] = useState({ columns: 0, px: 0 });
  const pending = useSharedValue(0);
  const panStart = useSharedValue(0);
  // The strips' place as React draws them; the swipe's transform moves them from there.
  const stripLeft = swiped.px - buffer * columnWidth;
  // How far the drawn strip sits from its centred place: the task drag's drop geometry.
  const stripOffset = useDerivedValue(() => swiped.px - navigatedPx.value + panX.value);
  const today = Temporal.PlainDate.from(todayIso);
  // The gutter widens with the zones it lists; the header, the lane and the
  // drag geometry all take the same width so the columns stay aligned.
  const gutter = gutterWidth(secondaryZones.length);
  // One label per hour for the first visible day: a DST change inside a
  // multi-day strip can put another column an hour off, which the exact
  // times on the blocks themselves never are.
  const firstDay = days[0];
  // The gutter's hours, each with the other zones' labels hanging below it
  // (none on the top line, which has no label of its own).
  const hourRows = useMemo(
    () =>
      Array.from({ length: 24 }, (_, hour) => ({
        hour,
        zones:
          secondaryZones.length === 0 || hour === 0
            ? null
            : secondaryZones.map((zone) => ({
                label: zoneHourLabel(firstDay, hour, timeZone, zone),
                zone,
              })),
      })),
    [firstDay, timeZone, secondaryZones],
  );
  // Primary first: the cities over the gutter, with one zone none at all.
  const zoneCities = secondaryZones.length === 0 ? null : [timeZone, ...secondaryZones];

  const strip = useMemo(() => bufferedDays(days[0], days.length, buffer), [days, buffer]);
  // What an event's drag, or a new all-day event's, goes by to change days.
  const containerX = useSharedValue(0);
  const columns = useDayColumns({
    buffer,
    columnWidth,
    containerX,
    dayCount: days.length,
    gutterWidth: gutter,
    stripOffset,
  });
  const laneDraft = useLaneDraft({ columns, onCreate: onCreateAllDay, strip });

  const commitChange = (
    event: EventRecord,
    changes: { endUtc?: number; startUtc?: number },
  ): Promise<void> => {
    if (event.recurringEventId) {
      return updateRecurring({
        accountId: event.accountId,
        calendarId: event.calendarId,
        changes,
        masterId: event.recurringEventId,
        originalStartUtc: event.originalStartUtc ?? event.startUtc,
        scope: 'instance',
      });
    }
    return updateEvent({
      accountId: event.accountId,
      calendarId: event.calendarId,
      changes,
      eventId: event.id,
    });
  };

  const shaded = useShadedWeekdays();
  const weekendColumns = useMemo(
    () =>
      strip.flatMap((day, index) =>
        isShadedDay(shaded, day) ? [{ index, iso: day.toString() }] : [],
      ),
    [strip, shaded],
  );
  // One pass over the window's events, not one filter per column.
  const byDay = useMemo(() => groupEventsByDay(events, strip, timeZone), [events, strip, timeZone]);
  // Each column's day, found for the whole strip at once: a zone conversion is the costly step.
  const starts = useMemo(
    () => dayStarts(strip[0] ?? days[0], strip.length, timeZone),
    [days, strip, timeZone],
  );
  const calendarTasks = useMemo(
    () => partitionCalendarTasks([...tasks, ...overdue], todayIso, timeZone),
    [tasks, overdue, todayIso, timeZone],
  );
  // Overdue and undated chips lead today's column until they are done,
  // each group of two or more folded into one chip; a late or undated
  // completion sits on the day it was completed.
  const tasksByDay = useMemo(() => {
    const byDay = new Map(
      [
        ...groupByDate(calendarTasks.allDay, (task) => taskCalendarDate(task, todayIso, timeZone)),
      ].map(([day, tasks]): [string, Array<TaskBacklogEntry>] => [
        day,
        tasks.map((task) => ({ kind: 'task', task })),
      ]),
    );
    const backlog = foldTaskBacklog(calendarTasks.overdue, calendarTasks.undated);
    if (backlog.length > 0) {
      byDay.set(todayIso, backlog.concat(byDay.get(todayIso) ?? []));
    }
    return byDay;
  }, [calendarTasks, todayIso, timeZone]);
  const overdueKeys = useMemo(
    () => new Set(calendarTasks.overdue.map(calendarTaskKey)),
    [calendarTasks],
  );
  const timedTasksByDay = useMemo(
    () => groupByDate(calendarTasks.timed, (task) => task.dueDate),
    [calendarTasks],
  );
  const birthdaysByDay = useMemo(
    () => groupByDate(birthdays, (birthday) => birthday.date),
    [birthdays],
  );

  // The lane fits the visible page's busiest day. Mid-swipe it blends
  // toward the page coming in, its lower edge moving with the finger over
  // a grid that holds still (`laneHeightNow`). (Sized to every drawn
  // day instead, the lane changed whenever a neighbour entered or left
  // the strip, and the grid jumped a row after the swipe had settled.)
  const dayRows = useMemo(
    () =>
      strip.map((day) => {
        const iso = day.toString();
        return (
          (tasksByDay.get(iso)?.length ?? 0) +
          (birthdaysByDay.get(iso)?.length ?? 0) +
          (byDay.get(iso) ?? []).filter((event) => event.isAllDay).length
        );
      }),
    [strip, tasksByDay, birthdaysByDay, byDay],
  );
  // A new event being drawn in the lane has a row of its own under the
  // chips of the days it covers: the lane grows for it, if it has to.
  const drawn = laneDraft.days;
  const draftRow = drawn === null ? 0 : Math.max(0, ...dayRows.slice(drawn.first, drawn.last + 1));
  const pageRows = useMemo(
    () =>
      pageMaxima(
        dayRows.map((rows, index) =>
          drawn !== null && index >= drawn.first && index <= drawn.last ? draftRow + 1 : rows,
        ),
        days.length,
      ),
    [dayRows, drawn, draftRow, days.length],
  );
  // Expanded, the lane takes at most a third of the view (`expandedAllDayRows`)
  // and scrolls inside itself past that, stopping halfway into the next
  // chip so the cut says there is more; the timed grid keeps the rest.
  const [viewHeight, setViewHeight] = useState(0);
  // Measured before the first paint (layout reads are synchronous in a
  // layout effect under the New Architecture), so a busy lane does not
  // start at the minimum and then grow; `onLayout` follows later changes.
  useLayoutEffect(() => {
    containerRef.current?.measureInWindow((_x, _y, _width, height) => setViewHeight(height));
  }, []);
  const laneRows = expandedAllDayRows(viewHeight, ALL_DAY_ROW_HEIGHT);
  /** Every row a page needs (collapsed: at most MAX_ALL_DAY_ROWS). */
  const contentHeightFor = (rows: number) =>
    Math.max(collapsed ? Math.min(rows, MAX_ALL_DAY_ROWS) : rows, 1) * ALL_DAY_ROW_HEIGHT + 4;
  const laneHeightFor = (rows: number) =>
    !collapsed && rows > laneRows
      ? laneRows * ALL_DAY_ROW_HEIGHT + 2 + LANE_PEEK
      : contentHeightFor(rows);
  const pageHeights = pageRows.map(laneHeightFor);
  const pageContentHeights = pageRows.map(contentHeightFor);
  const rowsNeeded = pageRows[buffer] ?? 0;
  // The chips alone: the row a drawn event adds for a moment offers no chevron.
  const collapsible = Math.max(...dayRows.slice(buffer, buffer + days.length)) > MAX_ALL_DAY_ROWS;
  const laneHeight = laneHeightFor(rowsNeeded);
  const laneScrolls = !collapsed && rowsNeeded > laneRows;
  const maxChips = collapsed ? MAX_ALL_DAY_ROWS : Number.POSITIVE_INFINITY;

  const contentHeight = useSharedValue(0);
  const viewportHeight = useSharedValue(0);
  // The grid takes an offset past its range (`scrollToOverflowEnabled`), so
  // the lane's compensation is never clamped to the range the lane is
  // about to change. Every other scroll by code keeps inside it itself
  // (the opening hour is well inside any phone's range).
  useEffect(() => {
    scrollRef.current?.scrollTo({ animated: false, y: 7.5 * HOUR_HEIGHT });
  }, [scrollRef]);
  // Who chose the grid's position last: the person (a touch in the
  // timeline, a drag, a swipe) or the code (the opening scroll, a reveal).
  // While it was the person, the grid holds still as the lane changes
  // (`laneHeightNow` below).
  const anchored = useSharedValue(false);
  // Kept on the UI thread: a drag reads it in the same frame the edge
  // scroll moved the grid.
  const scrollY = useSharedValue(7.5 * HOUR_HEIGHT);
  // A draft the editor focused (made, moved, paged to) or an invitation's
  // day: its start an hour below the top of the grid, or as near as the
  // day's end allows. That place is the code's: it stays under the lane as
  // the days' lane fills in.
  // Counted: with Reduce Motion a glide is over in the frame it began, and
  // only the count tells it from the one before.
  const revealed = useSharedValue<{
    readonly count: number;
    readonly from: number;
    readonly minute: number;
  } | null>(null);
  const revealProgress = useSharedValue(1);
  useEffect(() => {
    if (revealMinute !== undefined) {
      scheduleOnUI(() => {
        'worklet';
        setShared(anchored, false);
        setShared(revealed, {
          count: (revealed.value?.count ?? 0) + 1,
          from: scrollY.value,
          minute: revealMinute,
        });
        setShared(revealProgress, 0);
        setShared(revealProgress, withTiming(1, { duration: REVEAL_MS }));
      });
    }
  }, [anchored, revealed, revealKey, revealMinute, revealProgress, scrollY]);
  // The glide there, frame by frame: the grid's height changes with the
  // reveal (the new day's lane, a shorter invitation card, a view that just
  // opened) and is told only afterwards. A native animated scroll keeps the
  // end it was given, past midnight for an evening hour, and a second one
  // sent to correct it starts over. Each frame sets the place again, as a
  // grid that got taller may have pulled its offset back meanwhile. After
  // the glide a new height moves a grid that is still where this left it:
  // VoiceOver scrolls without a touch, and its place stays.
  useAnimatedReaction(
    () => {
      if (anchored.value || revealed.value === null || viewportHeight.value === 0) {
        return null;
      }
      const { count, from, minute } = revealed.value;
      const progress = revealProgress.value;
      const to = revealOffset(minute, viewportHeight.value);
      return { count, progress, y: from + (to - from) * progress };
    },
    (now, previous) => {
      if (now === null) {
        return;
      }
      const gliding =
        previous === null || now.count !== previous.count || now.progress !== previous.progress;
      // Native offsets are rounded to the screen's pixels.
      if (gliding || (now.y !== previous.y && Math.abs(scrollY.value - previous.y) < 1)) {
        scrollTo(scrollRef, 0, now.y, false);
        setShared(scrollY, now.y);
      }
    },
  );

  // Geometry the task drag judges drops against; measured, never rendered.
  // (The chip drags and this swipe are exclusive in the gesture arena: a
  // long press activates the chip's pan and cancels a swipe that has not
  // moved its 15 points yet.)
  const containerY = useSharedValue(0);
  const containerHeight = useSharedValue(0);
  const laneTop = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler({
    onBeginDrag: () => {
      setShared(anchored, true);
    },
    onScroll: (scroll) => {
      setShared(scrollY, scroll.contentOffset.y);
    },
  });
  const edgeScroll = useEdgeScroll({
    containerHeight,
    containerY,
    contentHeight,
    laneHeight,
    laneTop,
    scrollRef,
    scrollY,
    viewportHeight,
  });
  const taskDrag = useTaskDrag({
    buffer,
    columnWidth,
    containerHeight,
    containerX,
    containerY,
    edge: edgeScroll,
    gutterWidth: gutter,
    laneHeight,
    laneTop,
    scrollY,
    strip,
    stripOffset,
  });
  const measureContainer = () => {
    containerRef.current?.measureInWindow((x, y, _width, height) => {
      setViewHeight(height);
      setShared(containerX, x);
      setShared(containerY, y);
      setShared(containerHeight, height);
    });
  };

  // A change from outside (Today, a tapped day, a view switch, a revealed
  // draft, the title's VoiceOver steps)
  // needs nothing from the strips, which React places with the new days;
  // it only stops a swipe still settling, whose commit would otherwise
  // move on from the new page. A swipe's own page change moved the first
  // day by exactly the columns it reported.
  const firstIso = days[0].toString();
  // Another page, or the lane collapsing or growing past its cap, starts
  // the lane at its top (a collapse left scrolled down would show blank
  // rows it no longer scrolls back from); one that scrolls shows its
  // indicator a moment, as a list that just appeared does.
  const laneScrollRef = useRef<ScrollViewInstance>(null);
  useEffect(() => {
    laneScrollRef.current?.scrollTo({ animated: false, y: 0 });
  }, [firstIso, laneScrolls]);
  const measured = viewHeight > 0;
  useEffect(() => {
    if (laneScrolls && measured) {
      laneScrollRef.current?.flashScrollIndicators();
    }
  }, [laneScrolls, firstIso, measured]);
  const rendered = useRef({ columns: swiped.columns, count: days.length, first: days[0] });
  useLayoutEffect(() => {
    const previous = rendered.current;
    const first = Temporal.PlainDate.from(firstIso);
    rendered.current = { columns: swiped.columns, count: days.length, first };
    if (
      previous.count !== days.length ||
      previous.first.until(first).days !== swiped.columns - previous.columns
    ) {
      scheduleOnUI(() => {
        'worklet';
        cancelAnimation(panX);
        setShared(pending, 0);
        setShared(panX, 0);
      });
    }
  }, [firstIso, days.length, swiped.columns, panX, pending]);

  const reportSwipe = (commit: number, px: number) => {
    setSwiped((current) => ({ columns: current.columns + commit, px }));
    onNavigate(commit);
  };
  const swipe = useDaySwipe({
    buffer,
    columnWidth,
    navigatedPx,
    onSwipe: reportSwipe,
    panStart,
    panX,
    pending,
    swipedPx: swiped.px,
  });

  const stripStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: panX.value - navigatedPx.value }],
  }));
  // The weekend's columns as backgrounds of their own, under the lane's
  // chips and the grid's hour lines (a column's own background would
  // cover the lines, which are drawn before the columns). They ride the
  // same strip geometry, so they pan with the columns.
  const weekendBands = (testIDPrefix: string) =>
    weekendColumns.length === 0 ? null : (
      <Animated.View
        pointerEvents="none"
        style={[styles.bands, { left: stripLeft, width: strip.length * columnWidth }, stripStyle]}
      >
        {weekendColumns.map(({ index, iso }) => (
          <View
            key={iso}
            style={[styles.weekendBand, { left: index * columnWidth, width: columnWidth }]}
            testID={`${testIDPrefix}-${iso}`}
          />
        ))}
      </Animated.View>
    );
  // The lane's height for the page at the viewport's left edge: an index
  // into `pageHeights`, fractional mid-swipe.
  const pageAt = () => {
    'worklet';
    return columnWidth > 0 ? (navigatedPx.value - panX.value - stripLeft) / columnWidth : buffer;
  };
  const laneHeightNow = useDerivedValue(() => interpolatePages(pageHeights, pageAt()));
  const laneStyle = useAnimatedStyle(() => ({ height: laneHeightNow.value }));
  // The grid holds still while the lane changes: what the lane gains or
  // loses goes into the grid's offset too, in the same frame, so the hours
  // and events stay put and only the lane's lower edge moves over them.
  // Only with the grid at its top, nothing above to uncover, does a
  // shrinking lane pull it up. (Nothing to clamp at the bottom: the
  // range grows and shrinks with the lane by as much. React Native would
  // clamp to the range as it stands, before the lane's new height is laid
  // out in this frame: the grid takes the offset as given instead,
  // `scrollToOverflowEnabled`.) After code chose
  // the grid's place (`anchored` false), the grid moves with the lane
  // instead: the lane fills in as the days' data arrives, after the
  // scroll, and holding the grid would hide that hour under it.
  useAnimatedReaction(
    // `swiped`: how far a swipe has moved the strip, 0 until the first one.
    () => ({ height: laneHeightNow.value, swiped: navigatedPx.value - panX.value }),
    (now, previous) => {
      if (previous === null) {
        return;
      }
      if (now.swiped !== previous.swiped) {
        setShared(anchored, true);
      }
      if (!anchored.value || now.height === previous.height) {
        return;
      }
      const y = Math.max(scrollY.value + now.height - previous.height, 0);
      if (y !== scrollY.value) {
        scrollTo(scrollRef, 0, y, false);
        setShared(scrollY, y);
      }
    },
  );
  // The scrolled content blends the same way, uncapped.
  const laneContentStyle = useAnimatedStyle(() => ({
    height: interpolatePages(pageContentHeights, pageAt()),
  }));

  return (
    <View
      onLayout={measureContainer}
      // Any touch in the timeline: the person, not the code, chose what it shows.
      onTouchStart={() => setShared(anchored, true)}
      ref={containerRef}
      style={styles.container}
      testID="day-timeline"
    >
      {days.length > 1 ? (
        <View style={styles.weekHeader}>
          {zoneCities ? (
            <ZoneCities width={gutter} zones={zoneCities} />
          ) : (
            <View style={{ width: gutter }} />
          )}
          <View style={styles.stripViewport}>
            <Animated.View style={[styles.strip, { left: stripLeft }, stripStyle]}>
              {strip.map((day) => (
                <WeekStripCell
                  day={day}
                  isSelected={Temporal.PlainDate.compare(day, selected) === 0}
                  isToday={Temporal.PlainDate.compare(day, today) === 0}
                  key={day.toString()}
                  onPress={() => onSelectDay(day)}
                  width={columnWidth}
                />
              ))}
            </Animated.View>
          </View>
        </View>
      ) : zoneCities ? (
        // The day view has no header over its gutter (the week strip above
        // spans the screen), so the cities get a row of their own.
        <View style={styles.zoneHeader}>
          <ZoneCities width={gutter} zones={zoneCities} />
        </View>
      ) : null}
      <Animated.View
        onLayout={(layout) => setShared(laneTop, layout.nativeEvent.layout.y)}
        style={[styles.allDayLane, laneStyle]}
        testID="all-day-lane"
      >
        <LaneHold draft={laneDraft}>
          <View style={{ width: gutter }}>
            <Text maxFontSizeMultiplier={BOX_FONT_SCALE} style={styles.gutterLabel}>
              all-day
            </Text>
            {collapsible ? (
              <Pressable
                accessibilityLabel={
                  collapsed ? 'Show all all-day items' : 'Show fewer all-day items'
                }
                accessibilityRole="button"
                accessibilityState={{ expanded: !collapsed }}
                hitSlop={11}
                onPress={() => setCollapsed(!collapsed)}
                style={styles.gutterToggle}
                testID="all-day-toggle"
              >
                <SymbolView
                  name={collapsed ? 'chevron.down' : 'chevron.up'}
                  size={11}
                  tintColor={colors['text-secondary']}
                  weight="semibold"
                />
              </Pressable>
            ) : null}
          </View>
        </LaneHold>
        {/* Scrolls only while the page needs more than the lane shows; the
            box inside clips the panning strip to the page. */}
        <ScrollView
          ref={laneScrollRef}
          scrollEnabled={laneScrolls}
          showsVerticalScrollIndicator={laneScrolls}
          style={styles.laneScroll}
          testID="all-day-scroller"
        >
          <Animated.View style={[styles.laneContent, laneContentStyle]}>
            {weekendBands('weekend-lane')}
            {/* The lane's empty space, under the chips. */}
            <LaneHold draft={laneDraft}>
              <View style={StyleSheet.absoluteFill} testID="all-day-space" />
            </LaneHold>
            <Animated.View
              pointerEvents="box-none"
              style={[styles.strip, { left: stripLeft }, stripStyle]}
            >
              <Animated.View
                pointerEvents="none"
                style={[styles.laneIndicator, { width: columnWidth }, taskDrag.laneIndicatorStyle]}
              />
              {strip.map((day) => {
                const iso = day.toString();
                return (
                  <AllDayColumn
                    birthdays={birthdaysByDay.get(iso) ?? []}
                    colorOf={colorOf}
                    compact={compact}
                    draggingKey={taskDrag.dragging?.key ?? null}
                    entries={tasksByDay.get(iso) ?? []}
                    events={(byDay.get(iso) ?? []).filter((event) => event.isAllDay)}
                    isTaskReadOnly={isTaskReadOnly}
                    key={iso}
                    laneDraft={laneDraft}
                    listColorOf={listColorOf}
                    maxChips={maxChips}
                    onBirthdayPress={onBirthdayPress}
                    onEventPress={onEventPress}
                    onFoldPress={onFoldPress}
                    onShowMore={() => setCollapsed(false)}
                    onTaskPress={onTaskPress}
                    onToggleTask={onToggleTask}
                    overdueKeys={overdueKeys}
                    taskDrag={taskDrag}
                    today={todayIso}
                    width={columnWidth}
                  />
                );
              })}
            </Animated.View>
          </Animated.View>
        </ScrollView>
        {drawn === null ? null : (
          // Over the lane as it shows, not in its scrolled content: in a
          // lane with more rows than fit, the draft takes the last one.
          <View pointerEvents="none" style={[styles.eventsArea, { left: gutter }]}>
            <LaneDraftChip
              columnWidth={columnWidth}
              compact={compact}
              days={drawn}
              firstColumn={buffer}
              row={Math.min(draftRow, (collapsed ? MAX_ALL_DAY_ROWS : laneRows) - 1)}
              strip={strip}
            />
          </View>
        )}
      </Animated.View>

      <GestureDetector gesture={swipe}>
        <Animated.ScrollView
          onContentSizeChange={(_width, height) => setShared(contentHeight, height)}
          onLayout={(layout) => setShared(viewportHeight, layout.nativeEvent.layout.height)}
          onScroll={onScroll}
          ref={scrollRef}
          scrollEventThrottle={16}
          scrollToOverflowEnabled
          style={styles.scroll}
        >
          <View style={{ height: 24 * HOUR_HEIGHT }}>
            {weekendColumns.length === 0 ? null : (
              <View pointerEvents="none" style={[styles.eventsArea, { left: gutter }]}>
                {weekendBands('weekend-band')}
              </View>
            )}
            {hourRows.map(({ hour, zones }) => (
              <View key={hour} style={[styles.hourRow, { top: hour * HOUR_HEIGHT }]}>
                {/* The primary hour sits on its line; the other zones hang
                    below it, one line each, in their header's shades. */}
                <View style={[styles.hourLabels, { width: gutter - 12 }]}>
                  <Text
                    maxFontSizeMultiplier={BOX_FONT_SCALE}
                    style={[
                      styles.hourLabel,
                      secondaryZones.length > 0 && { color: zoneColor(colors, 0) },
                    ]}
                  >
                    {hour === 0
                      ? ''
                      : new Temporal.PlainTime(hour).toLocaleString('en-US', {
                          hour: 'numeric',
                        })}
                  </Text>
                  {zones ? (
                    <View testID={`hour-secondary-${hour}`}>
                      {zones.map(({ label, zone }, zoneIndex) => (
                        <Text
                          key={zone}
                          maxFontSizeMultiplier={BOX_FONT_SCALE}
                          numberOfLines={1}
                          style={[
                            styles.hourLabelSecondary,
                            { color: zoneColor(colors, zoneIndex + 1) },
                          ]}
                          testID={`hour-secondary-${hour}-${zoneSlug(zone)}`}
                        >
                          {label}
                        </Text>
                      ))}
                    </View>
                  ) : null}
                </View>
                <View style={styles.hourLine} />
              </View>
            ))}

            <View
              onLayout={(layout) => setPageWidth(layout.nativeEvent.layout.width)}
              style={[styles.eventsArea, { left: gutter }]}
            >
              <Animated.View style={[styles.strip, { left: stripLeft }, stripStyle]}>
                <Animated.View
                  pointerEvents="none"
                  style={[
                    styles.gridIndicator,
                    { width: columnWidth },
                    taskDrag.gridIndicatorStyle,
                  ]}
                />
                {strip.map((day, columnIndex) => {
                  const iso = day.toString();
                  return (
                    <DayColumn
                      colorOf={colorOf}
                      columnIndex={columnIndex}
                      columns={columns}
                      compact={compact}
                      date={day}
                      divided={divided}
                      draggingKey={taskDrag.dragging?.key ?? null}
                      edgeScroll={edgeScroll}
                      events={(byDay.get(iso) ?? []).filter((event) => !event.isAllDay)}
                      isEventReadOnly={isEventReadOnly}
                      isTaskReadOnly={isTaskReadOnly}
                      isToday={Temporal.PlainDate.compare(day, today) === 0}
                      key={iso}
                      listColorOf={listColorOf}
                      onCommit={commitChange}
                      onCreateSlot={onCreateSlot}
                      onEventPress={onEventPress}
                      onTaskPress={onTaskPress}
                      onToggleTask={onToggleTask}
                      range={{
                        endUtc: starts[columnIndex + 1] ?? 0,
                        startUtc: starts[columnIndex] ?? 0,
                      }}
                      secondaryZones={secondaryZones}
                      shaded={isShadedDay(shaded, day)}
                      taskDrag={taskDrag}
                      timedTasks={timedTasksByDay.get(iso) ?? []}
                      timeZone={timeZone}
                      width={columnWidth}
                    />
                  );
                })}
              </Animated.View>
            </View>
          </View>
        </Animated.ScrollView>
      </GestureDetector>

      {taskDrag.dragging ? (
        <Animated.View pointerEvents="none" style={[styles.ghost, taskDrag.ghostStyle]}>
          <Text maxFontSizeMultiplier={BOX_FONT_SCALE} numberOfLines={1} style={styles.ghostText}>
            {taskChipLabel(taskDrag.dragging.task)}
          </Text>
        </Animated.View>
      ) : null}
    </View>
  );
}
const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    allDayLane: {
      borderBottomColor: colors.border,
      borderBottomWidth: StyleSheet.hairlineWidth,
      flexDirection: 'row',
    },
    bands: {
      bottom: 0,
      position: 'absolute',
      top: 0,
    },
    container: {
      flex: 1,
    },
    eventsArea: {
      bottom: 0,
      overflow: 'hidden',
      position: 'absolute',
      right: EDGE_INSET,
      top: 0,
    },
    ghost: {
      backgroundColor: colors.fill,
      borderColor: colors.border,
      borderRadius: 5,
      borderWidth: StyleSheet.hairlineWidth,
      height: 22,
      justifyContent: 'center',
      left: 0,
      paddingHorizontal: 6,
      position: 'absolute',
      shadowColor: '#000000',
      shadowOffset: { height: 4, width: 0 },
      shadowOpacity: 0.3,
      shadowRadius: 8,
      top: 0,
      zIndex: 30,
    },
    ghostText: {
      color: colors.text,
      fontSize: 12,
      fontWeight: '500',
    },
    gridIndicator: {
      backgroundColor: colors.selection,
      borderColor: colors.primary,
      borderRadius: 5,
      borderStyle: 'dashed',
      borderWidth: 1.5,
      // As tall as the block the reminder becomes there.
      height: (TIMED_TASK_LAYOUT_MINUTES / 60) * HOUR_HEIGHT - 2,
      left: 0,
      position: 'absolute',
      top: 0,
      zIndex: 20,
    },
    gutterLabel: {
      color: colors['text-secondary'],
      fontSize: 10,
      paddingRight: 12,
      paddingTop: 6,
      textAlign: 'right',
    },
    // A bordered square, so it reads as a control; its hit area is 44 pt.
    gutterToggle: {
      alignItems: 'center',
      alignSelf: 'flex-end',
      borderColor: colors.border,
      borderRadius: 6,
      borderWidth: StyleSheet.hairlineWidth,
      height: 22,
      justifyContent: 'center',
      marginRight: 10,
      marginTop: 4,
      width: 22,
    },
    hourLabel: {
      color: colors['text-secondary'],
      fontSize: 10,
      textAlign: 'right',
    },
    hourLabels: {
      transform: [{ translateY: -6 }],
    },
    hourLabelSecondary: {
      fontSize: 8,
      textAlign: 'right',
    },
    hourLine: {
      backgroundColor: colors.border,
      flex: 1,
      height: StyleSheet.hairlineWidth,
      marginLeft: 6,
    },
    hourRow: {
      alignItems: 'flex-start',
      flexDirection: 'row',
      left: 0,
      position: 'absolute',
      right: 0,
    },
    laneContent: {
      overflow: 'hidden',
    },
    laneIndicator: {
      backgroundColor: colors.selection,
      borderColor: colors.primary,
      borderRadius: 5,
      borderWidth: 1,
      bottom: 0,
      left: 0,
      position: 'absolute',
      top: 0,
    },
    laneScroll: {
      flex: 1,
      marginRight: EDGE_INSET,
    },
    scroll: {
      flex: 1,
    },
    strip: {
      flexDirection: 'row',
    },
    stripViewport: {
      flex: 1,
      marginRight: EDGE_INSET,
      overflow: 'hidden',
    },
    weekendBand: {
      backgroundColor: colors.weekend,
      bottom: 0,
      position: 'absolute',
      top: 0,
    },
    weekHeader: {
      borderBottomColor: colors.border,
      borderBottomWidth: StyleSheet.hairlineWidth,
      flexDirection: 'row',
      paddingBottom: 6,
    },
    zoneHeader: {
      flexDirection: 'row',
      paddingVertical: 4,
    },
  });
