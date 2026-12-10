import { type ReactNode, useEffect, useLayoutEffect, useRef } from 'react';
import { useMediaQuery } from '../useMediaQuery.ts';
import { isElement } from './domTargets.ts';

/** How long a column takes to slide, and its curve: quick off the mark, settling softly. */
const SLIDE_MS = 240;
const SLIDE_EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
/** How long past its length a slide may run before its ghost goes anyway (a window drawing no frames). */
const GRACE_MS = 120;

/**
 * The page's own rules, for a ghost drawn in a shadow root, which the
 * page's stylesheets don't reach. The theme's variables need none: they
 * are inherited through the host.
 */
const pageRules = (): CSSStyleSheet => {
  const rules: Array<string> = [];
  for (const source of document.styleSheets) {
    try {
      for (const rule of source.cssRules) {
        rules.push(rule.cssText);
      }
    } catch {
      // A sheet from another origin (a web font's) keeps its rules to itself.
      continue;
    }
  }
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(rules.join('\n'));
  return sheet;
};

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
 * slides out is its last DOM, kept as a ghost until the slide ends, or
 * just past its length should the window draw no frames: inert, hidden
 * from assistive tech, scrolled where it was left, and in a shadow root,
 * so no lookup of the page (a spec's, a button found by its text, an
 * `[inert]` pane) takes it for the live column.
 * While it moves, the column carries `data-sliding`: the e2e harness's
 * `locate` waits for none, since the grid beside it moves too. Under
 * Reduce Motion the column opens and shuts at once.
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
  const column = useRef<HTMLDivElement>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(open);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Where each scroller in the content was left: moved into the ghost, a
  // node is laid out afresh and would show its top.
  const scrolled = useRef(new WeakMap<Element, { readonly left: number; readonly top: number }>());

  /** The slide is over (or another takes its place): its ghost goes, and the column stands still. */
  const settle = () => {
    clearTimeout(timer.current);
    ghost.current?.shadowRoot?.replaceChildren();
    column.current?.removeAttribute('data-sliding');
  };

  // Before paint, in the commit that took the content away: no frame without it.
  useLayoutEffect(() => {
    const changed = wasOpen.current !== open;
    wasOpen.current = open;
    const last = content.current;
    if (!open) {
      content.current = null;
    }
    settle();
    if (!changed || reduced) {
      return;
    }
    column.current?.setAttribute('data-sliding', '');
    timer.current = setTimeout(settle, SLIDE_MS + GRACE_MS);
    const host = ghost.current;
    if (open || last === null || host === null) {
      return;
    }
    // Out of reach inside the shadow root, so no `[inert]` lookup of the page finds it.
    last.inert = true;
    last.setAttribute('aria-hidden', 'true');
    const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
    root.adoptedStyleSheets = [pageRules()];
    root.replaceChildren(last);
    for (const element of [last, ...last.querySelectorAll('*')]) {
      const at = scrolled.current.get(element);
      if (at !== undefined) {
        element.scrollTo(at.left, at.top);
      }
    }
  }, [open, reduced]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const pinned = edge === 'left' ? { right: 0 } : { left: 0 };
  return (
    <div
      className={`relative flex h-full shrink-0 overflow-hidden ${edge === 'left' ? 'justify-end' : ''}`}
      data-column-open={open}
      onTransitionEnd={(event) => {
        if (event.target === event.currentTarget) {
          settle();
        }
      }}
      ref={column}
      style={{
        transition: reduced ? 'none' : `width ${String(SLIDE_MS)}ms ${SLIDE_EASE}`,
        width: open ? width : 0,
      }}
    >
      {open ? (
        <div
          className="flex h-full shrink-0"
          onScrollCapture={(event) => {
            // Only an element inside the column scrolls through it.
            const { target } = event;
            if (isElement(target)) {
              scrolled.current.set(target, { left: target.scrollLeft, top: target.scrollTop });
            }
          }}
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
        className="pointer-events-none absolute inset-y-0 flex"
        ref={ghost}
        style={{ ...pinned, width }}
      />
    </div>
  );
}
