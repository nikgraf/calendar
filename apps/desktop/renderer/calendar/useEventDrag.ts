import { commitTaskDrop, type DraftOccurrence, useGuardedMutations } from '@calendar/app-state';
import {
  dayColumnAt,
  daysBetweenPlainDates,
  type DraftShift,
  type DropTarget,
  dropTargetAt,
  EDGE_SCROLL_HOURS_PER_SECOND,
  EDGE_SCROLL_IDLE,
  type EdgeScrollState,
  edgeScrollStep,
  minutesWithinDay,
  moveEventTimes,
  moveTimedTask,
  resizeEventEnd,
  snapMinutes,
  type EventRecord,
  type TaskRecord,
  type Temporal,
} from '@calendar/core';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from 'react';
import { isRepeatedClick } from '../ui/firstClick.ts';
import { DRAG_THRESHOLD_PX } from './dragThreshold.ts';

/** How deep the band along the grid's top and bottom edge is that scrolls a drag. */
const EDGE_SCROLL_ZONE_PX = 40;
/** The longest frame the edge scroll moves by, so a stalled frame never jumps the grid. */
const EDGE_SCROLL_MAX_FRAME_MS = 50;

export type DragMode = 'move' | 'resize';
/**
 * Where a task drag started: its timed block in the grid, its chip in the
 * all-day lane, or its row in the side panel's inbox (which has no place
 * on the grid: a ghost follows the pointer instead).
 */
export type TaskDragOrigin = 'grid' | 'lane' | 'panel';

/** Which block is being dragged, and how. Changes twice per drag. */
export interface DragPreview {
  /** Set for task drags: which lane the chip came from. */
  readonly from?: TaskDragOrigin;
  readonly itemKey: string;
  /** Set for task drags: what the ghost of a panel drag shows. */
  readonly label?: string;
  readonly mode: DragMode;
}

/** The pointer, in viewport coordinates, while a panel row is dragged. */
export interface DragPointer {
  readonly x: number;
  readonly y: number;
}

/** The live offsets of that drag. Published per pointermove, outside React state. */
export interface DragDeltas {
  readonly deltaDays: number;
  readonly deltaMinutes: number;
  /** Where a dragged task chip would land now; null outside the lane and grid. Events ignore it. */
  readonly target: DropTarget | null;
}

/** Listener key for the drop indicators: notified on every pointermove of a task drag. */
const DROP_TARGET_KEY = 'drop-target';
/** Listener key for the panel drag's ghost: notified on every pointermove of one. */
const GHOST_KEY = 'ghost';

const NO_DELTAS: DragDeltas = { deltaDays: 0, deltaMinutes: 0, target: null };

const sameTarget = (a: DropTarget | null, b: DropTarget | null): boolean =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.kind === b.kind &&
    a.dayIndex === b.dayIndex &&
    (a.kind !== 'timed' || b.kind !== 'timed' || a.minute === b.minute));

/** Columns of the rendered strip, both included. */
export interface VisibleColumns {
  readonly first: number;
  readonly last: number;
}

interface DragOrigin {
  active: boolean;
  /** Which grid edges this drag may scroll (`edgeScrollStep`). */
  edge: EdgeScrollState;
  readonly itemKey: string;
  /** The pointer's last position: the edge scroll re-judges the drag from it while the grid moves under a still pointer. */
  lastClientX: number;
  lastClientY: number;
  readonly mode: DragMode;
  /** Other days came on screen since the press: a block's can still click, but no longer drag. */
  paged: boolean;
  readonly pointerId: number;
  /** The second press of a double click: it drags, but its click is the first's. */
  repeated: boolean;
  readonly startClientX: number;
  readonly startClientY: number;
  /** The grid's scroll offset at the press: a scroll since then moves the drag by as much as the pointer. */
  readonly startScrollTop: number;
  readonly target:
    | {
        /** The strip column the press landed in. */
        readonly column: number;
        readonly kind: 'draft';
        readonly occurrence: DraftOccurrence;
        readonly readOnly: false;
      }
    | { readonly event: EventRecord; readonly kind: 'event'; readonly readOnly: boolean }
    | {
        /** The strip column the chip or block started in. */
        readonly dayIndex: number;
        readonly from: TaskDragOrigin;
        readonly kind: 'task';
        readonly readOnly: boolean;
        readonly task: TaskRecord;
      };
}

