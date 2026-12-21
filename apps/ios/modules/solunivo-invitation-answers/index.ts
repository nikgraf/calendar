import { requireNativeModule } from 'expo';

/** An answer given with an invitation notification's button, as the native side kept it. */
export interface KeptInvitationAnswer {
  /** The button: `accept`, `maybe` or `decline`. */
  readonly action: string;
  /** Milliseconds since 1970. */
  readonly answeredAt: number;
  /** The notification's target, as JSON. */
  readonly target: string;
}

interface SolunivoInvitationAnswersNative {
  /** The answers went out (or could not): iOS may suspend the app again. */
  readonly finish: () => Promise<void>;
  /** Answers taken that could not be queued, kept again ahead of any newer ones. */
  readonly restore: (answers: ReadonlyArray<KeptInvitationAnswer>) => void;
  /** The answers not taken yet, oldest first; each is handed out once. */
  readonly take: () => ReadonlyArray<KeptInvitationAnswer>;
}

/**
 * Loaded lazily: `requireNativeModule` throws on a binary built before this
 * module existed, and a static call at import time would take the whole
 * app down with it.
 */
export const loadInvitationAnswersModule = (): SolunivoInvitationAnswersNative | undefined => {
  try {
    return requireNativeModule<SolunivoInvitationAnswersNative>('SolunivoInvitationAnswers');
  } catch {
    return undefined;
  }
};
