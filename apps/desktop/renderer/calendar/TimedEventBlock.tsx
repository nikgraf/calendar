import {
  type EventRecord,
  formatClockTime,
  formatZoneRange,
  moveEventTimes,
  type PositionedBox,
  resizeEventEnd,
} from '@calendar/core';
import { useCallback, useSyncExternalStore } from 'react';
import { RepeatIcon, VideoIcon } from '../ui/icons.tsx';
import { clearPixels, isCompact } from './blockText.ts';
import { eventLook, stripes, useTint } from './tint.ts';
import type { useEventDrag } from './useEventDrag.ts';

/** The title's line height (`leading-4`). */
const TITLE_LINE = 16;
/** Below this width, in points, a block trades its side padding for letters. */
const NARROW_BLOCK = 48;

/**
 * The ring in the column's own color around a block that lies over
 * others: a gap between two tints, not an outline. A selection or focus
 * ring draws over it.
 */
export const LAYER_GAP = 'shadow-[0_0_0_1.5px_var(--day-surface)]';

/**
 * A rail's title, set on its side: one line as wide as the rail, so it
 * runs down the rail's middle. `pt`/`pb`, not `py`: that one is
 * padding-block, which lies sideways in vertical text.
 */
function RailTitle({
  declined,
  title,
  wide,
}: {
  declined: boolean;
  title: string;
  /** A 22-point rail, in a roomy column; a week's is 15. */
  wide: boolean;
}) {
  return (
    <p
      className={`h-full truncate pt-1.5 pb-1 font-medium [writing-mode:vertical-rl] ${
        wide ? 'text-[11px] leading-5' : 'text-[10px] leading-[13px]'
      } ${declined ? 'line-through' : ''}`}
    >
      {title}
    </p>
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
  startUtc: number;
  timeZone: string;
  title: string;
}) {
  // Inside the padding, and above the gap a covering block draws around itself.
  const room = Math.max(clearPx - 4 - (covered ? 2 : 0), TITLE_LINE);
  // Three lines need ~46px; the primary line alone hides below 28.
  const compact = isCompact(clearPx);
  const showZones = secondaryZones.length > 0 && clearPx >= 46;
  return (
    <div className="flex flex-col flex-wrap content-start overflow-hidden" style={{ height: room }}>
      <p
        className={`flex w-full items-start gap-1 text-xs leading-4 font-medium ${look.declined ? 'line-through' : ''}`}
      >
        <span
          className="min-w-0 flex-1 overflow-hidden [-webkit-box-orient:vertical] [overflow-wrap:anywhere]"
          style={{
            display: '-webkit-box',
            WebkitLineClamp: Math.floor(room / TITLE_LINE),
          }}
        >
          {title}
        </span>
        {look.repeats ? <RepeatIcon className="mt-[3px] shrink-0 opacity-70" size={10} /> : null}
        {look.hasMeeting ? <VideoIcon className="mt-[3px] shrink-0 opacity-70" size={10} /> : null}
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

/**
 * A timed event in a day column, with its live drag/resize preview. Only
 * the block being dragged subscribes to the pointer offsets (the snapshot
 * for every other block is a stable null), so a pointermove re-renders one
 * block, not the grid. Drawn in the calendar's tint, borderless; the
 * selected one (open in the panel) carries the one outline.
 *
 * A block's title wraps into the room no later block covers; the time
 * follows only where it still fits. On a crowded day the layout hands a
 * long event a rail instead (`box.kind`): the same item, as tall as its
 * hours, with the title on its side, or none where the rail is a stripe.
 */
export function TimedEventBlock({
  box,
  color,
  columnWidth,
  drag,
  event,
  hourHeight,
  onEventClick,
  readOnly,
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
  /** In a calendar we cannot write: opens on click, offers no move or resize. */
  readOnly: boolean;
  /** The non-primary zones; a tall block adds their start–end as a third line. */
  secondaryZones: ReadonlyArray<string>;
  /** Open in the side panel (inspector or editor). */
  selected: boolean;
  timeZone: string;
}) {
  const tint = useTint()(color);
  const look = eventLook(event);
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
  const resizeMinutes = dragging?.mode === 'resize' ? dragging.deltaMinutes : 0;
  const deltaDays = dragging?.mode === 'move' ? dragging.deltaDays : 0;
  const dayMinutes = 24 * 60;
  const topMinutes = box.top * dayMinutes + moveMinutes;
  const heightMinutes = Math.max(box.height * dayMinutes + resizeMinutes, 15);
  // What a release would store, so the label reads where the block lands.
  const { endUtc: previewEnd, startUtc: previewStart } = !dragging
    ? event
    : dragging.mode === 'resize'
      ? { ...event, ...resizeEventEnd(event, timeZone, resizeMinutes) }
      : moveEventTimes(event, timeZone, moveMinutes, deltaDays);
  const pixelHeight = (heightMinutes / 60) * hourHeight;
  // What shows of the block: all of it while it is dragged (it is on top
  // then), otherwise what no later block lies over.
  const clearPx = clearPixels(box, pixelHeight, hourHeight, dragging !== null);
  const draggable = !event.recurrence && !readOnly;
  const rail = box.kind !== 'block';
  const drawnWidth = box.width * columnWidth;
  // A rail is 22 points wide in a roomy column and 15 in a week's.
  const wideRail = drawnWidth >= 20;
  // A block a few letters wide spends its width on them, not on padding.
  const narrow = drawnWidth < NARROW_BLOCK;
  return (
    <div
      aria-label={`${event.title}, ${formatClockTime(event.startUtc, timeZone)} to ${formatClockTime(event.endUtc, timeZone)}`}
      className={`absolute touch-none overflow-hidden outline-none select-none focus-visible:ring-2 focus-visible:ring-focus ${
        box.kind === 'stripe' ? 'rounded-xs' : rail && !wideRail ? 'rounded-sm' : 'rounded-event'
      } ${rail ? '' : narrow ? 'px-[3px] py-0.5' : 'px-1.5 py-0.5'} ${draggable ? 'cursor-grab' : 'cursor-pointer'} ${
        selected ? 'ring-2 ring-primary' : ''
      } ${look.declined ? 'opacity-60' : ''} ${
        dragging
          ? 'z-20 opacity-90 shadow-lg'
          : // The selected block comes to the top: a block lying over its
            // lower part would otherwise hide its resize edge.
            selected
            ? `z-10 ${LAYER_GAP}`
            : box.layer > 0
              ? LAYER_GAP
              : ''
      }`}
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
      onPointerDown={(pointerEvent) => drag.onPointerDown(event, box.id, pointerEvent, 'move')}
      onPointerMove={drag.onPointerMove}
      onPointerUp={drag.onPointerUp}
      role="button"
      style={{
        backgroundColor: tint.fill,
        backgroundImage: look.tentative ? stripes(tint.edge) : undefined,
        color: tint.text,
        height: `max(${(heightMinutes / dayMinutes) * 100}%, 14px)`,
        left: `calc(${(box.left + deltaDays) * 100}% + 1px)`,
        top: `${(topMinutes / dayMinutes) * 100}%`,
        // A rail keeps a narrower gap to its neighbour than a block does.
        width: `calc(${box.width * 100}% - ${rail ? 2 : 3}px)`,
      }}
      tabIndex={0}
      title={`${event.title} · ${formatClockTime(event.startUtc, timeZone)}`}
    >
      {box.kind === 'rail' ? (
        <RailTitle declined={look.declined} title={event.title} wide={wideRail} />
      ) : null}
      {box.kind === 'block' ? (
        <BlockText
          clearPx={clearPx}
          covered={clearPx < pixelHeight}
          endUtc={previewEnd}
          look={look}
          secondaryZones={secondaryZones}
          startUtc={previewStart}
          timeZone={timeZone}
          title={event.title}
        />
      ) : null}
      {draggable ? (
        <div
          className="absolute right-0 bottom-0 left-0 h-2 cursor-ns-resize"
          onPointerDown={(pointerEvent) =>
            drag.onPointerDown(event, box.id, pointerEvent, 'resize')
          }
        />
      ) : null}
    </div>
  );
}
