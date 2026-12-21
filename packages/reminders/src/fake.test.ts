import { Effect } from 'effect';
import { describe, expect, it } from 'vite-plus/test';
import { makeFakeRemindersClient } from './fake.ts';

const list = { allowsModifications: true, id: 'list-a', title: 'Reminders' };
const home = { lat: 48.2, lng: 16.37, proximity: 'enter', radius: 150, title: 'Home' } as const;

/**
 * The fake stands in for the bridge in every test above it, so it keeps
 * what EventKit was seen to keep (docs/google-sync-and-testing.md, Apple
 * Reminders): an alarm at a place is not an offset, and a write of the
 * offsets leaves it alone.
 */
describe('the fake Reminders bridge', () => {
  it('keeps an alarm at a place through an alert change, as EventKit does', async () => {
    const { client, state } = makeFakeRemindersClient({ lists: [list] });
    const created = await Effect.runPromise(
      client.create({
        listId: 'list-a',
        reminder: { alarms: [-15], dueDate: '2030-01-02', locationAlarms: [home], title: 'Milk' },
      }),
    );
    expect(created).toMatchObject({ alarms: [-15], locationAlarms: [home] });

    const changed = await Effect.runPromise(
      client.update({ changes: { alarms: [-60] }, id: created.id }),
    );
    expect(changed).toMatchObject({ alarms: [-60], locationAlarms: [home] });
    const none = await Effect.runPromise(
      client.update({ changes: { alarms: null }, id: created.id }),
    );
    expect(none).toMatchObject({ alarms: [], locationAlarms: [home] });

    // Only a write of the places themselves takes them away.
    const cleared = await Effect.runPromise(
      client.update({ changes: { locationAlarms: [] }, id: created.id }),
    );
    expect(cleared.locationAlarms).toBeUndefined();
    expect(state.reminders.get(created.id)?.alarms).toEqual([]);
  });
});
