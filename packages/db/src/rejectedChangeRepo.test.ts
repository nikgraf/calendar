import type { RejectedChange } from '@calendar/core';
import { SqliteClient } from '@effect/sql-sqlite-node';
import { expect, it } from '@effect/vitest';
import { Effect, Layer } from 'effect';
import { layer as reactivityLayer, Reactivity } from 'effect/reactivity/Reactivity';
import { SqlClient } from 'effect/sql/SqlClient';
import { describe } from 'vite-plus/test';
import { REJECTED_KEY, REJECTED_SETTING } from './keys.ts';
import { runMigrations } from './migrate.ts';
import { RejectedChangeRepo } from './rejectedChangeRepo.ts';

const freshDbLayer = () =>
  RejectedChangeRepo.layer.pipe(
    Layer.provideMerge(Layer.effectDiscard(runMigrations)),
    Layer.provideMerge(SqliteClient.layer({ filename: ':memory:' })),
    Layer.provideMerge(reactivityLayer),
  );

const KEEP = { keepFrom: 0, keepMax: 10 };

const change = (
  id: string,
  at: number,
  overrides: Partial<RejectedChange> = {},
): RejectedChange => ({
  accountId: 'a',
  at,
  calendarId: 'c',
  cause: 'refused',
  detail: '400: Bad Request',
  diff: [{ after: 'Lunch', before: 'Dentist', label: 'Title' }],
  eventId: `event-${id}`,
  id,
  kind: 'update',
  outcome: 'undone',
  title: 'Lunch',
  ...overrides,
});

/** One entry that no longer reads beside one that does. */
const stored = JSON.stringify([{ id: 'bad' }, change('one', 10)]);

describe('RejectedChangeRepo', () => {
  it.effect('lists what was kept, newest first, as it was stored', () =>
    Effect.gen(function* () {
      const repo = yield* RejectedChangeRepo;
      yield* repo.add(change('one', 10), KEEP);
      yield* repo.add(change('two', 20, { kind: 'createTask', title: undefined }), KEEP);
      expect(yield* repo.list).toEqual([
        change('two', 20, { kind: 'createTask', title: undefined }),
        change('one', 10),
      ]);
    }).pipe(Effect.provide(freshDbLayer())),
  );

  it.effect('drops the ones rejected before the cut and, past the cap, the oldest', () =>
    Effect.gen(function* () {
      const repo = yield* RejectedChangeRepo;
      yield* repo.add(change('old', 5), KEEP);
      yield* repo.add(change('one', 10), KEEP);
      yield* repo.add(change('two', 20), KEEP);
      yield* repo.add(change('three', 30), { keepFrom: 6, keepMax: 2 });
      expect((yield* repo.list).map((kept) => kept.id)).toEqual(['three', 'two']);
    }).pipe(Effect.provide(freshDbLayer())),
  );

  it.effect('gives each one a time after the newest kept, so the times order the list', () =>
    Effect.gen(function* () {
      const repo = yield* RejectedChangeRepo;
      yield* repo.add(change('one', 10), KEEP);
      // The same millisecond, then a clock set back.
      yield* repo.add(change('two', 10), KEEP);
      yield* repo.add(change('three', 4), KEEP);
      yield* repo.add(change('four', 50), KEEP);
      expect((yield* repo.list).map((entry) => [entry.id, entry.at])).toEqual([
        ['four', 50],
        ['three', 12],
        ['two', 11],
        ['one', 10],
      ]);
    }).pipe(Effect.provide(freshDbLayer())),
  );

  it.effect('takes one off, or all of them', () =>
    Effect.gen(function* () {
      const repo = yield* RejectedChangeRepo;
      yield* repo.add(change('one', 10), KEEP);
      yield* repo.add(change('two', 20), KEEP);
      yield* repo.add(change('three', 30), KEEP);
      yield* repo.remove('two');
      expect((yield* repo.list).map((kept) => kept.id)).toEqual(['three', 'one']);
      yield* repo.remove();
      expect(yield* repo.list).toEqual([]);
    }).pipe(Effect.provide(freshDbLayer())),
  );

  it.effect('takes off the ones of an account', () =>
    Effect.gen(function* () {
      const repo = yield* RejectedChangeRepo;
      yield* repo.add(change('one', 10), KEEP);
      yield* repo.add(change('two', 20, { accountId: 'b' }), KEEP);
      yield* repo.removeForAccount('a');
      expect((yield* repo.list).map((kept) => kept.id)).toEqual(['two']);
    }).pipe(Effect.provide(freshDbLayer())),
  );

  it.effect('skips a stored entry that no longer reads, and reads a broken value as empty', () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient;
      const repo = yield* RejectedChangeRepo;
      yield* sql`INSERT INTO device_settings VALUES (${REJECTED_SETTING}, ${stored}, 0)`;
      expect((yield* repo.list).map((kept) => kept.id)).toEqual(['one']);
      yield* sql`UPDATE device_settings SET value = '{' WHERE key = ${REJECTED_SETTING}`;
      expect(yield* repo.list).toEqual([]);
    }).pipe(Effect.provide(freshDbLayer())),
  );

  it.effect('says the list changed only when it did', () =>
    Effect.gen(function* () {
      const repo = yield* RejectedChangeRepo;
      const reactivity = yield* Reactivity;
      let told = 0;
      reactivity.registerUnsafe([REJECTED_KEY], () => {
        told += 1;
      });
      yield* repo.remove('nobody');
      yield* repo.removeForAccount('nobody');
      yield* repo.remove();
      expect(told).toBe(0);
      yield* repo.add(change('one', 10), KEEP);
      expect(told).toBe(1);
    }).pipe(Effect.provide(freshDbLayer())),
  );
});
