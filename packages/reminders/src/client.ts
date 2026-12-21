import {
  bridgeAnswerText,
  type BridgeTransport,
  invokeAndDecode,
  changesFromSubscription,
} from '@calendar/core';
import { Context, Effect, Schema, Stream } from 'effect';
import {
  ListListsResult,
  type ReminderJson,
  type ReminderListJson,
  RemindersAuthorization,
  ReminderResult,
  type ReminderWrite,
  REMINDERS_METHODS,
  RequestAccessResult,
  SnapshotResult,
  StatusResult,
} from './protocol.ts';

/** EventKit access is missing (denied/restricted/not asked yet). */
export class RemindersAccessError extends Schema.TaggedError<
  RemindersAccessError,
  { readonly brand: unique symbol }
>()('RemindersAccessError', {
  authorization: RemindersAuthorization,
}) {
  override readonly message =
    'Solunivo has no access to Reminders. Allow it under Privacy & Security in the system settings.';
}

/** No native Reminders bridge on this build/platform (helper missing, module absent). */
export class RemindersUnavailableError extends Schema.TaggedError<
  RemindersUnavailableError,
  { readonly brand: unique symbol }
>()('RemindersUnavailableError', {
  message: Schema.String,
}) {}

/** The bridge answered with an error (EventKit save failure, bad id, …). */
export class RemindersRequestError extends Schema.TaggedError<
  RemindersRequestError,
  { readonly brand: unique symbol }
>()('RemindersRequestError', {
  /** As the bridge gave it, its code in front: `notFound: rem-1`. */
  answer: Schema.String,
  method: Schema.String,
}) {
  override get message(): string {
    return this.answer.startsWith('notFound: list ')
      ? 'This list can no longer be found.'
      : this.answer.startsWith('notFound:')
        ? 'This reminder can no longer be found.'
        : bridgeAnswerText(this.answer);
  }
}

export type RemindersError =
  | RemindersAccessError
  | RemindersRequestError
  | RemindersUnavailableError;

const AUTHORIZATIONS: ReadonlySet<string> = new Set([
  'denied',
  'fullAccess',
  'notDetermined',
  'restricted',
  'unavailable',
  'writeOnly',
]);
const isAuthorization = (value: string): value is RemindersAuthorization =>
  AUTHORIZATIONS.has(value);

export interface RemindersClientShape {
  /**
   * Fires whenever EventKit's database changed (any app, any item) — a
   * latency hint for the sync engine, not a correctness mechanism: it
   * reaches a live observer only. Empty where there is no bridge.
   */
  readonly changes: Stream.Stream<void>;
  readonly create: (params: {
    readonly listId: string;
    readonly reminder: ReminderWrite;
  }) => Effect.Effect<ReminderJson, RemindersError>;
  readonly delete: (params: { readonly id: string }) => Effect.Effect<void, RemindersError>;
  readonly listLists: Effect.Effect<ReadonlyArray<ReminderListJson>, RemindersError>;
  /** Triggers the OS prompt when undetermined; resolves to the outcome. */
  readonly requestAccess: Effect.Effect<boolean, RemindersError>;
  readonly setCompleted: (params: {
    readonly completed: boolean;
    readonly id: string;
  }) => Effect.Effect<ReminderJson, RemindersError>;
  /**
   * Every reminder's (listId, id) plus full rows for those modified since
   * `changedSince` (epoch ms; omit for everything). See SnapshotResult.
   */
  readonly snapshot: (params: {
    readonly changedSince?: number | undefined;
  }) => Effect.Effect<SnapshotResult, RemindersError>;
  readonly status: Effect.Effect<RemindersAuthorization, RemindersError>;
  readonly update: (params: {
    readonly changes: ReminderWrite & { readonly listId?: string | undefined };
    readonly id: string;
  }) => Effect.Effect<ReminderJson, RemindersError>;
}

export class RemindersClient extends Context.Service<RemindersClient, RemindersClientShape>()(
  '@calendar/reminders/client/RemindersClient',
) {}

/**
 * A transport-agnostic implementation over "send a method + JSON params,
 * get JSON back" — the desktop helper stdio call and the iOS Expo module
 * both fit that shape, so each platform only supplies `invoke`.
 */
