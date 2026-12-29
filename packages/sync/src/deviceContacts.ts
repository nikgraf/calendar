import { BirthdayRecord, BirthdaySourceRef, Contact } from '@calendar/core';
import { ContactsClient, contactsReadable, type DeviceBirthdayJson } from '@calendar/contacts';
import { BIRTHDAYS_KEY, CONTACTS_KEY } from '@calendar/db/keys';
import { Clock, Context, Effect, Layer, Ref, type Scope, Semaphore, Stream } from 'effect';
import { Reactivity } from 'effect/reactivity/Reactivity';

/** A snapshot older than this is refetched on the next lookup. */
const STALE_AFTER_MS = 5 * 60 * 1000;
/** After a failed snapshot the previous contacts stay and a retry waits this long. */
const FAILURE_RETRY_MS = 30 * 1000;
/** CNContactStoreDidChange arrives in bursts (iCloud sync). */
const CHANGE_DEBOUNCE = '2 seconds';

export interface DeviceContactsShape {
  /** Birthdays from the same snapshot (empty without access); refreshes when stale. */
  readonly birthdays: Effect.Effect<ReadonlyArray<BirthdayRecord>>;
  /** The cached address book (empty without access); refreshes when stale. */
  readonly list: Effect.Effect<ReadonlyArray<Contact>>;
  /** The same address book as people: one per contact that has a name. */
  readonly people: Effect.Effect<ReadonlyArray<DevicePerson>>;
  /** Refetches now — after a grant, or a change notification. Never fails. */
  readonly refresh: Effect.Effect<void>;
}

/** A device contact as a person, not as one of its email addresses. */
export interface DevicePerson {
  readonly contactId: string;
  readonly displayName: string;
}

interface Snapshot {
  readonly birthdays: ReadonlyArray<BirthdayRecord>;
  readonly contacts: ReadonlyArray<Contact>;
  readonly loadedAt: number | null;
  readonly people: ReadonlyArray<DevicePerson>;
}

const EMPTY: Snapshot = { birthdays: [], contacts: [], loadedAt: null, people: [] };

/** One person per contact id, named by its first row that has a name. */
const peopleOf = (
  rows: ReadonlyArray<{ readonly contactId: string; readonly displayName?: string | undefined }>,
): ReadonlyArray<DevicePerson> => {
  const byId = new Map<string, DevicePerson>();
  for (const row of rows) {
    const displayName = row.displayName?.trim();
    if (displayName && !byId.has(row.contactId)) {
      byId.set(row.contactId, { contactId: row.contactId, displayName });
    }
  }
  return [...byId.values()];
};

const birthdayRecord = (row: DeviceBirthdayJson): BirthdayRecord | undefined => {
  const displayName = row.displayName?.trim();
  if (!displayName) {
    return undefined;
  }
  const id = `device:${row.contactId}`;
  return BirthdayRecord.make({
    day: row.day,
    displayName,
    id,
    month: row.month,
    sources: [BirthdaySourceRef.make({ id, source: 'device' })],
    year: row.year,
  });
};

/** Stable digest of a birthday list, so a refresh that changed nothing invalidates nothing. */
const digest = (birthdays: ReadonlyArray<BirthdayRecord>): string =>
  birthdays
    .map(
      (record) =>
        `${record.id}:${record.displayName}:${String(record.month)}-${String(record.day)}:${String(record.year)}`,
    )
    .sort()
    .join('|');

/** The same for the people: who is in the address book, and under which name. */
const peopleDigest = (people: ReadonlyArray<DevicePerson>): string =>
  people
    .map((person) => `${person.contactId}:${person.displayName}`)
    .sort()
    .join('|');

/**
 * The device address book, held in memory for the invitee typeahead and
 * the birthday lane — never written to SQLite. Loaded lazily on first
 * lookup, refreshed on change notifications and when stale (which also
 * picks up a grant made in System Settings without pressing anything in
 * the app). No access or no bridge simply means no device suggestions.
 */
