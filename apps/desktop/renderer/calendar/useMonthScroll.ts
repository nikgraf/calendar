import { type MonthJump, type MonthWeeks, useLatest } from '@calendar/app-state';
import {
  easeOutCubic,
  MONTH_SCROLL_ROWS,
  monthAtScroll,
  monthScrollBase,
  monthScrollJump,
  monthScrollRow,
  monthScrollWeek,
  settleProgress,
  Temporal,
} from '@calendar/core';
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';

/** Weeks the viewport shows: a row is a sixth of it. */
export const MONTH_ROWS_IN_VIEW = 6;
/** Rows drawn above and below the viewport, so a glide never shows a gap. */
const OVERSCAN_ROWS = 3;
/** A row never shrinks below a day number and two chips (`MonthView`'s 29 + 2 × 18). */
const MIN_ROW_PX = 65;

// A glide to a month: quick for the next one, longer the farther it goes.
const GLIDE_BASE_MS = 240;
const GLIDE_ROW_MS = 12;
const GLIDE_MAX_MS = 400;
/** Quiet after the last scroll that counts as the list at rest. */
const SCROLL_REST_MS = 150;
/** Quiet between two wheel events that ends a trackpad stream (its momentum included). */
const WHEEL_GAP_MS = 150;
/** The settle onto the nearest week. */
const SETTLE_MS = 200;

