import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { readLiveCredentials } from './liveCredentials.ts';

const VALUES = {
  GOOGLE_DESKTOP_CLIENT_ID: 'op-client',
  GOOGLE_DESKTOP_CLIENT_SECRET: 'op-secret',
  GOOGLE_LIVE_EMAIL: 'op@example.com',
  GOOGLE_LIVE_REFRESH_TOKEN: 'op-refresh',
};

/** A checkout holding the two local files, and a fake `op` that logs its calls. */
const fixture = (opItem: Record<string, string> | 'missing', vaults = ['Only vault']) => {
  const root = mkdtempSync(join(tmpdir(), 'live-credentials-'));
  mkdirSync(join(root, 'apps/desktop'), { recursive: true });
  writeFileSync(
    join(root, 'google-live.local.json'),
    JSON.stringify({ email: 'file@example.com', refreshToken: 'file-refresh' }),
  );
  writeFileSync(
    join(root, 'apps/desktop/google-oauth.local.json'),
    JSON.stringify({ clientId: 'file-client', clientSecret: 'file-secret' }),
  );
  const log = join(root, 'op.log');
  const item =
    opItem === 'missing'
      ? `echo '[ERROR] "x" isn'"'"'t an item' >&2; exit 1`
      : `echo '${JSON.stringify({ fields: Object.entries(opItem).map(([label, value]) => ({ label, value })) })}'`;
  const cli = join(root, 'fake-op');
  writeFileSync(
    cli,
    [
      '#!/bin/sh',
      `echo "$*" >> '${log}'`,
      `if [ "$1" = vault ]; then echo '${JSON.stringify(vaults.map((name) => ({ name })))}'; exit 0; fi`,
      item,
    ].join('\n'),
  );
  chmodSync(cli, 0o755);
  const calls = (): Array<string> => {
    try {
      return readFileSync(log, 'utf8').trim().split('\n');
    } catch {
      return [];
    }
  };
  return { calls, cli, root };
};

