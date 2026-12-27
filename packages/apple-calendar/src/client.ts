import { type BridgeTransport, invokeAndDecode, changesFromSubscription } from '@calendar/core';
import { Context, Effect, Schema, Stream } from 'effect';
import {
  AppleCalendarAccessError,
  type AppleCalendarError,
  AppleCalendarRequestError,
  AppleCalendarUnavailableError,
} from './errors.ts';
import {
  APPLE_CALENDAR_METHODS,
  type AppleCalendarJson,
  type AppleEventJson,
  ApplyBatchResult,
  type BatchWrite,
  type CalendarAuthorization,
  CalendarResult,
  EventResult,
  EventsResult,
  type EventWrite,
  ListCalendarsResult,
  type OccurrenceRef,
  RequestAccessResult,
  SeriesResult,
  type Span,
  StatusResult,
} from './protocol.ts';
import { withSeriesIdentity } from './seriesIdentity.ts';

const AUTHORIZATIONS: ReadonlySet<string> = new Set([
  'denied',
  'fullAccess',
  'notDetermined',
  'restricted',
  'unavailable',
  'writeOnly',
]);
const isAuthorization = (value: string): value is CalendarAuthorization =>
  AUTHORIZATIONS.has(value);

/**
 * The bridge as it answers: every identifier is EventKit's own, so an
 * occurrence changed on its own carries `<series id>/RID=…` (identity.ts)
 * and a ref by slot finds only what carries exactly its `id`. Only
 * `withSeriesIdentity` and the fake speak to it directly.
 */
export interface AppleCalendarBridgeShape {
  /**
   * Several single-event writes under one commit (at most
   * `APPLE_BATCH_MAX`). Resolves to the writes that could not be made, by
   * index; the others landed.
   */
  readonly applyBatch: (params: {
    readonly ops: ReadonlyArray<BatchWrite>;
  }) => Effect.Effect<ApplyBatchResult['failures'], AppleCalendarError>;
  /**
   * Fires whenever EventKit's database changed (any app, any item). The
   * backend holds no Apple event rows, so this is what repaints the UI
   * after an edit in Calendar.app; it reaches a live observer only.
   */
  readonly changes: Stream.Stream<void>;
  readonly create: (params: {
    readonly calendarId: string;
    readonly event: EventWrite;
  }) => Effect.Effect<AppleEventJson, AppleCalendarError>;
  /**
   * A new calendar in the account new events default to when that is
   * iCloud or another CalDAV account, else on this device — never Exchange.
   */
  readonly createCalendar: (params: {
    readonly title: string;
  }) => Effect.Effect<AppleCalendarJson, AppleCalendarError>;
  readonly delete: (params: {
    readonly ref: OccurrenceRef;
    readonly span: Span;
  }) => Effect.Effect<void, AppleCalendarError>;
  /** Deletes a calendar with every event in it (EventKit unsubscribes from a subscription this way). */
  readonly deleteCalendar: (params: {
    readonly calendarId: string;
  }) => Effect.Effect<void, AppleCalendarError>;
  /** Every event and occurrence overlapping [startUtc, endUtc), across all calendars. */
  readonly events: (params: {
    readonly endUtc: number;
    readonly startUtc: number;
  }) => Effect.Effect<ReadonlyArray<AppleEventJson>, AppleCalendarError>;
  readonly listCalendars: Effect.Effect<ReadonlyArray<AppleCalendarJson>, AppleCalendarError>;
  /** Moves a single event, or a whole series, to another calendar of the store. */
  readonly move: (params: {
    readonly calendarId: string;
    readonly id: string;
  }) => Effect.Effect<AppleEventJson, AppleCalendarError>;
  readonly renameCalendar: (params: {
    readonly calendarId: string;
    readonly title: string;
  }) => Effect.Effect<AppleCalendarJson, AppleCalendarError>;
  /** Triggers the OS prompt when undetermined; resolves to the outcome. */
  readonly requestAccess: Effect.Effect<boolean, AppleCalendarError>;
  readonly series: (params: {
    readonly id: string;
  }) => Effect.Effect<SeriesResult, AppleCalendarError>;
  readonly setColor: (params: {
    readonly calendarId: string;
    readonly colorHex: string;
  }) => Effect.Effect<void, AppleCalendarError>;
  readonly status: Effect.Effect<CalendarAuthorization, AppleCalendarError>;
  readonly update: (params: {
    readonly changes: EventWrite;
    readonly ref: OccurrenceRef;
    readonly span: Span;
  }) => Effect.Effect<AppleEventJson, AppleCalendarError>;
}

