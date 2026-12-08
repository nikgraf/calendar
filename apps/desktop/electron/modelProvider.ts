import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  askServed,
  type EndpointProbe,
  probeServed,
  SERVED_DEFAULTS,
  servedStatusOf,
} from '@calendar/ai';
import { BrowserWindow, safeStorage } from 'electron';

/**
 * Which model answers the renderer's `model:generate`: Apple's on-device
 * Foundation Models through the Swift helper (the default, nothing to
 * configure), or a model served over HTTP on this Mac — Ollama's own API
 * with its preset, or any OpenAI-compatible endpoint (LM Studio,
 * llama-server, vLLM) — picked in Settings › AI Model. The choice, the
 * endpoint and the model name are device-local: this Mac's own, never
 * part of the settings document that travels between devices. An API
 * key, when a server wants one, is kept encrypted by safeStorage, never
 * in plain text, and never leaves this file as a value.
 *
 * Only `generateJson` has a second home. Dictation and text recognition
 * stay with the helper (Apple's frameworks); a served model has no
 * microphone.
 */

export type ModelProviderKind = 'apple' | 'ollama' | 'openai';

export interface ModelProviderSettings {
  /** The server's base URL; for an OpenAI-compatible one, up to and including `/v1`. */
  readonly baseUrl: string;
  readonly kind: ModelProviderKind;
  /** The model as the server names it ("gemma3:4b"). */
  readonly model: string;
}

/** The settings as the window sees them: whether a key is set, never the key. */
export interface ModelProviderView extends ModelProviderSettings {
  readonly hasApiKey: boolean;
}

/** The status reply the renderer maps to `ModelStatus`, with who answered. */
export interface ProviderStatusReply {
  readonly detail?: string | undefined;
  readonly endpoint?: string | undefined;
  readonly model?: string | undefined;
  readonly provider: ModelProviderKind;
  readonly status: 'ready' | 'unavailable';
}

export const PROVIDER_DEFAULTS: Readonly<Record<ModelProviderKind, ModelProviderSettings>> = {
  apple: { baseUrl: '', kind: 'apple', model: '' },
  ...SERVED_DEFAULTS,
};

const MAX_URL_CHARS = 512;
const MAX_MODEL_CHARS = 128;
const MAX_KEY_CHARS = 512;

interface StoredSettings extends ModelProviderSettings {
  /** safeStorage ciphertext, base64. */
  readonly apiKey?: string | undefined;
  /**
   * The origin the key was entered for: it is sent there and nowhere
   * else. A URL on another origin drops it — a key must never follow the
   * user to a server they are only trying.
   */
  readonly apiKeyOrigin?: string | undefined;
}

let storePath: string | null = null;
let stored: StoredSettings = PROVIDER_DEFAULTS.apple;

const isKind = (value: unknown): value is ModelProviderKind =>
  value === 'apple' || value === 'ollama' || value === 'openai';

/** A URL the provider may call: http(s), bounded; anything else is refused. */
const validBaseUrl = (value: unknown): value is string => {
  if (typeof value !== 'string' || value.length > MAX_URL_CHARS) {
    return false;
  }
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
};

export const initModelProvider = (userData: string): void => {
  storePath = join(userData, 'model-provider.json');
  try {
    const parsed = JSON.parse(readFileSync(storePath, 'utf8')) as Record<string, unknown>;
    if (isKind(parsed['kind'])) {
      const defaults = PROVIDER_DEFAULTS[parsed['kind']];
      stored = {
        apiKey: typeof parsed['apiKey'] === 'string' ? parsed['apiKey'] : undefined,
        apiKeyOrigin:
          typeof parsed['apiKeyOrigin'] === 'string' ? parsed['apiKeyOrigin'] : undefined,
        baseUrl: validBaseUrl(parsed['baseUrl']) ? parsed['baseUrl'] : defaults.baseUrl,
        kind: parsed['kind'],
        model:
          typeof parsed['model'] === 'string' && parsed['model'].length <= MAX_MODEL_CHARS
            ? parsed['model']
            : defaults.model,
      };
    }
  } catch {
    // No file yet, or an unreadable one: Apple's model, as on a fresh install.
  }
};

