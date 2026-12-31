import { readFileSync } from 'node:fs';
import {
  AppleCalendarClient,
  appleCalendarClientFrom,
  type AppleCalendarClientShape,
  AppleCalendarJson,
  AppleEventJson,
  makeFakeAppleCalendarClient,
} from '@calendar/apple-calendar';
import { Layer, Schema } from 'effect';
import { afterHold } from './eventKitHold.ts';
import { helperTransport, onHelperRestart } from './helperProcess.ts';

/** The fixture file's shape: the fake's seed (`FakeEventSeed` per event). */
const AppleCalendarFixture = Schema.Struct({
  calendars: Schema.optionalKey(Schema.Array(AppleCalendarJson)),
  events: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        event: AppleEventJson,
        recurrence: Schema.optional(Schema.Array(Schema.String)),
      }),
    ),
  ),
});

/**
 * CALENDAR_APPLE_CALENDAR=fixture: an in-memory EventKit seeded from the
 * JSON at CALENDAR_APPLE_CALENDAR_FIXTURE ({ calendars, events }) — the e2e
 * suite's Apple events, which exist nowhere on disk to seed otherwise.
 */
const fixtureClient = (): AppleCalendarClientShape | undefined => {
  const path = process.env['CALENDAR_APPLE_CALENDAR_FIXTURE'];
  if (process.env['CALENDAR_APPLE_CALENDAR'] !== 'fixture' || !path) {
    return undefined;
  }
  const fixture: unknown = JSON.parse(readFileSync(path, 'utf8'));
  // A file of another shape stops the launch, as one that is no JSON does.
  Schema.asserts(AppleCalendarFixture, fixture);
  const client = makeFakeAppleCalendarClient({ ...fixture, authorization: 'fullAccess' }).client;
  // Its writes wait while a spec holds them (eventKitHold.ts).
  return {
    ...client,
    applyBatch: (params) => afterHold(client.applyBatch(params)),
    create: (params) => afterHold(client.create(params)),
    createCalendar: (params) => afterHold(client.createCalendar(params)),
    delete: (params) => afterHold(client.delete(params)),
    deleteCalendar: (params) => afterHold(client.deleteCalendar(params)),
    move: (params) => afterHold(client.move(params)),
    renameCalendar: (params) => afterHold(client.renameCalendar(params)),
    setColor: (params) => afterHold(client.setColor(params)),
    update: (params) => afterHold(client.update(params)),
  };
};

/**
 * Apple events are read through and repainted only on a change event, so
 * a helper started again counts as one: what changed in Calendar while no
 * helper ran was announced to nobody. (Reminders and contacts are read
 * again by every pass, and need none.)
 */
const withRestartAsChange = (
  transport: ReturnType<typeof helperTransport>,
): ReturnType<typeof helperTransport> =>
  'unavailable' in transport
    ? transport
    : {
        invoke: transport.invoke,
        subscribe: (event, listener) => {
          const offEvent = transport.subscribe(event, listener);
          const offRestart = onHelperRestart(listener);
          return () => {
            offEvent();
            offRestart();
          };
        },
      };

/**
 * AppleCalendarClient over the Swift helper: every `calendar.*` method is
 * one stdio request. Without a helper binary the client reports
 * 'unavailable'; CALENDAR_APPLE_CALENDAR=off makes it unreachable on
 * purpose (see helperTransport).
 */
export const desktopAppleCalendarClient: AppleCalendarClientShape =
  fixtureClient() ??
  appleCalendarClientFrom(withRestartAsChange(helperTransport('CALENDAR_APPLE_CALENDAR')));

export const desktopAppleCalendarLayer: Layer.Layer<AppleCalendarClient> = Layer.succeed(
  AppleCalendarClient,
  desktopAppleCalendarClient,
);
