import { noticeCopy, PUBLISHED_MODEL, serverNoticeCopy, serverStandInCopy } from '@calendar/ai';
import type { Assistant } from '@calendar/app-state';
import { Button } from '../../ui/Button.tsx';

/** The notice's one action: download (the person agrees), try a failed download again, or Settings. */
const runAction = (kind: 'download' | 'mobile' | 'retry' | 'settings') => {
  void (kind === 'settings'
    ? window.calendarBridge.openSettings('model')
    : kind === 'retry'
      ? window.calendarBridge.assistantRetry()
      : window.calendarBridge.assistantDownload());
};

/** The notice's words, progress and one action, for the model the Assistant asks. */
const copyOf = (
  assistant: Assistant,
): {
  readonly action?: {
    readonly kind: 'download' | 'mobile' | 'retry' | 'settings';
    readonly label: string;
  };
  readonly lines: ReadonlyArray<string>;
  readonly progress?: number;
} =>
  assistant.kind === 'served'
    ? {
        action: { kind: 'settings', label: 'Open Settings' },
        lines: serverNoticeCopy(
          {
            baseUrl: assistant.server.baseUrl,
            model: assistant.server.model,
            problem: assistant.problem,
          },
          'Settings › AI Model',
        ),
      }
    : assistant.state === undefined
      ? { lines: [] }
      : noticeCopy(assistant.state, {
          device: 'Mac',
          network: undefined,
          size: PUBLISHED_MODEL.bytes,
        });

/**
 * The note beside the Assistant while its own model answers in the chosen
 * server's place (`standIn`): why the server cannot, and that the answers
 * come from this Mac meanwhile. Nothing otherwise.
 */
export function ServerStandInNote({
  assistant,
  className = '',
}: {
  readonly assistant: Assistant;
  /** Room around the line where it sits under a field. */
  readonly className?: string;
}) {
  if (assistant.kind !== 'served' || !assistant.standIn) {
    return null;
  }
  const { server } = assistant;
  return (
    <p
      className={`text-xs text-ink-secondary ${className}`}
      data-testid="assistant-stand-in"
      role="status"
    >
      {serverStandInCopy(
        { baseUrl: server.baseUrl, model: server.model, problem: assistant.problem },
        'Mac',
      )}
    </p>
  );
}

/**
 * What stands in the Assistant's place while its model cannot answer.
 * Its own model not on this Mac yet: the download's progress and that the
 * Assistant will be available soon, or what the person can do — download
 * it (the size said) or try again. A model server chosen instead: why it
 * does not answer, and Settings to change it. The form works meanwhile.
 * The same words as the iPhone's (`noticeCopy`, `serverNoticeCopy` in
 * @calendar/ai).
 */
export function AssistantModelNotice({ assistant }: { readonly assistant: Assistant }) {
  const copy = copyOf(assistant);
  if (copy.lines.length === 0) {
    return null;
  }
  return (
    <div
      className="flex flex-col items-start gap-2 rounded-control bg-fill p-3"
      data-kind={assistant.kind}
      data-testid="assistant-model-notice"
    >
      {copy.lines.map((line, index) => (
        <p
          className={index === 0 ? 'text-sm text-ink' : 'text-sm text-ink-secondary'}
          data-testid={index === 0 ? 'assistant-model-notice-text' : undefined}
          key={line}
        >
          {line}
        </p>
      ))}
      {copy.progress === undefined ? null : (
        <div
          aria-label={`${String(copy.progress)} percent downloaded`}
          aria-valuemax={100}
          aria-valuemin={0}
          aria-valuenow={copy.progress}
          className="h-1 w-full overflow-hidden rounded-full bg-hairline-strong"
          role="progressbar"
        >
          <div
            className="h-full rounded-full bg-primary"
            style={{ width: `${String(copy.progress)}%` }}
          />
        </div>
      )}
      {copy.action === undefined ? null : (
        <Button
          data-testid={`assistant-model-${copy.action.kind}`}
          onClick={() => {
            if (copy.action) {
              runAction(copy.action.kind);
            }
          }}
          size="sm"
        >
          {copy.action.label}
        </Button>
      )}
    </div>
  );
}