const prefersReducedMotion = (): boolean =>
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * The month view's list of weeks (core `monthScroll`): the scroller
 * scrolls natively, so a trackpad moves it 1:1 with its momentum, and once
 * it rests it settles onto the nearest week with an ease-out. (Not CSS
 * snapping: Chromium re-snaps to the row it last snapped to when rows
 * mount and unmount, which threw the list's own jumps off by rows.) Only
 * the rows near the viewport are drawn. The month in view goes up through
 * `onShowMonth` as the title's; a jump scrolls the list to the focused
 * day's month (core `monthScrollJump`), and the months it glides past
 * stay unreported.
 */
export const useMonthScroll = ({
  focused,
  jump,
  onShowMonth,
  onWeeks,
}: {
  focused: Temporal.PlainDate;
  /** The last time the view was sent to `focused` (the navigation's `jump`). */
  jump: MonthJump;
  onShowMonth: (month: Temporal.PlainYearMonth) => void;
  /** The weeks on screen changed (the navigation places a new item against them). */
  onWeeks: (weeks: MonthWeeks) => void;
}) => {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [opening] = useState(() => {
    const month = Temporal.PlainYearMonth.from(focused);
    const base = monthScrollBase(focused);
    return { base, month: month.toString(), row: monthScrollRow(base, month) };
  });
  const [base, setBase] = useState(opening.base);
  const [rowHeight, setRowHeight] = useState(0);
  const [topRow, setTopRow] = useState(opening.row);
  // Where the list is, in rows from the top: kept across a resize and a
  // rebuild, which set the scroll offset from it.
  const position = useRef(opening.row);
  // The month the list has in view, as it last reported or will once a
  // jump lands: only a change of it is reported, so a scroll that keeps it
  // (a re-measure, a settle) leaves a picked day's focus alone.
  const inView = useRef(opening.month);
  const onShowMonthLatest = useLatest(onShowMonth);
  const onWeeksLatest = useLatest(onWeeks);
  const latest = useLatest({ base, rowHeight });

  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) {
      return;
    }
    const measure = () =>
      setRowHeight(Math.max(MIN_ROW_PX, scroller.clientHeight / MONTH_ROWS_IN_VIEW));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    return () => observer.disconnect();
  }, []);

  // The list's own motion: the glide to a month the view was sent to, and
  // the settle onto a week once scrolling goes quiet, both eased by hand.
  // What a glide passes is not reported; where it lands is.
  const [motion] = useState(() => {
    let frame: number | null = null;
    let settleTimer: ReturnType<typeof setTimeout> | null = null;
    let lastWheelMs = Number.NEGATIVE_INFINITY;
    // A trackpad stream running when a jump began (a flick still coasting)
    // is swallowed until it goes quiet, or its momentum would take the list
    // back from the jump: set while it is. A page can refuse a trackpad
    // stream only at its first event, so the list also stops scrolling
    // natively meanwhile (`scrollTop` still moves it).
    let swallowTimer: ReturnType<typeof setTimeout> | null = null;
    // Where the running glide ends, in rows (a resize keeps its target).
    let glideToRows = 0;
    // The scroll bar's thumb is held: the list does not settle under it.
    let held = false;
    // Where the list is now: its scroll event comes a frame after it moves,
    // so `position` still holds the place before the last move.
    const rowsNow = (scroller: HTMLElement) => scroller.scrollTop / latest.current.rowHeight;
    const report = (scroller: HTMLElement) => {
      position.current = rowsNow(scroller);
      const month = monthAtScroll(latest.current.base, position.current);
      if (month.toString() !== inView.current) {
        inView.current = month.toString();
        onShowMonthLatest.current(month);
      }
    };
    const stop = () => {
      if (frame !== null) {
        cancelAnimationFrame(frame);
        frame = null;
      }
      if (settleTimer !== null) {
        clearTimeout(settleTimer);
        settleTimer = null;
      }
    };
    const glide = (scroller: HTMLElement, to: number, durationMs: number) => {
      stop();
      glideToRows = to / latest.current.rowHeight;
      const from = scroller.scrollTop;
      const startedAt = performance.now();
      const step = (nowMs: number) => {
        const t = settleProgress(nowMs, startedAt, durationMs);
        scroller.scrollTop = from + (to - from) * easeOutCubic(t);
        if (t < 1) {
          frame = requestAnimationFrame(step);
          return;
        }
        frame = null;
        report(scroller);
      };
      frame = requestAnimationFrame(step);
    };
    const endSwallow = (scroller: HTMLElement) => {
      if (swallowTimer !== null) {
        clearTimeout(swallowTimer);
        swallowTimer = null;
        scroller.style.overflowY = '';
      }
    };
    const swallow = (scroller: HTMLElement) => {
      endSwallow(scroller);
      scroller.style.overflowY = 'hidden';
      // Until the gap `wheel` ends the stream at: past it, a new scroll must move the list.
      const quietMs = performance.now() - lastWheelMs;
      swallowTimer = setTimeout(() => endSwallow(scroller), WHEEL_GAP_MS - quietMs);
    };
    /** The list scrolled: report it unless a glide moved it, and settle once it rests. */
    const scrolled = (scroller: HTMLElement) => {
      if (frame !== null) {
        return;
      }
      report(scroller);
      if (settleTimer !== null) {
        clearTimeout(settleTimer);
        settleTimer = null;
      }
      if (held) {
        return;
      }
      settleTimer = setTimeout(() => {
        settleTimer = null;
        const { rowHeight: height } = latest.current;
        const row = Math.round(scroller.scrollTop / height);
        const to = Math.min(row * height, scroller.scrollHeight - scroller.clientHeight);
        if (height > 0 && Math.abs(to - scroller.scrollTop) >= 0.5) {
          glide(scroller, to, SETTLE_MS);
        }
      }, SCROLL_REST_MS);
    };
    return {
      /** Glides to `to`, `rows` rows away. */
      glide: (scroller: HTMLElement, to: number, rows: number) =>
        glide(scroller, to, Math.min(GLIDE_BASE_MS + GLIDE_ROW_MS * rows, GLIDE_MAX_MS)),
      /** The scroll bar's thumb is pressed or let go. */
      hold: (scroller: HTMLElement, on: boolean) => {
        held = on;
        if (on) {
          stop();
        }
        scrolled(scroller);
      },
      /** The view was sent to a day: a trackpad stream still coasting is swallowed until it ends. */
      jumped: (scroller: HTMLElement) => {
        if (performance.now() - lastWheelMs < WHEEL_GAP_MS) {
          swallow(scroller);
        } else {
          endSwallow(scroller);
        }
      },
      /**
       * Keeps the list on `row` while a swallowed stream may still move it:
       * a frame or two pass before the browser stops scrolling it.
       */
      keepOn: (scroller: HTMLElement, row: number) => {
        if (swallowTimer !== null && frame === null) {
          const end = scroller.scrollHeight - scroller.clientHeight;
          glide(scroller, Math.min(row * latest.current.rowHeight, end), SETTLE_MS);
        }
      },
      /** Where the list will rest, in rows: a glide's end while one runs. */
      restingRows: (scroller: HTMLElement) => (frame !== null ? glideToRows : rowsNow(scroller)),
      /** The rows change height: a running glide lands where it was going. */
      resized: () => {
        if (frame !== null) {
          position.current = glideToRows;
          stop();
        }
      },
      scrolled,
      stop,
      /** The list goes away. */
      stopAll: (scroller: HTMLElement) => {
        stop();
        endSwallow(scroller);
      },
      /** Another input took over: the list follows it, reports and settles. */
      takeOver: (scroller: HTMLElement) => {
        stop();
        scrolled(scroller);
      },
      /** A wheel event: whether it continues a stream to swallow. */
      wheel: (scroller: HTMLElement, timeMs: number): 'swallow' | 'take' => {
        const gap = timeMs - lastWheelMs;
        lastWheelMs = timeMs;
        if (swallowTimer !== null && gap < WHEEL_GAP_MS) {
          swallow(scroller);
          return 'swallow';
        }
        endSwallow(scroller);
        return 'take';
      },
    };
  });

  // A new row height or a rebuilt list: back to the same place, before paint.
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (scroller && rowHeight > 0) {
      motion.resized();
      scroller.scrollTop = position.current * rowHeight;
      motion.keepOn(scroller, Math.round(position.current));
    }
  }, [base, motion, rowHeight]);

  const jumpTo = useEffectEvent(() => {
    const scroller = scrollerRef.current;
    const measured = scroller !== null && rowHeight > 0;
    // A short window shows fewer weeks than the six a row is sized for.
    const rowsInView = measured
      ? Math.max(1, Math.floor(scroller.clientHeight / rowHeight))
      : MONTH_ROWS_IN_VIEW;
    const resting = measured ? motion.restingRows(scroller) : position.current;
    const target = monthScrollJump(base, focused, jump.kind, resting, rowsInView);
    if (target.kind === 'stay') {
      // The day is on screen (where a glide ends, while one runs): the
      // list stays, and the day keeps the focus, its month the title,
      // until a scroll brings another month into view (a picked Jan 1 in
      // December's last row stays Jan 1, for a new event too). A stream
      // still coasting would carry it off: it ends here.
      inView.current = monthAtScroll(base, resting).toString();
      if (measured) {
        motion.jumped(scroller);
        motion.keepOn(scroller, Math.round(resting));
      }
      return;
    }
    inView.current = monthAtScroll(
      target.kind === 'rebuild' ? target.base : base,
      target.row,
    ).toString();
    motion.stop();
    if (scroller) {
      motion.jumped(scroller);
    }
    if (target.kind === 'rebuild' || !scroller || rowHeight === 0) {
      position.current = target.row;
      setTopRow(target.row);
      if (target.kind === 'rebuild') {
        setBase(target.base);
        // The new list may rest at the old one's offset: no scroll event says so.
        onWeeks({
          first: monthScrollWeek(target.base, target.row),
          last: monthScrollWeek(target.base, target.row + rowsInView - 1).add({ days: 6 }),
        });
      }
      return;
    }
    const offset = Math.min(target.row * rowHeight, scroller.scrollHeight - scroller.clientHeight);
    if (target.kind === 'land' || prefersReducedMotion()) {
      position.current = offset / rowHeight;
      setTopRow(Math.floor(position.current));
      scroller.scrollTop = offset;
      motion.keepOn(scroller, target.row);
      return;
    }
    motion.glide(scroller, offset, Math.abs(offset - scroller.scrollTop) / rowHeight);
  });
  const handledJump = useRef(jump.count);
  useLayoutEffect(() => {
    if (jump.count !== handledJump.current) {
      handledJump.current = jump.count;
      jumpTo();
    }
  }, [jump.count]);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) {
      return;
    }
    let weeksKey = '';
    const sayWeeks = (height: number) => {
      const top = Math.round(position.current);
      const rows = Math.max(1, Math.floor(scroller.clientHeight / height));
      const { base: listBase } = latest.current;
      const key = `${listBase.toString()}|${String(top)}|${String(rows)}`;
      if (key !== weeksKey) {
        weeksKey = key;
        onWeeksLatest.current({
          first: monthScrollWeek(listBase, top),
          last: monthScrollWeek(listBase, top + rows - 1).add({ days: 6 }),
        });
      }
    };
    const onScroll = () => {
      const { rowHeight: height } = latest.current;
      if (height === 0) {
        return;
      }
      position.current = scroller.scrollTop / height;
      setTopRow(Math.floor(position.current));
      sayWeeks(height);
      motion.scrolled(scroller);
    };
    // The trackpad takes over from the list's own motion, unless it is a
    // stream that was coasting when a jump began.
    const onWheel = (event: WheelEvent) => {
      if (motion.wheel(scroller, event.timeStamp) === 'swallow') {
        event.preventDefault();
      } else {
        motion.takeOver(scroller);
      }
    };
    // So does a press on the scroll bar (on the scroller itself, not a
    // cell), and the list settles once it is let go.
    let holding = false;
    const onPointerDown = (event: PointerEvent) => {
      if (event.target === scroller) {
        holding = true;
        motion.hold(scroller, true);
      }
    };
    const onPointerUp = () => {
      if (holding) {
        holding = false;
        motion.hold(scroller, false);
      }
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    scroller.addEventListener('wheel', onWheel, { passive: false });
    scroller.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', onPointerUp, true);
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      scroller.removeEventListener('wheel', onWheel);
      scroller.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', onPointerUp, true);
      window.removeEventListener('pointercancel', onPointerUp, true);
      motion.stopAll(scroller);
    };
  }, [latest, motion, onWeeksLatest]);

  const first = Math.max(0, topRow - OVERSCAN_ROWS);
  const last = Math.min(MONTH_SCROLL_ROWS - 1, topRow + MONTH_ROWS_IN_VIEW + OVERSCAN_ROWS);
  return {
    base,
    rowHeight,
    /** The rows to draw, by index. */
    rows: Array.from({ length: Math.max(last - first + 1, 0) }, (_, index) => first + index),
    scrollerRef,
  };
};
