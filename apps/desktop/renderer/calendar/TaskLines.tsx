import type { ReactNode } from 'react';

/** A reminder's title line (`leading-4`). */
const TASK_LINE = 16;

/** How many lines of title a reminder's block has room for in its `clearPx`, inside its padding. */
export const taskLines = (clearPx: number): number =>
  Math.max(1, Math.floor((clearPx - 4) / TASK_LINE));

/**
 * A reminder's words in its block: the box first, the title beside it and
 * on under it, so a narrow block spends its second line's whole width on
 * letters. `tag` (a draft's) hangs at the right of the first line.
 */
export function TaskLines({
  check,
  children,
  lines,
  tag,
}: {
  check: ReactNode;
  children: ReactNode;
  lines: number;
  tag?: ReactNode;
}) {
  return (
    <div
      className="overflow-hidden [-webkit-box-orient:vertical]"
      style={{ display: '-webkit-box', WebkitLineClamp: lines }}
    >
      {/* The clamp counts this block's lines; the box floats inside it. A
          line taller than the text would push the second line in too, so
          the box gives its extra height back. */}
      <div className="[overflow-wrap:anywhere]">
        <span className="float-left -my-0.5 mr-0.5 flex">{check}</span>
        {tag ? <span className="float-right ml-1 flex h-4 items-center">{tag}</span> : null}
        {children}
      </div>
    </div>
  );
}