const persist = () => {
  if (!storePath) {
    return;
  }
  // Temp file + rename, like the token store: a crash mid-write must not
  // leave a truncated file that reads as "Apple" with the endpoint lost.
  mkdirSync(dirname(storePath), { recursive: true });
  const temp = `${storePath}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(stored, null, 2)}\n`, { mode: 0o600 });
  renameSync(temp, storePath);
};

const originOf = (url: string): string | undefined => {
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
};

/** The stored key, only for the origin it was entered for. */
const keyFor = (settings: StoredSettings, url: string): string | undefined =>
  settings.apiKey !== undefined && settings.apiKeyOrigin === originOf(url)
    ? settings.apiKey
    : undefined;

/** The settings without their key. */
const withoutKey = (settings: StoredSettings): StoredSettings => {
  const { apiKey: _key, apiKeyOrigin: _origin, ...rest } = settings;
  return rest;
};

export const getModelProvider = (): ModelProviderView => ({
  baseUrl: stored.baseUrl,
  hasApiKey: keyFor(stored, stored.baseUrl) !== undefined,
  kind: stored.kind,
  model: stored.model,
});

/** The key as the settings file keeps it: safeStorage ciphertext, base64. */
const encryptKey = async (key: string): Promise<string> => {
  try {
    if (await safeStorage.isAsyncEncryptionAvailable()) {
      return (await safeStorage.encryptStringAsync(key)).toString('base64');
    }
  } catch {
    // No key in the keychain to encrypt with (a denied prompt): the same
    // answer as no encryption at all.
  }
  throw new Error('model provider: the keychain is not available to keep the key');
};

const applyChanges = async (changes: unknown): Promise<ModelProviderView> => {
  if (typeof changes !== 'object' || changes === null) {
    throw new Error('model provider: invalid changes');
  }
  const next = changes as Record<string, unknown>;
  let draft: StoredSettings = { ...stored };
  if ('kind' in next) {
    if (!isKind(next['kind'])) {
      throw new Error('model provider: invalid kind');
    }
    // A switch of kind starts from that kind's defaults; the endpoint and
    // model are then the caller's to set.
    draft = next['kind'] === draft.kind ? draft : { ...PROVIDER_DEFAULTS[next['kind']] };
  }
  if ('baseUrl' in next) {
    if (!validBaseUrl(next['baseUrl'])) {
      throw new Error('model provider: invalid base URL');
    }
    const baseUrl = next['baseUrl'].replace(/\/+$/, '');
    // Another origin: the key entered for the old one does not come along.
    draft =
      originOf(baseUrl) === draft.apiKeyOrigin
        ? { ...draft, baseUrl }
        : { ...withoutKey(draft), baseUrl };
  }
  if ('model' in next) {
    const model = next['model'];
    if (typeof model !== 'string' || model.length > MAX_MODEL_CHARS) {
      throw new Error('model provider: invalid model');
    }
    draft = { ...draft, model: model.trim() };
  }
  if ('apiKey' in next) {
    const key = next['apiKey'];
    if (key === null || key === '') {
      draft = withoutKey(draft);
    } else if (typeof key === 'string' && key.length <= MAX_KEY_CHARS) {
      draft = { ...draft, apiKey: await encryptKey(key), apiKeyOrigin: originOf(draft.baseUrl) };
    } else {
      throw new Error('model provider: invalid API key');
    }
  }
  stored = draft;
  persist();
  const view = getModelProvider();
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send('model:providerChanged', view);
  }
  return view;
};

/** The calls of `setModelProvider` still to finish; each waits for the one before. */
let changing: Promise<unknown> = Promise.resolve();

/**
 * Changes from the settings window, each checked: the kind from its
 * three, a bounded http(s) URL, a bounded model name, a key encrypted
 * before it is kept (null removes it). Every window hears the change.
 * Encrypting waits (the first time for the keychain, maybe a prompt),
 * so the calls take turns: a kind switch made meanwhile applies after
 * the save before it, never under it.
 */
export const setModelProvider = (changes: unknown): Promise<ModelProviderView> => {
  const applied = changing.then(() => applyChanges(changes));
  changing = applied.catch(() => undefined);
  return applied;
};

/** Writes the key again with the platform's current key, if it is still the stored one. */
const reEncryptKey = async (ciphertext: string, key: string): Promise<void> => {
  try {
    const fresh = await encryptKey(key);
    if (stored.apiKey === ciphertext) {
      stored = { ...stored, apiKey: fresh };
      persist();
    }
  } catch {
    // The old ciphertext still decrypts; the next use tries again.
  }
};