/** A series as a whole: its first occurrence as the rule draws it, and its rules (none: a single event). */
export type AppleSeries = Pick<SeriesResult, 'first' | 'rules'>;

/**
 * What the app talks to: the bridge under `withSeriesIdentity`. Every
 * occurrence of a series is named by the series' id and its slot,
 * changed on its own or not — in what is read and in a ref that carries
 * `originalStartUtc`. An `id` without a slot is EventKit's own and names
 * exactly one event (a single event, or a series through its first
 * occurrence).
 */
export interface AppleCalendarClientShape extends Omit<AppleCalendarBridgeShape, 'series'> {
  /**
   * EventKit's own identifier for one occurrence of a series, found as
   * `occurrence` finds it: the series' for one the rule draws, its own
   * `<series id>/RID=…` for one changed on its own — what Calendar.app
   * opens it by. Undefined when it is gone.
   */
  readonly eventKitId: (ref: {
    readonly id: string;
    readonly originalStartUtc: number;
  }) => Effect.Effect<string | undefined, AppleCalendarError>;
  /**
   * One occurrence of a series as EventKit has it now, where a write by
   * its slot reaches it: any occurrence the rule draws, and one changed
   * on its own wherever its identifier still names it by that slot, or
   * within `APPLE_WRITE_REACH_MS` of the slot. Undefined when it is gone
   * — or out of that reach, which a read cannot tell apart.
   */
  readonly occurrence: (ref: {
    readonly id: string;
    readonly originalStartUtc: number;
  }) => Effect.Effect<AppleEventJson | undefined, AppleCalendarError>;
  readonly series: (params: {
    readonly id: string;
  }) => Effect.Effect<AppleSeries, AppleCalendarError>;
}

export class AppleCalendarClient extends Context.Service<
  AppleCalendarClient,
  AppleCalendarClientShape
>()('@calendar/apple-calendar/client/AppleCalendarClient') {}

const refParams = (ref: OccurrenceRef): Record<string, unknown> =>
  ref.originalStartUtc === undefined
    ? { id: ref.id }
    : { id: ref.id, originalStartUtc: ref.originalStartUtc };

/**
 * A transport-agnostic implementation over "send a method + JSON params,
 * get JSON back": the desktop helper stdio call and the iOS Expo module
 * both fit, so each platform only supplies `invoke`.
 */
