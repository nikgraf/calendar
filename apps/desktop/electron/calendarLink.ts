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
