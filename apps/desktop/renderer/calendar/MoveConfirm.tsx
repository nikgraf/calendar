import type { EditorConfirmRequest, useMoveConfirmation } from '@calendar/app-state';
import { CALLOUT_CLASS } from '../ui/calloutStyles.ts';
import { Button } from '../ui/Button.tsx';

/**
 * The buttons for each question. The e2e suite relies on the test ids and
 * on the move labels ("Keep here" / "Move anyway"); a delete's answer is
 * "Delete" like the editor's own button, so tests press it by test id.
 */
const labels = (request: EditorConfirmRequest): { readonly no: string; readonly yes: string } => {
  switch (request.kind) {
    case 'allEvents':
      return { no: 'Keep editing', yes: 'Save anyway' };
    case 'move':
      return { no: 'Keep here', yes: 'Move anyway' };
    case 'convert':
      return { no: `Keep as ${request.subject}`, yes: 'Convert anyway' };
    case 'delete':
      return { no: 'Keep', yes: 'Delete' };
    case 'switch':
      return { no: `Keep as ${request.subject}`, yes: 'Switch' };
  }
};

/**
 * The inline question the editor shows before a lossy move, conversion
 * or create-mode switch, and before a delete. The panel renders it as a
 * footer below the scrolling form, so it is on screen wherever the form
 * is scrolled to; the footer never grows past a few lines of text.
 */
export function MoveConfirm({
  moveConfirmation,
}: {
  moveConfirmation: ReturnType<typeof useMoveConfirmation>;
}) {
  const { pending } = moveConfirmation;
  if (pending === null) {
    return null;
  }
  const { no, yes } = labels(pending);
  return (
    <div
      className={`${CALLOUT_CLASS.warning} p-3 text-sm`}
      data-testid="move-confirm"
      role="alertdialog"
    >
      {/* A delete question carries the whole title: the text scrolls past
          a few lines so the answers stay in view at the smallest window. */}
      <p className="max-h-24 overflow-y-auto">{pending.summary}</p>
      <div className="mt-2 flex justify-end gap-2">
        <Button
          data-testid="move-confirm-no"
          onClick={() => moveConfirmation.answer(false)}
          size="sm"
        >
          {no}
        </Button>
        <button
          className="inline-flex h-7 items-center rounded-control bg-warning px-2.5 text-xs font-medium text-on-warning hover:bg-warning/90"
          data-testid="move-confirm-yes"
          onClick={() => moveConfirmation.answer(true)}
          type="button"
        >
          {yes}
        </button>
      </div>
    </div>
  );
}