// Recurring instances are draggable too — a drag commits a single-instance
// override. All-day chips stay fixed, and nothing in a calendar or list we
// cannot write moves.
const isDraggable = (origin: DragOrigin): boolean =>
  !origin.paged &&
  !origin.target.readOnly &&
  (origin.target.kind !== 'event' ||
    (!origin.target.event.isAllDay && !origin.target.event.recurrence));

/** The days an all-day draft covers. */
const daysCovered = ({ endDate, startDate }: DraftOccurrence): number =>
  startDate === undefined || endDate === undefined ? 1 : daysBetweenPlainDates(startDate, endDate);

/**
 * Pointer-event drag for week/day event blocks: vertical movement shifts
 * time (15-minute snap), horizontal movement shifts days (move mode only),
 * the bottom edge resizes. Below the movement threshold a pointerup counts
 * as a click.
 *
 * Task chips also drag between the all-day lane and the grid: their drop is
 * judged by where the pointer is released (`DragDeltas.target`), so a lane
 * chip can take a time and a timed block can lose one.
 *
 * The editor's focused draft drags as an event does, to the days on screen
 * only: its drop goes to the form (`onDraftShift`), which is still open
 * beside it. An all-day one moves along the lane, and its end is dragged
 * over more days.
 *
 * Held near the grid's top or bottom edge, a drag scrolls the grid
 * (`edgeScrollStep`), and every offset counts the scroll since the press,
 * so a slot off screen is reachable and the wheel mid-drag moves nothing
 * out from under the pointer.
 *
 * Only `preview` (which block, which mode) is React state; the per-move
 * offsets go through a tiny external store so the dragged block alone
 * re-renders per pointermove — the grid used to re-lay out every column on
 * each one.
 */
