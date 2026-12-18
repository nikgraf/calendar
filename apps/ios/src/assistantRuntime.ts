import {
  askServed,
  type AssistantJobs,
  type AssistantModelManifest,
  type AssistantModelState,
  assistantModelManifest,
  generalJobs,
  type LanguageModel,
  ModelUnavailableError,
  type ModelStatus,
  probeServed,
  servedStatusOf,
  statusOf,
  storedFileName,
  tunedJobs,
} from '@calendar/ai';
import {
  type Assistant,
  assistantOf,
  createServerWatch,
  readingOf,
  type ServerReading,
  servedOrOwn,
} from '@calendar/app-state';
import { isRecord } from '@calendar/core';
import { useSyncExternalStore } from 'react';
import { loadModelDownloadModule } from '../modules/solunivo-model-download/index.ts';
import { loadProcessMemoryModule } from '../modules/solunivo-process-memory/index.ts';
import {
  type AssistantDownload,
  type AssistantDownloadDeps,
  createAssistantDownload,
  type DownloadAnswer,
  type ModelFiles,
  type TransferPort,
} from './assistantDownload.ts';
import { assistantCapture } from './assistantCapture.ts';
import { type AssistantModel, createAssistantModel } from './assistantModel.ts';
import { fixtureModel, modelFixture } from './model.ts';
import { modelChoice, serverKey, subscribeModelChoice, useModelChoice } from './modelChoice.ts';
import { loadOpenModelRuntime } from './openModel.ts';

/**
 * The Assistant on this device: its own model's download
 * (`assistantDownload`), the server chosen instead (`modelChoice.ts`), its
 * four jobs on each (`useAssistant`), and the start at launch. Made once
 * for as long as the JavaScript lives (kept on `globalThis` through a
 * Fast Refresh, as the native transfer's listeners must not be added
 * twice).
 */

/** Under this much memory an iPhone cannot hold the model beside the app: 8 GB phones report a little less. */
const MIN_PHYSICAL_BYTES = 7e9;

const override = process.env['EXPO_PUBLIC_ASSISTANT_MODEL'];

/* eslint-disable typescript/no-require-imports -- loaded lazily inside a try, as every native package here is */
const loadFiles = (): typeof import('expo-file-system') | undefined => {
  try {
    return require('expo-file-system');
  } catch {
    return undefined;
  }
};
const loadAppState = (): typeof import('react-native').AppState | undefined => {
  try {
    return require('react-native').AppState;
  } catch {
    return undefined;
  }
};
/* eslint-enable typescript/no-require-imports */

