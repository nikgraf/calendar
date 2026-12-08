import {
  type AssistantJobs,
  type AssistantModelState,
  generalJobs,
  type LanguageModel,
  type ModelStatus,
  type ServedProblem,
  serverFieldCopy,
  statusOf,
  tunedJobs,
} from '@calendar/ai';
import { NOT_READY_RECHECK_MS } from '@calendar/app-state';
import { useSyncExternalStore } from 'react';
import type { ModelProviderView, ModelStatusReply } from '../backend.ts';
import { onWindowFocus } from './modelFocus.ts';

/**
 * The Assistant as this window has it: the model chosen in Settings › AI
 * Model (electron/modelProvider.ts) — its own, downloaded once
 * (electron/assistantModel/), or a model server — where that model
 * stands, and the Assistant's four jobs on it (`useAssistant`): phrases
 * in the editor, find a time, Ask your calendar and capture. Its own
 * model is asked the tuned prompts; a server, the general ones.
 */

/** Something main reports, kept for this window, with the components that read it. */
const store = <T>(start: (set: (next: T) => void) => void) => {
  let value: T | undefined;
  let started = false;
  const listeners = new Set<() => void>();
  const set = (next: T) => {
    value = next;
    for (const listener of listeners) {
      listener();
    }
  };
  return {
    get: () => value,
    start: () => {
      if (!started) {
        started = true;
        start(set);
      }
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
};

/** A store's subscription for `useSyncExternalStore`, which starts it on first use. */
const subscribing =
  (target: {
    readonly start: () => void;
    readonly subscribe: (listener: () => void) => () => void;
  }) =>
  (listener: () => void) => {
    target.start();
    return target.subscribe(listener);
  };

const ownState = store<AssistantModelState>((set) => {
  window.calendarBridge.onAssistantModel(set);
});
const subscribeOwn = subscribing(ownState);

/** Where the Assistant's own model stands; undefined until main has answered. */
export const useAssistantModelState = (): AssistantModelState | undefined =>
  useSyncExternalStore(subscribeOwn, ownState.get);

/** The status the Assistant shows: the test model counts as ready; null until known. */
export const assistantStatusOf = (current: AssistantModelState | undefined): ModelStatus | null =>
  current === undefined
    ? null
    : current.kind === 'unsupported' && current.reason === 'fixture'
      ? 'ready'
      : statusOf(current);

const desktopAssistantModel: LanguageModel = {
  generateJson: async ({ prompt }) => {
    const result = await window.calendarBridge.assistantGenerate(prompt);
    return JSON.parse(result.json) as unknown;
  },
  status: async () => {
    ownState.start();
    const current = ownState.get() ?? (await window.calendarBridge.assistantState());
    return assistantStatusOf(current) ?? 'not-ready';
  },
};

const choice = store<ModelProviderView>((set) => {
  let changed = false;
  window.calendarBridge.onModelProviderChanged((view) => {
    changed = true;
    set(view);
  });
  void window.calendarBridge.modelProviderGet().then((view) => {
    // A change that arrived meanwhile is newer than this reply.
    if (!changed) {
      set(view);
    }
  });
});
const subscribeChoice = subscribing(choice);

/** The model chosen in Settings › AI Model; undefined until main has answered. */
export const useModelChoice = (): ModelProviderView | undefined =>
  useSyncExternalStore(subscribeChoice, choice.get);

const PROBLEMS: ReadonlySet<string> = new Set<ServedProblem>([
  'authRejected',
  'endpointUnreachable',
  'modelMissing',
]);

/** What a check of the chosen server found, and which server it was. */
export interface ServerReading {
  readonly endpoint: string;
  readonly kind: 'ollama' | 'openai';
  readonly model: string;
  readonly problem: ServedProblem | undefined;
  /** A model still missing is 'not-ready': checked again, as a pull ends while the app is in front. */
  readonly status: ModelStatus;
}

/** Main's status reply as a reading; none while the own model is chosen. */
export const readingOf = (reply: ModelStatusReply): ServerReading | undefined => {
  if (reply.provider === 'own' || reply.endpoint === undefined) {
    return undefined;
  }
  const problem =
    reply.status !== 'ready' && reply.detail !== undefined && PROBLEMS.has(reply.detail)
      ? (reply.detail as ServedProblem)
      : undefined;
  return {
    endpoint: reply.endpoint,
    kind: reply.provider,
    model: reply.model ?? '',
    problem,
    status:
      reply.status === 'ready' ? 'ready' : problem === 'modelMissing' ? 'not-ready' : 'unavailable',
  };
};

const askStatus = async (): Promise<ModelStatusReply> => {
  try {
    return await window.calendarBridge.modelStatus();
  } catch {
    return { provider: 'own', status: 'unavailable' };
  }
};

/**
 * The chosen server's last reading, for every part of this window: taken
 * when first read, when the window comes to the front and when the choice
 * changes (`onWindowFocus`), one check at a time — a request while one is
 * out runs once after it — and again every 30 s while the model is not on
 * the server yet.
 */
const server = store<ServerReading | undefined>((set) => {
  let out = false;
  let again = false;
  let recheck: ReturnType<typeof setTimeout> | undefined;
  const check = () => {
    if (out) {
      again = true;
      return;
    }
    out = true;
    clearTimeout(recheck);
    void askStatus().then((reply) => {
      out = false;
      const reading = readingOf(reply);
      set(reading);
      if (reading?.status === 'not-ready') {
        recheck = setTimeout(check, NOT_READY_RECHECK_MS);
      }
      if (again) {
        again = false;
        check();
      }
    });
  };
  check();
  onWindowFocus(check);
});
const subscribeServer = subscribing(server);

/** A model server the Assistant asks (main's `model:generate`); its status is a check of the server. */
const servedModel: LanguageModel = {
  generateJson: async ({ jsonSchema, prompt, think }) => {
    const result = await window.calendarBridge.modelGenerate(jsonSchema, prompt, think === true);
    return JSON.parse(result.json) as unknown;
  },
  status: async () => readingOf(await askStatus())?.status ?? 'unavailable',
};

const OWN_JOBS: AssistantJobs = tunedJobs(desktopAssistantModel);
const SERVED_JOBS: AssistantJobs = generalJobs(servedModel);

/** The Assistant: the model it asks, where that model stands, and its jobs on it. */
export type Assistant =
  | {
      readonly jobs: AssistantJobs;
      readonly kind: 'own';
      /** Where the own model stands; undefined until main has answered. */
      readonly state: AssistantModelState | undefined;
      /** Whether the jobs answer now; null until known. */
      readonly status: ModelStatus | null;
    }
  | {
      readonly jobs: AssistantJobs;
      readonly kind: 'served';
      /** Why the server cannot answer, when it said. */
      readonly problem: ServedProblem | undefined;
      readonly server: ModelProviderView;
      readonly status: ModelStatus | null;
    };

/**
 * The Assistant from the choice, the own model's state and the server's
 * last reading. A reading counts only for the server it was taken of, so
 * a server just chosen is unknown until it is checked.
 */
export const assistantOf = (
  chosen: ModelProviderView | undefined,
  own: AssistantModelState | undefined,
  reading: ServerReading | undefined,
): Assistant => {
  if (chosen === undefined || chosen.kind === 'own') {
    return {
      jobs: OWN_JOBS,
      kind: 'own',
      state: own,
      status: chosen === undefined ? null : assistantStatusOf(own),
    };
  }
  const current =
    reading !== undefined &&
    reading.kind === chosen.kind &&
    reading.endpoint === chosen.baseUrl &&
    reading.model === chosen.model
      ? reading
      : undefined;
  return {
    jobs: SERVED_JOBS,
    kind: 'served',
    problem: current?.problem,
    server: chosen,
    status: current?.status ?? null,
  };
};

/** The Assistant as this window has it now (`assistantOf`). */
export const useAssistant = (): Assistant =>
  assistantOf(
    useModelChoice(),
    useAssistantModelState(),
    useSyncExternalStore(subscribeServer, server.get),
  );

/** Fits the Assistant's field while its model cannot answer. */
export const assistantFieldCopy = (assistant: Assistant): string => {
  if (assistant.kind === 'served') {
    return serverFieldCopy(assistant.problem);
  }
  switch (assistant.state?.kind) {
    case 'downloading':
    case 'verifying':
      return 'The Assistant will be available soon';
    case 'failed':
      return 'The model’s download did not finish';
    case 'unsupported':
      return 'The Assistant is not available';
    default:
      return 'The Assistant needs its model';
  }
};
