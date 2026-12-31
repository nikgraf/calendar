import { Account, mapToBackendError, TokenSet } from '@calendar/core';
import { AccountRepo, reposLayer, runMigrations } from '@calendar/db';
import { signInFailed, TokenManager } from '@calendar/google';
import { SqliteClient } from '@effect/sql-sqlite-node';
import { expect, it } from '@effect/vitest';
import { Deferred, Effect, Fiber, Layer } from 'effect';
import { layer as reactivityLayer } from 'effect/reactivity/Reactivity';
import { describe } from 'vite-plus/test';
import { addGoogleAccount, type SignInAsks, signInAsks } from './addAccount.ts';
import { SyncEngine } from './engine.ts';

const signIn = (email: string) => () =>
  Effect.succeed({
    profile: { email },
    tokens: TokenSet.make({
      accessToken: 'access',
      expiresAt: 1,
      refreshToken: 'refresh',
      scopes: [],
    }),
  });

/** What is stored once adding a new account ended, interrupted at `cancelAt` if given. */
const addNew = (options: { cancelAt?: 'row' | 'tokens'; rowFails?: boolean }) =>
  Effect.gen(function* () {
    const tokens = new Set<string>();
    const rows = new Set<string>();
    const reached = yield* Deferred.make<void>();
    // The write has landed; its answer takes a few more turns.
    const landed = (step: 'row' | 'tokens') =>
      step === options.cancelAt
        ? Effect.andThen(Deferred.succeed(reached, undefined), Effect.yieldNow)
        : Effect.void;
    const adding = yield* Effect.forkChild(
      addGoogleAccount({}, signIn('someone@example.com'), () => 'acc-new').pipe(
        Effect.provide([
          Layer.mock(AccountRepo, {
            list: Effect.succeed([]),
            upsert: (account) =>
              options.rowFails
                ? Effect.die('disk full')
                : Effect.andThen(
                    Effect.sync(() => void rows.add(account.id)),
                    landed('row'),
                  ),
          }),
          Layer.mock(TokenManager, {
            removeTokens: (accountId) => Effect.sync(() => void tokens.delete(accountId)),
            storeTokens: (accountId) =>
              Effect.andThen(
                Effect.sync(() => void tokens.add(accountId)),
                landed('tokens'),
              ),
          }),
          Layer.mock(SyncEngine, { requestSync: Effect.void }),
        ]),
      ),
    );
    if (options.cancelAt) {
      yield* Deferred.await(reached);
      yield* Fiber.interrupt(adding);
    }
    expect((yield* Fiber.await(adding))._tag).toBe('Failure');
    return { rows: [...rows], tokens: [...tokens] };
  });

