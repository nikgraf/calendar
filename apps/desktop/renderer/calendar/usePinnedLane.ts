import { interpolatePages } from '@calendar/core';
import { type RefObject, useEffect, useState } from 'react';

/** What the lane's height is read from: one render's pages and the pan's live offset. */
export interface LaneGeometry {
  /** The days on screen (first day and count): another means the person navigated. */
  readonly days: string;
  /** One visible day's width in px. */
  readonly dayWidth: number;
  /** The strip's offset as `--pan-x` shows it now. */
  readonly offset: () => number;
  /** Per page of the strip (`pageMaxima` order): the scrolled box inside the lane, every row the page needs. */
  readonly pageContent: ReadonlyArray<number>;
  /** Per page of the strip: the lane itself, capped where it scrolls. */
  readonly pageLane: ReadonlyArray<number>;
  /** The page on screen at rest: the strip column of the first visible day. */
  readonly restPage: number;
}

/**
 * Sizes the all-day lane to the days on screen, blended mid-pan, and keeps
 * the timed grid where it is while the lane changes: each change in the
 * lane's height goes into the grid's `scrollTop` as well, so the hours and
 * events hold still and only the lane's lower edge moves over them. Only
 * with the grid scrolled to its top, where there is nothing above to
 * uncover, does a shrinking lane pull the grid up.
 *
 * Until the person first moves the grid (scrolls it, pans, or goes to
 * other days), the grid keeps the hour it opened on at its top instead:
 * the lane fills in as the window's data arrives, after the grid's
 * opening scroll, and holding the grid then would hide that hour under it.
 *
 * Imperative, as the pan is: a wheel event or a settle frame moves the
 * strip without a render, and the lane follows in the same frame
 * (`follow`, the pan's `onPan`). A render hands over its pages through
 * `sync`, in a layout effect after the pan's own, which re-anchors the
 * offset to the render's days first.
 */
export const usePinnedLane = ({
  contentRef,
  laneRef,
  scrollerRef,
}: {
  /** The box inside the lane's scroller, as tall as the rows it holds. */
  contentRef: RefObject<HTMLElement | null>;
  laneRef: RefObject<HTMLElement | null>;
  /** The timed grid's scroller. */
  scrollerRef: RefObject<HTMLElement | null>;
}) => {
  const [pinned] = useState(() => {
    let geometry: LaneGeometry | null = null;
    // The height last written: the grid moves by the difference.
    let applied: number | null = null;
    // The person has moved the grid: from now on it holds still.
    let anchored = false;
    const apply = () => {
      const lane = laneRef.current;
      const content = contentRef.current;
      if (geometry === null || lane === null || content === null) {
        return;
      }
      const { dayWidth, offset, pageContent, pageLane, restPage } = geometry;
      // The strip moves right as the pan goes back in time, so the page at
      // the viewport's left edge sits that many columns before the rest page.
      const position = dayWidth > 0 ? restPage - offset() / dayWidth : restPage;
      // Whole pixels, so the grid's scrollTop never gathers a fraction.
      const height = Math.round(interpolatePages(pageLane, position));
      content.style.height = `${String(Math.round(interpolatePages(pageContent, position)))}px`;
      if (height === applied) {
        return;
      }
      lane.style.height = `${String(height)}px`;
      const scroller = scrollerRef.current;
      if (anchored && applied !== null && scroller !== null) {
        // After the height: the scroller's range is the new one, so a
        // grid scrolled to its end stays at its end.
        scroller.scrollTop += height - applied;
      }
      applied = height;
    };
    const anchor = () => {
      anchored = true;
    };
    return {
      anchor,
      /** The pan drew an offset: the person is moving the strip. */
      follow: () => {
        anchored = true;
        apply();
      },
      sync: (next: LaneGeometry) => {
        if (geometry !== null && geometry.days !== next.days) {
          anchored = true;
        }
        geometry = next;
        apply();
      },
    };
  });
  // A scroll by wheel, scrollbar or key anchors the grid; the opening
  // scroll and the lane's own adjustments come from code, not from these.
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (scroller === null) {
      return;
    }
    for (const type of ['wheel', 'pointerdown', 'keydown'] as const) {
      scroller.addEventListener(type, pinned.anchor, { passive: true });
    }
    return () => {
      for (const type of ['wheel', 'pointerdown', 'keydown'] as const) {
        scroller.removeEventListener(type, pinned.anchor);
      }
    };
  }, [pinned, scrollerRef]);
  return pinned;
};