const deviceFiles = (
  fs: typeof import('expo-file-system'),
  manifest: AssistantModelManifest,
): ModelFiles => {
  const { Directory, File, Paths } = fs;
  // Caches, not documents: 834 MB would go into every backup. The answer is kept in documents.
  const folder = new Directory(Paths.cache, 'assistant-model');
  if (!folder.exists) {
    folder.create();
  }
  const name = storedFileName(manifest);
  const model = new File(folder, name);
  const verifiedNote = new File(folder, `${name}.verified.json`);
  // Only this version's files stay (the model, its note, the transfer's
  // resume data beside it): another version's would take the room for good.
  const keep = new Set([name, `${name}.verified.json`, `${name}.resume`, `${name}.resume-url`]);
  // A file from before the version was in its name, which its note says is
  // this version's: renamed, never fetched again (834 MB).
  try {
    const legacy = new File(folder, manifest.file);
    const legacyNote = new File(folder, `${manifest.file}.verified.json`);
    const note: unknown = legacyNote.exists ? JSON.parse(legacyNote.textSync()) : undefined;
    if (legacy.exists && !model.exists && isRecord(note) && note.version === manifest.version) {
      legacy.moveSync(model);
      legacyNote.moveSync(verifiedNote);
    }
  } catch {
    // Left as it is: it goes below, and the model is fetched again.
  }
  try {
    for (const entry of folder.list()) {
      if (!keep.has(entry.name)) {
        entry.delete();
      }
    }
  } catch {
    // A file that cannot go stays; the next launch tries again.
  }
  const answerNote = new File(Paths.document, 'assistant-model.json');
  const readJson = (file: InstanceType<typeof File>): unknown => {
    try {
      return file.exists ? (JSON.parse(file.textSync()) as unknown) : undefined;
    } catch {
      return undefined;
    }
  };
  const writeJson = (file: InstanceType<typeof File>, value: unknown) => {
    if (!file.exists) {
      file.create();
    }
    file.writeSync(JSON.stringify(value));
  };
  return {
    destination: model.uri,
    exists: () => model.exists,
    readAnswer: () => {
      const note = readJson(answerNote);
      if (!isRecord(note)) {
        return undefined;
      }
      const { answer, version } = note;
      return (answer === 'declined' || answer === 'mobile' || answer === 'wifi') &&
        typeof version === 'string'
        ? { answer: answer satisfies DownloadAnswer, version }
        : undefined;
    },
    readVerified: () => {
      const note = readJson(verifiedNote);
      if (!isRecord(note)) {
        return undefined;
      }
      const { sha256, version } = note;
      return typeof sha256 === 'string' && typeof version === 'string'
        ? { sha256, version }
        : undefined;
    },
    remove: () => {
      for (const file of [model, verifiedNote]) {
        if (file.exists) {
          file.delete();
        }
      }
    },
    sha256: () => model.digest('SHA-256'),
    size: () => (model.exists ? model.size : undefined),
    writeAnswer: (answer) => writeJson(answerNote, answer),
    writeVerified: (verified) => writeJson(verifiedNote, verified),
  };
};

const transferOf = (
  native: NonNullable<ReturnType<typeof loadModelDownloadModule>>,
): TransferPort => ({
  cancel: (destination) => native.cancel(destination),
  current: () => native.current(),
  path: () => native.path(),
  start: (url, destination, network) => native.start(url, destination, network),
  subscribe: ({ onFail, onFinish, onPath, onProgress }) => {
    const subscriptions = [
      native.addListener('onFail', onFail),
      native.addListener('onFinish', onFinish),
      native.addListener('onPath', onPath),
      native.addListener('onProgress', onProgress),
    ];
    return () => {
      for (const subscription of subscriptions) {
        subscription.remove();
      }
    };
  },
  useNetwork: (network) => native.useNetwork(network),
});

const depsOf = (): AssistantDownloadDeps => {
  if (modelFixture) {
    return { reason: 'fixture', supported: false };
  }
  const native = loadModelDownloadModule();
  if (native === undefined) {
    return { reason: 'module', supported: false };
  }
  if (loadOpenModelRuntime() === undefined) {
    return { reason: 'runtime', supported: false };
  }
  const memory = loadProcessMemoryModule();
  // A simulator fetches only a file it is pointed at: the nightly live bundle has no model fixture.
  if (memory?.isSimulator() === true && !override?.trim()) {
    return { reason: 'simulator', supported: false };
  }
  const physical = memory?.read().physical ?? 0;
  if (memory?.isSimulator() !== true && physical > 0 && physical < MIN_PHYSICAL_BYTES) {
    return { reason: 'memory', supported: false };
  }
  const manifest = assistantModelManifest(override);
  const fs = loadFiles();
  if (fs === undefined) {
    return { reason: 'module', supported: false };
  }
  return {
    files: deviceFiles(fs, manifest),
    manifest,
    supported: true,
    transfer: transferOf(native),
  };
};

/**
 * What the chosen server answers now, as a reading of it (none while the
 * own model is chosen); the fixture model stands in for any server, ready.
 */