export const makeAppleCalendarBridge = (
  invoke: (method: string, params?: Record<string, unknown>) => Promise<unknown>,
  changes: Stream.Stream<void> = Stream.empty,
): AppleCalendarBridgeShape => {
  // iOS records a prompt's answer a moment after the alert closes; the
  // status read right after can still say notDetermined (20 s+ on a CI
  // runner), which read as "the prompt never opened" and flagged a freshly
  // granted account. Once a prompt was answered in this process, that
  // answer is the truth until the system reports something definite —
  // then the lag is over, and a later notDetermined is a real reset (the
  // Mac keeps running through `tccutil reset`).
  let answered: CalendarAuthorization | undefined;
  const settled = (status: CalendarAuthorization): CalendarAuthorization => {
    if (status !== 'notDetermined') {
      answered = undefined;
      return status;
    }
    return answered ?? status;
  };

  const call = <A, I>(
    method: string,
    result: Schema.Codec<A, I>,
    params?: Record<string, unknown>,
  ): Effect.Effect<A, AppleCalendarError> =>
    invokeAndDecode(
      () => invoke(method, params),
      result,
      (message): AppleCalendarError => {
        if (message.startsWith('accessDenied: ')) {
          const status = message.slice('accessDenied: '.length);
          // The bridge checks the same lagging status before every read and
          // write: after a granted prompt its notDetermined is that lag, not
          // lost access. Fail this call only — an access error would flag
          // the account the user just connected.
          if (status === 'notDetermined' && answered === 'fullAccess') {
            return AppleCalendarRequestError.make({
              answer: `${message} (the system has not recorded the granted access yet)`,
              method,
            });
          }
          return AppleCalendarAccessError.make({
            authorization: isAuthorization(status) ? status : 'denied',
          });
        }
        if (message.includes('helper unavailable')) {
          return AppleCalendarUnavailableError.make({ message });
        }
        return AppleCalendarRequestError.make({ answer: message, method });
      },
      (message) => AppleCalendarRequestError.make({ answer: message, method }),
    );

  return {
    applyBatch: ({ ops }) =>
      Effect.map(
        call(APPLE_CALENDAR_METHODS.applyBatch, ApplyBatchResult, {
          ops: ops.map((op) =>
            op.kind === 'create'
              ? { calendarId: op.calendarId, event: op.event, kind: op.kind }
              : op.kind === 'update'
                ? { ...refParams(op.ref), changes: op.changes, kind: op.kind }
                : { ...refParams(op.ref), kind: op.kind },
          ),
        }),
        (r) => r.failures,
      ),
    changes,
    create: ({ calendarId, event }) =>
      Effect.map(
        call(APPLE_CALENDAR_METHODS.create, EventResult, { calendarId, event }),
        (r) => r.event,
      ),
    createCalendar: ({ title }) =>
      Effect.map(
        call(APPLE_CALENDAR_METHODS.createCalendar, CalendarResult, { title }),
        (r) => r.calendar,
      ),
    delete: ({ ref, span }) =>
      Effect.asVoid(
        call(APPLE_CALENDAR_METHODS.delete, Schema.Unknown, { ...refParams(ref), span }),
      ),
    deleteCalendar: ({ calendarId }) =>
      Effect.asVoid(call(APPLE_CALENDAR_METHODS.deleteCalendar, Schema.Unknown, { calendarId })),
    events: ({ endUtc, startUtc }) =>
      Effect.map(
        call(APPLE_CALENDAR_METHODS.events, EventsResult, { endUtc, startUtc }),
        (r) => r.events,
      ),
    listCalendars: Effect.map(
      call(APPLE_CALENDAR_METHODS.listCalendars, ListCalendarsResult),
      (r) => r.calendars,
    ),
    move: ({ calendarId, id }) =>
      Effect.map(
        call(APPLE_CALENDAR_METHODS.move, EventResult, { calendarId, id }),
        (r) => r.event,
      ),
    renameCalendar: ({ calendarId, title }) =>
      Effect.map(
        call(APPLE_CALENDAR_METHODS.renameCalendar, CalendarResult, { calendarId, title }),
        (r) => r.calendar,
      ),
    requestAccess: Effect.map(
      call(APPLE_CALENDAR_METHODS.requestAccess, RequestAccessResult),
      (r) => {
        answered = r.granted ? 'fullAccess' : 'denied';
        return r.granted;
      },
    ),
    series: ({ id }) => call(APPLE_CALENDAR_METHODS.series, SeriesResult, { id }),
    setColor: ({ calendarId, colorHex }) =>
      Effect.asVoid(
        call(APPLE_CALENDAR_METHODS.setColor, Schema.Unknown, { calendarId, colorHex }),
      ),
    status: Effect.map(call(APPLE_CALENDAR_METHODS.status, StatusResult), (r) =>
      settled(r.authorization),
    ),
    update: ({ changes, ref, span }) =>
      Effect.map(
        call(APPLE_CALENDAR_METHODS.update, EventResult, { ...refParams(ref), changes, span }),
        (r) => r.event,
      ),
  };
};

/** The bridge over `invoke`, as the app talks to it (`withSeriesIdentity`). */
export const makeAppleCalendarClient = (
  invoke: (method: string, params?: Record<string, unknown>) => Promise<unknown>,
  changes: Stream.Stream<void> = Stream.empty,
): AppleCalendarClientShape => withSeriesIdentity(makeAppleCalendarBridge(invoke, changes));

/**
 * Every method fails with AppleCalendarUnavailableError — the client for
 * builds without a bridge (tests, e2e, a desktop without the helper).
 * `status` reports 'unavailable' instead of failing so UIs can render it.
 */
export const unavailableAppleCalendarClient = (reason: string): AppleCalendarClientShape => {
  const fail = <A>(): Effect.Effect<A, AppleCalendarError> =>
    Effect.fail(AppleCalendarUnavailableError.make({ message: reason }));
  return {
    applyBatch: () => fail(),
    changes: Stream.empty,
    create: () => fail(),
    createCalendar: () => fail(),
    delete: () => fail(),
    deleteCalendar: () => fail(),
    eventKitId: () => fail(),
    events: () => fail(),
    listCalendars: fail(),
    move: () => fail(),
    occurrence: () => fail(),
    renameCalendar: () => fail(),
    requestAccess: fail(),
    series: () => fail(),
    setColor: () => fail(),
    status: Effect.succeed('unavailable' as const),
    update: () => fail(),
  };
};

/** The helper's / module's change event for this bridge. */
export const APPLE_CALENDAR_CHANGED_EVENT = 'calendar.changed';

export const appleCalendarClientFrom = (
  source: BridgeTransport | { readonly unavailable: string },
): AppleCalendarClientShape =>
  'unavailable' in source
    ? unavailableAppleCalendarClient(source.unavailable)
    : makeAppleCalendarClient(
        source.invoke,
        changesFromSubscription((listener) =>
          source.subscribe(APPLE_CALENDAR_CHANGED_EVENT, listener),
        ),
      );
