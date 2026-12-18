import { BirthdayRepo, ContactRepo, SyncStateRepo } from '@calendar/db';
import { expect, it } from '@effect/vitest';
import { Config, Effect } from 'effect';
import { describe } from 'vite-plus/test';
import { LIVE_ACCOUNT_ID } from '../testing/liveGoogle.ts';
import { bootstrap, googleScenario } from './support.ts';

/**
 * The People API: both tiers complete with a sync token even on an empty
 * address book, and cached rows have the shape the typeahead expects. The
 * live account's contacts are whatever was set up by hand (the fake's:
 * none), so this is a shape check; `GOOGLE_LIVE_BIRTHDAY_NAME` names a
 * contact with a birthday when one was added.
 */

const scenario = googleScenario();
const { config } = scenario;

describe('Google: People', () => {
  it.live('both contact tiers finish with a sync token', () =>
    Effect.gen(function* () {
      yield* bootstrap(config, { contactsEnabled: true });
      const state = yield* SyncStateRepo;
      for (const scope of ['contacts:connections', 'contacts:other']) {
        const row = yield* state.get(LIVE_ACCOUNT_ID, scope);
        expect(row?.status, scope).toBe('idle');
        expect(row?.syncToken, scope).toBeTruthy();
      }
      const contacts = yield* (yield* ContactRepo).listByAccount(LIVE_ACCOUNT_ID);
      for (const contact of contacts) {
        expect(contact.email).toBe(contact.email.toLowerCase());
        expect(contact.source).toBe('google');
      }
      const birthdayName = yield* Config.String('GOOGLE_LIVE_BIRTHDAY_NAME').pipe(
        Config.withDefault(''),
      );
      // On Google alone: the fake holds no contacts.
      if (birthdayName && scenario.kind === 'live') {
        const birthdays = yield* (yield* BirthdayRepo).listAll;
        expect(birthdays.map((row) => row.displayName)).toContain(birthdayName);
      }
    }).pipe(Effect.provide(scenario.engine)),
  );
});