/**
 * The key in clear, for a request to `url` — none for any other origin. A
 * key the platform asks to re-encrypt (written with a key it no longer
 * encrypts with; never on macOS today) is written again with the current one.
 */
const apiKey = async (settings: StoredSettings, url: string): Promise<string | undefined> => {
  const ciphertext = keyFor(settings, url);
  if (ciphertext === undefined) {
    return undefined;
  }
  try {
    const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(
      Buffer.from(ciphertext, 'base64'),
    );
    if (shouldReEncrypt) {
      await reEncryptKey(ciphertext, result);
    }
    return result;
  } catch {
    return undefined;
  }
};

/** Asks a server what it serves (`probeServed`), over this process's fetch. */
const probeEndpoint = (
  settings: ModelProviderSettings,
  key: string | undefined,
): Promise<EndpointProbe> =>
  settings.kind === 'apple'
    ? Promise.resolve({ models: [], reachable: false })
    : probeServed({ baseUrl: settings.baseUrl, kind: settings.kind }, key, fetch);

/**
 * Whether the active provider can answer now, and if not, why. The
 * provider can change while a probe is out (Settings, a slow server): an
 * answer for settings that are no longer current is thrown away and the
 * current ones asked instead.
 */
export const providerStatus = async (
  appleStatus: () => Promise<{ detail?: string; status: string }>,
): Promise<ProviderStatusReply> => {
  const current = stored;
  if (current.kind === 'apple') {
    const apple = await appleStatus();
    if (stored !== current) {
      return providerStatus(appleStatus);
    }
    return {
      ...(apple.detail ? { detail: apple.detail } : {}),
      provider: 'apple',
      status: apple.status === 'ready' ? 'ready' : 'unavailable',
    };
  }
  const probe = await probeEndpoint(current, await apiKey(current, current.baseUrl));
  if (stored !== current) {
    return providerStatus(appleStatus);
  }
  const served = { endpoint: current.baseUrl, model: current.model, provider: current.kind };
  const status = servedStatusOf({ kind: current.kind, model: current.model }, probe);
  return status.status === 'ready'
    ? { ...served, status: 'ready' }
    : { ...served, detail: status.problem, status: 'unavailable' };
};

/** The active provider is a served model, not the helper. */
export const servedModelActive = (): boolean => stored.kind !== 'apple';

/**
 * One question to the served model (`askServed`): the strict schema, or
 * any JSON object without one, and thinking off, unless the caller lets
 * the model think (`think`: find a time). The answer comes back as JSON
 * text without the nulls the strict schema asked for.
 */
export const providerGenerate = async (
  schema: object | undefined,
  prompt: string,
  { think = false }: { readonly think?: boolean } = {},
): Promise<{ readonly json: string }> => {
  // One provider for the whole call, though Settings may change it while the key decrypts.
  const current = stored;
  if (current.kind === 'apple') {
    throw new Error('model provider: no model server is chosen');
  }
  const key = await apiKey(current, current.baseUrl);
  const answer = await askServed({
    endpoint: { baseUrl: current.baseUrl, kind: current.kind, model: current.model },
    fetch,
    key,
    prompt,
    schema,
    think,
  });
  return { json: JSON.stringify(answer) };
};

/** A probe of settings not yet saved (the window's Test button), with the stored key if any. */
export const testModelProvider = async (candidate: unknown): Promise<EndpointProbe> => {
  if (typeof candidate !== 'object' || candidate === null) {
    throw new Error('model provider: invalid settings');
  }
  const next = candidate as Record<string, unknown>;
  if (!isKind(next['kind']) || next['kind'] === 'apple' || !validBaseUrl(next['baseUrl'])) {
    throw new Error('model provider: invalid settings');
  }
  const baseUrl = next['baseUrl'].replace(/\/+$/, '');
  // A key typed in the window is tried; the stored one only on its own origin.
  const key =
    typeof next['apiKey'] === 'string' && next['apiKey'].length <= MAX_KEY_CHARS
      ? next['apiKey']
      : await apiKey(stored, baseUrl);
  return probeEndpoint({ baseUrl, kind: next['kind'], model: '' }, key);
};
