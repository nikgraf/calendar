import { Schema } from 'effect';

/**
 * A Google sign-in that did not go through, other than by the user's own
 * Cancel (`SignInCancelledError`).
 */
export class SignInFailedError extends Schema.TaggedError<
  SignInFailedError,
  { readonly brand: unique symbol }
>()('SignInFailedError', {
  /** What happened, for the log. Never shown. */
  detail: Schema.String,
  /** What the user reads: what went wrong and what to do about it. */
  message: Schema.String,
}) {}

/** What went wrong, one sentence each. */
const MESSAGES = {
  /** The Mac has nothing to open Google's page with. */
  browser:
    "Maytide couldn't open your browser. Check your default browser in System Settings, then try again.",
  /** An answer with another sign-in's state. */
  foreignAnswer: "Google's answer belongs to another sign-in. Try again.",
  /** Google answered without what the sign-in needs. */
  incomplete: "Google's answer was incomplete. Try again.",
  /** The Mac's loopback server, which Google's page answers to. */
  listener: "Maytide couldn't start the sign-in on this Mac. Try again.",
  /** The iPhone's sign-in sheet. */
  sheet: "The Google sign-in sheet didn't open. Try again.",
  timeout: 'The sign-in took too long. Try again.',
  /** No connection when the answer is traded for tokens. */
  unreachable: "Maytide couldn't reach Google. Check your internet connection, then try again.",
} as const;

export const signInFailed = (why: keyof typeof MESSAGES, detail: string): SignInFailedError =>
  SignInFailedError.make({ detail, message: MESSAGES[why] });

/** Google said no. Its own short code is shown: it is all there is to look up or report. */
export const signInRefused = (code: string): SignInFailedError =>
  SignInFailedError.make({
    detail: `Google answered ${code}`,
    message: `Google didn't accept the sign-in (${code}). Try again.`,
  });

/**
 * A sign-in for one account that Google answered as another: its page
 * lets a person switch. Nothing is written, since what was asked for was
 * chosen for the first account.
 */
export const signedInAsAnother = (wanted: string, got: string): SignInFailedError =>
  SignInFailedError.make({
    detail: 'Google answered for another account than the sign-in was for',
    message: `Google signed in ${got}, not ${wanted}. Try again and choose ${wanted}.`,
  });
