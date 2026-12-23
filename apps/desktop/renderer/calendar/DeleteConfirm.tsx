import {
  type EditorConfirmAnswer,
  type EditorConfirmRequest,
  eventReadout,
  SCOPE_OPTIONS,
} from '@calendar/app-state';
import { type EventRecord, formatPlainTime, type RecurringScope, Temporal } from '@calendar/core';
import { useEffectEvent, useLayoutEffect, useState } from 'react';
import { Button } from '../ui/Button.tsx';
import { Popover } from '../ui/Popover.tsx';
import {
  placeBeside,
  placeOver,
  type PopoverPlace,
  samePlace,
  type ScreenPoint,
} from '../ui/popoverPlacement.ts';
import { selectedBlockRect } from './selectedBlock.ts';

/**
 * The popover's size in px, which `placeBeside` needs before the panel is
 * drawn: its width (`w-68`), and the most its height can be, with a title
 * that scrolls, a date on two lines and a series' three choices.
 */
const PANEL = { height: 304, width: 272 };

/**
 * What asked for a delete: the Delete key on the calendar, for the
 * selected event's block, or a Delete button. The key says where the
 * pointer rested as it was pressed: a question that followed the pointer
 * from there on would run from the hand that goes to answer it.
 */
export type DeleteFrom =
  | { readonly kind: 'block'; readonly pointer: ScreenPoint | null }
  | { readonly kind: 'button' };

/**
 * Where a delete's question opens, as the window is now: beside the
 * event's block on the grid, clear of the pointer, when the Delete key
 * asked and the block is on show, else over the Delete button. With
 * neither to point at, in the window's middle.
 */
export const locateDelete = (from: DeleteFrom, button: Element | null): PopoverPlace => {
  if (from.kind === 'block') {
    const block = selectedBlockRect();
    if (block) {
      return placeBeside(
        block,
        PANEL,
        { height: window.innerHeight, width: window.innerWidth },
        from.pointer,
      );
    }
  }
  if (button) {
    return placeOver(button.getBoundingClientRect());
  }
  return {
    align: 'start',
    anchor: { x: (window.innerWidth - PANEL.width) / 2, y: window.innerHeight / 3 },
  };
};

/** When the event is, under the question: its day, and its start unless it is all day. */
export const deleteDetail = (event: EventRecord, timeZone: string): string => {
  const { date, isAllDay, startTime } = eventReadout(event, timeZone);
  const day = Temporal.PlainDate.from(date).toLocaleString('en-US', {
    day: 'numeric',
    month: 'long',
    weekday: 'long',
  });
  return isAllDay ? day : `${day} · ${formatPlainTime(startTime)}`;
};

/**
 * The question before a delete, in a popover that points at what was
 * acted on (`locate`): the event's block, or the Delete button. It opens
 * clear of the pointer, also where the panel moved the event from under
 * it, so a second click where the first one landed cannot delete; a click
 * anywhere else, Escape and Cancel keep the item.
 * It is placed before the first paint, and it follows what it points at:
 * measured again every frame while it is open, it moves when that moved.
 * The grid gives way to the panel that opens as an event is selected, a
 * long event's words settle a moment after their column, the window is
 * resized; no one of them says when it is done. A frame's measure reads
 * the layout the frame has anyway, and nothing is drawn again for a
 * place that stayed.
 *
 * A series' occurrence asks which events go here, in the question
 * itself: it opens on the scope the form holds, and Delete answers with
 * the one picked. Return deletes: the popover's first focus is on the
 * picked scope (the arrow keys change it) or, with nothing to pick, on
 * Delete.
 */
export function DeleteConfirm({
  detail,
  locate,
  onAnswer,
  request,
}: {
  /** A line under the question: when the event is. */
  readonly detail?: string | undefined;
  /** Where it opens, measured now (`locateDelete`). */
  readonly locate: () => PopoverPlace;
  readonly onAnswer: (answer: EditorConfirmAnswer) => void;
  readonly request: EditorConfirmRequest;
}) {
  const { series } = request;
  const [scope, setScope] = useState<RecurringScope>(series?.scope ?? 'instance');
  const [place, setPlace] = useState<PopoverPlace | null>(null);
  const measure = useEffectEvent(() => {
    const now = locate();
    setPlace((was) => (was && samePlace(was, now) ? was : now));
  });
  useLayoutEffect(() => {
    let frame = 0;
    const follow = () => {
      measure();
      frame = requestAnimationFrame(follow);
    };
    follow();
    return () => cancelAnimationFrame(frame);
  }, []);
  if (!place) {
    return null;
  }
  return (
    <Popover
      align={place.align}
      anchor={place.anchor}
      arrow={place.arrow}
      className="w-68"
      closeLabel="Keep"
      label="Delete"
      onClose={() => onAnswer(false)}
    >
      <form
        className="flex flex-col gap-2.5 p-1.5"
        data-testid="delete-confirm"
        onSubmit={(submit) => {
          submit.preventDefault();
          onAnswer(series ? { scope } : true);
        }}
      >
        <div className="flex flex-col gap-0.5">
          {/* The question carries the whole title: it scrolls past a few lines. */}
          <p className="max-h-24 overflow-y-auto text-sm font-semibold break-words">
            {series?.question ?? request.summary}
          </p>
          {detail ? <p className="text-xs text-ink-secondary">{detail}</p> : null}
        </div>
        {series ? (
          <fieldset className="-mx-1 flex flex-col">
            <legend className="sr-only">Which events</legend>
            {SCOPE_OPTIONS.map((option) => (
              <label
                className="flex cursor-pointer items-center gap-2 rounded-control px-2 py-1.5 text-sm hover:bg-fill"
                key={option.value}
              >
                <input
                  checked={scope === option.value}
                  className="size-3.5 accent-primary"
                  data-initial-focus={scope === option.value ? '' : undefined}
                  data-testid={`delete-scope-${option.value}`}
                  name="delete-scope"
                  onChange={() => setScope(option.value)}
                  type="radio"
                />
                {option.label}
              </label>
            ))}
          </fieldset>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button
            data-testid="delete-confirm-no"
            onClick={() => onAnswer(false)}
            size="sm"
            variant="secondary"
          >
            Cancel
          </Button>
          <Button
            data-initial-focus={series ? undefined : ''}
            data-testid="delete-confirm-yes"
            size="sm"
            submit
            variant="destructive"
          >
            Delete
          </Button>
        </div>
      </form>
    </Popover>
  );
}