const readServer = async (): Promise<ServerReading | undefined> => {
  const chosen = modelChoice();
  if (chosen.kind === 'own') {
    return undefined;
  }
  const server = { baseUrl: chosen.baseUrl, kind: chosen.kind, model: chosen.model };
  if (modelFixture) {
    return readingOf(server, { status: 'ready' });
  }
  try {
    const probe = await probeServed(server, await serverKey(server.baseUrl), fetch);
    return readingOf(server, servedStatusOf(server, probe));
  } catch {
    return readingOf(server, { problem: 'endpointUnreachable', status: 'unavailable' });
  }
};

/**
 * The server chosen in Settings › Assistant, asked over this iPhone's
 * fetch. Its status is a check of the server, which every screen then
 * reads (`take`), and a question that failed checks it again: a server
 * that stopped answering shows as such everywhere, not only to the job
 * that asked.
 */
const servedModel: LanguageModel = {
  generateJson: async ({ jsonSchema, prompt, think }) => {
    const chosen = modelChoice();
    if (chosen.kind === 'own') {
      throw ModelUnavailableError.make({ message: 'No model server is chosen.' });
    }
    const endpoint = { baseUrl: chosen.baseUrl, kind: chosen.kind, model: chosen.model };
    try {
      return await askServed({
        endpoint,
        fetch,
        key: await serverKey(endpoint.baseUrl),
        prompt,
        schema: jsonSchema,
        think: think === true,
      });
    } catch (error) {
      runtime().server.check();
      throw error;
    }
  },
  status: async () => {
    const reading = await readServer();
    runtime().server.take(reading);
    return reading?.status ?? 'unavailable';
  },
};

interface AssistantRuntime {
  readonly download: AssistantDownload;
  /**
   * The Assistant's jobs on its own model and on the server chosen, with
   * the own model in the server's place while the server cannot answer
   * (`servedOrOwn`); the fixture model answers both (e2e). Capture's own
   * model is ready only where the Assistant is (`assistantCapture`).
   */
  readonly jobs: { readonly own: AssistantJobs; readonly served: AssistantJobs };
  readonly model: AssistantModel;
  /** The chosen server's last reading (`createServerWatch`). */
  readonly server: ReturnType<typeof createServerWatch>;
  started: boolean;
}

const makeRuntime = (): AssistantRuntime => {
  const download = createAssistantDownload(depsOf());
  const appState = loadAppState();
  const model = createAssistantModel({
    // Inactive (Control Center pulled down, a call's banner) is still in front: only the background refuses the GPU.
    foreground: () => appState?.currentState !== 'background',
    runtime: loadOpenModelRuntime(),
    state: download.getState,
  });
  // The fixture model answers the tuned and the general prompts in its own grammar (e2e).
  const own = fixtureModel ?? model;
  const capture = assistantCapture({
    download,
    model: own,
    status: () => statusNow(stateNow()),
  });
  const ownJobs: AssistantJobs = { ...tunedJobs(own), capture: tunedJobs(capture).capture };
  const server = createServerWatch({
    chosen: modelChoice,
    read: readServer,
    start: (check) => {
      // Checked again when the app comes back (the server started, the
      // model pulled meanwhile) and when Settings picks another.
      loadAppState()?.addEventListener('change', (next) => {
        if (next === 'active') {
          check();
        }
      });
      subscribeModelChoice(check);
    },
  });
  return {
    download,
    jobs: {
      own: ownJobs,
      served: servedOrOwn({
        down: server.down,
        own: ownJobs,
        served: generalJobs(fixtureModel ?? servedModel),
      }),
    },
    model,
    server,
    started: false,
  };
};

const holder = globalThis as typeof globalThis & { solunivoAssistantModel?: AssistantRuntime };
const runtime = (): AssistantRuntime => (holder.solunivoAssistantModel ??= makeRuntime());

export const assistantDownload = (): AssistantDownload => runtime().download;

/**
 * The e2e flows' Assistant without its model (flow 28 reaches the Create
 * lesson's demo this way under the fixture bundle, whose model is always
 * there): the state reads as not asked for; the fixture still answers
 * every other reader. Set by the `onboarding-fixture?assistant=absent`
 * link, under the fixture model only.
 */