const make: Effect.Effect<DeviceContactsShape, never, ContactsClient | Reactivity | Scope.Scope> =
  Effect.gen(function* () {
    const client = yield* ContactsClient;
    const reactivity = yield* Reactivity;
    const state = yield* Ref.make<Snapshot>(EMPTY);
    // One snapshot at a time: a typeahead burst against a stale cache used
    // to fire one CNContactStore enumeration per keystroke.
    const inFlight = Semaphore.makeUnsafe(1);

    const isStale = (snapshot: Snapshot, now: number): boolean =>
      snapshot.loadedAt === null || now - snapshot.loadedAt > STALE_AFTER_MS;

    const setSnapshot = (next: Snapshot) =>
      Effect.gen(function* () {
        const previous = yield* Ref.get(state);
        yield* Ref.set(state, next);
        // The people apart from the birthdays: a contact added, renamed
        // or deleted without a birthday changes Settings' list of everyone
        // and no birthday.
        const changed = [
          ...(digest(previous.birthdays) === digest(next.birthdays) ? [] : [BIRTHDAYS_KEY]),
          ...(peopleDigest(previous.people) === peopleDigest(next.people) ? [] : [CONTACTS_KEY]),
        ];
        if (changed.length > 0) {
          yield* reactivity.invalidate(changed);
        }
      });

    const fetchSnapshot = Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const authorization = yield* client.status.pipe(
        Effect.orElseSucceed(() => 'unavailable' as const),
      );
      if (!contactsReadable(authorization)) {
        yield* setSnapshot({ birthdays: [], contacts: [], loadedAt: now, people: [] });
        return;
      }
      const fetched = yield* Effect.result(client.snapshot);
      const previous = yield* Ref.get(state);
      if (fetched._tag === 'Failure') {
        // Keep what we had and retry soon — a failure used to cache an
        // empty list as if it were fresh, blanking suggestions for 5 min.
        yield* Effect.logWarning('device contacts snapshot failed', {
          error: String(fetched.failure),
        });
        yield* Ref.set(state, {
          ...previous,
          loadedAt: now - STALE_AFTER_MS + FAILURE_RETRY_MS,
        });
        return;
      }
      const contacts = fetched.success.map((row) =>
        Contact.make({
          displayName: row.displayName,
          email: row.email,
          id: `device:${row.contactId}:${row.email.toLowerCase()}`,
          source: 'device',
        }),
      );
      // A bridge built before `contacts.birthdays` existed rejects the
      // method: keep the previous birthdays rather than fail the snapshot
      // the typeahead needs.
      const birthdays = yield* client.birthdays.pipe(
        Effect.map((rows) => rows.flatMap((row) => birthdayRecord(row) ?? [])),
        Effect.orElseSucceed(() => previous.birthdays),
      );
      yield* setSnapshot({ birthdays, contacts, loadedAt: now, people: peopleOf(fetched.success) });
    });

    const refresh: Effect.Effect<void> = inFlight.withPermits(1)(fetchSnapshot);

    const ensureFresh = (): Effect.Effect<Snapshot> =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const current = yield* Ref.get(state);
        if (isStale(current, now)) {
          // Re-check under the permit: a burst of lookups waits for the one
          // refresh in flight instead of each starting its own.
          yield* inFlight.withPermits(1)(
            Effect.gen(function* () {
              const latest = yield* Ref.get(state);
              const checkedAt = yield* Clock.currentTimeMillis;
              if (isStale(latest, checkedAt)) {
                yield* fetchSnapshot;
              }
            }),
          );
        }
        return yield* Ref.get(state);
      });

    // In the layer's scope: it stops when the layer closes.
    yield* Effect.forkScoped(
      client.changes.pipe(
        Stream.debounce(CHANGE_DEBOUNCE),
        Stream.runForEach(() => refresh),
      ),
    );

    return {
      birthdays: Effect.map(ensureFresh(), (snapshot) => snapshot.birthdays),
      list: Effect.map(ensureFresh(), (snapshot) => snapshot.contacts),
      people: Effect.map(ensureFresh(), (snapshot) => snapshot.people),
      refresh,
    };
  });

export class DeviceContacts extends Context.Service<DeviceContacts, DeviceContactsShape>()(
  '@calendar/sync/deviceContacts',
) {
  static readonly layer: Layer.Layer<DeviceContacts, never, ContactsClient | Reactivity> =
    Layer.effect(DeviceContacts)(make);
}
