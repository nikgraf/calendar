import { Cause, Effect } from 'effect';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { fileLoggerLayer, initFileLogging, logParts } from './log.ts';

const logged = (effect: Effect.Effect<void>) =>
  Effect.runPromise(effect.pipe(Effect.provide(fileLoggerLayer)));

// The file a Mac's failed sync leaves its line in. `initFileLogging` points
// the module at one folder for the process, so every test reads the same
// file and looks for a line of its own.
describe('the log file takes what Effect code logs', () => {
  let dir: string;
  const lines = (): ReadonlyArray<string> =>
    readFileSync(join(dir, 'logs', 'main.log'), 'utf8').split('\n');

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'maytide-log-'));
    initFileLogging(dir);
  });
  afterAll(() => {
    rmSync(dir, { force: true, recursive: true });
  });

  it('writes a warning with what was passed beside it', async () => {
    await logged(
      Effect.logWarning('account sync failed', { accountId: 'acc-1', cause: 'offline' }),
    );
    expect(lines().find((line) => line.includes('account sync failed'))).toMatch(
      /^\S+ \[warn\] account sync failed \{"accountId":"acc-1","cause":"offline"\}$/,
    );
  });

  it('writes an error and a fatal under their own scopes', async () => {
    await logged(Effect.logError('token store write failed'));
    await logged(Effect.logFatal('database gone'));
    expect(lines().some((line) => line.endsWith('[error] token store write failed'))).toBe(true);
    expect(lines().some((line) => line.endsWith('[fatal] database gone'))).toBe(true);
  });

  it('leaves quieter levels out of the file', async () => {
    await logged(Effect.logInfo('runtime ready'));
    await logged(Effect.logDebug('a detail'));
    await logged(Effect.logWarning('after the quiet ones'));
    const text = lines().join('\n');
    expect(text).toContain('after the quiet ones');
    expect(text).not.toContain('runtime ready');
    expect(text).not.toContain('a detail');
  });

  it('writes nothing without the layer, as on a runtime that was not given it', async () => {
    await Effect.runPromise(Effect.logWarning('never reaches the file'));
    await logged(Effect.logWarning('reaches the file'));
    const text = lines().join('\n');
    expect(text).toContain('reaches the file');
    expect(text).not.toContain('never reaches the file');
  });

  it('writes the annotations a fiber carries', async () => {
    await logged(Effect.annotateLogs(Effect.logWarning('mirror run failed'), { mirror: 'm-1' }));
    expect(lines().some((line) => line.endsWith('[warn] mirror run failed {"mirror":"m-1"}'))).toBe(
      true,
    );
  });
});

describe('a logged message as text', () => {
  it('names an Error, which JSON would write as {}', () => {
    expect(logParts(['pending op failed', new TypeError('fetch failed')], Cause.empty, {})).toEqual(
      ['pending op failed', 'TypeError: fetch failed'],
    );
  });

  it('takes a single value as it is', () => {
    expect(logParts('sync pass failed', Cause.empty, {})).toEqual(['sync pass failed']);
  });

  it("adds the cause's trace when the log carries one", () => {
    const parts = logParts(['drain failed'], Cause.fail(new Error('database is locked')), {});
    expect(parts).toHaveLength(2);
    expect(parts[1]).toContain('database is locked');
  });
});