describe('readLiveCredentials', () => {
  it('does not suggest local files when the production item is missing', () => {
    const { cli, root } = fixture('missing');
    const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    try {
      const creds = readLiveCredentials(
        { GOOGLE_LIVE_OP_CLI: cli, GOOGLE_LIVE_TARGET: 'production' },
        root,
      );
      expect(creds.refreshToken).toBeUndefined();
      expect(stderr.mock.calls[0]?.[0]).not.toContain('local files');
    } finally {
      stderr.mockRestore();
    }
  });

  it('uses the production item only by explicit selection and never fills it from dev files', () => {
    const { calls, cli, root } = fixture({ GOOGLE_DESKTOP_CLIENT_ID: '426564754331-example' });
    const env = { GOOGLE_LIVE_OP_CLI: cli, GOOGLE_LIVE_TARGET: 'production' };
    expect(readLiveCredentials(env, root)).toEqual({
      clientId: '426564754331-example',
      clientSecret: undefined,
      email: undefined,
      refreshToken: undefined,
    });
    expect(calls()[1]).toContain('Maytide Google live — Production');
  });

  it('rejects a production desktop client on a default local run and vice versa', () => {
    const { root } = fixture(VALUES);
    expect(() =>
      readLiveCredentials({ GOOGLE_DESKTOP_CLIENT_ID: '426564754331-prod' }, root),
    ).toThrow(/GOOGLE_LIVE_TARGET/);
    expect(() =>
      readLiveCredentials(
        { GOOGLE_DESKTOP_CLIENT_ID: '689118880398-dev', GOOGLE_LIVE_TARGET: 'production' },
        root,
      ),
    ).toThrow(/GOOGLE_LIVE_TARGET/);
    expect(() => readLiveCredentials({ GOOGLE_LIVE_TARGET: 'oops' }, root)).toThrow(
      /GOOGLE_LIVE_TARGET/,
    );
  });

  it('takes 1Password over the local files', () => {
    const { calls, cli, root } = fixture(VALUES);
    expect(readLiveCredentials({ GOOGLE_LIVE_OP_CLI: cli }, root)).toEqual({
      clientId: 'op-client',
      clientSecret: 'op-secret',
      email: 'op@example.com',
      refreshToken: 'op-refresh',
    });
    expect(calls()).toEqual([
      'vault list --format json',
      'item get Maytide Google live — Development --vault Only vault --format json --reveal',
    ]);
  });

  it('takes the environment over 1Password, value by value, and names only what the item gave', () => {
    const { cli, root } = fixture(VALUES);
    const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    try {
      expect(
        readLiveCredentials(
          { GOOGLE_LIVE_EMAIL: 'env@example.com', GOOGLE_LIVE_OP_CLI: cli },
          root,
        ),
      ).toMatchObject({ email: 'env@example.com', refreshToken: 'op-refresh' });
      expect(stderr.mock.calls.map(([text]) => String(text))).toEqual([
        'live Google: GOOGLE_DESKTOP_CLIENT_ID, GOOGLE_DESKTOP_CLIENT_SECRET, ' +
          'GOOGLE_LIVE_REFRESH_TOKEN from 1Password item "Maytide Google live — Development" (vault "Only vault")\n',
      ]);
    } finally {
      stderr.mockRestore();
    }
  });

  it('asks 1Password nothing when the environment holds every value', () => {
    const { calls, cli, root } = fixture(VALUES);
    readLiveCredentials(
      {
        GOOGLE_DESKTOP_CLIENT_ID: 'env-client',
        GOOGLE_DESKTOP_CLIENT_SECRET: 'env-secret',
        GOOGLE_LIVE_EMAIL: 'env@example.com',
        GOOGLE_LIVE_OP_CLI: cli,
        GOOGLE_LIVE_REFRESH_TOKEN: 'env-refresh',
      },
      root,
    );
    expect(calls()).toEqual([]);
  });

  it('asks 1Password nothing without a service account, and reads the files', () => {
    const { calls, cli, root } = fixture(VALUES);
    // `op` itself on PATH: only the missing token keeps it from being run.
    const bin = join(root, 'bin');
    mkdirSync(bin);
    symlinkSync(cli, join(bin, 'op'));
    expect(readLiveCredentials({ PATH: bin }, root)).toEqual({
      clientId: 'file-client',
      clientSecret: 'file-secret',
      email: 'file@example.com',
      refreshToken: 'file-refresh',
    });
    expect(calls()).toEqual([]);
  });

  it('runs `op` from PATH under a service account token', () => {
    const { calls, cli, root } = fixture(VALUES);
    const bin = join(root, 'bin');
    mkdirSync(bin);
    symlinkSync(cli, join(bin, 'op'));
    expect(
      readLiveCredentials({ OP_SERVICE_ACCOUNT_TOKEN: 'ops_fake', PATH: bin }, root),
    ).toMatchObject({ email: 'op@example.com', refreshToken: 'op-refresh' });
    expect(calls()).toHaveLength(2);
  });

  it('falls through to the files when the item is missing', () => {
    const { cli, root } = fixture('missing');
    expect(readLiveCredentials({ GOOGLE_LIVE_OP_CLI: cli }, root)).toMatchObject({
      email: 'file@example.com',
    });
  });

  it('needs GOOGLE_LIVE_OP_VAULT when the account sees several vaults', () => {
    const several = fixture(VALUES, ['One', 'Two']);
    expect(readLiveCredentials({ GOOGLE_LIVE_OP_CLI: several.cli }, several.root)).toMatchObject({
      email: 'file@example.com',
    });
    const named = fixture(VALUES, ['One', 'Two']);
    expect(
      readLiveCredentials(
        { GOOGLE_LIVE_OP_CLI: named.cli, GOOGLE_LIVE_OP_VAULT: 'Two' },
        named.root,
      ),
    ).toMatchObject({ email: 'op@example.com' });
    expect(named.calls()).toEqual([
      'item get Maytide Google live — Development --vault Two --format json --reveal',
    ]);
  });
});
