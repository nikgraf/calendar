import { Schema } from 'effect';
import {
  ModelUnavailableError,
  type CaptureJob,
  type CaptureMissing,
  type CapturePhase,
  type CaptureResult,
  type CaptureSource,
  type TextRecognizer,
} from '@calendar/ai';
import { Temporal } from '@calendar/core';
import { useRef, useState } from 'react';
import type { EventEditorPrefill } from './editorModel.ts';

/** One extracted event in the review list. */
export interface CaptureRow {
  readonly id: string;
  readonly prefill: EventEditorPrefill;
  /** `added` once the editor opened from this row saved. */
  readonly status: 'added' | 'open';
}

export type CaptureState =
  | { readonly kind: 'error'; readonly message: string }
  | { readonly kind: 'extracting' }
  | { readonly kind: 'idle' }
  | { readonly kind: 'reading' }
  /** The Assistant's model is not on the device: the caller shows its notice. */
  | { readonly kind: 'unavailable' }
  | {
      readonly kind: 'review';
      /** Why some events may be missing (`captureMissingNote`), where some may be. */
      readonly missing: CaptureMissing | undefined;
      /** The text the rows were read from, for their notes. */
      readonly notes: string;
      readonly rows: ReadonlyArray<CaptureRow>;
    };

/** What one capture run reports back, in order. */
export type CaptureEvent =
  | { readonly kind: 'error'; readonly message: string }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'phase'; readonly phase: CapturePhase }
  | {
      readonly drafts: ReadonlyArray<EventEditorPrefill>;
      readonly kind: 'review';
      readonly missing: CaptureMissing | undefined;
      /** The text the drafts were read from, for their notes. */
      readonly notes: string;
    }
  | { readonly kind: 'single'; readonly notes: string; readonly prefill: EventEditorPrefill };

const IDLE: CaptureState = { kind: 'idle' };

/** What both apps tell the user over the drafts when some events may be missing. */
export const captureMissingNote = (missing: CaptureMissing): string => {
  switch (missing) {
    case 'capped':
      return 'The text may have more events than one capture takes — some may be missing.';
    case 'cut':
      return 'The text was long, so only its beginning was read — later events may be missing.';
    case 'unread':
      return "Part of the text couldn't be read — some events may be missing.";
  }
};

/**
 * One capture, start to finish, as events: the phases while it runs, then
 * exactly one of `single` (open the editor directly), `review` (show the
 * list), `unavailable` (the Assistant's model is not here) or `error`.
 * Pure apart from the model and OCR calls, so it is the part under test;
 * the hook below only threads it into React state.
 */
export const runCapture = async (
  {
    capture,
    recognizer,
    signal,
    timeZone,
  }: {
    capture: CaptureJob;
    recognizer: TextRecognizer;
    /** Aborted when the capture is dismissed or replaced: the model is asked nothing more. */
    signal?: AbortSignal | undefined;
    timeZone: string;
  },
  source: CaptureSource,
  emit: (event: CaptureEvent) => void,
): Promise<void> => {
  let result: CaptureResult;
  try {
    result = await capture(source, {
      onPhase: (phase) => emit({ kind: 'phase', phase }),
      recognizer,
      referenceDate: Temporal.Now.plainDateISO(timeZone).toString(),
      signal,
      timeZone,
    });
  } catch (error) {
    emit(
      Schema.is(ModelUnavailableError)(error)
        ? { kind: 'unavailable' }
        : { kind: 'error', message: "That couldn't be read — try again." },
    );
    return;
  }
  if (result.kind === 'rejected') {
    emit({ kind: 'error', message: result.reason });
    return;
  }
  const [only] = result.drafts;
  // One draft is the text's one event only when nothing may be missing.
  if (only && result.drafts.length === 1 && result.missing === undefined) {
    emit({ kind: 'single', notes: result.notes, prefill: only });
    return;
  }
  emit({
    drafts: result.drafts,
    kind: 'review',
    missing: result.missing,
    notes: result.notes,
  });
};

/** Applies a run's event to the state; `single` is the caller's, so it leaves idle. */
export const applyCaptureEvent = (event: CaptureEvent): CaptureState => {
  switch (event.kind) {
    case 'error':
      return { kind: 'error', message: event.message };
    case 'phase':
      return { kind: event.phase };
    case 'review':
      return {
        kind: 'review',
        missing: event.missing,
        notes: event.notes,
        rows: event.drafts.map((prefill, index) => ({
          id: `capture-${index}`,
          prefill,
          status: 'open',
        })),
      };
    case 'single':
      return IDLE;
    case 'unavailable':
      return { kind: 'unavailable' };
  }
};

export const markCaptureRowAdded = (state: CaptureState, id: string): CaptureState =>
  state.kind === 'review'
    ? {
        ...state,
        rows: state.rows.map((row) => (row.id === id ? { ...row, status: 'added' } : row)),
      }
    : state;

/**
 * The state behind the capture review (desktop CaptureDialog, iOS
 * CaptureSheet). A single extracted event never shows the list: it goes to
 * `onSingle`, and the caller opens its editor exactly as for quick-add.
 */
export const useCaptureModel = ({
  capture,
  onMany,
  onSingle,
  recognizer,
  timeZone,
}: {
  /** How a text is read: the Assistant's job set's `capture`. */
  readonly capture: CaptureJob;
  /**
   * Takes several found events instead of the review list (both apps
   * open them as one thread of drafts); without it the state goes to
   * `review` and the caller shows the list. `missingNote` says why some
   * events may be missing (`captureMissingNote`), where some may be;
   * `notes` is the text they were read from, for each draft's notes.
   */
  readonly onMany?:
    | ((
        drafts: ReadonlyArray<EventEditorPrefill>,
        missingNote: string | undefined,
        notes: string,
      ) => void)
    | undefined;
  readonly onSingle: (prefill: EventEditorPrefill, notes: string) => void;
  readonly recognizer: TextRecognizer;
  readonly timeZone: string;
}) => {
  const [state, setState] = useState<CaptureState>(IDLE);
  // A dismissed or superseded run must not resurface its result later.
  const run = useRef(0);
  // ...nor keep the model busy: its pieces still to read are never asked.
  const running = useRef<AbortController | undefined>(undefined);

  /**
   * `onSettled` fires once the run has ended, whatever the outcome and
   * even after a dismiss — the caller's chance to release what the source
   * referred to (iOS deletes the shared image), which must happen when the
   * model turned out unavailable just as much as after a successful read.
   */
  const start = (source: CaptureSource, onSettled?: () => void) => {
    const current = ++run.current;
    running.current?.abort();
    const controller = new AbortController();
    running.current = controller;
    setState({ kind: source.kind === 'image' ? 'reading' : 'extracting' });
    void runCapture(
      { capture, recognizer, signal: controller.signal, timeZone },
      source,
      (event) => {
        if (event.kind !== 'phase') {
          onSettled?.();
        }
        if (current !== run.current) {
          return;
        }
        if (event.kind === 'single') {
          onSingle(event.prefill, event.notes);
        }
        if (event.kind === 'review' && onMany) {
          onMany(
            event.drafts,
            event.missing === undefined ? undefined : captureMissingNote(event.missing),
            event.notes,
          );
          setState(IDLE);
          return;
        }
        setState(applyCaptureEvent(event));
      },
    );
  };

  const markAdded = (id: string) => {
    setState((previous) => markCaptureRowAdded(previous, id));
  };

  const dismiss = () => {
    run.current += 1;
    running.current?.abort();
    setState(IDLE);
  };

  return { dismiss, markAdded, start, state };
};
