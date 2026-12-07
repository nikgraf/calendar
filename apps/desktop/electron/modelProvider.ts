import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { BrowserWindow, safeStorage } from 'electron';
import {
  ollamaChatRequest,
  openAiChatRequest,
  SERVED_CONTEXT_TOKENS,
  servedAnswer,
} from './servedRequest.ts';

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

/** What a probe of an endpoint found. */
export interface EndpointProbe {
  readonly error?: string | undefined;
  /** The models the server lists; empty when it does not say. */
  readonly models: ReadonlyArray<string>;
  readonly reachable: boolean;
  /** The server refused the API key (or wants one). */
  readonly unauthorized?: boolean | undefined;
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
  ollama: { baseUrl: 'http://localhost:11434', kind: 'ollama', model: 'gemma3' },
  openai: { baseUrl: 'http://localhost:1234/v1', kind: 'openai', model: '' },
};

const PROBE_TIMEOUT_MS = 4000;
const GENERATE_TIMEOUT_MS = 120_000;
/**
 * How long a question that lets the model think may take before it is
 * asked as any other, where the endpoint takes the thinking switch: Gemma
 * 4 E2B's thinking answers to find a time took 24 s at most on Ollama's
 * API, and a small model may never stop thinking.
 */
const THINKING_TIMEOUT_MS = 45_000;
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

const withTimeout = (ms: number): AbortSignal => AbortSignal.timeout(ms);

const headers = (key: string | undefined): Record<string, string> => ({
  'Content-Type': 'application/json',
  ...(key ? { Authorization: `Bearer ${key}` } : {}),
});

/** Ollama lists "gemma3:4b"; a configured "gemma3" means its ":latest". */
const sameModel = (listed: string, wanted: string): boolean =>
  listed === wanted || listed === `${wanted}:latest`;

/**
 * Asks a server what it serves. Ollama: its tag list; OpenAI-compatible:
 * `/models`, which some servers do not implement — then the server counts
 * as reachable with nothing to list.
 */
export const probeEndpoint = async (
  settings: ModelProviderSettings,
  key: string | undefined,
): Promise<EndpointProbe> => {
  const base = settings.baseUrl.replace(/\/+$/, '');
  try {
    if (settings.kind === 'ollama') {
      const response = await fetch(`${base}/api/tags`, { signal: withTimeout(PROBE_TIMEOUT_MS) });
      if (!response.ok) {
        return { error: `HTTP ${String(response.status)}`, models: [], reachable: false };
      }
      const body = (await response.json()) as { models?: Array<{ name?: string }> };
      return {
        models: (body.models ?? []).flatMap((entry) => (entry.name ? [entry.name] : [])),
        reachable: true,
      };
    }
    const response = await fetch(`${base}/models`, {
      headers: headers(key),
      signal: withTimeout(PROBE_TIMEOUT_MS),
    });
    if (response.status === 401 || response.status === 403) {
      return {
        error: `HTTP ${String(response.status)} — the API key was refused`,
        models: [],
        reachable: false,
        unauthorized: true,
      };
    }
    if (!response.ok) {
      // A server without the route (404, 405, 501) is up with nothing to
      // list; any other failure is the server's.
      const noRoute = response.status < 500 || response.status === 501;
      return {
        ...(noRoute ? {} : { error: `HTTP ${String(response.status)}` }),
        models: [],
        reachable: noRoute,
      };
    }
    const body = (await response.json()) as { data?: Array<{ id?: string }> };
    return {
      models: (body.data ?? []).flatMap((entry) => (entry.id ? [entry.id] : [])),
      reachable: true,
    };
  } catch (error) {
    return { error: String(error), models: [], reachable: false };
  }
};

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
  if (probe.unauthorized) {
    return { ...served, detail: 'authRejected', status: 'unavailable' };
  }
  if (!probe.reachable) {
    return { ...served, detail: 'endpointUnreachable', status: 'unavailable' };
  }
  if (current.model === '') {
    return { ...served, detail: 'modelMissing', status: 'unavailable' };
  }
  // Ollama's list is the whole truth (a fresh install lists nothing); an
  // OpenAI-compatible server may just not implement the route.
  const listed = current.kind === 'ollama' || probe.models.length > 0;
  if (listed && !probe.models.some((name) => sameModel(name, current.model))) {
    return { ...served, detail: 'modelMissing', status: 'unavailable' };
  }
  return { ...served, status: 'ready' };
};

/** The active provider is a served model, not the helper. */
export const servedModelActive = (): boolean => stored.kind !== 'apple';

/**
 * What the renderer reports as the model behind the seam. Ollama is asked
 * for the context per call, so that is known; a custom endpoint's is not
 * (the server loaded the model with whatever it has), so none is claimed
 * and capture keeps to the small budget.
 */
export const providerInfo = (): { contextTokens?: number; name: string } =>
  stored.kind === 'apple'
    ? { contextTokens: 4096, name: 'Apple Intelligence' }
    : stored.kind === 'ollama'
      ? { contextTokens: SERVED_CONTEXT_TOKENS, name: stored.model }
      : { name: stored.model };

/** An answer's text; `null` (a server that wrote only reasoning) is no text. */
const contentOf = (value: unknown): string => {
  if (typeof value === 'string') {
    return value;
  }
  if (value === null) {
    return '';
  }
  throw new Error('the server answered without content');
};

/**
 * One guided generation over HTTP, asked as `servedRequest.ts` builds it:
 * the strict schema and thinking off on both routes, unless the endpoint
 * answers only without the switch (`askWithThinkingSwitch`) or the caller
 * lets the model think (`think`: find a time), when it is asked without
 * the switch, as the model defaults. Ollama's own
 * API takes the schema as `format` (grammar-constrained, like the
 * helper's guided generation) and the context size per call; an
 * OpenAI-compatible server takes it as `response_format`. Both answer the
 * JSON as the message text, which comes back without the nulls the
 * strict schema asked for.
 */
