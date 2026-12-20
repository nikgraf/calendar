import { failureText } from '@calendar/core';
import { Effect } from 'effect';

/**
 * An Apple permission's state for the windows. A helper that did not
 * answer is a failure, with a sentence to show: never 'unavailable', which
 * says this build has no bridge at all and leaves nothing to try again.
 * Why it failed goes to the log.
 */
export const permissionStatus = <E>(
  app: 'Calendar' | 'Contacts' | 'Reminders',
  status: Effect.Effect<string, E>,
): Effect.Effect<string, string> =>
  status.pipe(
    Effect.tapError((error) =>
      Effect.logWarning('permission status not read', { app, error: failureText(error) }),
    ),
    Effect.mapError(() => `Solunivo couldn't check its access to ${app}.`),
  );
