import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { openDialogLayer } from '../Dialog.tsx';
import { FocusTrap } from './FocusTrap.tsx';
import {
  type PopoverAnchor,
  type PopoverArrow,
  popoverTop,
  type ScreenPoint,
  topOffPointer,
} from './popoverPlacement.ts';

/** How far the arrow's square reaches out of the panel: its middle sits on the panel's border. */
const ARROW_OUT = -6;
/** Half the arrow's square (`size-2.5`), in px. */
const ARROW_HALF = 5;
/** The nearest the arrow comes to a corner of the panel, in px. */
const ARROW_INSET = 14;

/** The arrow's offset along an edge, its middle `offset` px in, kept clear of the panel's corners. */
const within = (offset: number): string =>
  `clamp(${String(ARROW_INSET)}px, ${String(offset - ARROW_HALF)}px, calc(100% - ${String(ARROW_INSET + 2 * ARROW_HALF)}px))`;

/**
 * The arrow's place on the panel: on the side facing the opener for a
 * point beside the panel (`y`), on its bottom or top for one over or
 * under it (`x`). A square turned a quarter, in the panel's fill, with
 * the panel's border on its two outer edges.
 */
const arrowLook = (
  arrow: PopoverArrow,
  align: 'end' | 'start',
  anchor: PopoverAnchor,
  top: number,
): { readonly className: string; readonly style: CSSProperties } => {
  if ('y' in arrow) {
    return align === 'start'
      ? { className: 'border-b border-l', style: { left: ARROW_OUT, top: within(arrow.y - top) } }
      : { className: 'border-t border-r', style: { right: ARROW_OUT, top: within(arrow.y - top) } };
  }
  const across =
    align === 'start'
      ? { left: within(arrow.x - anchor.x) }
      : { right: within(anchor.x - arrow.x) };
  // The panel sits over its opener when it ended up above the point it was asked to open at.
  return top < anchor.y
    ? { className: 'border-r border-b', style: { ...across, bottom: ARROW_OUT } }
    : { className: 'border-t border-l', style: { ...across, top: ARROW_OUT } };
};

/**
 * A small panel anchored at a screen point, over a transparent backdrop
 * that closes it (so does Escape). Fixed-positioned, so a scrolling
 * parent cannot clip it — the Getting started card's menu, a search
 * filter's choices, the calendar color picker in Settings › Accounts.
 * The window cannot clip it either: with no room under its opener it
 * opens above (`popoverTop`). One that asks about something points at it
 * with an arrow (`arrow`), and can keep off the pointer (`pointer`). The
 * keyboard stays inside while it is open (`FocusTrap`) and goes back to
 * the opener when it closes. The backdrop's name is what tests and
 * screen readers see, so it is required.
 */
export function Popover({
  align = 'start',
  anchor,
  arrow,
  children,
  className = '',
  closeLabel,
  label,
  onClose,
  pointer = null,
}: {
  /** 'end': the panel's right edge at `anchor.x`, for an opener at the end of a row. */
  readonly align?: 'end' | 'start';
  /** Where the panel opens (`PopoverAnchor`); null = closed. */
  readonly anchor: PopoverAnchor | null;
  /** What the panel points at, with an arrow on the edge facing it; none without. */
  readonly arrow?: PopoverArrow | undefined;
  readonly children: ReactNode;
  readonly className?: string;
  readonly closeLabel: string;
  readonly label: string;
  readonly onClose: () => void;
  /**
   * Where the pointer rested as this was asked for, by a key: the panel
   * does not open under it (`topOffPointer`), so a click that comes too
   * late or twice cannot land on an answer. Not where the pointer is now:
   * the panel would run from the hand that goes to answer it.
   */
  readonly pointer?: ScreenPoint | null | undefined;
}) {
  const open = anchor !== null;
  const panelRef = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState<number | null>(null);
  // Callers pass inline closures; the layer is registered once per opening.
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  // On the dialog stack, like the modals: Escape reaches the topmost
  // surface only, so a picker over an editor closes alone, and the
  // calendar's own Escape (which leaves the side panel) stands back. A
  // new settings pane closes it too: the old pane is only hidden, and a
  // picker left open in it would take the next Escape from the new one.
  useEffect(() => {
    if (!open) {
      return;
    }
    const close = () => onCloseRef.current();
    window.addEventListener('hashchange', close);
    const closeLayer = openDialogLayer(50, close);
    return () => {
      window.removeEventListener('hashchange', close);
      closeLayer();
    };
  }, [open]);

  // Measured before paint, and again whenever the panel's content or the
  // window resizes: a window made shorter would leave the panel's end
  // past its bottom.
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!anchor || !panel) {
      setTop(null);
      return;
    }
    const place = () => {
      const height = panel.offsetHeight;
      const opened = popoverTop(anchor, height, window.innerHeight);
      const { left, right } = panel.getBoundingClientRect();
      setTop(
        pointer && pointer.x >= left && pointer.x <= right
          ? topOffPointer(opened, height, window.innerHeight, pointer.y)
          : opened,
      );
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(panel);
    window.addEventListener('resize', place);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', place);
    };
  }, [anchor, pointer]);

  if (!anchor) {
    return null;
  }
  // Drawn once the panel is measured: before that its side is not known.
  const arrowAt = arrow && top !== null ? arrowLook(arrow, align, anchor, top) : null;
  return (
    <>
      <button
        aria-label={closeLabel}
        className="fixed inset-0 z-40 cursor-default"
        onClick={onClose}
        type="button"
      />
      <FocusTrap panelRef={panelRef}>
        <div
          aria-label={label}
          className={`fixed z-50 rounded-popover border border-hairline bg-surface-raised p-2 shadow-xl outline-none ${className}`}
          ref={panelRef}
          role="dialog"
          style={
            align === 'end'
              ? // `right`, not a left edge shifted back: a panel whose left edge
                // sits by the window's right would shrink to the sliver left.
                { right: document.documentElement.clientWidth - anchor.x, top: top ?? anchor.y }
              : { left: anchor.x, top: top ?? anchor.y }
          }
          tabIndex={-1}
        >
          {arrowAt ? (
            <span
              aria-hidden
              className={`pointer-events-none absolute size-2.5 rotate-45 border-hairline bg-surface-raised ${arrowAt.className}`}
              style={arrowAt.style}
            />
          ) : null}
          {children}
        </div>
      </FocusTrap>
    </>
  );
}
