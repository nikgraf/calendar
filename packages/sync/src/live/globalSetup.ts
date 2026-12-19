import { failureText } from '@calendar/core/failureText';
import type { TestProject } from 'vite-plus/test/node';
import { liveGoogleConfigFromEnv, scratchName } from '../testing/liveGoogle.ts';
import {
  createCalendar,
  createTaskList,
  deleteCalendar,
  deleteTaskList,
  mintAccessToken,
  sweep,
} from '../testing/liveScratchRest.ts';

/**
 * One set of scratch resources per Node run (GOOGLE_LIVE=1), shared by
 * every live file: Google caps calendar creation per account and day
 * ("Calendar usage limits exceeded" after ~40 on a debugging day), so a
 * calendar per file did not scale. Files run one at a time and assert only
 * on their own ids and run-tagged titles, so sharing is safe; overlapping
 * runs still never share, each has its own `e2e-<ts>-<runTag>` set.
 */

export interface LiveScratchIds {
  /** [main, second] — the second is the move destination. */
  readonly calendars: readonly [string, string];
  readonly lists: readonly [string, string];
}

declare module 'vitest' {
  interface ProvidedContext {
    liveScratch: LiveScratchIds;
  }
}

const SWEEP_MAX_AGE_MS = 6 * 60 * 60 * 1000;

const prepare = async (project: TestProject): Promise<() => Promise<void>> => {
  const config = liveGoogleConfigFromEnv();
  const access = async () => ({ fetch, token: await mintAccessToken(config) });
  const first = await access();
  // Before anything is created: a token for another account stops the run here.
  await sweep(first, { email: config.email, maxAgeMs: SWEEP_MAX_AGE_MS });
  const created: { calendars: Array<string>; lists: Array<string> } = { calendars: [], lists: [] };
  const cleanUp = async () => {
    // A fresh token: the run may have outlived the first one.
    const last = await access();
    for (const id of created.calendars) {
      await deleteCalendar(last, id).catch(() => undefined);
    }
    for (const id of created.lists) {
      await deleteTaskList(last, id).catch(() => undefined);
    }
  };
  const calendar = async (suffix: string) => {
    const { id } = await createCalendar(first, scratchName(config, suffix));
    created.calendars.push(id);
    return id;
  };
  const list = async (suffix: string) => {
    const { id } = await createTaskList(first, scratchName(config, suffix));
    created.lists.push(id);
    return id;
  };
  let scratch: LiveScratchIds;
  try {
    scratch = {
      calendars: [await calendar('node'), await calendar('node-2')],
      lists: [await list('node-tasks'), await list('node-tasks-2')],
    };
  } catch (error) {
    await cleanUp();
    throw error;
  }
  project.provide('liveScratch', scratch);
  return cleanUp;
};

export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  try {
    return await prepare(project);
  } catch (error) {
    // vitest 5.0.5 dies while printing an error thrown here ("code.charCodeAt
    // is not a function"), so the reason (missing config, a token for
    // another account, an odd run tag) would never be read.
    // With the cause: a failed fetch says only "fetch failed" without it.
    const reason = error instanceof Error ? error.message : failureText(error);
    const cause =
      error instanceof Error && error.cause !== undefined ? ` (${failureText(error.cause)})` : '';
    // eslint-disable-next-line no-console -- the only place the reason is printed
    console.error(`live setup failed: ${reason}${cause}`);
    throw error;
  }
}
