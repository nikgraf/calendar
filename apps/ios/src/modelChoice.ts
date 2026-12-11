import {
  type EndpointProbe,
  originOf,
  probeServed,
  SERVED_DEFAULTS,
  type ServedKind,
  validServerUrl,
} from '@calendar/ai';
import type { ModelChoice } from '@calendar/app-state';
import { isRecord } from '@calendar/core';
import { AFTER_FIRST_UNLOCK, deleteItemAsync, getItemAsync, setItemAsync } from 'expo-secure-store';
import { File, Paths } from 'expo-file-system';
import { useSyncExternalStore } from 'react';

/**
 * Settings › Assistant › Model: which model the Assistant asks on this
 * iPhone, for all four of its jobs — its own (`own`, the default), Ollama
 * or any OpenAI-compatible endpoint. This iPhone's alone, as the Mac's is
 * its own: kept beside the app's other notes, never in the settings
 * document that travels between devices. An API key is kept in the
 * Keychain (as the Google tokens are), never in the note, with the origin
 * it was entered for in the same item, and is sent only to that origin
 * (`serverKey`): the item alone says whose key it is, so a check of the
 * server before never reads the next server's key while it is written.
 */

/** The choice as Settings shows it: whether a key is kept for this server, never the key. */
export interface ModelChoiceView extends ModelChoice {
  readonly hasApiKey: boolean;
}

interface Note extends ModelChoice {
  /** The origin the key in the Keychain was entered for. */
  readonly keyOrigin?: string | undefined;
}

const OWN: Note = { baseUrl: '', kind: 'own', model: '' };
const MAX_MODEL_CHARS = 128;
const MAX_KEY_CHARS = 512;
const KEY_ITEM = 'assistant-server-key';

const file = () => new File(Paths.document, 'model-provider.json');

const isServedKind = (value: unknown): value is ServedKind =>
  value === 'ollama' || value === 'openai';

const read = (): Note => {
  try {
    const target = file();
    if (!target.exists) {
      return OWN;
    }
    const stored: unknown = JSON.parse(target.textSync());
    if (!isRecord(stored)) {
      return OWN;
    }
    const kind = stored['kind'];
    if (!isServedKind(kind)) {
      return OWN;
    }
    const model = stored['model'];
    return {
      baseUrl: validServerUrl(stored['baseUrl'])
        ? stored['baseUrl']
        : SERVED_DEFAULTS[kind].baseUrl,
      keyOrigin: typeof stored['keyOrigin'] === 'string' ? stored['keyOrigin'] : undefined,
      kind,
      model:
        typeof model === 'string' && model.length <= MAX_MODEL_CHARS
          ? model
          : SERVED_DEFAULTS[kind].model,
    };
  } catch {
    return OWN;
  }
};

let cached: Note | undefined;
let view: ModelChoiceView | undefined;
const listeners = new Set<() => void>();

const note = (): Note => {
  cached ??= read();
  return cached;
};

const viewOf = (current: Note): ModelChoiceView => ({
  baseUrl: current.baseUrl,
  hasApiKey: current.keyOrigin !== undefined && current.keyOrigin === originOf(current.baseUrl),
  kind: current.kind,
  model: current.model,
});

/** The choice now: the same object until it changes, for `useSyncExternalStore`. */
export const modelChoice = (): ModelChoiceView => {
  view ??= viewOf(note());
  return view;
};

export const subscribeModelChoice = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** The model the Assistant asks on this iPhone. */
export const useModelChoice = (): ModelChoiceView =>
  useSyncExternalStore(subscribeModelChoice, modelChoice);

const write = (next: Note) => {
  cached = next;
  view = undefined;
  try {
    const target = file();
    if (!target.exists) {
      target.create();
    }
    target.writeSync(JSON.stringify(next));
  } catch {
    // Kept for this launch even when the note cannot be written.
  }
  for (const listener of listeners) {
    listener();
  }
};

/** The Keychain item: the key with the origin it was entered for. */
interface KeyItem {
  readonly key: string;
  readonly origin: string;
}

