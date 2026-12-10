import {
  type EventTint,
  formatClockTime,
  formatPlainTime,
  type FreeSlot,
  type PositionedBox,
} from '@calendar/core';
import type { DraftOccurrence } from '@calendar/app-state';
import { useCallback, type CSSProperties } from 'react';
import { pressOn } from '../ui/pressOn.ts';
import { clearPixels, isCompact, layerZ, OVER_BLOCKS_Z } from './blockText.ts';
import { TaskCheckMark } from './TaskCheck.tsx';
import { TaskLines, taskLines } from './TaskLines.tsx';
import { useTint } from './tint.ts';

/**
 * The hatched fill of a draft, over the tint's edge color: pattern, not
 * brightness, says "not yet". Mixed rather than given an alpha suffix, so
 * the edge may be a token as well as a calendar's hex.
 */
export const hatch = (edge: string): string =>
  `repeating-linear-gradient(135deg, transparent 0 4px, color-mix(in srgb, ${edge} 40%, transparent) 4px 6px)`;

/** A to-do on a list without a color (Google's) is drawn as its stored to-dos are: neutral. */
const NEUTRAL: EventTint = {
  edge: 'var(--border-strong)',
  fill: 'var(--fill)',
  text: 'var(--text)',
};

/** The tint of a draft's calendar or list; the neutral to-do look for none. */
const useDraftTint = (): ((color: string | undefined) => EventTint) => {
  const tint = useTint();
  return useCallback((color: string | undefined) => (color ? tint(color) : NEUTRAL), [tint]);
};

/** "Draft" (or "Option") in a ring of the text's color, after the title. */
function DraftTag({ label = 'Draft' }: { label?: 'Draft' | 'Option' }) {
  return (
    <span className="shrink-0 rounded-sm px-1 text-[9px] uppercase opacity-80 ring-1 ring-current">
      {label}
    </span>
  );
}

/** Enter or Space on a draft does what its click does, and goes no further. */
/** A draft's own hatched fill and dashed edge, in its tint. */
const draftFill = (tint: EventTint): CSSProperties => ({
  backgroundColor: tint.fill,
  backgroundImage: hatch(tint.edge),
  borderColor: tint.edge,
  color: tint.text,
});

/**
 * A draft from the thread in a day column: hatched, dashed, in the
 * calendar's hue, tagged "Draft" — unmistakably not an event yet. The
 * focused one carries the outline. A click focuses its draft in the
 * panel; the press never reaches the column, so no slot opens under it.
 * A candidate — a free slot a finder phrase offered beside the draft —
 * is the same block fainter: plain fill, dotted, tagged "Option"; a
 * click moves the draft into it. A to-do draft at a time is a stored
 * reminder's block with the same marks (`DraftTodoBlock`).
 */
