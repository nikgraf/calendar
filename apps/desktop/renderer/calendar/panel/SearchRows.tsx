import {
  type EventRecord,
  type EventSearchHit,
  markMatches,
  searchEventWhen,
  searchTaskWhen,
  type TaskListInfo,
  type TaskRecord,
} from '@calendar/core';
import { RepeatIcon } from '../../ui/icons.tsx';
import { TaskCheckMark } from '../TaskCheck.tsx';
import { useTint } from '../tint.ts';

/**
 * A search result's row, as Search lists it and an answer of Ask your
 * calendar stands on: an event's dot in its calendar's color, title, when
 * and place; a task's check, title, due day and list. The letters a word
 * met are bold.
 */

export const ROW_CLASS =
  'flex w-full items-start gap-2 rounded-control px-2 py-1.5 text-left outline-none hover:bg-fill';

/** The highlighted row: the fill paired with a ring in the `focus` grey. The field keeps the keyboard focus, and its ring. */
export const HIGHLIGHT_CLASS = 'bg-fill ring-2 ring-focus';

/** What a row's button carries besides its content: in Search, its place in the list the keys walk. */
export interface RowButtonProps {
  readonly 'aria-selected'?: boolean | undefined;
  readonly className: string;
  readonly id?: string | undefined;
  readonly role?: 'option' | undefined;
}

/** The text with the letters a search word met set in bold. */
export function Marked({ text, words }: { text: string; words: ReadonlyArray<string> }) {
  return (
    <>
      {markMatches(text, words).map((piece, index) =>
        piece.marked ? (
          <mark className="bg-transparent font-semibold text-inherit" key={index}>
            {piece.text}
          </mark>
        ) : (
          piece.text
        ),
      )}
    </>
  );
}

export function EventResultRow({
  button,
  color,
  hit,
  marks,
  onOpen,
  timeZone,
  today,
}: {
  button: RowButtonProps;
  /** The event's calendar color, as `makeColorLookup` gives it. */
  color: string;
  hit: EventSearchHit;
  marks: ReadonlyArray<string>;
  onOpen: (event: EventRecord) => void;
  timeZone: string;
  today: string;
}) {
  const tint = useTint();
  const { event } = hit;
  return (
    <li>
      <button
        {...button}
        data-search-result
        data-testid="search-event"
        onClick={() => onOpen(event)}
        type="button"
      >
        <span
          aria-hidden
          className="mt-1.5 size-2 shrink-0 rounded-full"
          data-color={color}
          style={{ backgroundColor: tint(color).edge }}
        />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1">
            <span className="truncate text-sm font-medium" data-testid="search-title">
              <Marked text={event.title} words={marks} />
            </span>
            {hit.repeating ? (
              <span className="shrink-0 text-ink-secondary" data-testid="search-repeats">
                <RepeatIcon size={12} />
                <span className="sr-only">, repeats</span>
              </span>
            ) : null}
          </span>
          <span className="block truncate text-xs text-ink-secondary" data-testid="search-when">
            {searchEventWhen(event, timeZone, today)}
          </span>
          {event.location ? (
            <span className="block truncate text-xs text-ink-secondary">
              <Marked text={event.location} words={marks} />
            </span>
          ) : null}
        </span>
      </button>
    </li>
  );
}

export function TaskResultRow({
  button,
  list,
  marks,
  onOpen,
  task,
  today,
}: {
  button: RowButtonProps;
  list: TaskListInfo | undefined;
  marks: ReadonlyArray<string>;
  onOpen: (task: TaskRecord) => void;
  task: TaskRecord;
  today: string;
}) {
  const done = task.status === 'completed';
  return (
    <li>
      <button
        {...button}
        data-search-result
        data-testid="search-task"
        onClick={() => onOpen(task)}
        type="button"
      >
        {/* Wrapped, so the row's hover does not preview a tick: the row opens the task. */}
        <span className="mt-px shrink-0">
          <TaskCheckMark checked={done} listColor={list?.colorHex} size="row" />
        </span>
        <span className="min-w-0 flex-1">
          <span
            className={`block truncate text-sm ${done ? 'text-ink-secondary line-through' : ''}`}
            data-testid="search-title"
          >
            <Marked text={task.title} words={marks} />
          </span>
          {done ? <span className="sr-only">Done.</span> : null}
          <span className="block truncate text-xs text-ink-secondary" data-testid="search-when">
            {[searchTaskWhen(task, today), list?.title].filter(Boolean).join(' · ')}
          </span>
        </span>
      </button>
    </li>
  );
}
