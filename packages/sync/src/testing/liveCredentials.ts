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
 * `GOOGLE_LIVE_OP_ITEM` (by default the item's development or production
 * name) in `GOOGLE_LIVE_OP_VAULT`, or in the one vault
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

const FIELDS = {
  clientId: 'GOOGLE_DESKTOP_CLIENT_ID',
  clientSecret: 'GOOGLE_DESKTOP_CLIENT_SECRET',
  email: 'GOOGLE_LIVE_EMAIL',
  refreshToken: 'GOOGLE_LIVE_REFRESH_TOKEN',
} as const;

type Key = keyof typeof FIELDS;

const isKey = (name: string): name is Key => Object.hasOwn(FIELDS, name);

const KEYS: ReadonlyArray<Key> = Object.keys(FIELDS).filter(isKey);

/** An object whose fields can be read by name (local: this file imports no package). */
const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null;

const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

/** A local JSON file's string values by key; empty when it is not there. */
const readJson = (path: string): Record<string, string> => {
  if (!existsSync(path)) {
    return {};
  }
  const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
  return isObject(parsed)
    ? Object.fromEntries(
        Object.entries(parsed).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string',
        ),
      )
    : {};
};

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

/** An item's field values by label, from `op item get --format json`. */
const valuesByLabel = (item: unknown): ReadonlyMap<string, string> => {
  const fields: ReadonlyArray<unknown> =
    isObject(item) && Array.isArray(item['fields']) ? item['fields'] : [];
  return new Map(
    fields.flatMap((field) =>
      isObject(field) && typeof field['label'] === 'string' && typeof field['value'] === 'string'
        ? [[field['label'], field['value']] as const]
        : [],
    ),
  );
};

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
  const item =
    env['GOOGLE_LIVE_OP_ITEM'] ||
    (env['GOOGLE_LIVE_TARGET'] === 'production'
      ? 'Maytide Google live — Production'
      : 'Maytide Google live — Development');
  try {
    const vault = env['GOOGLE_LIVE_OP_VAULT'] || onlyVault(op);
    const byLabel = valuesByLabel(
      JSON.parse(op(['item', 'get', item, '--vault', vault, '--format', 'json', '--reveal'])),
    );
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
  const parsed: unknown = JSON.parse(op(['vault', 'list', '--format', 'json']));
  const vaults: ReadonlyArray<unknown> = Array.isArray(parsed) ? parsed : [];
  const [only] = vaults;
  const name = isObject(only) ? only['name'] : undefined;
  if (vaults.length !== 1 || typeof name !== 'string') {
    throw new Error(
      `the service account sees ${vaults.length} vaults: set GOOGLE_LIVE_OP_VAULT to the one holding the item`,
    );
  }
  return name;
};

/** Environment, then 1Password, then the local files under `root`, per value. */
export const readLiveCredentials = (env: Env, root: string): LiveCredentials => {
  const target = env['GOOGLE_LIVE_TARGET'] || 'development';
  if (target !== 'development' && target !== 'production') {
    throw new Error('GOOGLE_LIVE_TARGET must be development or production');
  }
  const fromEnv = Object.fromEntries(
    Object.entries(FIELDS).map(([key, name]) => [key, env[name] || undefined]),
  ) as LiveCredentials;
  const wanted = KEYS.filter((key) => !fromEnv[key]);
  const fromOp = wanted.length === 0 ? {} : onePasswordValues(env, wanted);
  const live = target === 'production' ? {} : readJson(join(root, 'google-live.local.json'));
  const oauth =
    target === 'production' ? {} : readJson(join(root, 'apps/desktop/google-oauth.local.json'));
  const fromFiles: LiveCredentials = {
    clientId: oauth['clientId'],
    clientSecret: oauth['clientSecret'],
    email: live['email'],
    refreshToken: live['refreshToken'],
  };
  const pick = (key: Key): string | undefined =>
    fromEnv[key] || fromOp[key] || fromFiles[key] || undefined;
  const clientId = pick('clientId');
  if (clientId && clientId.startsWith('426564754331-') !== (target === 'production')) {
    throw new Error('Google desktop client does not match GOOGLE_LIVE_TARGET');
  }
  return {
    clientId,
    clientSecret: pick('clientSecret'),
    email: pick('email'),
    refreshToken: pick('refreshToken'),
  };
};

let cached: LiveCredentials | undefined;

/** {@link readLiveCredentials} for this process and this checkout, read once. */
export const liveCredentials = (): LiveCredentials =>
  (cached ??= readLiveCredentials(process.env, REPO_ROOT));
