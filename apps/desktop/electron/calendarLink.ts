import type { AppleCalendarClientShape } from '@calendar/apple-calendar';
import { Effect } from 'effect';

/**
 * EventKit's `eventIdentifier`, `<calendar store id>:<item id>`, whose item
 * part is the invitation's own UID (`…@google.com`, a long Exchange hex) or
 * `<…>/RID=<n>`: any character a URL path takes as it is (RFC 3986's
 * `pchar` and `/`), never `?`, `#`, `%` or a space, which would change the
 * URL. Only a UUID-shaped one is probed; the rest is what the scheme reads.
 */
const EVENT_IDENTIFIER = /^[A-Za-z0-9\-._~!$&'()*+,;=:@/]{1,512}$/u;

/**
 * `/usr/bin/open`'s arguments for "Open Calendar": that event in
 * Calendar.app, through `ical://ekevent/<eventIdentifier>?method=show&options=more`
 * (probed on macOS 27 with the full eventIdentifier), or Calendar.app alone
 * for anything that is not an identifier.
 */
export const calendarOpenArgs = (eventId: unknown): ReadonlyArray<string> =>
  typeof eventId === 'string' && EVENT_IDENTIFIER.test(eventId)
    ? [`ical://ekevent/${eventId}?method=show&options=more`]
    : ['-b', 'com.apple.iCal'];

/**
 * The EventKit identifier Calendar.app opens `eventId`'s occurrence at
 * `slot` by: an occurrence changed on its own has one of its own
 * (`eventKitId`), which the app's records never carry. `eventId` itself
 * without a slot, or when the read finds nothing or fails.
 */
export const occurrenceId = (
  client: Pick<AppleCalendarClientShape, 'eventKitId'>,
  eventId: unknown,
  slot: unknown,
): Promise<unknown> =>
  typeof eventId === 'string' && typeof slot === 'number'
    ? Effect.runPromise(
        client.eventKitId({ id: eventId, originalStartUtc: slot }).pipe(
          Effect.map((id) => id ?? eventId),
          Effect.orElseSucceed(() => eventId),
        ),
      )
    : Promise.resolve(eventId);
