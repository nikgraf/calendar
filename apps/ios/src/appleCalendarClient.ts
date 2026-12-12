import {
  AppleCalendarClient,
  appleCalendarClientFrom,
  type AppleCalendarClientShape,
} from '@calendar/apple-calendar';
import type { BridgeTransport, EventRecord } from '@calendar/core';
import { Effect, Layer } from 'effect';
import { loadAppleCalendarModule } from '../modules/solunivo-apple-calendar/index.ts';

/**
 * AppleCalendarClient over the local Expo module (apps/ios/modules/
 * solunivo-apple-calendar). A dev client built before the module existed
 * reports 'unavailable' instead of crashing at import.
 */
const native = loadAppleCalendarModule();

const transport: BridgeTransport | { readonly unavailable: string } = native
  ? {
      invoke: (method, params) => native.invoke(method, params),
      // The module emits one event; the transport's event name is the
      // helper's, so map it here.
      subscribe: (_event, listener) => {
        const subscription = native.addListener('calendarChanged', listener);
        return () => subscription.remove();
      },
    }
  : { unavailable: 'calendar module not in this build — rebuild the dev client' };

export const iosAppleCalendarClient: AppleCalendarClientShape = appleCalendarClientFrom(transport);

export const iosAppleCalendarLayer: Layer.Layer<AppleCalendarClient> = Layer.succeed(
  AppleCalendarClient,
  iosAppleCalendarClient,
);

/** Whether this build can show Apple's event view (one built before it cannot). */
export const canShowAppleEvent = native?.showEvent !== undefined;

/** How Apple's event view closed; `unavailable` on a build without it. */
export type AppleEventViewOutcome = 'deleted' | 'done' | 'missing' | 'responded' | 'unavailable';

/**
 * Apple's own view of an Apple Calendar event (EventKitUI), where an
 * invitation on an Apple calendar is answered: EventKit cannot write the
 * user's reply, and the system sends it through the calendar's account.
 * The answer comes back as an EventKit change, like an edit in Calendar.
 */
export const showAppleEvent = async (
  event: Pick<EventRecord, 'id' | 'originalStartUtc' | 'recurringEventId' | 'startUtc'>,
): Promise<AppleEventViewOutcome> => {
  const show = native?.showEvent;
  if (!show) {
    return 'unavailable';
  }
  const seriesId = event.recurringEventId;
  if (seriesId === undefined) {
    return show(event.id, null).catch((): AppleEventViewOutcome => 'missing');
  }
  // An occurrence's EventKit identifier is its series' (`appleEventRecordId`),
  // one changed on its own has one of its own: read it at its slot, so one
  // moved onto another occurrence's start opens as itself.
  const slot = event.originalStartUtc;
  const eventKitId =
    slot === undefined
      ? seriesId
      : await Effect.runPromise(
          iosAppleCalendarClient.eventKitId({ id: seriesId, originalStartUtc: slot }).pipe(
            Effect.map((id) => id ?? seriesId),
            Effect.orElseSucceed(() => seriesId),
          ),
        );
  return show(eventKitId, event.startUtc).catch((): AppleEventViewOutcome => 'missing');
};
