import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';

/**
 * A repo writes SQLite rows, so its keys go out through `sql.afterCommit`
 * (`yield* committedReactivity`): once the transaction commits, never when
 * it rolls back. A Reactivity captured at build time fires at once,
 * mid-transaction and for writes that never landed. The behaviour is
 * tested through AccountRepo (`packages/db/src/committedReactivity.test.ts`);
 * this holds every other repo to the same path, so one put back on a
 * captured Reactivity fails here.
 */
const dir = join(import.meta.dirname, '..', 'packages', 'db', 'src');

describe('repo invalidation', () => {
  it('every repo invalidates through committedReactivity, never a captured Reactivity', () => {
    const repos = readdirSync(dir).filter((name) => name.endsWith('Repo.ts'));
    expect(repos.length).toBeGreaterThanOrEqual(10);
    const offenders = repos.filter((name) => {
      const source = readFileSync(join(dir, name), 'utf8');
      return (
        source.includes('yield* Reactivity') ||
        (source.includes('reactivity.') && !source.includes('yield* committedReactivity'))
      );
    });
    expect(offenders).toEqual([]);
  });
});
