import { SqliteClient } from '@effect/sql-sqlite-node';
import { expect, it } from '@effect/vitest';
import { Effect, Layer } from 'effect';
import { layer as reactivityLayer } from 'effect/reactivity/Reactivity';
import { describe } from 'vite-plus/test';
import { GoogleRequestCountRepo } from './googleRequestCountRepo.ts';
import { runMigrations } from './migrate.ts';

const freshDbLayer = () =>
  GoogleRequestCountRepo.layer.pipe(
    Layer.provideMerge(Layer.effectDiscard(runMigrations)),
    Layer.provideMerge(SqliteClient.layer({ filename: ':memory:' })),
    Layer.provideMerge(reactivityLayer),
  );

const sorted = (rows: ReadonlyArray<{ api: string; count: number; day: string }>) =>
  rows
    .map((row) => `${row.day} ${row.api} ${String(row.count)}`)
    .sort((left, right) => left.localeCompare(right));

describe('GoogleRequestCountRepo', () => {
  it.effect('counts each answer under its day and API', () =>
    Effect.gen(function* () {
      const repo = yield* GoogleRequestCountRepo;
      yield* repo.add('2026-12-28', 'calendar');
      yield* repo.add('2026-12-28', 'calendar');
      yield* repo.add('2026-12-28', 'tasks');
      yield* repo.add('2026-12-29', 'calendar');
      expect(sorted(yield* repo.list)).toEqual([
        '2026-12-28 calendar 2',
        '2026-12-28 tasks 1',
        '2026-12-29 calendar 1',
      ]);
    }).pipe(Effect.provide(freshDbLayer())),
  );

  it.effect('counts every one of the answers that land together', () =>
    Effect.gen(function* () {
      const repo = yield* GoogleRequestCountRepo;
      yield* Effect.all(
        Array.from({ length: 25 }, () => repo.add('2026-12-28', 'calendar')),
        { concurrency: 'unbounded' },
      );
      expect(sorted(yield* repo.list)).toEqual(['2026-12-28 calendar 25']);
    }).pipe(Effect.provide(freshDbLayer())),
  );

  it.effect('forgets the days outside the ones kept', () =>
    Effect.gen(function* () {
      const repo = yield* GoogleRequestCountRepo;
      yield* repo.add('2026-12-21', 'calendar');
      yield* repo.add('2026-12-22', 'calendar');
      yield* repo.add('2026-12-28', 'tasks');
      yield* repo.add('2026-12-29', 'tasks');
      yield* repo.keepBetween('2026-12-22', '2026-12-28');
      expect(sorted(yield* repo.list)).toEqual(['2026-12-22 calendar 1', '2026-12-28 tasks 1']);
    }).pipe(Effect.provide(freshDbLayer())),
  );
});
