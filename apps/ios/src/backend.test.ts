import { Effect, Layer } from 'effect';
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';

const native = vi.hoisted(() => ({
  calendar: vi.fn<() => Promise<boolean>>(),
  contacts: vi.fn<() => Promise<boolean>>(),
  reminders: vi.fn<() => Promise<boolean>>(),
}));

vi.mock('expo-constants', () => ({ default: { expoConfig: {} } }));
vi.mock('expo-secure-store', () => ({
  deleteItemAsync: vi.fn(),
  getItemAsync: vi.fn(),
  setItemAsync: vi.fn(),
}));
vi.mock('./googleAuth.ts', () => ({ signInWithGoogle: vi.fn() }));
vi.mock('./notifications.ts', async () => {
  const { noopNotificationSink, NotificationSink } = await import('@calendar/sync');
  return { iosNotificationSink: Layer.succeed(NotificationSink, noopNotificationSink) };
});
// The database another build migrated: the runner's refusal, as a defect
// of the layer that opens it.
vi.mock('@effect/sql-sqlite-react-native/SqliteClient', async () => {
  const { SqlClient } = await import('effect/sql/SqlClient');
  const { DatabaseMismatchError } = await import('@calendar/db');
  return {
    layer: () =>
      Layer.effect(SqlClient)(
        Effect.die(DatabaseMismatchError.make({ message: 'Database is ahead of this build' })),
      ),
  };
});
vi.mock('./appleCalendarClient.ts', async () => {
  const { AppleCalendarClient, AppleCalendarRequestError, makeFakeAppleCalendarClient } =
    await import('@calendar/apple-calendar');
  const client = {
    ...makeFakeAppleCalendarClient().client,
    requestAccess: Effect.tryPromise({
      catch: (error) =>
        AppleCalendarRequestError.make({
          answer: String(error),
          method: 'calendar.requestAccess',
        }),
      try: () => native.calendar(),
    }),
  };
  return {
    iosAppleCalendarClient: client,
    iosAppleCalendarLayer: Layer.succeed(AppleCalendarClient, client),
  };
});
vi.mock('./contactsClient.ts', async () => {
  const { ContactsClient, ContactsRequestError, makeFakeContactsClient } =
    await import('@calendar/contacts');
  const client = {
    ...makeFakeContactsClient().client,
    requestAccess: Effect.tryPromise({
      catch: (error) =>
        ContactsRequestError.make({ message: String(error), method: 'contacts.requestAccess' }),
      try: () => native.contacts(),
    }),
  };
  return { iosContactsClient: client, iosContactsLayer: Layer.succeed(ContactsClient, client) };
});
vi.mock('./geoClient.ts', async () => {
  const { GeoClient, unavailableGeoClient } = await import('@calendar/geo');
  return { iosGeoLayer: Layer.succeed(GeoClient, unavailableGeoClient('test')) };
});
vi.mock('./remindersClient.ts', async () => {
  const { makeFakeRemindersClient, RemindersClient, RemindersRequestError } =
    await import('@calendar/reminders');
  const client = {
    ...makeFakeRemindersClient().client,
    requestAccess: Effect.tryPromise({
      catch: (error) =>
        RemindersRequestError.make({ answer: String(error), method: 'reminders.requestAccess' }),
      try: () => native.reminders(),
    }),
  };
  return { iosRemindersClient: client, iosRemindersLayer: Layer.succeed(RemindersClient, client) };
});

const { backendClient, startSync } = await import('./backend.ts');

beforeEach(() => {
  native.calendar.mockReset();
  native.contacts.mockReset();
  native.reminders.mockReset();
});

describe.each([
  ['Calendar', 'connectAppleCalendar', native.calendar],
  ['Contacts', 'connectContacts', native.contacts],
  ['Reminders', 'connectReminders', native.reminders],
] as const)('%s connection', (_label, method, requestAccess) => {
  it('asks the OS before backend initialization, preserving a later startup error', async () => {
    requestAccess.mockResolvedValue(true);
    const result = await Effect.runPromise(Effect.result(backendClient[method](undefined)));
    expect(requestAccess).toHaveBeenCalledOnce();
    expect(result).toMatchObject({
      _tag: 'Failure',
      failure: { message: 'Database is ahead of this build', tag: 'UnknownError' },
    });
  });

  it('returns an actual denial without starting the broken backend', async () => {
    requestAccess.mockResolvedValue(false);
    await expect(Effect.runPromise(backendClient[method](undefined))).resolves.toEqual({
      granted: false,
    });
    expect(requestAccess).toHaveBeenCalledOnce();
  });

  it('preserves permission-request errors instead of reporting a denial', async () => {
    requestAccess.mockRejectedValue(new Error('Native permission request failed'));
    const result = await Effect.runPromise(Effect.result(backendClient[method](undefined)));
    expect(requestAccess).toHaveBeenCalledOnce();
    expect(result).toMatchObject({
      _tag: 'Failure',
      failure: { message: expect.stringContaining('Native permission request failed') },
    });
  });
});

describe('startSync', () => {
  // It used to swallow the failure: the calendar sat on its loading orb.
  it('answers why the backend could not start, the same on every call', async () => {
    const failure = await startSync();
    expect(failure?.message).toBe("Solunivo can't open the data on this iPhone");
    expect(failure?.detail).toContain('delete Solunivo');
    await expect(startSync()).resolves.toBe(failure);
  });
});
