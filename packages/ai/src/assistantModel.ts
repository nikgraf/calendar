import { isRecord } from '@calendar/core';
import type { ServedProblem } from './served.ts';

/**
 * The Assistant's own model, as both apps fetch and describe it: a
 * Qwen3.5 0.8B trained for the tuned path (`tuned.ts`), one GGUF file
 * (Q8_0) published on GitHub (`nikgraf/calendar-models`, its README says
 * how it was made and from what). Each device downloads it once, after
 * the person asks for it (the Create lesson, the Assistant's notice,
 * Settings › Assistant on iOS and › AI Model on the Mac), and
 * checks it by size and SHA-256 before it is loaded. A new version is a
 * new release: the version changes, and it starts unasked (todo.md: how
 * it reaches someone who had the last one).
 */
export interface AssistantModelManifest {
  readonly bytes: number;
  /** The file's name on the device. */
  readonly file: string;
  readonly sha256: string;
  readonly url: string;
  readonly version: string;
}

/**
 * Release v8 of `nikgraf/calendar-models`: the Assistant, find a time,
 * Ask your calendar and capture (the events in a text, a long one or a
 * schedule read a piece at a time), with a weekday said on that same
 * weekday written as its code (`said.ts`).
 * Its version is the one the tuned prompt names (`TUNED_PROMPT_RELEASE`):
 * the two move together.
 */
export const PUBLISHED_MODEL: AssistantModelManifest = {
  bytes: 833_590_240,
  file: 'solunivo-assistant-q8_0.gguf',
  sha256: '0c498ac513afba72ed3dd49fb472b4d85ff3195b8dc05d1710700dfb5b6493ce',
  url: 'https://github.com/nikgraf/calendar-models/releases/download/v8/solunivo-assistant-q8_0.gguf',
  version: 'v8',
};

const isManifest = (value: unknown): value is AssistantModelManifest =>
  isRecord(value) &&
  typeof value['bytes'] === 'number' &&
  typeof value['file'] === 'string' &&
  typeof value['sha256'] === 'string' &&
  typeof value['url'] === 'string' &&
  typeof value['version'] === 'string';

/**
 * The model a device fetches: an override (a JSON manifest, for a file
 * served from the Mac to a dev build, the simulator or a run from source)
 * when it is set and valid, else the published one.
 */
export const assistantModelManifest = (
  override: string | undefined,
  published: AssistantModelManifest = PUBLISHED_MODEL,
): AssistantModelManifest => {
  if (override?.trim()) {
    try {
      const parsed: unknown = JSON.parse(override);
      if (isManifest(parsed)) {
        return parsed;
      }
    } catch {
      // Not JSON: the published model stands.
    }
  }
  return published;
};

/**
 * The model's name on a device, its version in front: a release that keeps
 * the file's name ("solunivo-assistant-q8_0.gguf") never finds the last
 * one's file in its place, and a device can tell another version's files
 * from its own.
 */
export const storedFileName = (manifest: AssistantModelManifest): string =>
  `${manifest.version.replaceAll(/[^\w.-]/gu, '_')}-${manifest.file}`;

