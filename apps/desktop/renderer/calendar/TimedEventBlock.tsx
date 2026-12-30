import {
  type EventRecord,
  type EventTimes,
  type EventTint,
  formatClockTime,
  formatZoneRange,
  heldHeadPin,
  moveEventTimes,
  type PositionedBox,
  type RailHead,
  resizeEventEnd,
  timedEventBox,
  type UtcRange,
} from '@calendar/core';
import { useAwaitingReply } from '@calendar/app-state';
import { type RefObject, useCallback, useState, useSyncExternalStore } from 'react';
import { EnvelopeIcon, RepeatIcon, VideoIcon } from '../ui/icons.tsx';
import {
  blockLeft,
  clearPixels,
  headHold,
  headIsHeld,
  headOffset,
  heldHeadZ,
  isCompact,
  layerZ,
} from './blockText.ts';
import { eventLook, lookColors, stripes, useTint } from './tint.ts';
import type { useEventDrag } from './useEventDrag.ts';

/** The title's line height (`leading-4`), and in a slim column (`leading-3`). */
const TITLE_LINE = 16;
const SLIM_TITLE_LINE = 12;
/** Below this width, in points, a block trades its side padding for letters. */
const NARROW_BLOCK = 48;

/**
 * The ring in the column's own color around a block that lies over
 * others: a gap between two tints, not an outline. A selection or focus
 * ring draws over it.
 */
export const LAYER_GAP = 'shadow-[0_0_0_1.5px_var(--day-surface)]';

/**
 * Where a block or a rail's line stands among the others, as classes. A
 * dragged one is on top. The selected block comes up too: a block lying
 * over its lower part would otherwise hide its resize edge. A selected
 * rail's line stays where it is: a z-index on it would make it the
 * stacking context of its head, and the head, held, would go under every
 * other held head; its resize edge comes up by itself instead.
 */
const stacking = (state: {
  readonly dragging: boolean;
  readonly layered: boolean;
  readonly rail: boolean;
  readonly selected: boolean;
}): string => {
  if (state.dragging) {
    return 'z-20 opacity-90 shadow-lg';
  }
  if (state.selected) {
    return `${state.rail ? '' : 'z-10'} ${LAYER_GAP}`;
  }
  return state.layered ? LAYER_GAP : '';
};

/** A selected block's z-index (`z-10`), for the head of a selected rail. */
const SELECTED_Z = 10;

/** A head's title line (`leading-3`): it holds two, and a line of time under them. */
const HEAD_LINE = 12;

/**
 * Something read off the grid's scroll position. Only a change of the
 * answer re-renders, not every scroll.
 */
const useScrolled = <Answer extends boolean | number | null>(
  scrollerRef: RefObject<HTMLElement | null>,
  read: (scrollTop: number) => Answer,
): Answer => {
  const subscribe = useCallback(
    (listener: () => void) => {
      const scroller = scrollerRef.current;
      scroller?.addEventListener('scroll', listener, { passive: true });
      return () => scroller?.removeEventListener('scroll', listener);
    },
    [scrollerRef],
  );
  return useSyncExternalStore(subscribe, () => read(scrollerRef.current?.scrollTop ?? 0));
};

/** A rail's head, the rail it is held in and the rails it is held under, in the grid's pixels. */
interface HeadPlace {
  /** Where the day's rails that start before this one end. */
  readonly earlierEnds: ReadonlyArray<number>;
  readonly height: number;
  readonly rail: { readonly bottom: number; readonly top: number };
}

const headPlace = (box: PositionedBox, head: RailHead, hourHeight: number): HeadPlace => {
  const dayPixels = 24 * hourHeight;
  return {
    earlierEnds: head.earlierEnds.map((end) => end * dayPixels),
    height: head.height * dayPixels,
    rail: { bottom: (box.top + box.height) * dayPixels, top: box.top * dayPixels },
  };
};

/**
 * Where a head is held as the grid scrolls: whether it is (its start has
 * scrolled out of view while its rail runs), and what sticky is given for
 * it (`headHold`).
 */
const useHeadHold = (
  scrollerRef: RefObject<HTMLElement | null>,
  { earlierEnds, height, rail }: HeadPlace,
): { readonly held: boolean; readonly room: number | null; readonly top: number } => ({
  held: useScrolled(scrollerRef, (scrollTop) =>
    headIsHeld(scrollTop, heldHeadPin(scrollTop, height, earlierEnds), rail),
  ),
  room: useScrolled(
    scrollerRef,
    (scrollTop) => headHold(scrollTop, height, earlierEnds, rail.top).room,
  ),
  top: useScrolled(
    scrollerRef,
    (scrollTop) => headHold(scrollTop, height, earlierEnds, rail.top).top,
  ),
});

