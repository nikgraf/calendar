import { interpolatePages } from '@calendar/core';
import { type RefObject, useState } from 'react';
import type { GridAnchor } from './gridAnchor.ts';

/** What the lane's height is read from: one render's pages and the pan's live offset. */
export interface LaneGeometry {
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
 * That holds while the person chose the grid's position last
 * (`GridAnchor`). After code scrolled it (the opening scroll, a search
 * result), each change of the lane scrolls it to the code's offset again,
 * so the hour it chose stays at the grid's top: the lane fills in as the
 * days' data arrives, after the scroll, and holding the grid then would
 * hide that hour under it.
 *
 * Imperative, as the pan is: a wheel event or a settle frame moves the
 * strip without a render, and the lane follows in the same frame
 * (`follow`, the pan's `onPan`). A render hands over its pages through
 * `sync`, in a layout effect after the pan's own, which re-anchors the
 * offset to the render's days first.
 */
export const usePinnedLane = ({
  anchor,
  contentRef,
  laneRef,
  scrollerRef,
}: {
  anchor: GridAnchor;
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
      const scroller = scrollerRef.current;
      // Read before the height changes: the read after it would come back
      // already clamped to the new range, and a grid scrolled to its end
      // would then move by the difference twice.
      const scrollTop = scroller?.scrollTop ?? 0;
      lane.style.height = `${String(height)}px`;
      const codeTop = anchor.codeTop();
      if (applied !== null && scroller !== null) {
        // Within the new range, which grew or shrank by as much: a grid
        // scrolled to its end stays at its end.
        scroller.scrollTop = codeTop ?? scrollTop + height - applied;
      }
      applied = height;
    };
    return {
      /** The pan drew an offset. */
      follow: apply,
      sync: (next: LaneGeometry) => {
        geometry = next;
        apply();
      },
    };
  });
  return pinned;
};
