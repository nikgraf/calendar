import {
  ContactsClient,
  type ContactsClientShape,
  ContactsRequestError,
  makeFakeContactsClient,
} from '@calendar/contacts';
import { expect, it } from '@effect/vitest';
import { Effect, Layer } from 'effect';
import { TestClock } from 'effect/testing';
import { BIRTHDAYS_KEY, CONTACTS_KEY } from '@calendar/db/keys';
import { layer as reactivityLayer, Reactivity } from 'effect/reactivity/Reactivity';
import { describe } from 'vite-plus/test';
import { DeviceContacts } from './deviceContacts.ts';

const alice = { contactId: 'c1', displayName: 'Alice', email: 'alice@example.com' };

/** Gives every other runnable fiber a turn. */
const settle = Effect.forEach(Array.from({ length: 5 }), () => Effect.yieldNow, {
  concurrency: 1,
  discard: true,
});

describe('DeviceContacts', () => {
  it.effect('a burst of lookups against a stale cache takes one snapshot', () => {
    const { client, state } = makeFakeContactsClient({ contacts: [alice] });
    return Effect.gen(function* () {
      const contacts = yield* DeviceContacts;
      const results = yield* Effect.all([contacts.list, contacts.list, contacts.list], {
        concurrency: 'unbounded',
      });
      for (const result of results) {
        expect(result.map((contact) => contact.email)).toEqual(['alice@example.com']);
      }
      expect(state.calls.filter((call) => call === 'snapshot')).toHaveLength(1);
    }).pipe(
      Effect.provide(
        DeviceContacts.layer.pipe(
          Layer.provide(Layer.succeed(ContactsClient, client)),
          Layer.provide(reactivityLayer),
        ),
      ),
    );
  });

  it.effect('a failed snapshot keeps the previous contacts and retries soon', () => {
    const { client, state } = makeFakeContactsClient({ contacts: [alice] });
    let failing = false;
    const flaky: ContactsClientShape = {
      ...client,
      snapshot: Effect.suspend(() =>
        failing
          ? Effect.fail(ContactsRequestError.make({ message: 'bridge died', method: 'snapshot' }))
          : client.snapshot,
      ),
    };
    return Effect.gen(function* () {
      const contacts = yield* DeviceContacts;
      expect(yield* contacts.list).toHaveLength(1);

      // The bridge fails on the stale refetch: the old list stays, and
      // the failure is not cached as a fresh empty snapshot.
      failing = true;
      state.contacts.push({ contactId: 'c2', displayName: 'Bob', email: 'bob@example.com' });
      yield* TestClock.adjust('6 minutes');
      expect((yield* contacts.list).map((contact) => contact.email)).toEqual(['alice@example.com']);

      // 31 s later the next lookup tries again instead of waiting five
      // minutes, and picks up the change.
      failing = false;
      yield* TestClock.adjust('31 seconds');
      expect((yield* contacts.list).map((contact) => contact.email)).toEqual([
        'alice@example.com',
        'bob@example.com',
      ]);
    }).pipe(
      Effect.provide(
        DeviceContacts.layer.pipe(
          Layer.provide(Layer.succeed(ContactsClient, flaky)),
          Layer.provide(reactivityLayer),
        ),
      ),
    );
  });

  it.effect(
    'birthdays ride the same snapshot, and an old bridge without the method keeps the last list',
    () => {
      const { client, state } = makeFakeContactsClient({
        birthdays: [
          { contactId: 'c1', day: 4, displayName: 'Alice', month: 3, year: 1994 },
          { contactId: 'c2', day: 1, month: 1 },
        ],
        contacts: [alice],
      });
      let legacy = false;
      const bridge: ContactsClientShape = {
        ...client,
        birthdays: Effect.suspend(() =>
          legacy
            ? Effect.fail(
                ContactsRequestError.make({
                  message: 'unknown contacts method: contacts.birthdays',
                  method: 'birthdays',
                }),
              )
            : client.birthdays,
        ),
      };
      return Effect.gen(function* () {
        const contacts = yield* DeviceContacts;
        const birthdays = yield* contacts.birthdays;
        // One bridge round trip serves both lists; a nameless row is skipped.
        expect(birthdays.map((record) => [record.id, record.displayName, record.year])).toEqual([
          ['device:c1', 'Alice', 1994],
        ]);
        expect(state.calls.filter((call) => call === 'snapshot')).toHaveLength(1);
        expect(state.calls.filter((call) => call === 'birthdays')).toHaveLength(1);
        expect(yield* contacts.list).toHaveLength(1);
        expect(state.calls.filter((call) => call === 'snapshot')).toHaveLength(1);

        legacy = true;
        yield* TestClock.adjust('6 minutes');
        expect((yield* contacts.birthdays).map((record) => record.id)).toEqual(['device:c1']);
        expect(yield* contacts.list).toHaveLength(1);
      }).pipe(
        Effect.provide(
          DeviceContacts.layer.pipe(
            Layer.provide(Layer.succeed(ContactsClient, bridge)),
            Layer.provide(reactivityLayer),
          ),
        ),
      );
    },
  );

  it.effect('a renamed contact invalidates the birthdays key; an unchanged list does not', () => {
    const { client, state } = makeFakeContactsClient({
      birthdays: [{ contactId: 'c1', day: 4, displayName: 'Alice', month: 3 }],
      contacts: [alice],
    });
    return Effect.gen(function* () {
      const contacts = yield* DeviceContacts;
      const reactivity = yield* Reactivity;
      let invalidations = 0;
      reactivity.registerUnsafe([BIRTHDAYS_KEY], () => {
        invalidations += 1;
      });
      yield* contacts.birthdays;
      expect(invalidations).toBe(1);
      state.birthdays[0] = { ...state.birthdays[0]!, displayName: 'Alicia' };
      yield* TestClock.adjust('6 minutes');
      expect((yield* contacts.birthdays)[0]!.displayName).toBe('Alicia');
      expect(invalidations).toBe(2);
      yield* TestClock.adjust('6 minutes');
      yield* contacts.birthdays;
      expect(invalidations).toBe(2);
    }).pipe(
      Effect.provide(
        DeviceContacts.layer.pipe(
          Layer.provide(Layer.succeed(ContactsClient, client)),
          Layer.provideMerge(reactivityLayer),
        ),
      ),
    );
  });

  it.effect(
    'a contact added, renamed or deleted without a birthday invalidates the contacts key',
    () => {
      const { client, state } = makeFakeContactsClient({ contacts: [alice] });
      return Effect.gen(function* () {
        const contacts = yield* DeviceContacts;
        const reactivity = yield* Reactivity;
        const invalidated = { birthdays: 0, contacts: 0 };
        reactivity.registerUnsafe([BIRTHDAYS_KEY], () => {
          invalidated.birthdays += 1;
        });
        reactivity.registerUnsafe([CONTACTS_KEY], () => {
          invalidated.contacts += 1;
        });
        const names = Effect.map(contacts.people, (people) =>
          people.map((person) => person.displayName),
        );
        expect(yield* names).toEqual(['Alice']);
        expect(invalidated).toEqual({ birthdays: 0, contacts: 1 });

        state.contacts.push({ contactId: 'c2', displayName: 'Tom', email: 'tom@example.com' });
        yield* TestClock.adjust('6 minutes');
        expect(yield* names).toEqual(['Alice', 'Tom']);
        expect(invalidated).toEqual({ birthdays: 0, contacts: 2 });

        state.contacts[1] = { ...state.contacts[1]!, displayName: 'Thomas' };
        yield* TestClock.adjust('6 minutes');
        expect(yield* names).toEqual(['Alice', 'Thomas']);
        expect(invalidated).toEqual({ birthdays: 0, contacts: 3 });

        state.contacts.pop();
        yield* TestClock.adjust('6 minutes');
        expect(yield* names).toEqual(['Alice']);
        expect(invalidated).toEqual({ birthdays: 0, contacts: 4 });

        // An unchanged address book invalidates nothing.
        yield* TestClock.adjust('6 minutes');
        yield* names;
        expect(invalidated).toEqual({ birthdays: 0, contacts: 4 });
      }).pipe(
        Effect.provide(
          DeviceContacts.layer.pipe(
            Layer.provide(Layer.succeed(ContactsClient, client)),
            Layer.provideMerge(reactivityLayer),
          ),
        ),
      );
    },
  );

  it.effect('a change notification refreshes the birthdays', () => {
    const { client, state } = makeFakeContactsClient({ contacts: [alice] });
    return Effect.gen(function* () {
      const contacts = yield* DeviceContacts;
      expect(yield* contacts.birthdays).toEqual([]);
      state.birthdays.push({ contactId: 'c1', day: 4, displayName: 'Alice', month: 3 });
      // The change stream is consumed on a forked fiber: let it subscribe
      // before the notification fires, let it take the element before the
      // debounce timer is advanced, and let the refresh finish after.
      yield* settle;
      state.emitChange();
      yield* settle;
      yield* TestClock.adjust('3 seconds');
      yield* settle;
      expect((yield* contacts.birthdays).map((record) => record.displayName)).toEqual(['Alice']);
    }).pipe(
      Effect.provide(
        DeviceContacts.layer.pipe(
          Layer.provide(Layer.succeed(ContactsClient, client)),
          Layer.provide(reactivityLayer),
        ),
      ),
    );
  });
});
