import { Account } from '@calendar/core';
import { SqliteClient } from '@effect/sql-sqlite-node';
import { expect, it } from '@effect/vitest';
import { Context, Effect, Exit, Layer } from 'effect';
import { make as makeReactivity, Reactivity } from 'effect/reactivity/Reactivity';
import { SqlClient } from 'effect/sql/SqlClient';
import { describe } from 'vite-plus/test';
import { committedReactivity } from './committedReactivity.ts';
import { ACCOUNTS_KEY, BIRTHDAYS_KEY } from './keys.ts';
import { runMigrations } from './migrate.ts';
import { forwardingReactivity } from './reactivityForward.ts';
import { AccountRepo, reposLayer } from './repos.ts';

const account = Account.make({
  contactsEnabled: false,
  createdAt: 1,
  email: 'someone@example.com',
  id: 'acc-1',
  provider: 'google',
  status: 'ok',
  tasksEnabled: false,
});

/**
 * The real repos over the bridge both apps build (`forwardingReactivity`),
 * with what the UI is told written into `told` next to the test's own
 * markers, so the order shows when each key went out.
 */
const bridged = () => {
  const told: Array<string> = [];
  const layer = reposLayer.pipe(
    Layer.provideMerge(Layer.effectDiscard(runMigrations)),
    Layer.provideMerge(SqliteClient.layer({ filename: ':memory:' })),
    Layer.provideMerge(
      forwardingReactivity((keys) => {
        told.push(...keys.map((key) => `told ${String(key)}`));
      }),
    ),
  );
  const mark = (marker: string) => Effect.sync(() => told.push(marker));
  return { layer, mark, told };
};

describe('committedReactivity', () => {
  it.effect('a write outside a transaction tells the UI at once', () => {
    const { layer, mark, told } = bridged();
    return Effect.gen(function* () {
      const accounts = yield* AccountRepo;
      yield* accounts.upsert(account);
      yield* mark('written');
      expect(told).toEqual([`told ${ACCOUNTS_KEY}`, 'written']);
    }).pipe(Effect.provide(layer));
  });

  it.effect('a write in a transaction tells the UI once it commits, not while it is open', () => {
    const { layer, mark, told } = bridged();
    return Effect.gen(function* () {
      const sql = yield* SqlClient;
      const accounts = yield* AccountRepo;
      yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* accounts.upsert(account);
          yield* mark('written, transaction open');
        }),
      );
      yield* mark('committed');
      expect(told).toEqual(['written, transaction open', `told ${ACCOUNTS_KEY}`, 'committed']);
    }).pipe(Effect.provide(layer));
  });

  it.effect('a write in a transaction that rolls back tells the UI nothing', () => {
    const { layer, told } = bridged();
    return Effect.gen(function* () {
      const sql = yield* SqlClient;
      const accounts = yield* AccountRepo;
      const exit = yield* Effect.exit(
        sql.withTransaction(Effect.andThen(accounts.upsert(account), Effect.fail('turned down'))),
      );
      expect(Exit.isFailure(exit)).toBe(true);
      expect(yield* accounts.list).toEqual([]);
      expect(told).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("a repo's own transaction inside one that rolls back tells the UI nothing", () => {
    const { layer, told } = bridged();
    return Effect.gen(function* () {
      const sql = yield* SqlClient;
      const accounts = yield* AccountRepo;
      yield* accounts.upsert(account);
      told.length = 0;
      // `remove` wraps its deletes in a transaction of its own: a savepoint here.
      yield* Effect.exit(
        sql.withTransaction(Effect.andThen(accounts.remove('acc-1'), Effect.fail('turned down'))),
      );
      expect((yield* accounts.list).map((row) => row.id)).toEqual(['acc-1']);
      expect(told).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  it.effect(
    'a transaction opened by a fiber with no Reactivity of its own still holds the keys',
    () => {
      const { layer, mark, told } = bridged();
      return Effect.gen(function* () {
        const sql = yield* SqlClient;
        const accounts = yield* AccountRepo;
        yield* sql
          .withTransaction(
            Effect.andThen(accounts.upsert(account), mark('written, transaction open')),
          )
          .pipe(
            Effect.updateContext((context: Context.Context<Reactivity>) =>
              Context.omit(Reactivity)(context),
            ),
          );
        expect(told).toEqual(['written, transaction open', `told ${ACCOUNTS_KEY}`]);
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect('the keys reach the UI even when the writing fiber carries another Reactivity', () => {
    const { layer, told } = bridged();
    return Effect.gen(function* () {
      const accounts = yield* AccountRepo;
      const other = yield* makeReactivity;
      yield* accounts.upsert(account).pipe(Effect.provideService(Reactivity, other));
      expect(told).toEqual([`told ${ACCOUNTS_KEY}`]);
    }).pipe(Effect.provide(layer));
  });

  it.effect('a plain invalidate in a transaction waits for the commit too', () => {
    const { layer, mark, told } = bridged();
    return Effect.gen(function* () {
      const sql = yield* SqlClient;
      const reactivity = yield* committedReactivity;
      yield* Effect.exit(
        sql.withTransaction(
          Effect.andThen(reactivity.invalidate([BIRTHDAYS_KEY]), Effect.fail('x')),
        ),
      );
      expect(told).toEqual([]);
      yield* sql.withTransaction(
        Effect.andThen(reactivity.invalidate([BIRTHDAYS_KEY]), mark('transaction open')),
      );
      expect(told).toEqual(['transaction open', `told ${BIRTHDAYS_KEY}`]);
    }).pipe(Effect.provide(layer));
  });
});
