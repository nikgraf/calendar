import {
  Account,
  BackendError,
  type BackendClient,
  EMPTY_SEARCH_RESULTS,
  EventRecord,
  GeoLocation,
  type SearchQuery,
  TaskRecord,
} from '@calendar/core';
import { ACCOUNTS_KEY, deviceSettingsKey, EVENTS_KEY, TASKS_KEY } from '@calendar/db/keys';
import { Deferred, Effect } from 'effect';
import { AsyncResult, Atom, AtomRegistry } from 'effect/reactivity';
import { describe, expect, it, vi } from 'vite-plus/test';
import {
  currentEventKey,
  deviceZoneAtom,
  makeBackendAtoms,
  mapSnapshotKey,
  rangeKey,
  runMutation,
  searchKey,
} from './atoms.ts';
import { isSettingRead } from './settingsEditor.ts';

const account = Account.make({
  contactsEnabled: false,
  createdAt: 1,
  email: 'nik@example.com',
  id: 'acc-1',
  provider: 'google',
  status: 'ok',
  tasksEnabled: false,
});

const fail = (message: string) => Effect.fail(BackendError.make({ message, tag: 'Stub' }));

const makeStubClient = () => {
  const calls = {
    accounts: 0,
    events: 0,
    exports: 0,
    places: [] as Array<string>,
    resolved: [] as Array<string>,
    searches: [] as Array<{ readonly query: SearchQuery; readonly timeZone: string }>,
    setVisible: 0,
    snapshots: [] as Array<unknown>,
    timeZones: 0,
  };
  const client: BackendClient = {
    addAccount: () => fail('not stubbed'),
    ask: () => fail('not stubbed'),
    clearLocationCache: () => Effect.void,
    completeTask: () => Effect.void,
    connectAppleCalendar: () => fail('not stubbed'),
    connectContacts: () => fail('not stubbed'),
    connectReminders: () => fail('not stubbed'),
    contactsNamed: () => Effect.succeed([]),
    convertEventToTask: () => fail('not stubbed'),
    convertTaskToEvent: () => fail('not stubbed'),
    createCalendar: () => fail('not stubbed'),
    createEvent: () => fail('not stubbed'),
    createTask: () => fail('not stubbed'),
    deleteEvent: () => fail('not stubbed'),
    deleteMirror: () => fail('not stubbed'),
    deleteRecurring: () => fail('not stubbed'),
    deleteTask: () => Effect.void,
    dictationVocabulary: () => Effect.succeed({ people: [], places: [] }),
    discardPendingOp: () => Effect.void,
    dismissRejectedChanges: () => Effect.void,
    exportSettings: () =>
      Effect.sync(() => {
        calls.exports += 1;
        return { version: 1 as const };
      }),
    getBirthdayPeople: () => Effect.succeed({ birthdays: [], without: [] }),
    getBirthdayReminderOverrides: () => Effect.succeed([]),
    getBirthdayReminderSettings: () =>
      Effect.succeed({ enabled: false, reminders: [{ leadDays: 0, time: '09:00' }] }),
    getBirthdaysInRange: () => Effect.succeed([]),
    getEvent: () => Effect.succeed(null),
    getEventNotificationSettings: () =>
      Effect.succeed({ enabled: true, includeAppleCalendar: false }),
    getEventsInRange: () =>
      Effect.sync(() => {
        calls.events += 1;
        return [] as ReadonlyArray<EventRecord>;
      }),
    getGoogleRequestCounts: () => Effect.succeed([]),
    getInvitations: () => Effect.succeed([]),
    getNewEventSettings: () => Effect.succeed({ calendar: 'lastUsed' as const }),
    getOnboarding: () => Effect.succeed({ card: 'expanded' as const, lessons: {} }),
    getOverdueTasks: () => Effect.succeed([]),
    getTask: () => Effect.succeed(null),
    getTaskNotificationSettings: () =>
      Effect.succeed({ enabled: true, includeAppleReminders: true, time: '09:00' }),
    getTasksInRange: () => Effect.succeed([]),
    getTimeZoneSettings: () =>
      Effect.sync(() => {
        calls.timeZones += 1;
        return { primary: 'device', zones: ['device'] };
      }),
    getViewPreferences: () => Effect.succeed({ allDayLaneCollapsed: false }),
    importSettings: () => fail('not stubbed'),
    listAccounts: () =>
      Effect.sync(() => {
        calls.accounts += 1;
        return [account];
      }),
    listCalendars: () => Effect.succeed([]),
    listMirrors: () => Effect.succeed([]),
    listPendingOps: () => Effect.succeed([]),
    listRejectedChanges: () => Effect.succeed([]),
    listSyncStatus: () => Effect.succeed([]),
    listTaskLists: () => Effect.succeed([]),
    mapSnapshot: (params) =>
      Effect.sync(() => {
        calls.snapshots.push(params);
        return { pngBase64: 'png' };
      }),
    moveEvent: () => fail('not stubbed'),
    moveTask: () => fail('not stubbed'),
    placeCandidates: () => Effect.succeed([]),
    previewDeleteTask: () => fail('not stubbed'),
    previewEventToTask: () => fail('not stubbed'),
    previewMirror: () => fail('not stubbed'),
    previewMove: () => fail('not stubbed'),
    previewMoveTask: () => fail('not stubbed'),
    previewSeriesEdit: () => fail('not stubbed'),
    previewSettingsImport: () => fail('not stubbed'),
    previewTaskToEvent: () => fail('not stubbed'),
    removeAccount: () => Effect.void,
    removeCalendar: () => Effect.void,
    renameCalendar: () => Effect.void,
    reorderTask: () => Effect.void,
    resolveConflict: () => Effect.void,
    resolveLocation: ({ location }) =>
      Effect.sync(() => {
        calls.resolved.push(location);
        return GeoLocation.make({ lat: 1, lng: 2, source: location });
      }),
    respondToEvent: () => Effect.void,
    runMirrorsNow: () => Effect.void,
    saveMirror: () => fail('not stubbed'),
    search: (params) =>
      Effect.sync(() => {
        calls.searches.push(params);
        return EMPTY_SEARCH_RESULTS;
      }),
    searchContacts: () => Effect.succeed([]),
    searchPlaces: ({ query }) =>
      Effect.sync(() => {
        calls.places.push(query);
        return [{ title: query }];
      }),
    setBirthdayReminderOverride: () => Effect.void,
    setBirthdayReminderSettings: () => Effect.succeed({ notificationsGranted: true }),
    setCalendarColor: () => Effect.void,
    setCalendarVisible: () =>
      Effect.sync(() => {
        calls.setVisible += 1;
      }),
    setEventNotificationSettings: () => Effect.succeed({ notificationsGranted: true }),
    setMirrorEnabled: () => fail('not stubbed'),
    setNewEventSettings: () => Effect.void,
    setTaskListVisible: () => Effect.void,
    setTaskNotificationSettings: () => Effect.succeed({ notificationsGranted: true }),
    setTimeZoneSettings: () => Effect.void,
    setViewPreferences: () => Effect.void,
    syncNow: () => Effect.void,
    updateEvent: () => fail('not stubbed'),
    updateOnboarding: () => Effect.void,
    updateRecurring: () => fail('not stubbed'),
    updateTask: () => Effect.void,
  };
  return { calls, client };
};

