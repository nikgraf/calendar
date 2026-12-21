import { errorMessage } from '../failureText.ts';
import { Effect, Queue, Schema, Stream } from 'effect';

/**
 * Helpers shared by the native bridge clients (Reminders, Contacts) on
 * both hosts: the desktop Swift helper over stdio and the iOS Expo
 * modules. They used to live in @calendar/reminders, which made
 * @calendar/contacts depend on it for nothing else.
 */

/** A `changes` stream from a subscribe/unsubscribe pair (helper event, module emitter). */
export const changesFromSubscription = (
  subscribe: (listener: () => void) => () => void,
): Stream.Stream<void> =>
  Stream.callback<void>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() =>
        subscribe(() => {
          Queue.offerUnsafe(queue, undefined);
        }),
      ),
      (unsubscribe) => Effect.sync(() => unsubscribe()),
    ),
  );

/**
 * The bridge's own message, whatever the transport wrapped around it. The
 * helper emits it verbatim; expo-modules-core rethrows it as
 * "FunctionCallException: … → Caused by: RemindersBridgeError: <message>
 * (at SolunivoReminders/SolunivoRemindersModule.swift:36)", so take the
 * last "Caused by:" segment and strip the exception name and the throw
 * site. Left on, the site made every iOS "accessDenied: <status>" name an
 * unknown status.
 */
export const bridgeMessage = (raw: string): string => {
  const causedBy = raw.lastIndexOf('Caused by:');
  const inner = causedBy === -1 ? raw : raw.slice(causedBy + 'Caused by:'.length);
  return inner
    .replace(/^\s*\w*BridgeError:\s*/, '')
    .replace(/\s*\(at [^()]+:\d+\)\s*$/, '')
    .trim();
};

/**
 * A bridge's answer as the user reads it: without the code in front
 * (`saveFailed: …`), which tells the TypeScript side what it was. After it
 * comes Apple's own sentence, or the bridge's. An `accessDenied` still an
 * answer here, not an access error, is the moment after the permission was
 * given, when the system does not know of it yet.
 */
export const bridgeAnswerText = (answer: string): string =>
  answer.startsWith('accessDenied: ')
    ? "Apple hasn't recorded the access you just gave. Try again in a moment."
    : answer.replace(/^(?:badRequest|fetchFailed|saveFailed): /, '');

/**
 * What a platform supplies to stand up a bridge client: one request
 * function and one event subscription. The desktop helper and the iOS
 * Expo modules both fit this shape.
 */
export interface BridgeTransport {
  readonly invoke: (method: string, params?: Record<string, unknown>) => Promise<unknown>;
  readonly subscribe: (event: string, listener: () => void) => () => void;
}

export const invokeAndDecode = <A, I, Failure>(
  invoke: () => Promise<unknown>,
  result: Schema.Codec<A, I>,
  onFailure: (message: string) => Failure,
  badResponse: (message: string) => Failure,
): Effect.Effect<A, Failure> =>
  Effect.tryPromise({
    catch: (error) => onFailure(bridgeMessage(errorMessage(error))),
    try: invoke,
  }).pipe(
    Effect.flatMap((raw) =>
      Schema.decodeUnknownEffect(result)(raw).pipe(
        Effect.mapError((error) => badResponse(`bad response: ${String(error)}`)),
      ),
    ),
  );
