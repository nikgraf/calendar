import {
  type AssistantModelState,
  generalJobs,
  type LanguageModel,
  type ModelStatus,
  type ServedProblem,
  serverFieldCopy,
  statusOf,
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
import { isOneOf } from '@calendar/core';
import { useSyncExternalStore } from 'react';
import type { ModelProviderView, ProviderStatusReply } from '../backend.ts';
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

const PROBLEMS: ReadonlyArray<ServedProblem> = [
  'authRejected',
  'endpointUnreachable',
  'modelMissing',
];

/** Main's status reply as a reading of the server it was for; none while the own model is chosen. */
export const replyReading = (reply: ProviderStatusReply): ServerReading | undefined => {
  if (reply.provider === 'own' || reply.endpoint === undefined) {
    return undefined;
  }
  const server = { baseUrl: reply.endpoint, kind: reply.provider, model: reply.model ?? '' };
  if (reply.status === 'ready') {
    return readingOf(server, { status: 'ready' });
  }
  return readingOf(server, {
    problem: isOneOf(PROBLEMS, reply.detail) ? reply.detail : 'endpointUnreachable',
    status: 'unavailable',
  });
};

const askStatus = async (): Promise<ProviderStatusReply> => {
  try {
    return await window.calendarBridge.modelStatus();
  } catch {
    return { provider: 'own', status: 'unavailable' };
  }
};

/**
 * The chosen server's last reading, for every part of this window
 * (`createServerWatch`): checked again when the window comes to the front
 * and when the choice changes (`onWindowFocus`).
 */
const server = createServerWatch({
  chosen: () => choice.get(),
  read: async () => replyReading(await askStatus()),
  start: (check) => {
    onWindowFocus(check);
  },
});

/**
 * A model server the Assistant asks (main's `model:generate`); its status
 * is a check of the server, which every screen then reads (`take`), and a
 * question that failed checks it again: a server that stopped answering
 * shows as such everywhere, not only to the job that asked.
 */
const servedModel: LanguageModel = {
  generateJson: async ({ jsonSchema, prompt, think }) => {
    try {
      const result = await window.calendarBridge.modelGenerate(jsonSchema, prompt, think === true);
      return JSON.parse(result.json) as unknown;
    } catch (error) {
      server.check();
      throw error;
    }
  },
  status: async () => {
    const reading = replyReading(await askStatus());
    server.take(reading);
    return reading?.status ?? 'unavailable';
  },
};

const OWN_JOBS = tunedJobs(desktopAssistantModel);
/** The server's jobs, with the own model in its place while the server cannot answer. */
const JOBS = {
  own: OWN_JOBS,
  served: servedOrOwn({ down: server.down, own: OWN_JOBS, served: generalJobs(servedModel) }),
};

/** The Assistant as this window has it now (`assistantOf`). */
export const useAssistant = (): Assistant => {
  const state = useAssistantModelState();
  return assistantOf({
    chosen: useModelChoice(),
    jobs: JOBS,
    own: { state, status: assistantStatusOf(state) },
    reading: useSyncExternalStore(server.subscribe, server.get),
  });
};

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
    case undefined:
    case 'declined':
    case 'ready':
    case 'unasked':
    case 'waiting':
      return 'The Assistant needs its model';
  }
};
