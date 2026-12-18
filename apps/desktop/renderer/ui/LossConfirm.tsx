import { Button } from './Button.tsx';
import { CALLOUT_CLASS } from './calloutStyles.ts';

/**
 * The yes/no before items go for good: the backend's question (a copy
 * whose Apple calendar or list was deleted cannot be put back), with
 * Cancel first and focused, so Return keeps everything as it is.
 */
export function LossConfirm({
  confirmLabel,
  onCancel,
  onConfirm,
  question,
  size = 'sm',
}: {
  readonly confirmLabel: string;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
  readonly question: string;
  readonly size?: 'sm' | 'xs';
}) {
  return (
    <div
      className={`${CALLOUT_CLASS.danger} p-3 text-sm`}
      data-testid="loss-confirm"
      role="alertdialog"
    >
      <p className="font-medium">Delete for good?</p>
      <p className="mt-1 text-ink-secondary" data-testid="loss-confirm-question">
        {question}
      </p>
      <div className="mt-3 flex justify-end gap-2">
        <Button autoFocus onClick={onCancel} size={size}>
          Cancel
        </Button>
        <Button
          data-testid="loss-confirm-yes"
          onClick={onConfirm}
          size={size}
          variant="destructive"
        >
          {confirmLabel}
        </Button>
      </div>
    </div>
  );
}