/** The size as a person reads it: "834 MB". */
export const sizeLabel = (bytes: number): string =>
  bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${String(Math.round(bytes / 1e6))} MB`;

/**
 * Why this build or device has no Assistant model: the fixture model
 * runs (e2e), the runtime is switched off (desktop e2e), a simulator
 * without a file to fetch, no llama runtime in the binary, an iPhone with
 * too little memory, or a binary without the download or file module.
 */
export type UnsupportedReason = 'fixture' | 'memory' | 'module' | 'off' | 'runtime' | 'simulator';

/**
 * Where the Assistant's model stands on a device, one state at a time.
 * Nothing is fetched before the person agrees. A file is used once its
 * size and SHA-256 match the manifest. Only the iPhone waits for a network
 * (Wi-Fi without Low Data Mode, unless mobile data was allowed).
 */
export type AssistantModelState =
  | { readonly kind: 'declined' }
  | { readonly kind: 'downloading'; readonly received: number; readonly total: number }
  | { readonly kind: 'failed'; readonly message: string }
  | { readonly kind: 'ready'; readonly path: string }
  /** `update`: an earlier version was agreed to, so the notice offers this one as new. */
  | { readonly kind: 'unasked'; readonly update?: true }
  | { readonly kind: 'unsupported'; readonly reason: UnsupportedReason }
  | { readonly kind: 'verifying' }
  | {
      /** What the transfer waits for: Wi-Fi (on mobile data or in Low Data Mode), or any connection. */
      readonly for: 'network' | 'wifi';
      readonly kind: 'waiting';
      readonly received: number;
      readonly total: number;
    };

/** The iPhone's network as the question and the notice word it. */
export interface NetworkReading {
  readonly constrained: boolean;
  readonly expensive: boolean;
  readonly satisfied: boolean;
}

/** The status the Assistant's model reports to the thread: ready only with a checked file. */
export const statusOf = (state: AssistantModelState): 'not-ready' | 'ready' | 'unsupported' =>
  state.kind === 'ready' ? 'ready' : state.kind === 'unsupported' ? 'unsupported' : 'not-ready';

export type AssistantDevice = 'iPhone' | 'Mac';

/**
 * The Assistant's promise, first in the Create lesson and in Settings:
 * it reads with models on the device only, never an AI in the cloud. Not
 * that nothing leaves the device: a place it names is looked up in Apple
 * Maps (`flowDownloads` says so), as the location field's typeahead is.
 */
export const flowPromise = (device: AssistantDevice): string =>
  `The Assistant reads what you say only with models on this ${device}, never with an AI in the cloud.`;

/** A model server as the Assistant's words name it: its host and port, or the URL as typed. */
export const serverPlace = (baseUrl: string): string => {
  try {
    return new URL(baseUrl).host;
  } catch {
    return baseUrl;
  }
};

/**
 * The promise's counterpart while a model server is chosen (Settings):
 * what goes to it, and where it is.
 */
export const serverPromise = (baseUrl: string): string =>
  `The Assistant sends what you say, find a time’s sentences, your questions and the text you share, with the draft, your calendar and list names and today’s date, to the model server at ${serverPlace(baseUrl)}. Large models read it best.`;

/** The chosen server, as the notices name it and why it cannot answer. */
interface ServerTrouble {
  readonly baseUrl: string;
  readonly model: string;
  readonly problem: ServedProblem | undefined;
}

/** Why the chosen server cannot answer, in one sentence. */
const troubleLine = ({ baseUrl, model, problem }: ServerTrouble): string => {
  const place = serverPlace(baseUrl);
  switch (problem) {
    case 'authRejected':
      return `The model server at ${place} turned the API key down.`;
    case 'modelMissing':
      return `${model === '' ? 'No model is chosen' : `${model} is not`} on the model server at ${place}.`;
    case 'endpointUnreachable':
    case undefined:
      return `The model server at ${place} does not answer.`;
  }
};

/**
 * What stands in the Assistant's place while the chosen server cannot
 * answer and its own model is not here either: why, and where to change
 * it (`settings`, the device's own words for the place). The same words
 * on both devices.
 */
export const serverNoticeCopy = (
  server: ServerTrouble,
  settings: string,
): ReadonlyArray<string> => {
  switch (server.problem) {
    case 'authRejected':
      return [troubleLine(server), `Change the key in ${settings}. The Form works meanwhile.`];
    case 'modelMissing':
      return [
        troubleLine(server),
        `Add it there, or choose another in ${settings}. The Form works meanwhile.`,
      ];
    case 'endpointUnreachable':
    case undefined:
      return [
        troubleLine(server),
        `Start it, or choose another model in ${settings}. The Form works meanwhile.`,
      ];
  }
};

/**
 * The note beside the Assistant while its own model answers in the
 * chosen server's place (`servedOrOwn` in app-state): why the server
 * cannot, and that the answers come from this device meanwhile.
 */
export const serverStandInCopy = (server: ServerTrouble, device: AssistantDevice): string =>
  `${troubleLine(server)} The Assistant’s own model answers on this ${device} meanwhile.`;

/** Fits the Assistant's field while the chosen server cannot answer. */
export const serverFieldCopy = (problem: ServedProblem | undefined): string =>
  problem === 'modelMissing'
    ? 'The model is not on the server'
    : problem === 'authRejected'
      ? 'The server turned the key down'
      : 'The model server does not answer';

const UNSUPPORTED: Readonly<Record<AssistantDevice, Readonly<Record<UnsupportedReason, string>>>> =
  {
    iPhone: {
      fixture: 'The Assistant runs on the test model in this build.',
      memory: 'The Assistant needs an iPhone with 8 GB of memory. The form still makes an event.',
      module: 'This build cannot download the phrases model; the next TestFlight build can.',
      off: 'The phrases model is switched off in this build. The form still makes an event.',
      runtime: 'This build cannot run the phrases model; the next TestFlight build can.',
      simulator: 'The simulator downloads the phrases model only from a file it is pointed at.',
    },
    Mac: {
      fixture: 'The Assistant runs on the test model in this build.',
      memory: 'The Assistant needs a Mac with 8 GB of memory. The form still makes an event.',
      module: 'This build cannot download the phrases model.',
      off: 'The phrases model is switched off in this run. The form still makes an event.',
      runtime: 'This build cannot run the phrases model. The form still makes an event.',
      simulator: 'The phrases model is not available here.',
    },
  };

const percentOf = (received: number, total: number): number =>
  total > 0 ? Math.min(100, Math.floor((received / total) * 100)) : 0;

/**
 * What the Assistant's notice (and the device's settings row) says about
 * the model while it is not on the device yet, and the one action each
 * state offers: download, use mobile data (iPhone), or try again.
 */
export const noticeCopy = (
  state: AssistantModelState,
  {
    device,
    network,
    size,
  }: {
    readonly device: AssistantDevice;
    readonly network: NetworkReading | undefined;
    readonly size: number | undefined;
  },
): {
  readonly action?: { readonly kind: 'download' | 'mobile' | 'retry'; readonly label: string };
  readonly lines: ReadonlyArray<string>;
  readonly progress?: number;
} => {
  const sized = size === undefined ? '' : ` (${sizeLabel(size)})`;
  const soon = 'The Assistant will be available soon. You can use the Form meanwhile.';
  switch (state.kind) {
    case 'unasked':
    case 'declined':
      return state.kind === 'unasked' && state.update === true
        ? {
            action: { kind: 'download', label: `Update${sized}` },
            lines: [
              `A new version of the phrases model is ready. It runs on this ${device} and is a download${size === undefined ? '' : ` of ${sizeLabel(size)}`}${device === 'iPhone' ? ', over Wi-Fi' : ''}.`,
            ],
          }
        : {
            action: { kind: 'download', label: `Download${sized}` },
            lines: [
              `The Assistant reads what you say with a model that runs on this ${device}. It needs a one-time download${size === undefined ? '' : ` of ${sizeLabel(size)}`}${device === 'iPhone' ? ', over Wi-Fi' : ''}.`,
            ],
          };
    case 'waiting':
      if (state.for === 'network') {
        return { lines: ['Waiting for a connection to download the phrases model.', soon] };
      }
      return network?.expensive === true || network?.constrained !== true
        ? {
            action: { kind: 'mobile', label: `Use Mobile Data${sized}` },
            lines: [`The phrases model downloads when this ${device} is on Wi-Fi.`, soon],
          }
        : {
            action: { kind: 'mobile', label: `Download Now${sized}` },
            lines: ['The phrases model waits while Low Data Mode is on.', soon],
          };
    case 'downloading': {
      const percent = percentOf(state.received, state.total);
      return {
        lines: [`Downloading the phrases model: ${String(percent)} %`, soon],
        progress: percent,
      };
    }
    case 'verifying':
      return { lines: ['Checking the downloaded model…', soon], progress: 100 };
    case 'failed':
      return {
        action: { kind: 'retry', label: 'Try Again' },
        lines: [`The download did not finish: ${state.message}`],
      };
    case 'unsupported':
      return { lines: [UNSUPPORTED[device][state.reason]] };
    case 'ready':
      return { lines: [] };
  }
};

/** A message as a sentence: its own full stop, or one added. */
const sentence = (message: string): string => {
  const trimmed = message.trim();
  return /[.!?…]$/u.test(trimmed) ? trimmed : `${trimmed}.`;
};

/**
 * What the Create lesson says about the model, in its banner, while the
 * model is not on the device yet: what the Assistant is and what the
 * download is, the demo standing in meanwhile, and the notice's one
 * action and progress (`noticeCopy`). Ready, it says the Assistant now
 * takes any words.
 */
export const lessonModelCopy = (
  state: AssistantModelState,
  options: {
    readonly device: AssistantDevice;
    readonly network: NetworkReading | undefined;
    readonly size: number | undefined;
  },
): {
  readonly action?: { readonly kind: 'download' | 'mobile' | 'retry'; readonly label: string };
  readonly progress?: number;
  readonly text: string;
} => {
  const { device, size } = options;
  const { action, progress } = noticeCopy(state, options);
  const meanwhile = 'Meanwhile the demo shows how it works.';
  const text = ((): string => {
    switch (state.kind) {
      case 'unasked':
      case 'declined':
        return `${flowPromise(device)} The model is a one-time download${size === undefined ? '' : ` of ${sizeLabel(size)}`}${device === 'iPhone' ? ', over Wi-Fi' : ''}. Until then, try the demo below.`;
      case 'downloading':
        return `Downloading the phrases model · ${String(progress ?? 0)} %. It goes on if you leave. ${meanwhile}`;
      case 'verifying':
        return `Checking the downloaded model… ${meanwhile}`;
      case 'waiting':
        if (state.for === 'network') {
          return `The phrases model downloads once this ${device} is online. ${meanwhile}`;
        }
        // As the notice tells them apart: on Wi-Fi in Low Data Mode, or on mobile data.
        return options.network?.expensive === true || options.network?.constrained !== true
          ? `The phrases model downloads when this ${device} is on Wi-Fi. ${meanwhile}`
          : `The phrases model waits while Low Data Mode is on. ${meanwhile}`;
      case 'failed':
        return `The download of the phrases model did not finish: ${sentence(state.message)} ${meanwhile}`;
      case 'unsupported':
        return state.reason === 'memory'
          ? `This ${device} can’t run the phrases model: it needs 8 GB of memory. The demo shows what it does; the Form makes your events.`
          : `${UNSUPPORTED[device][state.reason]} The demo shows what the Assistant does.`;
      case 'ready':
        return `The Assistant is ready, on this ${device}. Say it your way now: “make it Thursday”, “an hour later”.`;
    }
  })();
  return {
    ...(action === undefined ? {} : { action }),
    ...(progress === undefined ? {} : { progress }),
    text,
  };
};

/**
 * The Create lesson's row on the Getting started card while the model is
 * not ready: where the download stands, and the demo to try meanwhile.
 * Undefined once it is ready (the row says what it always said).
 */
export const createRowNote = (
  state: AssistantModelState,
  { device }: { readonly device: AssistantDevice },
):
  | {
      /** The download was asked for (running, waiting or failed): the row says so even once ticked. */
      readonly asked: boolean;
      readonly progress?: number;
      readonly subtitle: string;
    }
  | undefined => {
  switch (state.kind) {
    case 'unasked':
    case 'declined':
      return { asked: false, subtitle: 'Try the demo · the Assistant downloads once' };
    case 'downloading': {
      const percent = percentOf(state.received, state.total);
      return {
        asked: true,
        progress: percent,
        subtitle: `Downloading the Assistant · ${String(percent)} %`,
      };
    }
    case 'verifying':
      return { asked: true, progress: 100, subtitle: 'Checking the phrases model' };
    case 'waiting':
      return {
        asked: true,
        subtitle:
          state.for === 'network'
            ? 'The Assistant downloads once online · try the demo'
            : 'The Assistant downloads on Wi-Fi · try the demo',
      };
    case 'failed':
      return { asked: true, subtitle: 'The download did not finish · try the demo' };
    case 'unsupported':
      return { asked: false, subtitle: `See it in a demo · this ${device} uses the Form` };
    case 'ready':
      return undefined;
  }
};