describe('addGoogleAccount', () => {
  it.effect(
    'a new account asks for a pass; a reconnect asks for one that sends what backed off',
    () => {
      const asked: Array<string> = [];
      const stored: Array<string> = [];
      const layer = Layer.mergeAll(
        reposLayer.pipe(
          Layer.provideMerge(Layer.effectDiscard(runMigrations)),
          Layer.provideMerge(SqliteClient.layer({ filename: ':memory:' })),
          Layer.provideMerge(reactivityLayer),
        ),
        Layer.mock(TokenManager, {
          storeTokens: (accountId) => Effect.sync(() => void stored.push(accountId)),
        }),
        Layer.mock(SyncEngine, {
          requestSync: Effect.sync(() => void asked.push('requestSync')),
          requestSyncNow: Effect.sync(() => void asked.push('requestSyncNow')),
        }),
      );
      let id = 0;
      const nextId = () => `acc-${String((id += 1))}`;
      return Effect.gen(function* () {
        const added = yield* addGoogleAccount({}, signIn('someone@example.com'), nextId);
        // Signed in again (the session had expired): the same account, by email.
        const again = yield* addGoogleAccount({}, signIn('Someone@example.com'), nextId);
        expect(again.id).toBe(added.id);
        expect((yield* (yield* AccountRepo).list).length).toBe(1);
        expect(asked).toEqual(['requestSync', 'requestSyncNow']);
        // Through the manager, which waits for a refresh in flight.
        expect(stored).toEqual([added.id, added.id]);
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect('a new account whose row write fails leaves no tokens behind', () =>
    Effect.gen(function* () {
      expect(yield* addNew({ rowFails: true })).toEqual({ rows: [], tokens: [] });
    }),
  );

  it.effect('one interrupted before its row is written leaves no tokens behind', () =>
    Effect.gen(function* () {
      expect(yield* addNew({ cancelAt: 'tokens' })).toEqual({ rows: [], tokens: [] });
    }),
  );

  it.effect('one interrupted as its row lands keeps its tokens', () =>
    Effect.gen(function* () {
      expect(yield* addNew({ cancelAt: 'row' })).toEqual({
        rows: ['acc-new'],
        tokens: ['acc-new'],
      });
    }),
  );

  it.effect('a reconnect whose row write fails keeps the tokens of its account', () => {
    const held = new Set<string>();
    const existing = Account.make({
      contactsEnabled: false,
      createdAt: 1,
      email: 'someone@example.com',
      id: 'acc-1',
      provider: 'google',
      status: 'reauth_required',
      tasksEnabled: false,
    });
    return Effect.gen(function* () {
      const exit = yield* Effect.exit(
        addGoogleAccount({}, signIn('someone@example.com'), () => 'never-used'),
      );
      expect(exit._tag).toBe('Failure');
      expect([...held]).toEqual(['acc-1']);
    }).pipe(
      Effect.provide([
        Layer.mock(AccountRepo, {
          list: Effect.succeed([existing]),
          upsert: () => Effect.die('disk full'),
        }),
        Layer.mock(TokenManager, {
          removeTokens: (accountId) => Effect.sync(() => void held.delete(accountId)),
          storeTokens: (accountId) => Effect.sync(() => void held.add(accountId)),
        }),
        Layer.mock(SyncEngine, {}),
      ]),
    );
  });

  it.effect('a failed sign-in adds nothing and passes its words on without its name', () =>
    Effect.gen(function* () {
      const error = yield* addGoogleAccount(
        {},
        () => Effect.fail(signInFailed('timeout', 'no answer within 5 min')),
        () => 'never-used',
      ).pipe(
        // What both apps' rpc boundary does to any failure.
        mapToBackendError,
        Effect.flip,
      );
      // Field by field: `toEqual` calls two errors equal whose messages differ.
      expect(error.message).toBe('The sign-in took too long. Try again.');
      expect(error.tag).toBe('SignInFailedError');
    }).pipe(
      Effect.provide(
        // Any write would fail the test: none of these is implemented.
        [
          Layer.mock(AccountRepo, { list: Effect.succeed([]) }),
          Layer.mock(TokenManager, {}),
          Layer.mock(SyncEngine, {}),
        ],
      ),
    ),
  );
});

const account = (email: string, more: Partial<Account>) =>
  Account.make({
    contactsEnabled: false,
    createdAt: 1,
    email,
    id: email,
    provider: 'google',
    status: 'reauth_required',
    tasksEnabled: false,
    ...more,
  });

describe('a sign-in for one account that Google answers as another', () => {
  it.effect('adds nothing and leaves the other account what it has', () => {
    const stored: Array<string> = [];
    const layer = Layer.mergeAll(
      reposLayer.pipe(
        Layer.provideMerge(Layer.effectDiscard(runMigrations)),
        Layer.provideMerge(SqliteClient.layer({ filename: ':memory:' })),
        Layer.provideMerge(reactivityLayer),
      ),
      Layer.mock(TokenManager, {
        storeTokens: (accountId) => Effect.sync(() => void stored.push(accountId)),
      }),
      Layer.mock(SyncEngine, {}),
    );
    return Effect.gen(function* () {
      const repo = yield* AccountRepo;
      // The first left Tasks and Contacts out; the second has both.
      yield* repo.upsert(account('first@example.com', { displayName: 'First', id: 'first' }));
      yield* repo.upsert(
        account('second@example.com', {
          contactsEnabled: true,
          displayName: 'Second',
          id: 'second',
          status: 'ok',
          tasksEnabled: true,
        }),
      );
      const asked: Array<SignInAsks> = [];
      const error = yield* addGoogleAccount(
        { loginHint: 'First@example.com' },
        (asks) => {
          asked.push(asks);
          // The person switched accounts on Google's page.
          return signIn('second@example.com')();
        },
        () => 'never-used',
      ).pipe(Effect.flip);
      expect(asked).toEqual([{ contacts: false, loginHint: 'First@example.com', tasks: false }]);
      expect(error.message).toBe(
        'Google signed in second@example.com, not First@example.com. Try again and choose First@example.com.',
      );
      expect(stored).toEqual([]);
      const second = (yield* repo.list).find((candidate) => candidate.id === 'second');
      expect(second?.contactsEnabled).toBe(true);
      expect(second?.tasksEnabled).toBe(true);
    }).pipe(Effect.provide(layer));
  });
});

describe('signInAsks', () => {
  const accounts = Layer.mock(AccountRepo, {
    list: Effect.succeed([
      // Signed in here before, with Contacts and without Tasks.
      account('Known@example.com', { contactsEnabled: true, displayName: 'Known Person' }),
      // Listed by an import: never signed in here, so no name yet.
      account('imported@example.com', {}),
      // Signed in, with a Google profile that has no name.
      account('nameless@example.com', { status: 'ok', tasksEnabled: true }),
    ]),
  });
  const asks = (params: Parameters<typeof signInAsks>[0]) =>
    signInAsks(params).pipe(Effect.provide(accounts));

  it.effect('asks a new account for everything, and leaves out what the setup unticked', () =>
    Effect.gen(function* () {
      expect(yield* asks({})).toEqual({ contacts: true, tasks: true });
      expect(yield* asks({ contacts: false })).toEqual({ contacts: false, tasks: true });
      expect(yield* asks({ contacts: false, tasks: false })).toEqual({
        contacts: false,
        tasks: false,
      });
      expect(yield* asks({ loginHint: 'new@example.com' })).toEqual({
        contacts: true,
        loginHint: 'new@example.com',
        tasks: true,
      });
    }),
  );

  it.effect('signs an account in again with what it has, plus what was asked for outright', () =>
    Effect.gen(function* () {
      const again: SignInAsks = yield* asks({ loginHint: 'known@example.com' });
      expect(again).toEqual({ contacts: true, loginHint: 'known@example.com', tasks: false });
      // "Allow Google Tasks…": Tasks join, Contacts stay as they are.
      expect(yield* asks({ loginHint: 'known@example.com', tasks: true })).toEqual({
        contacts: true,
        loginHint: 'known@example.com',
        tasks: true,
      });
      expect(yield* asks({ contacts: false, loginHint: 'known@example.com' })).toEqual({
        contacts: false,
        loginHint: 'known@example.com',
        tasks: false,
      });
    }),
  );

  it.effect('keeps the choices of a signed-in account whose profile has no name', () =>
    Effect.gen(function* () {
      // "Allow Google Contacts…" adds Contacts and nothing else.
      expect(yield* asks({ contacts: true, loginHint: 'nameless@example.com' })).toEqual({
        contacts: true,
        loginHint: 'nameless@example.com',
        tasks: true,
      });
      expect(yield* asks({ loginHint: 'nameless@example.com' })).toEqual({
        contacts: false,
        loginHint: 'nameless@example.com',
        tasks: true,
      });
    }),
  );

  it.effect('asks an account an import listed for everything: it never chose', () =>
    Effect.gen(function* () {
      expect(yield* asks({ loginHint: 'imported@example.com' })).toEqual({
        contacts: true,
        loginHint: 'imported@example.com',
        tasks: true,
      });
    }),
  );
});
