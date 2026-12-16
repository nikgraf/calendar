import {
  type EditorConfirmAnswer,
  type EditorConfirmRequest,
  eventReadout,
  SCOPE_OPTIONS,
} from '@calendar/app-state';
import { type EventRecord, formatPlainTime, type RecurringScope, Temporal } from '@calendar/core';
import { useState } from 'react';
import { Button } from '../ui/Button.tsx';
import { Popover } from '../ui/Popover.tsx';
import {
  type AnchorRect,
  placeBeside,
  placeOver,
  type PopoverPlace,
} from '../ui/popoverPlacement.ts';

/** The popover's width (`w-68`), in px: `placeBeside` needs it before the panel is drawn. */
const WIDTH = 272;

/**
 * Where a delete's question opens: beside the event's block on the grid
 * when the Delete key asked, over the Delete button when that was
 * pressed.
 */
export const deletePlace = {
  beside: (block: AnchorRect): PopoverPlace => placeBeside(block, WIDTH, window.innerWidth),
  over: (button: AnchorRect): PopoverPlace => placeOver(button),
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
 * acted on (`place`): the event's block, or the Delete button. It never
 * opens under the pointer, so a second click where the first one landed
 * cannot delete; a click anywhere else, Escape and Cancel keep the item.
 *
 * A series' occurrence asks which events go here, in the question
 * itself: it opens on the scope the form holds, and Delete answers with
 * the one picked. Return deletes: the popover's first focus is on the
 * picked scope (the arrow keys change it) or, with nothing to pick, on
 * Delete.
 */
export function DeleteConfirm({
  detail,
  onAnswer,
  place,
  request,
}: {
  /** A line under the question: when the event is. */
  readonly detail?: string | undefined;
  readonly onAnswer: (answer: EditorConfirmAnswer) => void;
  readonly place: PopoverPlace;
  readonly request: EditorConfirmRequest;
}) {
  const { series } = request;
  const [scope, setScope] = useState<RecurringScope>(series?.scope ?? 'instance');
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
