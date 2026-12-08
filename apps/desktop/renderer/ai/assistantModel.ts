import {
  type AssistantJobs,
  type AssistantModelState,
  type FinderReader,
  generalJobs,
  type LanguageModel,
  type ModelStatus,
  statusOf,
  tunedJobs,
} from '@calendar/ai';
import { useSyncExternalStore } from 'react';
import { desktopLanguageModel } from './desktopModel.ts';

/**
 * The Assistant's own model as this window sees it (electron/assistantModel/):
 * where it stands, followed over `onAssistantModel`, and the
 * `LanguageModel` the Assistant's jobs ask (`assistantJobs`: its reader,
 * Ask your calendar in `useAskMode`, capture in `CalendarApp`). Find a
 * time asks it too once it is here (`useFinder`); until then Apple's
 * model or a served one (`desktopLanguageModel`), with the general prompt.
 */

let state: AssistantModelState | undefined;
const listeners = new Set<() => void>();
let following = false;

const follow = () => {
  if (following) {
    return;
  }
  following = true;
  window.calendarBridge.onAssistantModel((next) => {
    state = next;
    for (const listener of listeners) {
      listener();
    }
  });
};

const subscribe = (listener: () => void) => {
  follow();
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Where the Assistant's model stands; undefined until main has answered. */
export const useAssistantModelState = (): AssistantModelState | undefined =>
  useSyncExternalStore(subscribe, () => state);

/** The status the Assistant shows: the test model counts as ready; null until known. */
export const assistantStatusOf = (current: AssistantModelState | undefined): ModelStatus | null =>
  current === undefined
    ? null
    : current.kind === 'unsupported' && current.reason === 'fixture'
      ? 'ready'
      : statusOf(current);

/** Fits the Assistant's field while its model is not on this Mac. */
export const assistantFieldCopy = (current: AssistantModelState | undefined): string => {
  switch (current?.kind) {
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

export const desktopAssistantModel: LanguageModel = {
  generateJson: async ({ prompt }) => {
    const result = await window.calendarBridge.assistantGenerate(prompt);
    return JSON.parse(result.json) as unknown;
  },
  status: async () => {
    follow();
    const current = state ?? (await window.calendarBridge.assistantState());
    return assistantStatusOf(current) ?? 'not-ready';
  },
};

/** Find a time on a model: how a sentence is read, and the model whose status says whether it can be now. */
export interface FinderChoice {
  readonly finder: FinderReader;
  readonly model: LanguageModel;
}

/** The Assistant's four jobs on its own model (the test model too). */
export const assistantJobs: AssistantJobs = tunedJobs(desktopAssistantModel);

const ON_ASSISTANT: FinderChoice = {
  finder: assistantJobs.finder,
  model: desktopAssistantModel,
};
const ON_ANOTHER: FinderChoice = {
  finder: generalJobs(desktopLanguageModel).finder,
  model: desktopLanguageModel,
};

/**
 * How find a time reads a sentence on this Mac: with the Assistant's
 * model once it is here (the test model too), so the words stay on the
 * Mac; until then with Apple's or the served model, asked the general
 * prompt.
 */
export const useFinder = (): FinderChoice =>
  assistantStatusOf(useAssistantModelState()) === 'ready' ? ON_ASSISTANT : ON_ANOTHER;