/**
 * A rail's head: the title and the time, where the event starts. Joined
 * to its line it is one shape with it (the gap around it leaves the line
 * out); a second head in the same row stands apart. It is sticky inside
 * the rail: scrolled past the start it stays at the top of the view, on
 * top of what passes under it and as wide as its words, until the rail
 * ends. Under the head of a rail that started earlier it is held a row
 * lower, and moves up when that one leaves.
 */
function EventHead({
  box,
  columnWidth,
  dragging,
  endUtc,
  eventId,
  fill,
  grabbedAt,
  head,
  hourHeight,
  look,
  scrollerRef,
  selected,
  startUtc,
  timeZone,
  tint,
  title,
}: {
  box: PositionedBox;
  columnWidth: number;
  dragging: boolean;
  endUtc: number;
  eventId: string;
  /** The head's fill: its rail's. */
  fill: string;
  /** While its event is dragged: how far below the rail's top the head was when the drag began. */
  grabbedAt: number | null;
  head: RailHead;
  hourHeight: number;
  look: ReturnType<typeof eventLook>;
  scrollerRef: RefObject<HTMLElement | null>;
  selected: boolean;
  startUtc: number;
  timeZone: string;
  tint: EventTint;
  title: string;
}) {
  const dayPixels = 24 * hourHeight;
  const place = headPlace(box, head, hourHeight);
  const { height } = place;
  const { held, room: stickyRoom, top } = useHeadHold(scrollerRef, place);
  const line = box.width * columnWidth - 2;
  // A head that stands apart from its line at the start comes back to it
  // once it is held: nothing is in its row's way there.
  const inset = held && !head.joined ? line + 2 : (head.left - box.left) * columnWidth;
  const rest = head.width * columnWidth - 3;
  // A head a few letters wide gives its third line to the title too.
  const narrow = !held && rest < NARROW_BLOCK;
  // Held or dragged it lies on top; otherwise it shows what no later block covers.
  const room = Math.max(
    (held || dragging ? height : Math.min(height, head.clearHeight * dayPixels)) - 1,
    HEAD_LINE,
  );
  const gap = selected ? 'ring-2 ring-primary' : head.layer > 0 || held ? LAYER_GAP : '';
  return (
    // What the head is sticky in: its rail, or as much of it as the head
    // may go down while the one above it leaves. No box of its own to
    // click, and no stacking context: the head's z-index counts in the
    // column.
    <div
      className="pointer-events-none"
      style={{ height: stickyRoom === null ? '100%' : `min(100%, ${stickyRoom}px)` }}
    >
      <div
        // A dragged head keeps the place on its rail it was grabbed at:
        // sticky would hold it at the top while its event moves away.
        className={`pointer-events-auto ${grabbedAt === null ? 'sticky' : 'relative'} [interpolate-size:allow-keywords] motion-safe:transition-[width,margin-left] motion-safe:duration-150 ${
          head.joined ? 'rounded-tl-sm rounded-r-event' : 'rounded-event'
        }`}
        // Outside its rail's box, and part of the event all the same (`selectedBlockRect`).
        data-block-part=""
        data-held={held ? '' : undefined}
        data-testid={`event-head-${eventId}`}
        style={{
          backgroundColor: fill,
          backgroundImage: look.tentative ? stripes(tint.edge) : undefined,
          height,
          marginLeft: inset,
          maxWidth: (1 - box.left) * columnWidth - inset - 3,
          minWidth: rest,
          top: grabbedAt ?? top,
          width: held ? 'max-content' : rest,
          // Selected and at its start it is over every block, as a
          // selected block is; held it keeps its place among the held.
          zIndex: held ? heldHeadZ(head.rank) : selected ? SELECTED_Z : layerZ(head.layer),
        }}
      >
        <span
          aria-hidden
          className={`pointer-events-none absolute inset-y-0 right-0 group-focus-visible:focus-ring ${gap} ${
            head.joined
              ? 'rounded-r-event [clip-path:inset(-3px_-3px_-3px_0)]'
              : 'left-0 rounded-event'
          }`}
          style={head.joined ? { left: line } : undefined}
        />
        {/* The padding is outside the wrapping column: a line wrapped into
          its second column would show in the column's own padding. */}
        <div className="px-1 pt-px">
          <div
            className="flex flex-col flex-wrap content-start overflow-hidden"
            style={{ height: room }}
          >
            <p
              className={`w-full text-[11px] leading-3 font-medium ${look.declined ? 'line-through' : ''}`}
            >
              <span
                className="overflow-hidden [-webkit-box-orient:vertical] [overflow-wrap:anywhere]"
                style={{
                  display: '-webkit-box',
                  WebkitLineClamp: Math.max(
                    1,
                    Math.min(narrow ? 3 : 2, Math.floor(room / HEAD_LINE)),
                  ),
                }}
              >
                {look.awaiting ? (
                  <EnvelopeIcon
                    aria-label="Awaiting your reply"
                    className="mr-0.5 inline align-[-1px]"
                    role="img"
                    size={10}
                  />
                ) : null}
                {title}
              </span>
            </p>
            {narrow ? null : (
              <p className="w-full truncate text-[9px] leading-[11px] opacity-80">
                {formatClockTime(startUtc, timeZone)} – {formatClockTime(endUtc, timeZone)}
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * A block's words: the title, wrapped into the part of the block that
 * shows, then the time and the other zones where they still fit. A
 * wrapping column: a line that no longer fits under the title wraps into a
 * second column, which the block clips, so no line is ever cut in half.
 */
function BlockText({
  clearPx,
  covered,
  endUtc,
  look,
  secondaryZones,
  slim,
  startUtc,
  timeZone,
  title,
}: {
  /** How much of the block shows, from its top. */
  clearPx: number;
  /** A later block lies over the rest. */
  covered: boolean;
  /** The times to print: where a drag would land, while one runs. */
  endUtc: number;
  look: ReturnType<typeof eventLook>;
  secondaryZones: ReadonlyArray<string>;
  /** In the slim column: the title alone, without the time, the zones or the icons. */
  slim: boolean;
  startUtc: number;
  timeZone: string;
  title: string;
}) {
  // A slim column is a few letters wide: smaller type, as in a rail's head.
  const line = slim ? SLIM_TITLE_LINE : TITLE_LINE;
  // Inside the padding, and above the gap a covering block draws around itself.
  const room = Math.max(clearPx - 4 - (covered ? 2 : 0), line);
  // Three lines need ~46px; the primary line alone hides below 28.
  const compact = slim || isCompact(clearPx);
  const showZones = !slim && secondaryZones.length > 0 && clearPx >= 46;
  return (
    <div className="flex flex-col flex-wrap content-start overflow-hidden" style={{ height: room }}>
      <p
        className={`flex w-full items-start gap-1 font-medium ${slim ? 'text-[11px] leading-3' : 'text-xs leading-4'} ${look.declined ? 'line-through' : ''}`}
      >
        <span
          className="min-w-0 flex-1 overflow-hidden [-webkit-box-orient:vertical] [overflow-wrap:anywhere]"
          style={{
            display: '-webkit-box',
            WebkitLineClamp: Math.floor(room / line),
          }}
        >
          {look.awaiting ? (
            <EnvelopeIcon
              aria-label="Awaiting your reply"
              className="mr-1 inline align-[-1px]"
              role="img"
              size={11}
            />
          ) : null}
          {title}
        </span>
        {look.repeats && !slim ? (
          <RepeatIcon className="mt-[3px] shrink-0 opacity-70" size={10} />
        ) : null}
        {look.hasMeeting && !slim ? (
          <VideoIcon className="mt-[3px] shrink-0 opacity-70" size={10} />
        ) : null}
      </p>
      {compact ? null : (
        <p className="w-full truncate text-[10px] opacity-80">
          {formatClockTime(startUtc, timeZone)} – {formatClockTime(endUtc, timeZone)}
        </p>
      )}
      {showZones ? (
        <p className="w-full truncate text-[9px] opacity-60" data-testid="event-secondary-times">
          {formatZoneRange(startUtc, endUtc, secondaryZones)}
        </p>
      ) : null}
    </div>
  );
}

/** An event as its drag has it: what a release would store. */
const previewTimes = (
  event: EventRecord,
  drag: { deltaDays: number; deltaMinutes: number; mode: 'move' | 'resize' } | null,
  timeZone: string,
): EventTimes => {
  if (!drag) {
    return event;
  }
  return drag.mode === 'resize'
    ? { ...event, ...resizeEventEnd(event, timeZone, drag.deltaMinutes) }
    : moveEventTimes(event, timeZone, drag.deltaMinutes, drag.deltaDays);
};

/**
 * What a pulled end changes on the day `range` spans, one of several for an
 * event over midnight: how many minutes its block there gains, and whether
 * the event leaves the day altogether.
 */
const resizedOnDay = (
  event: EventRecord,
  pulledEnd: number | null,
  range: UtcRange,
  timeZone: string,
): { readonly gone: boolean; readonly minutes: number } => {
  if (pulledEnd === null) {
    return { gone: false, minutes: 0 };
  }
  const endsAt = (endUtc: number) =>
    timedEventBox({ endUtc, startUtc: event.startUtc }, event.id, range, timeZone).endMinute;
  return { gone: pulledEnd <= range.startUtc, minutes: endsAt(pulledEnd) - endsAt(event.endUtc) };
};

/**
 * A timed event in a day column, with its live drag/resize preview. Only
 * the block being dragged subscribes to the pointer offsets (the snapshot
 * for every other block is a stable null), so a pointermove re-renders one
 * block, not the grid. Drawn in the calendar's tint, borderless; the
 * selected one (open in the panel) carries the one outline.
 *
 * A block's title wraps into the room no later block covers; the time
 * follows only where it still fits. On a crowded day the layout hands a
 * long event a rail instead (`box.kind`): the same item, a line as tall
 * as its hours with its words in a head at its start (`EventHead`), or
 * none where the rail is a stripe. A sliver at the column's right edge is
 * a declined event beside one the user attends, where there is no room for
 * its title: a block too thin for words.
 */
export function TimedEventBlock({
  box,
  color,
  columnWidth,
  drag,
  event,
  hourHeight,
  onEventClick,
  range,
  readOnly,
  scrollerRef,
  secondaryZones,
  selected,
  timeZone,
}: {
  box: PositionedBox;
  color: string;
  /** The day column's width in points, as the layout was given it. */
  columnWidth: number;
  drag: ReturnType<typeof useEventDrag>;
  event: EventRecord;
  hourHeight: number;
  onEventClick: (event: EventRecord) => void;
  /** The column's day, start to end. */
  range: UtcRange;
  /** In a calendar we cannot write: opens on click, offers no move or resize. */
  readOnly: boolean;
  /** The grid's scroller: a rail's head stays in its view. */
  scrollerRef: RefObject<HTMLElement | null>;
  /** The non-primary zones; a tall block adds their start–end as a third line. */
  secondaryZones: ReadonlyArray<string>;
  /** Open in the side panel (inspector or editor). */
  selected: boolean;
  timeZone: string;
}) {
  const tint = useTint()(color);
  const awaitingReply = useAwaitingReply();
  const look = eventLook(event, awaitingReply(event));
  const { preview } = drag;
  const mine = preview?.itemKey === box.id;
  const { getDeltas, subscribeDeltas } = drag;
  const subscribe = useCallback(
    (listener: () => void) => subscribeDeltas(box.id, listener),
    [box.id, subscribeDeltas],
  );
  const snapshot = useCallback(() => (mine ? getDeltas() : null), [getDeltas, mine]);
  const deltas = useSyncExternalStore(subscribe, snapshot);
  const dragging = preview && mine && deltas ? { ...preview, ...deltas } : null;
  const moveMinutes = dragging?.mode === 'move' ? dragging.deltaMinutes : 0;
  const deltaDays = dragging?.mode === 'move' ? dragging.deltaDays : 0;
  const dayMinutes = 24 * 60;
  const topMinutes = box.top * dayMinutes + moveMinutes;
  // What a release would store, so the label reads where the block lands.
  const { endUtc: previewEnd, startUtc: previewStart } = previewTimes(event, dragging, timeZone);
  // An event over midnight is resized where it ends, and each of its blocks
  // shows what the new end leaves of its own day.
  const endsHere = event.endUtc <= range.endUtc;
  const resized = resizedOnDay(
    event,
    dragging?.mode === 'resize' ? previewEnd : null,
    range,
    timeZone,
  );
  const heightMinutes = Math.max(box.height * dayMinutes + resized.minutes, 15);
  const pixelHeight = (heightMinutes / 60) * hourHeight;
  // What shows of the block: all of it while it is dragged (it is on top
  // then), otherwise what no later block lies over.
  const clearPx = clearPixels(box, pixelHeight, hourHeight, dragging !== null);
  const draggable = !event.recurrence && !readOnly;
  const rail = box.kind !== 'block';
  // A block a few letters wide spends its width on them, not on padding.
  const narrow = box.slim === true || box.width * columnWidth < NARROW_BLOCK;
  const [headGrab, setHeadGrab] = useState(0);
  const colors = lookColors(tint, look);
  const { text } = colors;
  const fill = box.kind === 'stripe' ? colors.line : colors.fill;
  return (
    <div
      aria-label={`${event.title}, ${formatClockTime(event.startUtc, timeZone)} to ${formatClockTime(event.endUtc, timeZone)}`}
      // A rail's head reaches out of its line, so a rail clips nothing.
      className={`group absolute touch-none select-none ${
        box.kind === 'stripe' ? 'rounded-xs' : rail ? 'rounded-sm' : 'overflow-hidden rounded-event'
      } ${rail ? '' : narrow ? 'px-[3px] py-0.5' : 'px-1.5 py-0.5'} ${draggable ? 'cursor-grab' : 'cursor-pointer'} ${
        selected ? 'ring-2 ring-primary' : ''
      } ${stacking({
        dragging: dragging !== null,
        layered: box.layer > 0,
        rail,
        selected,
      })}`}
      data-color={color}
      data-kind={box.kind}
      data-selected={selected ? '' : undefined}
      data-testid={`timed-event-${event.id}`}
      key={box.id}
      onKeyDown={(keyEvent) => {
        if (keyEvent.key === 'Enter' || keyEvent.key === ' ') {
          keyEvent.preventDefault();
          keyEvent.stopPropagation();
          onEventClick(event);
        }
      }}
      onPointerCancel={drag.onPointerCancel}
      onPointerDown={(pointerEvent) => {
        if (box.head) {
          // Where the head is now, should this press become a drag.
          const { earlierEnds, height, rail: extent } = headPlace(box, box.head, hourHeight);
          const scrollTop = scrollerRef.current?.scrollTop ?? 0;
          setHeadGrab(
            headOffset(scrollTop, heldHeadPin(scrollTop, height, earlierEnds), extent, height),
          );
        }
        drag.onPointerDown(event, box.id, pointerEvent, 'move');
      }}
      onPointerMove={drag.onPointerMove}
      onPointerUp={drag.onPointerUp}
      role="button"
      style={{
        backgroundColor: fill,
        backgroundImage: look.tentative ? stripes(tint.edge) : undefined,
        color: text,
        height: `max(${(heightMinutes / dayMinutes) * 100}%, 14px)`,
        left: blockLeft(box.left, deltaDays),
        // Out of sight, not unmounted: it holds the pointer.
        opacity: resized.gone ? 0 : undefined,
        top: `${(topMinutes / dayMinutes) * 100}%`,
        // A rail keeps a narrower gap to its neighbour than a block does.
        width: `calc(${box.width * 100}% - ${rail ? 2 : 3}px)`,
        // A block lies in its layer, so a rail's head can lie between two
        // of them. A rail's line has no place of its own: its head's
        // counts in the column, not inside the line, and every head and
        // block is over every line.
        zIndex: rail || dragging || selected ? undefined : layerZ(box.layer),
      }}
      tabIndex={0}
      title={`${event.title} · ${formatClockTime(event.startUtc, timeZone)}`}
    >
      {box.head ? (
        <EventHead
          box={box}
          columnWidth={columnWidth}
          dragging={dragging !== null}
          endUtc={previewEnd}
          eventId={event.id}
          fill={fill}
          // Only a move takes the head along. A resize leaves the rail's
          // start where it is, and the held head goes on saying the new end.
          grabbedAt={dragging?.mode === 'move' ? headGrab : null}
          head={box.head}
          hourHeight={hourHeight}
          look={look}
          scrollerRef={scrollerRef}
          selected={selected}
          startUtc={previewStart}
          timeZone={timeZone}
          tint={tint}
          title={event.title}
        />
      ) : null}
      {box.kind === 'block' ? (
        <BlockText
          clearPx={clearPx}
          covered={clearPx < pixelHeight}
          endUtc={previewEnd}
          look={look}
          secondaryZones={secondaryZones}
          slim={box.slim === true}
          startUtc={previewStart}
          timeZone={timeZone}
          title={event.title}
        />
      ) : null}
      {draggable && endsHere ? (
        <div
          // A selected rail's resize edge comes up by itself, the line
          // staying where it is: another rail's head may lie on its end.
          className={`absolute right-0 bottom-0 left-0 h-2 cursor-ns-resize ${
            rail && selected ? 'z-10' : ''
          }`}
          onPointerDown={(pointerEvent) =>
            drag.onPointerDown(event, box.id, pointerEvent, 'resize')
          }
        />
      ) : null}
    </div>
  );
}