export const providerGenerate = async (
  schema: object,
  prompt: string,
  { think = false }: { readonly think?: boolean } = {},
): Promise<{ readonly json: string }> => {
  // One provider for the whole call, though Settings may change it while the key decrypts.
  const current = stored;
  const base = current.baseUrl.replace(/\/+$/, '');
  const key = await apiKey(current, current.baseUrl);
  const asked = { base, key, model: current.model, prompt, schema, think };
  return current.kind === 'ollama' ? ollamaGenerate(asked) : openAiGenerate(asked);
};

/** One question to a served model, as `providerGenerate` resolved it. */
interface Asked {
  readonly base: string;
  readonly key: string | undefined;
  readonly model: string;
  readonly prompt: string;
  readonly schema: object;
  /** Asked without the thinking switch, so a model that can reason does. */
  readonly think: boolean;
}

const postJson = (
  url: string,
  key: string | undefined,
  body: object,
  timeoutMs: number,
): Promise<Response> =>
  fetch(url, {
    body: JSON.stringify(body),
    headers: headers(key),
    method: 'POST',
    signal: withTimeout(timeoutMs),
  });

/**
 * The endpoints (URL and model) that answered only once asked without
 * the thinking switch, and are asked without it for as long as the app
 * runs: a hosted model that cannot reason refuses `reasoning_effort`
 * (OpenAI's API turns it down for one, an older vLLM turns down "none"),
 * and gpt-oss under a schema answers no thinking with no text (on some
 * Ollama releases, over either route).
 */
const withoutThinkingSwitch = new Set<string>();

/**
 * What one ask came back with: the answer text, or the status of a
 * request the server refused (400, or 422 from one that validates it).
 */
type Reply = { readonly refused: number } | { readonly text: string };

const answered = (reply: Reply): boolean => 'text' in reply && reply.text.trim() !== '';

/** How one ask goes out: with the thinking switch or without it, and how long it may take. */
interface Ask {
  readonly thinkingSwitch: boolean;
  readonly timeoutMs: number;
}

/**
 * A thinking ask, which may run past its time: a model that never stops
 * thinking, or a large one, answers nothing in time, and the question is
 * then asked as any other.
 */
const askThinking = async (ask: (how: Ask) => Promise<Reply>): Promise<Reply> => {
  try {
    return await ask({ thinkingSwitch: false, timeoutMs: THINKING_TIMEOUT_MS });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'TimeoutError') {
      return { text: '' };
    }
    throw error;
  }
};

/**
 * One question asked with the thinking switch where the endpoint takes
 * it. A refusal or an answer with no text may be the switch alone: the
 * question is asked once more without it, and an endpoint that then
 * answers is asked without it from then on. No answer either way keeps
 * the switch for the next question. A question that lets the model think
 * (`think`) goes without the switch first, for `THINKING_TIMEOUT_MS`,
 * and with no answer by then is asked as any other; on an endpoint that
 * answers only without the switch it is asked as any other at once,
 * which is without it, for the full time.
 */
const askWithThinkingSwitch = async (
  asked: Asked,
  ask: (how: Ask) => Promise<Reply>,
): Promise<{ readonly json: string }> => {
  const endpoint = `${asked.base} ${asked.model}`;
  const takesSwitch = !withoutThinkingSwitch.has(endpoint);
  let reply = asked.think && takesSwitch ? await askThinking(ask) : undefined;
  if (reply === undefined || !answered(reply)) {
    reply = await ask({ thinkingSwitch: takesSwitch, timeoutMs: GENERATE_TIMEOUT_MS });
    if (takesSwitch && !answered(reply)) {
      reply = await ask({ thinkingSwitch: false, timeoutMs: GENERATE_TIMEOUT_MS });
      if (answered(reply)) {
        withoutThinkingSwitch.add(endpoint);
      }
    }
  }
  if ('refused' in reply) {
    throw new Error(`the server answered HTTP ${String(reply.refused)}`);
  }
  return { json: JSON.stringify(servedAnswer(reply.text)) };
};

/** A generation over Ollama's own API. */
const ollamaGenerate = (asked: Asked): Promise<{ readonly json: string }> =>
  askWithThinkingSwitch(asked, async ({ thinkingSwitch, timeoutMs }) => {
    const response = await postJson(
      `${asked.base}/api/chat`,
      asked.key,
      ollamaChatRequest(asked.model, asked.schema, asked.prompt, { thinkingSwitch }),
      timeoutMs,
    );
    if (!response.ok) {
      throw new Error(`Ollama answered HTTP ${String(response.status)}`);
    }
    const body = (await response.json()) as { message?: { content?: unknown } };
    return { text: contentOf(body.message?.content) };
  });

/** A generation over the OpenAI shape. */
const openAiGenerate = (asked: Asked): Promise<{ readonly json: string }> =>
  askWithThinkingSwitch(asked, async ({ thinkingSwitch, timeoutMs }) => {
    const response = await postJson(
      `${asked.base}/chat/completions`,
      asked.key,
      openAiChatRequest(asked.model, asked.schema, asked.prompt, { thinkingSwitch }),
      timeoutMs,
    );
    if (response.status === 400 || response.status === 422) {
      await response.body?.cancel();
      return { refused: response.status };
    }
    if (!response.ok) {
      throw new Error(`the server answered HTTP ${String(response.status)}`);
    }
    const body = (await response.json()) as {
      choices?: Array<{ message?: { content?: unknown } }>;
    };
    return { text: contentOf(body.choices?.[0]?.message?.content) };
  });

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
