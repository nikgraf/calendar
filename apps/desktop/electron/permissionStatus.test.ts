import { makeRemindersClient, unavailableRemindersClient } from '@calendar/reminders';
import { Effect, Logger } from 'effect';
import { describe, expect, it } from 'vite-plus/test';
import { permissionStatus } from './permissionStatus.ts';

const quiet = <A, E>(effect: Effect.Effect<A, E>) =>
  Effect.runPromise(effect.pipe(Effect.provide(Logger.layer([]))));

describe('an Apple permission’s state for the windows', () => {
  it('fails with a sentence when the helper does not answer, never as "unavailable"', async () => {
    const client = makeRemindersClient(() => Promise.reject(new Error('model helper exited')));
    expect(await quiet(Effect.flip(permissionStatus('Reminders', client.status)))).toBe(
      "Solunivo couldn't check its access to Reminders.",
    );
  });

  it('still says "unavailable" where the build has no helper', async () => {
    const client = unavailableRemindersClient('helper binary missing');
    expect(await quiet(permissionStatus('Reminders', client.status))).toBe('unavailable');
  });
});