export function DraftBlock({
  box,
  hourHeight,
  occurrence,
  onClick,
  timeZone,
}: {
  box: PositionedBox;
  hourHeight: number;
  occurrence: DraftOccurrence;
  /** The draft to focus, and for a candidate the slot to move it into. */
  onClick: (draftId: string, slot?: FreeSlot) => void;
  timeZone: string;
}) {
  const tint = useDraftTint()(occurrence.color);
  if (occurrence.item === 'todo') {
    return (
      <DraftTodoBlock
        box={box}
        hourHeight={hourHeight}
        occurrence={occurrence}
        onClick={onClick}
        timeZone={timeZone}
        tint={tint}
      />
    );
  }
  const dayMinutes = 24 * 60;
  const pixelHeight = box.height * dayMinutes * (hourHeight / 60);
  // An event that starts inside the draft lies over it: the time line goes
  // where it would be cut.
  const compact = isCompact(clearPixels(box, pixelHeight, hourHeight));
  const times = `${formatClockTime(occurrence.startUtc, timeZone)} – ${formatClockTime(occurrence.endUtc, timeZone)}`;
  const candidate = occurrence.kind === 'candidate' ? occurrence.slot : undefined;
  const pick = () => onClick(occurrence.draftId, candidate);
  return (
    <div
      aria-label={candidate ? `Free slot: ${times}` : `Draft: ${occurrence.title}, ${times}`}
      // In its layer like any block (`zIndex` below), never above them:
      // an event that starts inside a draft lies over it, and stays in
      // sight while the editor is open.
      className={`absolute cursor-pointer overflow-hidden rounded-event border px-1.5 py-0.5 outline-none select-none focus-visible:ring-2 focus-visible:ring-focus ${
        candidate ? 'border-dotted opacity-70' : 'border-dashed'
      } ${occurrence.focused ? 'ring-2 ring-primary' : ''}`}
      data-color={occurrence.color}
      data-draft={occurrence.draftId}
      data-draft-start={occurrence.startTime}
      data-focused={occurrence.focused ? '' : undefined}
      data-item="event"
      data-testid={candidate ? 'slot-candidate' : 'draft-block'}
      onClick={(clickEvent) => {
        clickEvent.stopPropagation();
        pick();
      }}
      onKeyDown={pressOn(pick)}
      onPointerDown={(pointerEvent) => pointerEvent.stopPropagation()}
      role="button"
      style={{
        ...(candidate
          ? { backgroundColor: tint.fill, borderColor: tint.edge, color: tint.text }
          : draftFill(tint)),
        height: `max(${box.height * 100}%, 14px)`,
        left: `calc(${box.left * 100}% + 1px)`,
        top: `${box.top * 100}%`,
        width: `calc(${box.width * 100}% - 3px)`,
        zIndex: layerZ(box.layer),
      }}
      tabIndex={0}
      title={
        candidate
          ? `Free slot: ${times} — click to move the draft here`
          : `Draft: ${occurrence.title} · ${formatClockTime(occurrence.startUtc, timeZone)}`
      }
    >
      <p className="flex items-center gap-1 text-xs leading-4 font-medium">
        <span className="min-w-0 flex-1 truncate">{occurrence.title || 'Untitled'}</span>
        <DraftTag label={candidate ? 'Option' : 'Draft'} />
      </p>
      {compact ? null : <p className="truncate text-[10px] opacity-80">{times}</p>}
    </div>
  );
}

/**
 * When a draft starts as its label says: a to-do's own wall-clock time, as
 * a stored reminder's label says it (a late reminder's row starts before).
 */
const startLabel = (occurrence: DraftOccurrence, timeZone: string): string =>
  occurrence.due === undefined
    ? formatClockTime(occurrence.startUtc, timeZone)
    : formatPlainTime(occurrence.due.time);

/**
 * A to-do draft at its time: the stored reminder's block — its box and
 * its title on two lines, as tall as the slot it takes — hatched, dashed
 * and tagged like every draft, in its list's color (neutral on a list
 * without one). The box is only drawn: there is nothing to complete yet.
 */
function DraftTodoBlock({
  box,
  hourHeight,
  occurrence,
  onClick,
  timeZone,
  tint,
}: {
  box: PositionedBox;
  hourHeight: number;
  occurrence: DraftOccurrence;
  onClick: (draftId: string) => void;
  timeZone: string;
  tint: EventTint;
}) {
  const pick = () => onClick(occurrence.draftId);
  const due = startLabel(occurrence, timeZone);
  const pixelHeight = box.height * 24 * hourHeight;
  return (
    <div
      aria-label={`Draft to-do: ${occurrence.title}, ${due}`}
      className={`absolute cursor-pointer overflow-hidden rounded-event border border-dashed py-px pr-1.5 pl-px text-xs leading-4 outline-none select-none focus-visible:ring-2 focus-visible:ring-focus ${
        occurrence.focused ? 'ring-2 ring-primary' : ''
      }`}
      data-color={occurrence.color}
      data-draft={occurrence.draftId}
      data-draft-start={occurrence.startTime}
      data-focused={occurrence.focused ? '' : undefined}
      data-item="todo"
      data-testid="draft-block"
      onClick={(clickEvent) => {
        clickEvent.stopPropagation();
        pick();
      }}
      onKeyDown={pressOn(pick)}
      onPointerDown={(pointerEvent) => pointerEvent.stopPropagation()}
      role="button"
      style={{
        ...draftFill(tint),
        height: pixelHeight,
        left: `calc(${box.left * 100}% + 1px)`,
        top: `${box.top * 100}%`,
        width: `calc(${box.width * 100}% - 3px)`,
        zIndex: layerZ(box.layer),
      }}
      tabIndex={0}
      title={`Draft: ${occurrence.title} · ${due}`}
    >
      <TaskLines
        check={
          <span className="flex size-5 items-center justify-center">
            <TaskCheckMark checked={false} listColor={occurrence.color} size="chip" />
          </span>
        }
        lines={taskLines(clearPixels(box, pixelHeight, hourHeight))}
        tag={<DraftTag />}
      >
        {occurrence.title || 'Untitled'}
      </TaskLines>
    </div>
  );
}

