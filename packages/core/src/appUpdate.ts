/**
 * Why the desktop app does not update itself: a run from source (or the
 * e2e harness) has nothing to update, an app outside the Applications
 * folder may sit on a read-only volume (a disk image, or ~/Downloads
 * under App Translocation), and an unsigned build cannot prove the update
 * is its own.
 */
export type AppUpdateOffReason = 'notInApplications' | 'notPackaged' | 'notSigned';

/**
 * Where the desktop app's update of itself stands
 * (`apps/desktop/electron/updater/`). A new version downloads quietly and
 * installs on the next quit; `ready` asks for nothing more than a restart.
 * A failed automatic check is logged, never shown: the next one tries
 * again.
 */
export type AppUpdateState =
  | { readonly kind: 'checking' }
  | { readonly kind: 'downloading' }
  | { readonly kind: 'idle' }
  | { readonly kind: 'off'; readonly reason: AppUpdateOffReason }
  | { readonly kind: 'ready'; readonly version: string };

/** What Check for Updates… found, for the alert that answers it. */
export type AppUpdateCheckOutcome =
  | { readonly kind: 'downloading' }
  | { readonly kind: 'failed'; readonly message: string }
  | { readonly kind: 'off'; readonly reason: AppUpdateOffReason }
  | { readonly kind: 'ready'; readonly version: string }
  | { readonly kind: 'upToDate' };
