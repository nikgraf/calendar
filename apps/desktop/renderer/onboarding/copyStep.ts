import type { PendingImport } from '../settingsTransfer.ts';

/** What the setup's copy step shows. */
export interface CopyStepState {
  /** The open panel is up, or an import runs: the step's buttons are off. */
  readonly busy: boolean;
  /**
   * The last code Cancel turned down: the reader comes back with the iPhone
   * still showing it, and must not reopen the same preview from the camera.
   */
  readonly declined: string | null;
  /** Why the last try failed. */
  readonly notice: string | null;
  /** The preview, with the code behind it (null for a file). */
  readonly preview: { readonly code: string | null; readonly pending: PendingImport } | null;
}

export type CopyStepEvent =
  /** The open panel comes up, or the import starts. */
  | { readonly type: 'started' }
  /** The file or the import failed. */
  | { readonly message: string; readonly type: 'failed' }
  /** The open panel closed: on a file, or cancelled (null). */
  | { readonly pending: PendingImport | null; readonly type: 'picked' }
  | { readonly code: string; readonly pending: PendingImport; readonly type: 'codeRead' }
  /** Cancel under the preview. */
  | { readonly type: 'cancelled' };

export const COPY_STEP_START: CopyStepState = {
  busy: false,
  declined: null,
  notice: null,
  preview: null,
};

/**
 * The code reader keeps reading behind the open panel, so a file and a code
 * can arrive in either order: the file wins, and a cancelled panel takes
 * nothing away.
 */
export const copyStepReducer = (state: CopyStepState, event: CopyStepEvent): CopyStepState => {
  switch (event.type) {
    case 'started':
      return { ...state, busy: true, notice: null };
    case 'failed':
      // A preview stays, with why: "Copy these settings" tries again.
      return { ...state, busy: false, notice: event.message };
    case 'picked':
      return {
        ...state,
        busy: false,
        preview: event.pending ? { code: null, pending: event.pending } : state.preview,
      };
    case 'codeRead':
      // A read that ends once something is shown does not replace it.
      return state.preview
        ? state
        : { ...state, notice: null, preview: { code: event.code, pending: event.pending } };
    case 'cancelled':
      return {
        ...state,
        // A file's preview declines no code: the last one stays declined.
        declined: state.preview?.code ?? state.declined,
        notice: null,
        preview: null,
      };
  }
};