const keyItemOf = (stored: string | null): KeyItem | undefined => {
  if (stored === null) {
    return undefined;
  }
  try {
    const item: unknown = JSON.parse(stored);
    const key = isRecord(item) ? item['key'] : undefined;
    const origin = isRecord(item) ? item['origin'] : undefined;
    return typeof key === 'string' && typeof origin === 'string' ? { key, origin } : undefined;
  } catch {
    return undefined;
  }
};

/** The key kept for `url`'s origin; none for any other. */
export const serverKey = async (url: string): Promise<string | undefined> => {
  const origin = originOf(url);
  const current = note();
  if (origin === undefined || current.keyOrigin !== origin) {
    return undefined;
  }
  try {
    const item = keyItemOf(await getItemAsync(KEY_ITEM));
    return item?.origin === origin ? item.key : undefined;
  } catch {
    return undefined;
  }
};

/** The changes Settings makes; a key of null (or empty) removes the one kept. */
export interface ModelChoiceChanges {
  readonly apiKey?: string | null;
  readonly baseUrl?: string;
  readonly kind?: ModelChoice['kind'];
  readonly model?: string;
}

const apply = async (changes: ModelChoiceChanges): Promise<void> => {
  let draft: Note = note();
  if (changes.kind !== undefined && changes.kind !== draft.kind) {
    // A switch of kind starts from that kind's defaults, with no key.
    draft = changes.kind === 'own' ? OWN : { ...SERVED_DEFAULTS[changes.kind] };
  }
  if (changes.baseUrl !== undefined) {
    if (!validServerUrl(changes.baseUrl)) {
      throw new Error('The URL is not an http or https address.');
    }
    const baseUrl = changes.baseUrl.replace(/\/+$/, '');
    // Another origin: the key entered for the old one does not come along.
    draft =
      originOf(baseUrl) === draft.keyOrigin
        ? { ...draft, baseUrl }
        : { ...draft, baseUrl, keyOrigin: undefined };
  }
  if (changes.model !== undefined) {
    if (changes.model.length > MAX_MODEL_CHARS) {
      throw new Error('The model’s name is too long.');
    }
    draft = { ...draft, model: changes.model.trim() };
  }
  if (changes.apiKey === null || changes.apiKey === '') {
    draft = { ...draft, keyOrigin: undefined };
  } else if (changes.apiKey !== undefined) {
    if (changes.apiKey.length > MAX_KEY_CHARS) {
      throw new Error('The key is too long.');
    }
    const origin = originOf(draft.baseUrl);
    if (origin === undefined) {
      throw new Error('The URL is not an http or https address.');
    }
    const item: KeyItem = { key: changes.apiKey, origin };
    await setItemAsync(KEY_ITEM, JSON.stringify(item), { keychainAccessible: AFTER_FIRST_UNLOCK });
    draft = { ...draft, keyOrigin: origin };
  }
  if (draft.keyOrigin === undefined) {
    await deleteItemAsync(KEY_ITEM).catch(() => undefined);
  }
  write(draft);
};

/** The changes still to finish; each waits for the one before, as a key's write takes a moment. */
let changing: Promise<unknown> = Promise.resolve();

/** Changes from Settings, each checked, in the order they were made. */
export const setModelChoice = (changes: ModelChoiceChanges): Promise<void> => {
  const applied = changing.then(() => apply(changes));
  changing = applied.catch(() => undefined);
  return applied;
};

/** Settings' Test: what the server answers for the fields as typed, with the kept key on its own origin. */
export const testServer = async ({
  apiKey,
  baseUrl,
  kind,
}: {
  readonly apiKey: string;
  readonly baseUrl: string;
  readonly kind: ServedKind;
}): Promise<EndpointProbe> => {
  if (!validServerUrl(baseUrl)) {
    return { error: 'not an http or https address', models: [], reachable: false };
  }
  const url = baseUrl.replace(/\/+$/, '');
  return probeServed({ baseUrl: url, kind }, apiKey === '' ? await serverKey(url) : apiKey, fetch);
};