/**
 * A draft in the all-day lane: the same hatch and tag as a block, one row
 * high; a to-do draft leads with its box, as a stored to-do's chip does.
 */
export function DraftChip({
  occurrence,
  onClick,
  style,
}: {
  occurrence: DraftOccurrence;
  onClick: (draftId: string) => void;
  style: { readonly left: string; readonly top: number; readonly width: string };
}) {
  const tint = useDraftTint()(occurrence.color);
  const todo = occurrence.item === 'todo';
  return (
    <div
      className={`absolute flex cursor-pointer items-center gap-1 truncate rounded-event border border-dashed text-xs leading-5 outline-none focus-visible:ring-2 focus-visible:ring-focus ${
        todo ? 'pr-1.5' : 'px-1.5'
      } ${occurrence.focused ? 'ring-2 ring-primary' : ''}`}
      data-color={occurrence.color}
      data-draft={occurrence.draftId}
      data-draft-day={occurrence.startDate}
      data-focused={occurrence.focused ? '' : undefined}
      data-item={occurrence.item}
      data-testid="draft-chip"
      onClick={(clickEvent) => {
        clickEvent.stopPropagation();
        onClick(occurrence.draftId);
      }}
      onKeyDown={pressOn(() => onClick(occurrence.draftId))}
      onPointerDown={(pointerEvent) => pointerEvent.stopPropagation()}
      role="button"
      style={{ ...draftFill(tint), ...style }}
      tabIndex={0}
      title={`Draft: ${occurrence.title}`}
    >
      {todo ? (
        <span className="-mr-0.5 flex size-5 shrink-0 items-center justify-center">
          <TaskCheckMark checked={false} listColor={occurrence.color} size="chip" />
        </span>
      ) : null}
      <span className="truncate">{occurrence.title || 'Untitled'}</span>
      <DraftTag />
    </div>
  );
}

/**
 * What a trace says: "Was" and the hours an event had, the time a to-do
 * had; `short`, the start alone, as a month chip shows an event's.
 */
const wasLabel = (occurrence: DraftOccurrence, timeZone: string, short = false): string => {
  const start = startLabel(occurrence, timeZone);
  return occurrence.isAllDay
    ? 'Was'
    : occurrence.item === 'todo' || short
      ? `Was ${start}`
      : `Was ${start} – ${formatClockTime(occurrence.endUtc, timeZone)}`;
};

/**
 * Where the focused draft stood before the step on show moved it: a
 * dashed outline in the calendar's hue, nothing inside but "Was" and the
 * hours. It is drawn over the column, not laid out in it, so it never
 * narrows a real block, and takes no click: the press goes to what is
 * under it.
 */
