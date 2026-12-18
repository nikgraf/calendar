import { describeImportSummary } from '@calendar/core';
import type { PendingImport } from '../settingsTransfer.ts';
import { Button } from '../ui/Button.tsx';

/**
 * What an import would change, before it does: the lines both apps word
 * the same way, the promise that nothing is removed, Cancel and Import.
 * Shared by the file import and the code readers in Settings and the
 * calendar window.
 */
export function ImportPreview({
  busy = false,
  onCancel,
  onConfirm,
  pending,
  testId,
}: {
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  pending: PendingImport;
  testId: string;
}) {
  return (
    <div data-testid={testId}>
      <h3 className="font-medium">Import {pending.source}?</h3>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-ink-secondary">
        {describeImportSummary(pending.summary).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-ink-secondary">Nothing is removed by an import.</p>
      <div className="mt-4 flex justify-end gap-2">
        <Button data-testid={`${testId}-cancel`} disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
        <Button
          aria-label="Import settings"
          data-testid={`${testId}-confirm`}
          disabled={busy}
          onClick={onConfirm}
          variant="primary"
        >
          Import
        </Button>
      </div>
    </div>
  );
}