export const useEventDrag = ({
  gridRef,
  hourHeight,
  isEventReadOnly,
  laneRef,
  onDraftShift,
  onEventClick,
  onTaskClick,
  scrollerRef,
  strip,
  timeZone,
  visible,
}: {
  /** The timed strip: its rect gives the column width and where minute 0 sits. */
  gridRef: RefObject<HTMLDivElement | null>;
  hourHeight: number;
  /** An event in a calendar we cannot write opens on click but never drags. */
  isEventReadOnly: (event: EventRecord) => boolean;
  /** The all-day lane; a release inside it drops as all-day. */
  laneRef: RefObject<HTMLDivElement | null>;
  /** The editor's draft was dragged and let go. */
  onDraftShift: (draftId: string, shift: DraftShift) => void;
  onEventClick: (event: EventRecord) => void;
  onTaskClick: (task: TaskRecord) => void;
  /** The grid's vertical scroller: the visible extent a release counts inside. */
  scrollerRef: RefObject<HTMLDivElement | null>;
  /** The rendered day columns, buffer included. */
  strip: ReadonlyArray<Temporal.PlainDate>;
  /** The zone the grid draws in: a drop lands on its row there. */
  timeZone: string;
  /** The strip columns on screen, first and last. */
  visible: VisibleColumns;
}) => {
  const { updateEvent, updateRecurring, updateTask } = useGuardedMutations();
  const [preview, setPreview] = useState<DragPreview | null>(null);
  const originRef = useRef<DragOrigin | null>(null);
  const deltasRef = useRef<DragDeltas>(NO_DELTAS);
  const activeItemKeyRef = useRef<string | null>(null);
  const listenersRef = useRef(new Map<string, Set<() => void>>());
  const publishDeltas = (next: DragDeltas) => {
    const current = deltasRef.current;
    if (
      current.deltaDays === next.deltaDays &&
      current.deltaMinutes === next.deltaMinutes &&
      sameTarget(current.target, next.target)
    ) {
      return;
    }
    deltasRef.current = next;
    const activeListeners =
      activeItemKeyRef.current === null
        ? undefined
        : listenersRef.current.get(activeItemKeyRef.current);
    for (const listener of activeListeners ?? []) {
      listener();
    }
    for (const listener of listenersRef.current.get(DROP_TARGET_KEY) ?? []) {
      listener();
    }
  };
  const subscribeDeltas = useCallback((itemKey: string, listener: () => void) => {
    const listeners = listenersRef.current.get(itemKey) ?? new Set<() => void>();
    listeners.add(listener);
    listenersRef.current.set(itemKey, listeners);
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) {
        listenersRef.current.delete(itemKey);
      }
    };
  }, []);
  const getDeltas = useCallback(() => deltasRef.current, []);
  const pointerRef = useRef<DragPointer | null>(null);
  const publishPointer = (next: DragPointer | null) => {
    if (next === pointerRef.current) {
      return;
    }
    pointerRef.current = next;
    for (const listener of listenersRef.current.get(GHOST_KEY) ?? []) {
      listener();
    }
  };
  const getPointer = useCallback(() => pointerRef.current, []);
  // Suppresses the day column's slot-click that follows a drag's pointerup.
  const suppressClickRef = useRef(false);
  // The edge scroll's next frame while a drag is under way, and what it
  // carries from one frame to the next: the time, the sub-pixel remainder
  // and the scroll offset the drag was last judged at.
  const edgeFrameRef = useRef<number | null>(null);
  const edgeLoopRef = useRef({ carry: 0, scrollTop: 0, time: 0 });
  const stopEdgeScroll = () => {
    if (edgeFrameRef.current !== null) {
      cancelAnimationFrame(edgeFrameRef.current);
      edgeFrameRef.current = null;
    }
  };

  /** Ends a press without changing anything: Escape, a cancelled pointer, a lost capture. */
  const abandonPress = () => {
    // The abandoned release still emits a click — keep it from falling
    // through to the day column's slot-click. A press that never moved, or
    // cannot (a read-only event), clicks too.
    if (originRef.current) {
      suppressClickRef.current = true;
    }
    originRef.current = null;
    stopEdgeScroll();
    setPreview(null);
    publishDeltas(NO_DELTAS);
    publishPointer(null);
    activeItemKeyRef.current = null;
  };

  useEffect(() => {
    const onKeyDown = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key === 'Escape' && originRef.current) {
        abandonPress();
      }
    };
    // An open editor takes Escape too: a draft's drag ends, not its editor.
    // Captured here, ahead of the app's own Escape.
    const onDraftEscape = (keyEvent: KeyboardEvent) => {
      const origin = originRef.current;
      if (keyEvent.key === 'Escape' && origin?.active && origin.target.kind === 'draft') {
        keyEvent.preventDefault();
        keyEvent.stopPropagation();
        abandonPress();
      }
    };
    // Enter and Space open the focused block, chip or row, and a press
    // focuses what it lands on: hit mid-drag, they would open its editor,
    // whose panel narrows the grid under the pointer and so moves the drop.
    // Captured here, ahead of the item's own key handler.
    const onActivationKey = (keyEvent: KeyboardEvent) => {
      if (originRef.current && (keyEvent.key === 'Enter' || keyEvent.key === ' ')) {
        keyEvent.preventDefault();
        keyEvent.stopPropagation();
      }
    };
    // A capture lost without a pointerup (the button went up where the item
    // never heard it: a second mouse or trackpad moving mid-drag does that)
    // would leave the press lifted, holding its drop indicator and the wheel
    // pan, until the next one. A release ends the press before its capture
    // goes, so only an abandoned press gets here.
    const onLostCapture = (pointerEvent: PointerEvent) => {
      if (originRef.current?.pointerId === pointerEvent.pointerId) {
        abandonPress();
      }
    };
    // A release no item handled: the pressed one left the page before the
    // mouse moved at all (deleted, its list closed, its day paged away), and
    // a capture that never came into force is not reported lost. The items'
    // own handlers run first; anything still here is stale, and would keep
    // Enter and Space from every field.
    const onStrayRelease = (pointerEvent: PointerEvent) => {
      if (originRef.current?.pointerId === pointerEvent.pointerId) {
        abandonPress();
      }
    };
    // A suppressed click belongs to the gesture that set it. A cancelled
    // pointer usually never delivers its click, so a new press clears the
    // flag instead of letting it swallow the user's next, unrelated click.
    const onPressStart = () => {
      suppressClickRef.current = false;
    };
    // What a click opens can put another item under the pointer, which the
    // second click of a double click would open instead. Only the press's
    // mousedown, right after its pointerdown, says which click it is.
    const onRepeatedPress = (mouse: MouseEvent) => {
      if (originRef.current && isRepeatedClick(mouse)) {
        originRef.current.repeated = true;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keydown', onDraftEscape, true);
    window.addEventListener('keydown', onActivationKey, true);
    window.addEventListener('lostpointercapture', onLostCapture, true);
    window.addEventListener('mousedown', onRepeatedPress, true);
    window.addEventListener('pointerdown', onPressStart, true);
    window.addEventListener('pointerup', onStrayRelease);
    return () => {
      if (edgeFrameRef.current !== null) {
        cancelAnimationFrame(edgeFrameRef.current);
      }
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keydown', onDraftEscape, true);
      window.removeEventListener('keydown', onActivationKey, true);
      window.removeEventListener('lostpointercapture', onLostCapture, true);
      window.removeEventListener('mousedown', onRepeatedPress, true);
      window.removeEventListener('pointerdown', onPressStart, true);
      window.removeEventListener('pointerup', onStrayRelease);
    };
  }, []);

  // A block's drag counts days from the column it was pressed in: a page
  // turned mid-drag would leave the pointer over other days than its drop,
  // so the drag ends, and a press that has not moved yet can only click.
  // A lane chip or a panel row drops where the pointer is, and goes on for
  // as long as it is drawn.
  const firstShown = strip[visible.first]?.toString();
  useEffect(
    () => () => {
      const origin = originRef.current;
      if (!origin || (origin.target.kind === 'task' && origin.target.from !== 'grid')) {
        return;
      }
      if (origin.active) {
        abandonPress();
      } else {
        origin.paged = true;
      }
    },
    [firstShown],
  );

  /** The lane or grid slot under the pointer, in viewport coordinates. */
  const targetAt = (clientX: number, clientY: number): DropTarget | null => {
    const grid = gridRef.current?.getBoundingClientRect();
    const lane = laneRef.current?.getBoundingClientRect();
    const scroller = scrollerRef.current?.getBoundingClientRect();
    if (!grid || !lane || !scroller) {
      return null;
    }
    return dropTargetAt(clientX, clientY, {
      columnWidth: grid.width / strip.length,
      dayCount: strip.length,
      grid: { bottom: scroller.bottom, top: scroller.top },
      // The strip scrolls with its content, so its top is minute 0.
      gridContentTop: grid.top,
      hourHeight,
      lane: { bottom: lane.bottom, top: lane.top },
      stripLeft: grid.left,
    });
  };

  /**
   * `dropTargetAt` clamps the pointer into the nearest column, which a chip
   * dragged along the lane past its edge wants. A panel row has no column
   * of its own: released over the panel or the sidebar it must stay put,
   * so its pointer has to be over the calendar (the scroller's width, the
   * lane above included) to count.
   */
  const insideCalendar = (origin: DragOrigin, clientX: number): boolean => {
    if (origin.target.kind !== 'task' || origin.target.from !== 'panel') {
      return true;
    }
    const scroller = scrollerRef.current?.getBoundingClientRect();
    return scroller !== undefined && clientX >= scroller.left && clientX <= scroller.right;
  };

  /**
   * The days a draft's drag spans. It stays on the days on screen: let go
   * over the sidebar or the panel, it would be out of sight while its
   * editor is open. A move goes by whole columns from its press, as an
   * event's does; a stretched end is the column under the pointer.
   */
  const draftDays = (
    { mode, startClientX }: DragOrigin,
    { column, occurrence }: { readonly column: number; readonly occurrence: DraftOccurrence },
    clientX: number,
  ): number => {
    const grid = gridRef.current?.getBoundingClientRect();
    if (!grid || grid.width <= 0 || (mode === 'resize' && !occurrence.isAllDay)) {
      return 0;
    }
    const columnWidth = grid.width / strip.length;
    if (mode === 'resize') {
      const last = dayColumnAt(clientX, { columnWidth, ...visible, stripLeft: grid.left });
      return Math.max(last - column, 1 - daysCovered(occurrence));
    }
    // Its rule says which days a repeating draft is on.
    if (occurrence.repeats) {
      return 0;
    }
    const days = Math.round((clientX - startClientX) / columnWidth);
    return Math.min(Math.max(days, visible.first - column), visible.last - column);
  };

  const deltasFor = (origin: DragOrigin, clientX: number, clientY: number): DragDeltas => {
    // The block is drawn in the scrolled content: a scroll since the press
    // (the edge scroll, the wheel) moves it as far as the pointer would.
    const scrolled =
      (scrollerRef.current?.scrollTop ?? origin.startScrollTop) - origin.startScrollTop;
    const deltaMinutes = snapMinutes(
      ((clientY - origin.startClientY + scrolled) / hourHeight) * 60,
    );
    if (origin.target.kind === 'draft') {
      const deltaDays = draftDays(origin, origin.target, clientX);
      const { isAllDay, startTime } = origin.target.occurrence;
      if (isAllDay) {
        return { deltaDays, deltaMinutes: 0, target: null };
      }
      return {
        deltaDays,
        deltaMinutes:
          origin.mode === 'move' ? minutesWithinDay(startTime, deltaMinutes) : deltaMinutes,
        target: null,
      };
    }
    if (origin.mode === 'resize') {
      return { deltaDays: 0, deltaMinutes, target: null };
    }
    const grid = gridRef.current?.getBoundingClientRect();
    const dayWidth = grid ? grid.width / strip.length : 0;
    const deltaDays = dayWidth > 0 ? Math.round((clientX - origin.startClientX) / dayWidth) : 0;
    const pointed =
      origin.target.kind === 'task' && insideCalendar(origin, clientX)
        ? targetAt(clientX, clientY)
        : null;
    // A block dragged from the grid moves by whole columns from where it
    // was pressed (it is drawn that way), so its drop day follows the same
    // delta rather than the column under the pointer — the two differ when
    // the press was off-centre. A lane chip instead follows the pointer's
    // column, and its preview shifts to match (AllDayTaskChip).
    const target =
      pointed !== null && origin.target.kind === 'task' && origin.target.from === 'grid'
        ? {
            ...pointed,
            dayIndex: Math.min(Math.max(origin.target.dayIndex + deltaDays, 0), strip.length - 1),
          }
        : pointed;
    return { deltaDays, deltaMinutes, target };
  };

  /** The edge scroll at the pointer's last position; none for what stays in the lane, nor while a panel row is outside the calendar. */
  const edgeStepAt = (origin: DragOrigin) => {
    const scroller = scrollerRef.current?.getBoundingClientRect();
    const inLane = origin.target.kind === 'draft' && origin.target.occurrence.isAllDay;
    if (!scroller || inLane || !insideCalendar(origin, origin.lastClientX)) {
      return { state: origin.edge, velocity: 0 };
    }
    return edgeScrollStep(
      origin.edge,
      origin.lastClientY,
      scroller,
      EDGE_SCROLL_ZONE_PX,
      EDGE_SCROLL_HOURS_PER_SECOND * hourHeight,
    );
  };

  /**
   * One frame of a drag: scrolls the grid while the pointer is held near
   * its top or bottom edge, and re-judges the drag whenever the grid moved
   * under the pointer — by this loop or by the wheel, neither of which
   * sends a pointermove.
   */
  const edgeFrame = (now: number) => {
    const origin = originRef.current;
    const scroller = scrollerRef.current;
    if (!origin?.active || !scroller) {
      edgeFrameRef.current = null;
      return;
    }
    const loop = edgeLoopRef.current;
    const { state, velocity } = edgeStepAt(origin);
    origin.edge = state;
    // A frame's timestamp can predate the press that started the loop.
    const elapsed = Math.min(Math.max(now - loop.time, 0), EDGE_SCROLL_MAX_FRAME_MS);
    loop.carry += (velocity * elapsed) / 1000;
    loop.time = Math.max(now, loop.time);
    // Whole pixels, the rest carried: a fraction can round away, and the
    // slow start of the ramp would then never move.
    const step = Math.trunc(loop.carry);
    if (step !== 0) {
      loop.carry -= step;
      scroller.scrollTop += step;
    }
    if (scroller.scrollTop !== loop.scrollTop) {
      loop.scrollTop = scroller.scrollTop;
      publishDeltas(deltasFor(origin, origin.lastClientX, origin.lastClientY));
    }
    edgeFrameRef.current = requestAnimationFrame(edgeFrame);
  };

  const onPointerDown = (
    event: EventRecord,
    itemKey: string,
    domEvent: React.PointerEvent,
    mode: DragMode,
  ) => {
    if (domEvent.button !== 0) {
      return;
    }
    domEvent.stopPropagation();
    const origin: DragOrigin = {
      active: false,
      edge: EDGE_SCROLL_IDLE,
      itemKey,
      lastClientX: domEvent.clientX,
      lastClientY: domEvent.clientY,
      mode,
      paged: false,
      pointerId: domEvent.pointerId,
      repeated: false,
      startClientX: domEvent.clientX,
      startClientY: domEvent.clientY,
      startScrollTop: scrollerRef.current?.scrollTop ?? 0,
      target: { event, kind: 'event', readOnly: isEventReadOnly(event) },
    };
    if (!isDraggable(origin) && mode !== 'move') {
      return;
    }
    // Capture presses on blocks that cannot move too (read-only, recurring
    // masters): the release must come back here — a click opens the event,
    // a drag does nothing — instead of landing on the grid as a slot click.
    domEvent.currentTarget.setPointerCapture(domEvent.pointerId);
    originRef.current = origin;
  };

  /** A press on the editor's focused draft; its click stays the block's own. */
  const onDraftPointerDown = (
    occurrence: DraftOccurrence,
    itemKey: string,
    domEvent: React.PointerEvent,
    mode: DragMode,
  ) => {
    domEvent.stopPropagation();
    const grid = gridRef.current?.getBoundingClientRect();
    if (domEvent.button !== 0 || !grid || grid.width <= 0) {
      return;
    }
    domEvent.currentTarget.setPointerCapture(domEvent.pointerId);
    originRef.current = {
      active: false,
      edge: EDGE_SCROLL_IDLE,
      itemKey,
      lastClientX: domEvent.clientX,
      lastClientY: domEvent.clientY,
      mode,
      paged: false,
      pointerId: domEvent.pointerId,
      repeated: false,
      startClientX: domEvent.clientX,
      startClientY: domEvent.clientY,
      startScrollTop: scrollerRef.current?.scrollTop ?? 0,
      target: {
        column: dayColumnAt(domEvent.clientX, {
          columnWidth: grid.width / strip.length,
          ...visible,
          stripLeft: grid.left,
        }),
        kind: 'draft',
        occurrence,
        readOnly: false,
      },
    };
  };

  const onTaskPointerDown = (
    task: TaskRecord,
    itemKey: string,
    options: {
      readonly dayIndex: number;
      readonly from: TaskDragOrigin;
      readonly readOnly: boolean;
    },
    domEvent: React.PointerEvent,
  ) => {
    if (domEvent.button !== 0) {
      return;
    }
    domEvent.stopPropagation();
    const origin: DragOrigin = {
      active: false,
      edge: EDGE_SCROLL_IDLE,
      itemKey,
      lastClientX: domEvent.clientX,
      lastClientY: domEvent.clientY,
      mode: 'move',
      paged: false,
      pointerId: domEvent.pointerId,
      repeated: false,
      startClientX: domEvent.clientX,
      startClientY: domEvent.clientY,
      startScrollTop: scrollerRef.current?.scrollTop ?? 0,
      target: {
        dayIndex: options.dayIndex,
        from: options.from,
        kind: 'task',
        readOnly: options.readOnly,
        task,
      },
    };
    // Capture read-only drags too: movement is discarded below, but must not
    // fall through to the empty-grid slot gesture.
    domEvent.currentTarget.setPointerCapture(domEvent.pointerId);
    originRef.current = origin;
  };

  /**
   * A press on what never drags: a block's checkbox, a draft to be picked.
   * Its own click goes no further; one that slid off it clicks the block or
   * the day column instead, and must not open a new event there.
   */
  const onStillPointerDown = (domEvent: React.PointerEvent) => {
    domEvent.stopPropagation();
    suppressClickRef.current = true;
  };

  const onPointerMove = (domEvent: React.PointerEvent) => {
    const origin = originRef.current;
    if (!origin || origin.pointerId !== domEvent.pointerId) {
      return;
    }
    if (!isDraggable(origin)) {
      return;
    }
    if (
      !origin.active &&
      Math.hypot(domEvent.clientX - origin.startClientX, domEvent.clientY - origin.startClientY) <
        DRAG_THRESHOLD_PX
    ) {
      return;
    }
    if (!origin.active) {
      origin.active = true;
      // Armed from the press first (the last position is still the press):
      // a fast first move can land straight in an edge's band.
      origin.edge = edgeStepAt(origin).state;
      activeItemKeyRef.current = origin.itemKey;
      setPreview({
        ...(origin.target.kind === 'task'
          ? { from: origin.target.from, label: origin.target.task.title }
          : {}),
        itemKey: origin.itemKey,
        mode: origin.mode,
      });
      edgeLoopRef.current = {
        carry: 0,
        scrollTop: scrollerRef.current?.scrollTop ?? 0,
        time: performance.now(),
      };
      stopEdgeScroll();
      edgeFrameRef.current = requestAnimationFrame(edgeFrame);
    }
    origin.lastClientX = domEvent.clientX;
    origin.lastClientY = domEvent.clientY;
    origin.edge = edgeStepAt(origin).state;
    publishDeltas(deltasFor(origin, domEvent.clientX, domEvent.clientY));
    if (origin.target.kind === 'task' && origin.target.from === 'panel') {
      publishPointer({ x: domEvent.clientX, y: domEvent.clientY });
    }
  };

  const onPointerCancel = (domEvent: React.PointerEvent) => {
    const origin = originRef.current;
    if (!origin || origin.pointerId !== domEvent.pointerId) {
      return;
    }
    abandonPress();
  };

  const onPointerUp = (domEvent: React.PointerEvent) => {
    const origin = originRef.current;
    originRef.current = null;
    stopEdgeScroll();
    if (!origin || origin.pointerId !== domEvent.pointerId) {
      return;
    }
    // `active` is only ever set from pointermove, and moves can be missed
    // entirely — the browser coalesces them under load, and a fast flick can
    // land press and release in one frame. Judge by the release distance so
    // such a gesture still moves the event instead of silently becoming a
    // click that opens the editor.
    const movedFar =
      Math.hypot(domEvent.clientX - origin.startClientX, domEvent.clientY - origin.startClientY) >=
      DRAG_THRESHOLD_PX;
    if (!origin.active && !movedFar) {
      setPreview(null);
      publishDeltas(NO_DELTAS);
      activeItemKeyRef.current = null;
      if (origin.target.kind === 'draft') {
        return;
      }
      if (origin.mode === 'move' && !origin.repeated) {
        if (origin.target.kind === 'event') {
          onEventClick(origin.target.event);
        } else {
          onTaskClick(origin.target.task);
        }
      }
      suppressClickRef.current = true;
      return;
    }
    suppressClickRef.current = true;
    setPreview(null);
    publishDeltas(NO_DELTAS);
    publishPointer(null);
    activeItemKeyRef.current = null;

    if (!isDraggable(origin)) {
      return;
    }

    const { deltaDays, deltaMinutes, target } = deltasFor(
      origin,
      domEvent.clientX,
      domEvent.clientY,
    );
    if (origin.target.kind === 'draft') {
      if (deltaMinutes !== 0 || deltaDays !== 0) {
        onDraftShift(origin.target.occurrence.draftId, {
          days: deltaDays,
          kind: origin.mode,
          minutes: deltaMinutes,
        });
      }
      return;
    }
    if (origin.target.kind === 'task') {
      const { from, task } = origin.target;
      const commit = (changes: Parameters<typeof updateTask>[0]['changes']) =>
        void updateTask({
          accountId: task.accountId,
          changes,
          taskId: task.id,
          taskListId: task.listId,
        });
      // A chip from the lane or a row from the panel, or a block released
      // over the lane, drops by where the pointer is; a block moved within
      // the grid keeps its delta-based move, which starts from where the
      // block is drawn. A panel row let go elsewhere (the month view, the
      // panel itself) changes nothing.
      if (from === 'lane' || from === 'panel' || target?.kind === 'allDay') {
        const day = target === null ? undefined : strip[target.dayIndex];
        if (target !== null && day !== undefined) {
          commitTaskDrop(task, day.toString(), target, updateTask);
        }
        return;
      }
      if (deltaMinutes === 0 && deltaDays === 0) {
        return;
      }
      const changes = moveTimedTask(task, deltaMinutes, deltaDays);
      if (changes) {
        commit(changes);
      }
      return;
    }
    if (deltaMinutes === 0 && deltaDays === 0) {
      return;
    }
    const event = origin.target.event;
    const changes =
      origin.mode === 'move'
        ? moveEventTimes(event, timeZone, deltaMinutes, deltaDays)
        : resizeEventEnd(event, timeZone, deltaMinutes);
    if (event.recurringEventId) {
      void updateRecurring({
        accountId: event.accountId,
        calendarId: event.calendarId,
        changes,
        masterId: event.recurringEventId,
        originalStartUtc: event.originalStartUtc ?? event.startUtc,
        scope: 'instance',
      });
    } else {
      void updateEvent({
        accountId: event.accountId,
        calendarId: event.calendarId,
        changes,
        eventId: event.id,
      });
    }
  };

  /** True exactly once after a pointerup that should not become a slot click. */
  const consumeSuppressedClick = (): boolean => {
    const suppressed = suppressClickRef.current;
    suppressClickRef.current = false;
    return suppressed;
  };

  const subscribeDropTarget = useCallback(
    (listener: () => void) => subscribeDeltas(DROP_TARGET_KEY, listener),
    [subscribeDeltas],
  );
  const subscribeGhost = useCallback(
    (listener: () => void) => subscribeDeltas(GHOST_KEY, listener),
    [subscribeDeltas],
  );

  return {
    /** Ends the press under way without a drop: what Escape does, for a surface whose own Escape runs first. */
    abandon: abandonPress,
    consumeSuppressedClick,
    /** Current offsets; pair with `subscribeDeltas` in useSyncExternalStore. */
    getDeltas,
    /** The pointer of a panel drag; pair with `subscribeGhost`. */
    getPointer,
    onDraftPointerDown,
    onPointerCancel,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onStillPointerDown,
    onTaskPointerDown,
    preview,
    subscribeDeltas,
    /** Pair with `getDeltas` in useSyncExternalStore to follow a task drag's drop target. */
    subscribeDropTarget,
    subscribeGhost,
  };
};

