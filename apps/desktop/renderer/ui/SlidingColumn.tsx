import { type ReactNode, useEffect, useLayoutEffect, useRef } from 'react';
import { useMediaQuery } from '../useMediaQuery.ts';

/** How long a column takes to slide, and its curve: quick off the mark, settling softly. */
const SLIDE_MS = 240;
const SLIDE_EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
/** How long past its length a slide may run before its ghost goes anyway (a window drawing no frames). */
const GRACE_MS = 120;

/** What a ghost keeps of its content: nothing a spec or a lookup could take for the live column. */
const UNMARKED = ['data-testid', 'data-panel-kind'] as const;

/**
 * A column at the window's edge that slides open and shut: the sidebar on
 * the left, the panel and Today on the right. Its width moves, so the grid
 * beside it follows every frame, while the content keeps its own width,
 * pinned to the side away from the edge: it slides in from the edge
 * instead of being squeezed. Opened again mid-way, it turns round from
 * where it is.
 *
 * The content is mounted only while the column is open, as it was before
 * the slide: closing unmounts it at once, so its effects (an editor's
 * drafts on the grid among them) and its test ids go at the click. What
 * slides out is its last DOM, kept as a ghost (inert, hidden from
 * assistive tech, its test ids taken off) until the slide ends, or just
 * past its length should the window draw no frames. Under Reduce Motion
 * the column opens and shuts at once.
 */
export function SlidingColumn({
  children,
  edge,
  open,
  width,
}: {
  readonly children: ReactNode;
  /** The window edge it stands at: its content is pinned to the other side. */
  readonly edge: 'left' | 'right';
  readonly open: boolean;
  /** Its width when open, in px: the content's own width. */
  readonly width: number;
}) {
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)');
  // The content's wrapper, kept past its unmount: it is what the ghost shows.
  const content = useRef<HTMLDivElement | null>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(open);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const dropGhost = () => {
    clearTimeout(timer.current);
    ghost.current?.replaceChildren();
  };

  // Before paint, in the commit that took the content away: no frame without it.
  useLayoutEffect(() => {
    const closed = wasOpen.current && !open;
    wasOpen.current = open;
    const last = content.current;
    if (open || !closed || last === null) {
      dropGhost();
      return;
    }
    content.current = null;
    if (reduced) {
      return;
    }
    for (const element of [last, ...last.querySelectorAll(UNMARKED.map((a) => `[${a}]`).join())]) {
      for (const attribute of UNMARKED) {
        element.removeAttribute(attribute);
      }
    }
    ghost.current?.replaceChildren(last);
    timer.current = setTimeout(dropGhost, SLIDE_MS + GRACE_MS);
  }, [open, reduced]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const pinned = edge === 'left' ? { right: 0 } : { left: 0 };
  return (
    <div
      className={`relative flex h-full shrink-0 overflow-hidden ${edge === 'left' ? 'justify-end' : ''}`}
      data-column-open={open}
      onTransitionEnd={(event) => {
        if (event.target === event.currentTarget && !open) {
          dropGhost();
        }
      }}
      style={{
        transition: reduced ? 'none' : `width ${String(SLIDE_MS)}ms ${SLIDE_EASE}`,
        width: open ? width : 0,
      }}
    >
      {open ? (
        <div
          className="flex h-full shrink-0"
          ref={(node) => {
            if (node !== null) {
              content.current = node;
            }
          }}
          style={{ width }}
        >
          {children}
        </div>
      ) : null}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-y-0 flex"
        inert
        ref={ghost}
        style={{ ...pinned, width }}
      />
    </div>
  );
}