const waitFor = async <A>(
  read: () => AsyncResult.AsyncResult<A, unknown>,
  predicate: (result: AsyncResult.AsyncResult<A, unknown>) => boolean,
): Promise<AsyncResult.AsyncResult<A, unknown>> => {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const result = read();
    if (predicate(result)) {
      return result;
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('condition not reached');
};

/** Long enough for a read to start or to be let go of, well inside the registry's idle time. */
const tick = () => new Promise((resolve) => setTimeout(resolve, 20));

describe('backend atoms', () => {
  it('read atoms resolve through the runtime', async () => {
    const { calls, client } = makeStubClient();
    const atoms = makeBackendAtoms(client);
    const registry = AtomRegistry.make();
    const unmount = registry.mount(atoms.accounts);

    const result = await waitFor(() => registry.get(atoms.accounts), AsyncResult.isSuccess);
    expect(AsyncResult.getOrThrow(result)).toEqual([account]);
    expect(calls.accounts).toBe(1);
    unmount();
    registry.dispose();
  });

  it('a mutation fn with reactivityKeys refreshes read atoms (shared Reactivity)', async () => {
    const { calls, client } = makeStubClient();
    const atoms = makeBackendAtoms(client);
    const registry = AtomRegistry.make();
    const unmount = registry.mount(atoms.accounts);
    await waitFor(() => registry.get(atoms.accounts), AsyncResult.isSuccess);
    expect(calls.accounts).toBe(1);

    // setCalendarVisible invalidates CALENDARS_KEY + EVENTS_KEY, not accounts.
    const visible = atoms.mutationCall('setCalendarVisible');
    registry.set(visible, {
      accountId: 'acc-1',
      calendarId: 'cal-1',
      isVisible: false,
    });
    await waitFor(
      () => registry.get(visible),
      (result) => !AsyncResult.isInitial(result),
    );
    expect(calls.accounts).toBe(1); // untouched — fine-grained keys work

    // addAccount invalidates ACCOUNTS_KEY → accounts refetches.
    registry.set(atoms.mutationCall('removeAccount'), { accountId: 'acc-1' });
    await waitFor(
      () => registry.get(atoms.accounts),
      () => calls.accounts >= 2,
    );
    expect(calls.accounts).toBe(2);
    unmount();
    registry.dispose();
  });

  it('two quick calls of one mutation both run, each to its own result', async () => {
    const { client } = makeStubClient();
    const finished: Array<string> = [];
    // The first drag's write is the slower one: a second call used to
    // interrupt it, and both callers read the second's result.
    const slow: BackendClient = {
      ...client,
      previewMove: (params) =>
        Effect.gen(function* () {
          yield* Effect.sleep(params.eventId === 'first' ? '30 millis' : '5 millis');
          finished.push(params.eventId);
          return {
            attendees: params.eventId === 'first' ? 1 : 2,
            emailReminders: 0,
            freeMark: false,
            meetingLink: false,
            modifiedOccurrences: 0,
            privateMark: false,
            unsupportedRuleParts: [],
          };
        }),
    };
    const atoms = makeBackendAtoms(slow);
    const registry = AtomRegistry.make();
    const call = (eventId: string) =>
      runMutation(registry, atoms, 'previewMove', {
        accountId: 'acc-1',
        calendarId: 'cal-1',
        eventId,
        target: { accountId: 'acc-1', calendarId: 'cal-2' },
      });
    const [first, second] = await Promise.all([call('first'), call('second')]);
    expect([first.attendees, second.attendees]).toEqual([1, 2]);
    expect(finished.sort()).toEqual(['first', 'second']);
    registry.dispose();
  });

  it('a settings save comes back to a setting that waits for its read, which brings what is stored', async () => {
    const { client } = makeStubClient();
    let stored = { enabled: false, includeAppleCalendar: false };
    const reply = Deferred.makeUnsafe<void>();
    // Open but for the read after the reply.
    let gate: Effect.Effect<void> = Effect.void;
    const lastRead = Deferred.makeUnsafe<void>();
    const atoms = makeBackendAtoms({
      ...client,
      getEventNotificationSettings: () => Effect.suspend(() => gate).pipe(Effect.map(() => stored)),
      // Stored at once; the reply waits for the permission prompt.
      setEventNotificationSettings: (settings) =>
        Effect.sync(() => {
          stored = settings;
        }).pipe(Effect.andThen(Deferred.await(reply)), Effect.as({ notificationsGranted: true })),
    });
    const registry = AtomRegistry.make();
    const setting = atoms.eventNotificationSettings;
    const unmount = registry.mount(setting);
    await waitFor(() => registry.get(setting), isSettingRead);

    const save = runMutation(registry, atoms, 'setEventNotificationSettings', {
      enabled: true,
      includeAppleCalendar: false,
    });
    await vi.waitFor(() => expect(stored.enabled).toBe(true));
    // The other window writes the same setting while the prompt is open.
    stored = { enabled: true, includeAppleCalendar: true };
    gate = Deferred.await(lastRead);
    await Effect.runPromise(Deferred.succeed(reply, undefined));
    await save;
    // What useSettingsEditor builds on: never "read" with the value from before.
    expect(isSettingRead(registry.get(setting))).toBe(false);
    await Effect.runPromise(Deferred.succeed(lastRead, undefined));
    const read = await waitFor(() => registry.get(setting), isSettingRead);
    expect(AsyncResult.getOrThrow(read)).toEqual({ enabled: true, includeAppleCalendar: true });
    unmount();
    registry.dispose();
  });

  it('a color change leaves mounted ranges alone; a visibility toggle refetches them', async () => {
    const { calls, client } = makeStubClient();
    const atoms = makeBackendAtoms(client);
    const registry = AtomRegistry.make();
    const unmount = registry.mount(atoms.eventsInRange(rangeKey(0, 1)));
    await waitFor(() => registry.get(atoms.eventsInRange(rangeKey(0, 1))), AsyncResult.isSuccess);
    expect(calls.events).toBe(1);

    const color = atoms.mutationCall('setCalendarColor');
    registry.set(color, {
      accountId: 'acc-1',
      calendarId: 'cal-1',
      colorHex: '#123456',
    });
    await waitFor(
      () => registry.get(color),
      (result) => !AsyncResult.isInitial(result) && !AsyncResult.isWaiting(result),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(calls.events).toBe(1);

    registry.set(atoms.mutationCall('setCalendarVisible'), {
      accountId: 'acc-1',
      calendarId: 'cal-1',
      isVisible: false,
    });
    await waitFor(
      () => registry.get(atoms.eventsInRange(rangeKey(0, 1))),
      () => calls.events >= 2,
    );
    expect(calls.events).toBe(2);
    unmount();
    registry.dispose();
  });

  it('a range read again after a write it missed while unread is read anew', async () => {
    const { calls, client } = makeStubClient();
    const atoms = makeBackendAtoms(client);
    // As the React provider makes it: an unread atom is kept for 400 ms.
    const registry = AtomRegistry.make({ defaultIdleTTL: 400 });
    const range = atoms.eventsInRange(rangeKey(0, 1));
    const unmount = registry.mount(range);
    await waitFor(() => registry.get(range), AsyncResult.isSuccess);
    expect(calls.events).toBe(1);
    unmount();
    await new Promise((resolve) => setTimeout(resolve, 20));

    // The write lands while nothing reads the range (the rail behind an
    // editor), and the range is read again soon after (the editor gone).
    const visible = atoms.mutationCall('setCalendarVisible');
    registry.set(visible, { accountId: 'acc-1', calendarId: 'cal-1', isVisible: false });
    await waitFor(
      () => registry.get(visible),
      (result) => !AsyncResult.isInitial(result) && !AsyncResult.isWaiting(result),
    );
    const again = registry.mount(range);
    await waitFor(
      () => registry.get(range),
      (result) => AsyncResult.isSuccess(result) && !result.waiting && calls.events >= 2,
    );
    expect(calls.events).toBe(2);
    again();
    registry.dispose();
  });

  it('a place search overtaken by the next keystroke is asked again when its text is back', async () => {
    const { client } = makeStubClient();
    // As MapKit's completer does: a newer search answers the one in flight with no rows.
    let overtake: (() => void) | undefined;
    const answers = new Map<string, () => void>();
    const atoms = makeBackendAtoms({
      ...client,
      searchPlaces: ({ query }) =>
        Effect.callback((resume) => {
          overtake?.();
          overtake = () => resume(Effect.succeed([]));
          answers.set(query, () => {
            overtake = undefined;
            resume(Effect.succeed([{ title: query }]));
          });
        }),
    });
    // As the React provider makes it: an unread atom is kept for 400 ms.
    const registry = AtomRegistry.make({ defaultIdleTTL: 400 });
    const read = (query: string) => registry.mount(atoms.placesSearch(`6:${query}`));

    const first = read('kaffee');
    await tick();
    const second = read('kaffeem');
    first();
    await tick();
    const again = read('kaffee');
    second();
    await tick();
    answers.get('kaffee')?.();
    const result = await waitFor(
      () => registry.get(atoms.placesSearch('6:kaffee')),
      AsyncResult.isSuccess,
    );
    expect(AsyncResult.getOrThrow(result)).toEqual([{ title: 'kaffee' }]);
    again();
    registry.dispose();
  });

  it('bindInvalidations feeds external keys into the runtime reactivity', async () => {
    const { calls, client } = makeStubClient();
    const atoms = makeBackendAtoms(client);
    const registry = AtomRegistry.make();
    const unmount = registry.mount(atoms.accounts);
    await waitFor(() => registry.get(atoms.accounts), AsyncResult.isSuccess);

    let emit: ((keys: ReadonlyArray<unknown>) => void) | undefined;
    const unbind = atoms.bindInvalidations(registry, (listener) => {
      emit = listener;
      return () => {
        emit = undefined;
      };
    });
    // The accessor atom resolves asynchronously; wait until wired.
    await new Promise((resolve) => setTimeout(resolve, 20));

    emit?.([ACCOUNTS_KEY]);
    await waitFor(
      () => registry.get(atoms.accounts),
      () => calls.accounts >= 2,
    );
    expect(calls.accounts).toBe(2);

    unbind();
    unmount();
    registry.dispose();
  });

  it('the settings document is re-read for a settings change, never for an event change', async () => {
    const { calls, client } = makeStubClient();
    const atoms = makeBackendAtoms(client);
    const registry = AtomRegistry.make();
    const unmount = registry.mount(atoms.settingsDocument);
    await waitFor(() => registry.get(atoms.settingsDocument), AsyncResult.isSuccess);

    let emit: ((keys: ReadonlyArray<unknown>) => void) | undefined;
    const unbind = atoms.bindInvalidations(registry, (listener) => {
      emit = listener;
      return () => {
        emit = undefined;
      };
    });
    await new Promise((resolve) => setTimeout(resolve, 20));

    emit?.([EVENTS_KEY]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(calls.exports).toBe(1);

    emit?.([deviceSettingsKey('timeZones')]);
    await waitFor(
      () => registry.get(atoms.settingsDocument),
      () => calls.exports >= 2,
    );
    expect(calls.exports).toBe(2);

    unbind();
    unmount();
    registry.dispose();
  });

  it('eventsInRange family memoizes atoms per range key', () => {
    const { client } = makeStubClient();
    const atoms = makeBackendAtoms(client);
    const key = rangeKey(1000, 2000);
    expect(atoms.eventsInRange(key)).toBe(atoms.eventsInRange(key));
    expect(atoms.eventsInRange(key)).not.toBe(atoms.eventsInRange(rangeKey(2000, 3000)));
  });
});

/** An occurrence of series `m` as drawn, before any edit. */
const occurrence = (overrides: Partial<EventRecord> = {}): EventRecord =>
  EventRecord.make({
    accountId: 'acc-1',
    calendarId: 'cal-1',
    endUtc: 2000,
    etag: null,
    id: 'm__1000',
    isAllDay: false,
    originalStartUtc: 1000,
    recurringEventId: 'm',
    startUtc: 1000,
    status: 'confirmed',
    syncedAt: 0,
    syncStatus: 'synced',
    title: 'Standup',
    updatedAt: 0,
    ...overrides,
  });

describe('currentEvent', () => {
  it('follows an event on screen through an edit, answers null once it is gone, and fails when the backend cannot say', async () => {
    let rows: ReadonlyArray<EventRecord> = [];
    let failing = false;
    const atoms = makeBackendAtoms({
      ...makeStubClient().client,
      getEventsInRange: () => (failing ? fail('database is locked') : Effect.sync(() => rows)),
    });
    const registry = AtomRegistry.make();
    let emit: ((keys: ReadonlyArray<unknown>) => void) | undefined;
    const unbind = atoms.bindInvalidations(registry, (listener) => {
      emit = listener;
      return () => {
        emit = undefined;
      };
    });
    // The occurrence as drawn when the view opened.
    const shown = occurrence();
    rows = [
      occurrence({ id: 'other', originalStartUtc: undefined, recurringEventId: undefined }),
      shown,
    ];
    const current = atoms.currentEvent(currentEventKey(shown));
    const unmount = registry.mount(current);
    const read = (
      predicate: (result: AsyncResult.AsyncResult<EventRecord | null, unknown>) => boolean,
    ) =>
      waitFor(
        () => registry.get(current),
        (result) => !AsyncResult.isWaiting(result) && predicate(result),
      );
    expect(AsyncResult.getOrThrow(await read(AsyncResult.isSuccess))).toBe(shown);
    // The accessor atom resolves asynchronously; wait until wired.
    await new Promise((resolve) => setTimeout(resolve, 20));

    // Edited on its own elsewhere: Google's instance id, a new title and time.
    const edited = occurrence({
      id: 'm_19700101T000001Z',
      startUtc: 4000,
      title: 'Standup (moved)',
    });
    rows = [edited];
    emit?.([EVENTS_KEY]);
    expect(
      AsyncResult.getOrThrow(
        await read((result) => AsyncResult.isSuccess(result) && result.value !== shown),
      ),
    ).toBe(edited);

    // A read that fails is not "gone".
    failing = true;
    emit?.([EVENTS_KEY]);
    await read(AsyncResult.isFailure);

    failing = false;
    rows = [];
    emit?.([EVENTS_KEY]);
    expect(AsyncResult.getOrThrow(await read(AsyncResult.isSuccess))).toBeNull();

    unbind();
    unmount();
    registry.dispose();
  });
});

describe('currentTask', () => {
  it('follows an undated task through completion, distinguishes failure from deletion and addresses its own list', async () => {
    const shown = TaskRecord.make({
      accountId: 'account|one',
      id: 'task|one',
      listId: 'list|one',
      provider: 'google',
      status: 'needsAction',
      title: 'Call Alex',
      updatedAt: 0,
    });
    let row: TaskRecord | null = shown;
    let failing = false;
    const getTask = vi.fn((address) => {
      expect(address).toEqual({
        accountId: shown.accountId,
        listId: shown.listId,
        taskId: shown.id,
      });
      return failing ? fail('database is locked') : Effect.succeed(row);
    });
    const atoms = makeBackendAtoms({ ...makeStubClient().client, getTask });
    const registry = AtomRegistry.make();
    let emit: ((keys: ReadonlyArray<unknown>) => void) | undefined;
    const unbind = atoms.bindInvalidations(registry, (listener) => {
      emit = listener;
      return () => {};
    });
    const current = atoms.currentTask(
      JSON.stringify({ accountId: shown.accountId, listId: shown.listId, taskId: shown.id }),
    );
    const unmount = registry.mount(current);
    const read = (
      predicate: (result: AsyncResult.AsyncResult<TaskRecord | null, unknown>) => boolean,
    ) =>
      waitFor(
        () => registry.get(current),
        (result) => !AsyncResult.isWaiting(result) && predicate(result),
      );
    try {
      expect(AsyncResult.getOrThrow(await read(AsyncResult.isSuccess))).toBe(shown);
      await new Promise((resolve) => setTimeout(resolve, 20));
      row = TaskRecord.make({ ...shown, status: 'completed', title: 'Call Alex (updated)' });
      emit?.([TASKS_KEY]);
      expect(
        AsyncResult.getOrThrow(
          await read((result) => AsyncResult.isSuccess(result) && result.value !== shown),
        ),
      ).toBe(row);
      failing = true;
      emit?.([TASKS_KEY]);
      await read(AsyncResult.isFailure);
      failing = false;
      row = null;
      emit?.([TASKS_KEY]);
      expect(AsyncResult.getOrThrow(await read(AsyncResult.isSuccess))).toBeNull();
    } finally {
      unbind();
      unmount();
      registry.dispose();
    }
  });
});

describe('eventsInRange LRU', () => {
  it('memoizes per key and evicts the least-recently-used range', () => {
    const { client } = makeStubClient();
    const atoms = makeBackendAtoms(client);
    const first = atoms.eventsInRange('0:100');
    expect(atoms.eventsInRange('0:100')).toBe(first);

    // Fill the cache past its limit while touching the first key midway.
    for (let index = 0; index < 20; index += 1) {
      atoms.eventsInRange(`${index}:a`);
    }
    expect(atoms.eventsInRange('0:100')).toBe(first);
    for (let index = 0; index < 40; index += 1) {
      atoms.eventsInRange(`${index}:b`);
    }
    // Now it has been evicted: a fresh atom object is created.
    expect(atoms.eventsInRange('0:100')).not.toBe(first);
  });

  it('location atoms answer empty keys locally and pass the rest through', async () => {
    const { calls, client } = makeStubClient();
    const atoms = makeBackendAtoms(client);
    const registry = AtomRegistry.make();
    const unmounts: Array<() => void> = [];
    const settle = async <A>(atom: Atom.Atom<AsyncResult.AsyncResult<A, unknown>>): Promise<A> => {
      unmounts.push(registry.mount(atom));
      return AsyncResult.getOrThrow(await waitFor(() => registry.get(atom), AsyncResult.isSuccess));
    };
    const params = {
      appearance: 'dark' as const,
      height: 160,
      lat: 48.2,
      lng: 16.37,
      scale: 2,
      width: 372,
    };

    expect(await settle(atoms.placesSearch('6:'))).toEqual([]);
    expect(await settle(atoms.placesSearch('6:naschmarkt'))).toEqual([{ title: 'naschmarkt' }]);
    expect(await settle(atoms.locationGeo(''))).toBeNull();
    expect((await settle(atoms.locationGeo('Naschmarkt')))?.source).toBe('Naschmarkt');
    expect(await settle(atoms.mapSnapshot(''))).toBeNull();
    expect(await settle(atoms.mapSnapshot(mapSnapshotKey(params)))).toEqual({ pngBase64: 'png' });
    // A map rect goes through the key and back whole.
    const rect = { height: 0.000123, width: 0.000277, x: 0.545471, y: 0.355123 };
    await settle(atoms.mapSnapshot(mapSnapshotKey({ ...params, rect })));

    expect(calls.places).toEqual(['naschmarkt']);
    expect(calls.resolved).toEqual(['Naschmarkt']);
    expect(calls.snapshots).toEqual([params, { ...params, rect }]);
    for (const unmount of unmounts) {
      unmount();
    }
    registry.dispose();
  });
});

describe('search atoms', () => {
  it('pass the query and zone through, answer a blank query locally, and memoize per key', async () => {
    const { calls, client } = makeStubClient();
    const atoms = makeBackendAtoms(client);
    const registry = AtomRegistry.make();
    const blank = atoms.search(searchKey({ terms: ['  '] }, 'Europe/Vienna'));
    const lunch = atoms.search(searchKey({ location: 'café', terms: ['lunch'] }, 'Europe/Vienna'));
    expect(atoms.search(searchKey({ location: 'café', terms: ['lunch'] }, 'Europe/Vienna'))).toBe(
      lunch,
    );
    const unmounts = [registry.mount(blank), registry.mount(lunch)];
    expect(
      AsyncResult.getOrThrow(await waitFor(() => registry.get(blank), AsyncResult.isSuccess)),
    ).toEqual(EMPTY_SEARCH_RESULTS);
    await waitFor(() => registry.get(lunch), AsyncResult.isSuccess);
    expect(calls.searches).toEqual([
      { query: { location: 'café', terms: ['lunch'] }, timeZone: 'Europe/Vienna' },
    ]);
    for (const unmount of unmounts) {
      unmount();
    }
    registry.dispose();
  });

  it('a blank search answers locally and does not re-run on changes', async () => {
    const { client } = makeStubClient();
    const atoms = makeBackendAtoms(client);
    const registry = AtomRegistry.make();
    const blank = atoms.search(searchKey({ terms: [] }, 'UTC'));
    const seen: Array<unknown> = [];
    const unsubscribe = registry.subscribe(blank, (value) => seen.push(value), {
      immediate: true,
    });
    await waitFor(() => registry.get(blank), AsyncResult.isSuccess);
    const settled = seen.length;
    await runMutation(registry, atoms, 'deleteTask', {
      accountId: 'acc-1',
      taskId: 'task-1',
      taskListId: 'list-1',
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(seen).toHaveLength(settled);
    unsubscribe();
    registry.dispose();
  });

  it('a mounted search re-runs when an event or a task changes', async () => {
    const { calls, client } = makeStubClient();
    const atoms = makeBackendAtoms(client);
    const registry = AtomRegistry.make();
    const atom = atoms.search(searchKey({ terms: ['lunch'] }, 'UTC'));
    const unmount = registry.mount(atom);
    await waitFor(() => registry.get(atom), AsyncResult.isSuccess);
    expect(calls.searches).toHaveLength(1);

    // Deleting a task invalidates TASKS_KEY.
    await runMutation(registry, atoms, 'deleteTask', {
      accountId: 'acc-1',
      taskId: 'task-1',
      taskListId: 'list-1',
    });
    await waitFor(
      () => registry.get(atom),
      () => calls.searches.length >= 2,
    );
    // Showing or hiding a calendar invalidates EVENTS_KEY.
    await runMutation(registry, atoms, 'setCalendarVisible', {
      accountId: 'acc-1',
      calendarId: 'cal-1',
      isVisible: false,
    });
    await waitFor(
      () => registry.get(atom),
      () => calls.searches.length >= 3,
    );
    expect(calls.searches).toHaveLength(3);
    unmount();
    registry.dispose();
  });
});

describe('device zone', () => {
  it('is read again each interval and changes only when the zone does', () => {
    vi.useFakeTimers();
    try {
      let zone = 'Europe/Vienna';
      const atom = deviceZoneAtom(() => zone, 1000);
      const registry = AtomRegistry.make();
      const seen: Array<string> = [];
      const unsubscribe = registry.subscribe(atom, (value) => seen.push(value), {
        immediate: true,
      });

      vi.advanceTimersByTime(3000);
      expect(seen).toEqual(['Europe/Vienna']);

      zone = 'America/New_York';
      vi.advanceTimersByTime(1000);
      expect(registry.get(atom)).toBe('America/New_York');
      expect(seen).toEqual(['Europe/Vienna', 'America/New_York']);

      unsubscribe();
      registry.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('a device zone change does not refetch the time zones: the stored entries resolve against it', async () => {
    const { calls, client } = makeStubClient();
    const deviceZone = Atom.make('Europe/Vienna');
    const atoms = makeBackendAtoms(client, deviceZone);
    const registry = AtomRegistry.make();
    const unmount = registry.mount(atoms.timeZoneSettings);
    await waitFor(() => registry.get(atoms.timeZoneSettings), AsyncResult.isSuccess);
    expect(calls.timeZones).toBe(1);

    registry.set(deviceZone, 'America/New_York');
    expect(registry.get(atoms.deviceZone)).toBe('America/New_York');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(calls.timeZones).toBe(1);
    unmount();
    registry.dispose();
  });
});
