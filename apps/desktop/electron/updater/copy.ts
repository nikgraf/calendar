import type { AppUpdateCheckOutcome, AppUpdateState } from '@calendar/core';

/**
 * The App menu's update item, under About: Check for Updates… while
 * nothing is waiting, Restart to Update once a new version is here, and a
 * dimmed line while a check or download runs. A run from source has none.
 */
export type UpdateMenuItem =
  | { readonly kind: 'busy'; readonly label: string }
  | { readonly kind: 'check'; readonly label: string }
  | { readonly kind: 'restart'; readonly label: string };

const CHECK: UpdateMenuItem = { kind: 'check', label: 'Check for Updates…' };

export const updateMenuItem = (state: AppUpdateState): UpdateMenuItem | undefined => {
  switch (state.kind) {
    case 'off':
      // An app that could update from elsewhere says why when asked.
      return state.reason === 'notPackaged' ? undefined : CHECK;
    case 'idle':
      return CHECK;
    case 'checking':
      return { kind: 'busy', label: 'Checking for Updates…' };
    case 'downloading':
      return { kind: 'busy', label: 'Downloading Update…' };
    case 'ready':
      return { kind: 'restart', label: 'Restart to Update' };
  }
};

/** The alert that answers Check for Updates…: its message and its smaller detail. */
export interface CheckAlert {
  readonly detail: string;
  readonly message: string;
}

export const checkAlert = (
  outcome: AppUpdateCheckOutcome,
  app: { readonly name: string; readonly version: string },
): CheckAlert => {
  switch (outcome.kind) {
    case 'upToDate':
      return {
        detail: `Version ${app.version} is the newest one.`,
        message: `${app.name} is up to date.`,
      };
    case 'downloading':
      return {
        detail: `It installs the next time you quit ${app.name}. Once it has downloaded, Restart to Update in the ${app.name} menu installs it at once.`,
        message: `A new version of ${app.name} is downloading.`,
      };
    case 'ready':
      return {
        detail: `Choose Restart to Update in the ${app.name} menu, or it installs the next time you quit.`,
        message: `Version ${outcome.version} of ${app.name} is ready.`,
      };
    case 'failed':
      return { detail: outcome.message, message: `${app.name} could not check for updates.` };
    case 'off':
      switch (outcome.reason) {
        case 'notInApplications':
          return {
            detail: `Move ${app.name} to the Applications folder and open it from there.`,
            message: `${app.name} updates itself only from the Applications folder.`,
          };
        case 'notSigned':
          return {
            detail: 'Only a signed build can check that an update is its own.',
            message: `This build of ${app.name} cannot update itself.`,
          };
        case 'notPackaged':
          return {
            detail: 'A run from source is updated with git.',
            message: `${app.name} does not update itself here.`,
          };
      }
  }
};