/**
 * The live drag of one draft block, or null: as a stored event's block,
 * only the one being dragged hears the pointer (`TimedEventBlock`).
 */
export const useDraftDrag = (
  drag: ReturnType<typeof useEventDrag>,
  itemKey: string,
): DraftShift | null => {
  const { getDeltas, preview, subscribeDeltas } = drag;
  const mode = preview?.itemKey === itemKey ? preview.mode : null;
  const subscribe = useCallback(
    (listener: () => void) => subscribeDeltas(itemKey, listener),
    [itemKey, subscribeDeltas],
  );
  const snapshot = useCallback(() => (mode === null ? null : getDeltas()), [getDeltas, mode]);
  const deltas = useSyncExternalStore(subscribe, snapshot);
  return mode === null || deltas === null
    ? null
    : { days: deltas.deltaDays, kind: mode, minutes: deltas.deltaMinutes };
};

/** Where a panel row's ghost sits: null unless a panel drag is under way. */
export const useDragPointer = (drag: ReturnType<typeof useEventDrag>): DragPointer | null =>
  useSyncExternalStore(drag.subscribeGhost, drag.getPointer);

/**
 * The live drop target of a task drag, for the lane and grid indicators:
 * null while nothing is dragged or the pointer is outside both.
 */
export const useDropTarget = (
  drag: ReturnType<typeof useEventDrag>,
): { readonly from: TaskDragOrigin; readonly target: DropTarget } | null => {
  const deltas = useSyncExternalStore(drag.subscribeDropTarget, drag.getDeltas);
  const from = drag.preview?.from;
  return from === undefined || deltas.target === null ? null : { from, target: deltas.target };
};