export function DraftTrace({
  endMinute,
  hourHeight,
  occurrence,
  startMinute,
  timeZone,
}: {
  endMinute: number;
  hourHeight: number;
  occurrence: DraftOccurrence;
  startMinute: number;
  timeZone: string;
}) {
  const tint = useDraftTint()(occurrence.color);
  const label = wasLabel(occurrence, timeZone);
  return (
    <div
      aria-label={label.replace('Was', 'Was:')}
      className="pointer-events-none absolute inset-x-0.5 overflow-hidden rounded-event border border-dashed px-1.5 py-0.5"
      data-draft={occurrence.draftId}
      data-draft-start={occurrence.startTime}
      data-item={occurrence.item}
      data-testid="draft-was"
      role="img"
      style={{
        borderColor: tint.edge,
        color: tint.text,
        height: Math.max(((endMinute - startMinute) / 60) * hourHeight, 14),
        top: (startMinute / 60) * hourHeight,
        zIndex: OVER_BLOCKS_Z,
      }}
    >
      <p className="truncate text-[10px] leading-4 opacity-80">{label}</p>
    </div>
  );
}

/**
 * Where an all-day draft stood, in the lane: the column trace's dashed
 * outline, a chip's size, over the days it had. It takes a row like a
 * chip — the lane has no room to lie over — and no click.
 */
export function DraftLaneTrace({
  occurrence,
  style,
}: {
  occurrence: DraftOccurrence;
  style: { readonly left: string; readonly top: number; readonly width: string };
}) {
  const tint = useDraftTint()(occurrence.color);
  return (
    <div
      aria-label="Was: all-day"
      className="pointer-events-none absolute truncate rounded-event border border-dashed px-1.5 text-[10px] leading-5"
      data-draft={occurrence.draftId}
      data-draft-day={occurrence.startDate}
      data-item={occurrence.item}
      data-testid="draft-was"
      role="img"
      style={{ borderColor: tint.edge, color: tint.text, ...style }}
    >
      <span className="opacity-80">Was</span>
    </div>
  );
}

/**
 * A draft in a month cell, as the month draws what it stands for — an
 * event's time and title, a to-do's box and title — on the draft's hatch
 * and dashed edge, untagged: a cell has no room beside the title, and the
 * hatch says it alone. Where the focused draft was is the dashed outline
 * with "Was" and its start. A click on a draft focuses it, and never
 * opens the day.
 */
export function DraftMonthChip({
  className,
  occurrence,
  onClick,
  timeZone,
}: {
  /** The month's chip shape. */
  className: string;
  occurrence: DraftOccurrence;
  onClick: (draftId: string) => void;
  timeZone: string;
}) {
  const tint = useDraftTint()(occurrence.color);
  if (occurrence.kind === 'was') {
    return (
      <span
        aria-label={wasLabel(occurrence, timeZone, true).replace('Was', 'Was:')}
        className={`${className} pointer-events-none border border-dashed text-[10px]`}
        data-draft={occurrence.draftId}
        data-item={occurrence.item}
        data-testid="draft-was"
        role="img"
        style={{ borderColor: tint.edge, color: tint.text }}
      >
        <span className="truncate opacity-80">{wasLabel(occurrence, timeZone, true)}</span>
      </span>
    );
  }
  const pick = () => onClick(occurrence.draftId);
  const todo = occurrence.item === 'todo';
  const time = occurrence.isAllDay ? undefined : startLabel(occurrence, timeZone);
  return (
    <span
      aria-label={`Draft: ${occurrence.title}${time ? `, ${time}` : ''}`}
      className={`${className} cursor-pointer border border-dashed outline-none focus-visible:ring-2 focus-visible:ring-focus ${
        occurrence.focused ? 'ring-2 ring-primary' : ''
      }`}
      data-color={occurrence.color}
      data-draft={occurrence.draftId}
      data-focused={occurrence.focused ? '' : undefined}
      data-item={occurrence.item}
      data-testid="draft-chip"
      onClick={(clickEvent) => {
        clickEvent.stopPropagation();
        pick();
      }}
      onKeyDown={pressOn(pick)}
      role="button"
      style={draftFill(tint)}
      tabIndex={0}
      title={`Draft: ${occurrence.title}`}
    >
      {todo ? <TaskCheckMark checked={false} listColor={occurrence.color} size="month" /> : null}
      {time ? <span className="shrink-0 opacity-80">{time}</span> : null}
      <span className="min-w-0 flex-1 truncate">{occurrence.title || 'Untitled'}</span>
    </span>
  );
}