export const makeRemindersClient = (
  invoke: (method: string, params?: Record<string, unknown>) => Promise<unknown>,
  changes: Stream.Stream<void> = Stream.empty,
): RemindersClientShape => {
  // iOS records a prompt's answer a moment after the alert closes; the
  // status read right after can still say notDetermined (20 s+ on a CI
  // runner), which read as "the prompt never opened" and flagged a freshly
  // granted account. Once a prompt was answered in this process, that
  // answer is the truth until the system reports something definite —
  // then the lag is over, and a later notDetermined is a real reset (the
  // Mac keeps running through `tccutil reset`).
  let answered: RemindersAuthorization | undefined;
  const settled = (status: RemindersAuthorization): RemindersAuthorization => {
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
  ): Effect.Effect<A, RemindersError> =>
    invokeAndDecode(
      () => invoke(method, params),
      result,
      (message): RemindersError => {
        // The native sides prefix access failures (see RemindersBridgeError)
        // so they surface as the typed error the sync engine acts on.
        if (message.startsWith('accessDenied: ')) {
          const status = message.slice('accessDenied: '.length);
          // The bridge checks the same lagging status before every read and
          // write: after a granted prompt its notDetermined is that lag, not
          // lost access. Fail this call only — an access error would flag
          // the account the user just connected.
          if (status === 'notDetermined' && answered === 'fullAccess') {
            return RemindersRequestError.make({
              answer: `${message} (the system has not recorded the granted access yet)`,
              method,
            });
          }
          return RemindersAccessError.make({
            authorization: isAuthorization(status) ? status : 'denied',
          });
        }
        if (message.includes('helper unavailable')) {
          return RemindersUnavailableError.make({ message });
        }
        return RemindersRequestError.make({ answer: message, method });
      },
      (message) => RemindersRequestError.make({ answer: message, method }),
    );

  return {
    changes,
    create: ({ listId, reminder }) =>
      Effect.map(
        call(REMINDERS_METHODS.create, ReminderResult, { listId, reminder }),
        (r) => r.reminder,
      ),
    delete: ({ id }) => Effect.asVoid(call(REMINDERS_METHODS.delete, Schema.Unknown, { id })),
    listLists: Effect.map(call(REMINDERS_METHODS.listLists, ListListsResult), (r) => r.lists),
    requestAccess: Effect.map(call(REMINDERS_METHODS.requestAccess, RequestAccessResult), (r) => {
      answered = r.granted ? 'fullAccess' : 'denied';
      return r.granted;
    }),
    setCompleted: ({ completed, id }) =>
      Effect.map(
        call(REMINDERS_METHODS.setCompleted, ReminderResult, { completed, id }),
        (r) => r.reminder,
      ),
    snapshot: ({ changedSince }) =>
      call(
        REMINDERS_METHODS.snapshot,
        SnapshotResult,
        changedSince === undefined ? {} : { changedSince },
      ),
    status: Effect.map(call(REMINDERS_METHODS.status, StatusResult), (r) =>
      settled(r.authorization),
    ),
    update: ({ changes, id }) =>
      Effect.map(
        call(REMINDERS_METHODS.update, ReminderResult, { changes, id }),
        (r) => r.reminder,
      ),
  };
};

/**
 * Every method fails with RemindersUnavailableError — the client for
 * builds without a bridge (tests, e2e, a desktop without the helper).
 * `status` reports 'unavailable' instead of failing so UIs can render it.
 */
export const unavailableRemindersClient = (reason: string): RemindersClientShape => {
  const fail = <A>(): Effect.Effect<A, RemindersError> =>
    Effect.fail(RemindersUnavailableError.make({ message: reason }));
  return {
    changes: Stream.empty,
    create: () => fail(),
    delete: () => fail(),
    listLists: fail(),
    requestAccess: fail(),
    setCompleted: () => fail(),
    snapshot: () => fail(),
    status: Effect.succeed('unavailable' as const),
    update: () => fail(),
  };
};

/** The helper's / module's change event for this bridge. */
export const REMINDERS_CHANGED_EVENT = 'reminders.changed';

/**
 * One client per host from the transport it has — or from the reason it
 * has none (no helper binary, an older dev client, a kill switch), in
 * which case every call reports 'unavailable' instead of failing.
 */
export const remindersClientFrom = (
  source: BridgeTransport | { readonly unavailable: string },
): RemindersClientShape =>
  'unavailable' in source
    ? unavailableRemindersClient(source.unavailable)
    : makeRemindersClient(
        source.invoke,
        changesFromSubscription((listener) => source.subscribe(REMINDERS_CHANGED_EVENT, listener)),
      );
