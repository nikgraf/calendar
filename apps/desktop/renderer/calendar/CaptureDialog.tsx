import type { CaptureState } from '@calendar/app-state';
import { useAssistant } from '../ai/assistantModel.ts';
import { Dialog } from '../Dialog.tsx';
import { AssistantModelNotice } from './assistant/AssistantModelNotice.tsx';

function CloseButton({ onClose }: { readonly onClose: () => void }) {
  return (
    <button
      className="rounded-lg border border-hairline px-3 py-1.5 text-sm"
      onClick={onClose}
      type="button"
    >
      Close
    </button>
  );
}

/** What the dialog says above the notice, and once the model answers. */
const leadOf = (served: boolean, ready: boolean): string =>
  served
    ? ready
      ? 'The model server answers now. Paste the text or image again to find its events.'
      : 'Events in a text or an image are found by the model server, which does not answer.'
    : ready
      ? 'The Assistant’s model is on this Mac now. Paste the text or image again to find its events.'
      : 'Events in a text or an image are found by the Assistant’s model, which is not on this Mac.';

/**
 * The Assistant's model cannot answer: its notice, as Ask your calendar
 * shows it (the download, its progress, a retry; or the server that does
 * not answer). The paste is not kept: once the model answers the dialog
 * says so and asks for it again.
 */
function ModelNotice({ onClose }: { readonly onClose: () => void }) {
  const assistant = useAssistant();
  const ready = assistant.status === 'ready';
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-ink-secondary" data-testid="capture-model-lead">
        {leadOf(assistant.kind === 'served', ready)}
      </p>
      {ready ? null : <AssistantModelNotice assistant={assistant} />}
      <div className="flex justify-end">
        <CloseButton onClose={onClose} />
      </div>
    </div>
  );
}

/**
 * What a paste shows while it is being read, and what it says when it
 * could not be: the progress and error states of a capture, and the
 * Assistant's model's notice when it is not here. The events it finds go
 * to the editor as drafts of one thread (CalendarApp), where each is
 * seen on the grid before anything is written, so there is no list to
 * review here any more.
 */
export function CaptureDialog({
  onClose,
  state,
}: {
  onClose: () => void;
  state: Exclude<CaptureState, { kind: 'idle' } | { kind: 'review' }>;
}) {
  return (
    <Dialog
      align="top"
      label="Events from paste"
      onClose={onClose}
      panelClassName="w-[560px] rounded-2xl bg-surface p-4 shadow-2xl"
      zIndex={40}
    >
      <div data-capture-state={state.kind}>
        {state.kind === 'reading' || state.kind === 'extracting' ? (
          <p className="text-sm text-ink-secondary">
            {state.kind === 'reading' ? 'Reading the image…' : 'Looking for events…'}
          </p>
        ) : state.kind === 'unavailable' ? (
          <ModelNotice onClose={onClose} />
        ) : (
          <div className="flex items-center gap-3">
            <p className="flex-1 text-sm text-ink-secondary">{state.message}</p>
            <CloseButton onClose={onClose} />
          </div>
        )}
      </div>
    </Dialog>
  );
}
