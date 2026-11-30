import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Where the live Google suites find the test account: each value from the
 * environment (CI's secrets), then the 1Password item, then the two
 * gitignored local files (`google-live.local.json`,
 * `apps/desktop/google-oauth.local.json`). No Effect and no package
 * imports, so `scripts/google-live-scratch.ts` runs it as-is under Node.
 *
 * 1Password is asked only when the environment leaves a value out and a
 * service account is configured: `OP_SERVICE_ACCOUNT_TOKEN` with the `op`
 * CLI on PATH, or `GOOGLE_LIVE_OP_CLI` naming a wrapper that signs `op` in
 * itself (a machine that keeps the token in its Keychain). The item is
 * `GOOGLE_LIVE_OP_ITEM` (default
 * {@link DEFAULT_OP_ITEM}) in `GOOGLE_LIVE_OP_VAULT`, or in the one vault
 * the service account sees; its fields are named like the environment
 * variables. A failed lookup is reported on stderr and falls through to
 * the local files. See docs/google-sync-and-testing.md.
 */

interface LiveCredentials {
  readonly clientId?: string | undefined;
  readonly clientSecret?: string | undefined;
  readonly email?: string | undefined;
  readonly refreshToken?: string | undefined;
}

const DEFAULT_OP_ITEM = 'Solunivo Google live';

const FIELDS = {
  clientId: 'GOOGLE_DESKTOP_CLIENT_ID',
  clientSecret: 'GOOGLE_DESKTOP_CLIENT_SECRET',
  email: 'GOOGLE_LIVE_EMAIL',
  refreshToken: 'GOOGLE_LIVE_REFRESH_TOKEN',
} as const;

type Key = keyof typeof FIELDS;

const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

const readJson = (path: string): Record<string, string> =>
  existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as Record<string, string>) : {};

type Env = Readonly<Record<string, string | undefined>>;

const opCli =
  (env: Env) =>
  (args: ReadonlyArray<string>): string =>
    execFileSync(env['GOOGLE_LIVE_OP_CLI'] || 'op', args, {
      encoding: 'utf8',
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 30_000,
    });

interface OpItem {
  readonly fields?: ReadonlyArray<{ readonly label?: string; readonly value?: string }>;
}

/**
 * The item's values for the keys the environment left out (so its line
 * names exactly what this run takes from it); empty when no service
 * account is configured or the lookup failed.
 */
const onePasswordValues = (env: Env, wanted: ReadonlyArray<Key>): LiveCredentials => {
  if (!env['OP_SERVICE_ACCOUNT_TOKEN'] && !env['GOOGLE_LIVE_OP_CLI']) {
    return {};
  }
  const op = opCli(env);
  const item = env['GOOGLE_LIVE_OP_ITEM'] || DEFAULT_OP_ITEM;
  try {
    const vault = env['GOOGLE_LIVE_OP_VAULT'] || onlyVault(op);
    const parsed = JSON.parse(
      op(['item', 'get', item, '--vault', vault, '--format', 'json', '--reveal']),
    ) as OpItem;
    const byLabel = new Map((parsed.fields ?? []).map((field) => [field.label, field.value]));
    const found = wanted
      .map((key) => [key, FIELDS[key]] as const)
      .filter(([, label]) => byLabel.get(label));
    // Named, since the item wins over a token freshly written to the files.
    process.stderr.write(
      `live Google: ${found.map(([, label]) => label).join(', ') || 'nothing'} from 1Password item "${item}" (vault "${vault}")\n`,
    );
    return Object.fromEntries(found.map(([key, label]) => [key, byLabel.get(label)]));
  } catch (error) {
    const detail =
      error instanceof Error
        ? (error as Error & { stderr?: string }).stderr?.trim() || error.message
        : 'unknown failure';
    process.stderr.write(
      `live Google: 1Password item "${item}" not read (${detail}); trying the local files\n`,
    );
    return {};
  }
};

const onlyVault = (op: (args: ReadonlyArray<string>) => string): string => {
  const vaults = JSON.parse(op(['vault', 'list', '--format', 'json'])) as Array<{ name: string }>;
  if (vaults.length !== 1) {
    throw new Error(
      `the service account sees ${vaults.length} vaults: set GOOGLE_LIVE_OP_VAULT to the one holding the item`,
    );
  }
  return vaults[0]!.name;
};

/** Environment, then 1Password, then the local files under `root`, per value. */
export const readLiveCredentials = (env: Env, root: string): LiveCredentials => {
  const fromEnv = Object.fromEntries(
    Object.entries(FIELDS).map(([key, name]) => [key, env[name] || undefined]),
  ) as LiveCredentials;
  const wanted = (Object.keys(FIELDS) as Array<Key>).filter((key) => !fromEnv[key]);
  const fromOp = wanted.length === 0 ? {} : onePasswordValues(env, wanted);
  const live = readJson(join(root, 'google-live.local.json'));
  const oauth = readJson(join(root, 'apps/desktop/google-oauth.local.json'));
  const fromFiles: LiveCredentials = {
    clientId: oauth['clientId'],
    clientSecret: oauth['clientSecret'],
    email: live['email'],
    refreshToken: live['refreshToken'],
  };
  const pick = (key: Key): string | undefined =>
    fromEnv[key] || fromOp[key] || fromFiles[key] || undefined;
  return {
    clientId: pick('clientId'),
    clientSecret: pick('clientSecret'),
    email: pick('email'),
    refreshToken: pick('refreshToken'),
  };
};

let cached: LiveCredentials | undefined;

/** {@link readLiveCredentials} for this process and this checkout, read once. */
export const liveCredentials = (): LiveCredentials =>
  (cached ??= readLiveCredentials(process.env, REPO_ROOT));
