import { useLatest } from '@calendar/app-state';
import {
  MONTH_SCROLL_ROWS,
  monthAtScroll,
  monthScrollBase,
  monthScrollJump,
  monthScrollRow,
  Temporal,
} from '@calendar/core';
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';

/** Weeks the viewport shows: a row is a sixth of it. */
export const MONTH_ROWS_IN_VIEW = 6;
/** Rows drawn above and below the viewport, so a glide never shows a gap. */
const OVERSCAN_ROWS = 3;
/** A row never shrinks below a day number and two chips. */
const MIN_ROW_PX = 64;

// A glide to a month: quick for the next one, longer the farther it goes.
const GLIDE_BASE_MS = 240;
const GLIDE_ROW_MS = 12;
const GLIDE_MAX_MS = 400;
/** Quiet after the last scroll that counts as the list at rest. */
const SCROLL_REST_MS = 150;
/** The settle onto the nearest week. */
const SETTLE_MS = 200;

const easeOutCubic = (t: number): number => 1 - (1 - t) ** 3;

const prefersReducedMotion = (): boolean =>
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * The month view's list of weeks (core `monthScroll`): the scroller
 * scrolls natively, so a trackpad moves it 1:1 with its momentum, and once
 * it rests it settles onto the nearest week with an ease-out. (Not CSS
 * snapping: Chromium re-snaps to the row it last snapped to when rows
 * mount and unmount, which threw the list's own jumps off by rows.) Only the rows near the viewport are
 * drawn. The month in view goes up through `onShowMonth` as the title's;
 * a jump (the arrows, Today, a picked day) scrolls the list to the
 * focused month, and the months it glides past stay unreported.
 */
export const useMonthScroll = ({
  focused,
  jumps,
  onShowMonth,
}: {
  focused: Temporal.PlainDate;
  /** Bumped each time the view is sent to `focused` (the navigation's `jumps`). */
  jumps: number;
  onShowMonth: (month: Temporal.PlainYearMonth) => void;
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
  // The month the title names, as the list last reported or was sent to.
  const shown = useRef(opening.month);
  const onShowMonthLatest = useLatest(onShowMonth);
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

  // A new row height or a rebuilt list: back to the same place, before paint.
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (scroller && rowHeight > 0) {
      scroller.scrollTop = position.current * rowHeight;
    }
  }, [base, rowHeight]);

  // The list's own motion: the glide to a month the title moved to, and
  // the settle onto a week once scrolling goes quiet, both eased by hand.
  // What a glide passes is not reported; where it lands is.
  const [motion] = useState(() => {
    let frame: number | null = null;
    let settleTimer: ReturnType<typeof setTimeout> | null = null;
    const report = () => {
      const month = monthAtScroll(latest.current.base, position.current);
      if (month.toString() !== shown.current) {
        shown.current = month.toString();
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
      const from = scroller.scrollTop;
      const startedAt = performance.now();
      const step = (nowMs: number) => {
        const t = Math.min((nowMs - startedAt) / durationMs, 1);
        scroller.scrollTop = from + (to - from) * easeOutCubic(t);
        if (t < 1) {
          frame = requestAnimationFrame(step);
          return;
        }
        frame = null;
        report();
      };
      frame = requestAnimationFrame(step);
    };
    return {
      /** Glides to `to`, `rows` rows away. */
      glide: (scroller: HTMLElement, to: number, rows: number) =>
        glide(scroller, to, Math.min(GLIDE_BASE_MS + GLIDE_ROW_MS * rows, GLIDE_MAX_MS)),
      /** The list scrolled: report it unless a glide moved it, and settle once it rests. */
      scrolled: (scroller: HTMLElement) => {
        if (frame !== null) {
          return;
        }
        report();
        if (settleTimer !== null) {
          clearTimeout(settleTimer);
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
      },
      stop,
    };
  });

  const jumpTo = useEffectEvent(() => {
    const month = Temporal.PlainYearMonth.from(focused);
    shown.current = month.toString();
    const scroller = scrollerRef.current;
    const jump = monthScrollJump(base, month, position.current, MONTH_ROWS_IN_VIEW);
    motion.stop();
    if (jump.kind === 'rebuild' || !scroller || rowHeight === 0) {
      position.current = jump.row;
      setTopRow(jump.row);
      if (jump.kind === 'rebuild') {
        setBase(jump.base);
      }
      return;
    }
    const target = Math.min(jump.row * rowHeight, scroller.scrollHeight - scroller.clientHeight);
    if (jump.kind === 'land' || prefersReducedMotion()) {
      position.current = target / rowHeight;
      setTopRow(Math.floor(position.current));
      scroller.scrollTop = target;
      return;
    }
    motion.glide(scroller, target, Math.abs(target - scroller.scrollTop) / rowHeight);
  });
  // Sent to the focused day: to its month's first row, also when the list
  // already titles that month (Today after scrolling within it).
  const handledJumps = useRef(jumps);
  useLayoutEffect(() => {
    if (jumps !== handledJumps.current) {
      handledJumps.current = jumps;
      jumpTo();
    }
  }, [jumps]);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) {
      return;
    }
    const onScroll = () => {
      const { rowHeight: height } = latest.current;
      if (height === 0) {
        return;
      }
      position.current = scroller.scrollTop / height;
      setTopRow(Math.floor(position.current));
      motion.scrolled(scroller);
    };
    // The trackpad, the scroll bar or the keys take over from the list's
    // own motion; it settles again once they let go.
    const takeOver = () => motion.stop();
    const inputs = ['keydown', 'pointerdown', 'wheel'] as const;
    scroller.addEventListener('scroll', onScroll, { passive: true });
    for (const type of inputs) {
      scroller.addEventListener(type, takeOver, { passive: true });
    }
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      for (const type of inputs) {
        scroller.removeEventListener(type, takeOver);
      }
      motion.stop();
    };
  }, [latest, motion]);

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
