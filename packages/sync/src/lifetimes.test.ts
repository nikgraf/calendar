import { unavailableAppleCalendarClient } from '@calendar/apple-calendar';
import { ContactsClient, makeFakeContactsClient } from '@calendar/contacts';
import { reposLayer, runMigrations } from '@calendar/db';
import {
  GoogleCalendarClient,
  GooglePeopleClient,
  GoogleTasksClient,
  TokenStore,
} from '@calendar/google';
import { RemindersClient, unavailableRemindersClient } from '@calendar/reminders';
import { SqliteClient } from '@effect/sql-sqlite-node';
import { expect, it } from '@effect/vitest';
import { Effect, Exit, Layer, Scope, Stream } from 'effect';
import { make as makeReactivity, Reactivity } from 'effect/reactivity/Reactivity';
import { describe } from 'vite-plus/test';
import { appleCalendarServicesLayer } from './appleCalendarEvents.ts';
import { DeviceContacts } from './deviceContacts.ts';
import { SyncEngine } from './engine.ts';
import { LocalNotifications } from './localNotifications.ts';
import { Mirrors } from './mirrors.ts';
import { EventMutations } from './mutations.ts';
import { NotificationSink, noopNotificationSink } from './notificationSink.ts';
import { FakeGoogle } from './testing/fakeGoogle.ts';

/**
 * Every long-lived stream the background services run goes through
 * `track`: the native change feeds (EventKit calendars, Reminders,
 * Contacts) and every `Reactivity.stream`. It counts how many were
 * started and how many ended.
 */
const tracker = () => {
  const counts = { ended: 0, started: 0 };
  const track = <A, E, R>(stream: Stream.Stream<A, E, R>): Stream.Stream<A, E, R> =>
    Stream.unwrap(
      Effect.sync(() => {
        counts.started += 1;
        return stream.pipe(
          Stream.ensuring(
            Effect.sync(() => {
              counts.ended += 1;
            }),
          ),
        );
      }),
    );
  return { counts, track };
};

type Track = ReturnType<typeof tracker>['track'];

const trackedReactivity = (track: Track): Layer.Layer<Reactivity> =>
  Layer.effect(Reactivity)(
    Effect.map(makeReactivity, (reactivity) => ({
      ...reactivity,
      stream: <A, E, R>(
        keys: Parameters<Reactivity['stream']>[0],
        effect: Effect.Effect<A, E, R>,
      ) => track(reactivity.stream(keys, effect)),
    })),
  );

/** The services both apps start (the engine, notifications, mirrors) over what they read. */
const backgroundLayer = (track: Track) =>
  Layer.mergeAll(Mirrors.layer, LocalNotifications.layer({ timeZone: () => 'UTC' })).pipe(
    Layer.provideMerge(SyncEngine.layer),
    Layer.provideMerge(EventMutations.layer),
    Layer.provideMerge(DeviceContacts.layer),
    Layer.provideMerge(
      Layer.succeed(ContactsClient, {
        ...makeFakeContactsClient().client,
        changes: track(Stream.never),
      }),
    ),
    Layer.provideMerge(
      appleCalendarServicesLayer({
        ...unavailableAppleCalendarClient('test'),
        changes: track(Stream.never),
      }),
    ),
    Layer.provideMerge(Layer.succeed(NotificationSink, noopNotificationSink)),
    Layer.provideMerge(reposLayer),
    Layer.provideMerge(Layer.effectDiscard(runMigrations)),
    Layer.provideMerge(SqliteClient.layer({ filename: ':memory:' })),
    Layer.provideMerge(trackedReactivity(track)),
    Layer.provideMerge(
      Layer.succeed(RemindersClient, {
        ...unavailableRemindersClient('test'),
        changes: track(Stream.never),
      }),
    ),
    Layer.provideMerge(GoogleCalendarClient.layer),
    Layer.provideMerge(GoogleTasksClient.layer),
    Layer.provideMerge(GooglePeopleClient.layer),
    Layer.provideMerge(TokenStore.layerMemory),
    Layer.provideMerge(new FakeGoogle({ calendars: [] }).layer),
  );

/** Lets forked fibers run up to the point where they wait: nothing here sleeps on start. */
const settle = Effect.gen(function* () {
  for (let turn = 0; turn < 10; turn++) {
    yield* Effect.yieldNow;
  }
});

/** What `backendHost.ts` (desktop) and `startSync` (iOS) run once the backend is up. */
const startAll = Effect.gen(function* () {
  yield* (yield* SyncEngine).start;
  yield* (yield* LocalNotifications).start;
  yield* (yield* Mirrors).start;
});

// Built: the EventKit and Contacts change feeds, and the mirrors' change counter.
const BUILT = 3;
// Started: the engine's EventKit and Reminders feeds, the notifications'
// change stream, the mirrors' change and sync-pass streams.
const STARTED = 5;

describe('background lifetimes', () => {
  it.effect('a second start of each service starts nothing more', () => {
    const { counts, track } = tracker();
    return Effect.gen(function* () {
      yield* settle;
      expect(counts.started).toBe(BUILT);
      yield* startAll;
      yield* settle;
      expect(counts.started).toBe(BUILT + STARTED);
      // A screen mounted again calls it once more.
      yield* startAll;
      yield* settle;
      expect(counts.started).toBe(BUILT + STARTED);
    }).pipe(Effect.provide(backgroundLayer(track)));
  });

  it.effect('closing the layer ends every loop the services run', () => {
    const { counts, track } = tracker();
    return Effect.gen(function* () {
      const scope = yield* Scope.make();
      const context = yield* Layer.buildWithScope(backgroundLayer(track), scope);
      yield* Effect.andThen(startAll, settle).pipe(Effect.provideContext(context));
      expect([counts.started, counts.ended]).toEqual([BUILT + STARTED, 0]);
      yield* Scope.close(scope, Exit.void);
      expect(counts.ended).toBe(BUILT + STARTED);
    });
  });
});