const ABSENT: AssistantModelState = { kind: 'unasked' };
let absent = false;
const absentListeners = new Set<() => void>();

export const showAssistantAbsent = (): void => {
  if (!modelFixture || absent) {
    return;
  }
  absent = true;
  for (const listener of absentListeners) {
    listener();
  }
};

const subscribeState = (listener: () => void): (() => void) => {
  const off = runtime().download.subscribe(listener);
  absentListeners.add(listener);
  return () => {
    off();
    absentListeners.delete(listener);
  };
};
const stateNow = (): AssistantModelState => (absent ? ABSENT : runtime().download.getState());

/** Where the Assistant's model stands for what asks it: the fixture model is ready unless a flow says it is absent. */
const statusNow = (state: AssistantModelState): ModelStatus =>
  modelFixture && state.kind === 'unsupported' ? 'ready' : statusOf(state);

/** The download's state, for a screen that shows it. */
export const useAssistantModelState = (): AssistantModelState =>
  useSyncExternalStore(subscribeState, stateNow);

/**
 * The Assistant on this iPhone (`assistantOf`): the model chosen in
 * Settings › Assistant — its own (the fixture model, e2e, ready unless a
 * flow says it is absent) or a server — where it stands, and the four
 * jobs on it. With its own model not here, the notices offer it; a
 * server that does not answer, they name.
 */
export const useAssistant = (): Assistant => {
  const state = useAssistantModelState();
  const { jobs, server } = runtime();
  return assistantOf({
    chosen: useModelChoice(),
    jobs,
    own: { state, status: statusNow(state) },
    reading: useSyncExternalStore(server.subscribe, server.get),
  });
};

/** The model's one action, from the Assistant's notice or the lesson's banner. */
export const runAssistantModelAction = (action: 'download' | 'mobile' | 'retry'): void => {
  const { download } = runtime();
  if (action === 'download') {
    void download.agree('wifi');
  } else if (action === 'mobile') {
    void download.allowMobileData();
  } else {
    void download.retry();
  }
};

/**
 * Puts the Assistant's model in the app's memory by asking it one small
 * question, for the Speech Spike page, which reads the memory with both
 * models in. Rejects where the model is not here.
 */
export const loadAssistantModel = async (): Promise<void> => {
  if (modelFixture || statusOf(stateNow()) !== 'ready') {
    throw new Error(
      'The Assistant’s model is not on this iPhone: get it in the Create lesson first.',
    );
  }
  await runtime().model.generateJson({
    jsonSchema: {
      additionalProperties: false,
      properties: { ok: { type: 'boolean' } },
      required: ['ok'],
      type: 'object',
    },
    prompt: 'Answer with {"ok": true}.',
  });
};

/** Takes the Assistant's model out of the app's memory, as leaving the screen does; the next question loads it again. */
export const releaseAssistantModel = (): Promise<void> => runtime().model.leave();

/**
 * At launch (from CalendarScreen): picks up a transfer and a file the last
 * launch left, once the app is in front; lets the model go when the app
 * leaves the screen, and when iOS warns of memory. Nothing is asked here:
 * the Getting started card's Create lesson, Settings › Assistant and the
 * Assistant's notice offer the download.
 */
export const startAssistantModel = (): void => {
  const current = runtime();
  if (current.started) {
    return;
  }
  current.started = true;
  const appState = loadAppState();
  const begin = () => {
    void current.download.boot();
  };
  if (appState === undefined || appState.currentState === 'active') {
    begin();
  }
  let begun = appState === undefined || appState.currentState === 'active';
  appState?.addEventListener('change', (state) => {
    if (state === 'active' && !begun) {
      begun = true;
      begin();
    }
    if (state === 'background') {
      void current.model.leave();
    }
  });
  appState?.addEventListener('memoryWarning', () => {
    void current.model.relieve();
  });
};
