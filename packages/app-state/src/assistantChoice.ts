import type {
  AssistantJobs,
  AssistantModelState,
  ModelStatus,
  ServedKind,
  ServedProblem,
  ServedStatus,
} from '@calendar/ai';

/**
 * The Assistant on either device: the model it asks — its own, downloaded
 * once, or a model server chosen in Settings — where that model stands,
 * and its four jobs on it (`AssistantJobs`). Each app keeps the choice
 * (the Mac in its main process, the iPhone in its documents) and builds
 * its two job sets once; this is what they share: the reading of the
 * server (`createServerWatch`) and which of the two answers
 * (`assistantOf`).
 */

/** How often a server without the chosen model is checked again: a pull ends while the app is in front. */
export const NOT_READY_RECHECK_MS = 30_000;

/** The model the Assistant asks, as Settings keeps it: its own (`own`), or a server. */
export interface ModelChoice {
  /** The server's base URL; empty for the own model. */
  readonly baseUrl: string;
  readonly kind: 'own' | ServedKind;
  /** The model as the server names it; empty for the own model. */
  readonly model: string;
}

/** What a check of the chosen server found, and which server it was. */
export interface ServerReading {
  readonly endpoint: string;
  readonly kind: ServedKind;
  readonly model: string;
  readonly problem: ServedProblem | undefined;
  /** A model not on the server yet is 'not-ready': checked again, as a pull ends while the app is in front. */
  readonly status: ModelStatus;
}

/** A check's answer as a reading of the server it was for. */
export const readingOf = (
  server: { readonly baseUrl: string; readonly kind: ServedKind; readonly model: string },
  served: ServedStatus,
): ServerReading => ({
  endpoint: server.baseUrl,
  kind: server.kind,
  model: server.model,
  problem: served.status === 'ready' ? undefined : served.problem,
  status:
    served.status === 'ready'
      ? 'ready'
      : served.problem === 'modelMissing'
        ? 'not-ready'
        : 'unavailable',
});

/** The Assistant: the model it asks, where that model stands, and its jobs on it. */
/** Whether a reading is of the server chosen: its kind, endpoint and model. */
const readingFor = (reading: ServerReading, chosen: ModelChoice): boolean =>
  reading.kind === chosen.kind &&
  reading.endpoint === chosen.baseUrl &&
  reading.model === chosen.model;

export type Assistant =
  | {
      readonly jobs: AssistantJobs;
      readonly kind: 'own';
      /** Where the own model stands; undefined until it is known. */
      readonly state: AssistantModelState | undefined;
      /** Whether the jobs answer now; null until known. */
      readonly status: ModelStatus | null;
    }
  | {
      readonly jobs: AssistantJobs;
      readonly kind: 'served';
      /** Why the server cannot answer, when it said. */
      readonly problem: ServedProblem | undefined;
      readonly server: ModelChoice;
      readonly status: ModelStatus | null;
    };

/**
 * The Assistant from the choice (undefined until known), its own model
 * (its state, and the status the device gives it: the test model counts
 * as ready) and the server's last reading. A reading counts only for the
 * server it was taken of, so a server just chosen is unknown until it is
 * checked.
 */
export const assistantOf = ({
  chosen,
  jobs,
  own,
  reading,
}: {
  readonly chosen: ModelChoice | undefined;
  readonly jobs: { readonly own: AssistantJobs; readonly served: AssistantJobs };
  readonly own: {
    readonly state: AssistantModelState | undefined;
    readonly status: ModelStatus | null;
  };
  readonly reading: ServerReading | undefined;
}): Assistant => {
  if (chosen === undefined || chosen.kind === 'own') {
    return {
      jobs: jobs.own,
      kind: 'own',
      state: own.state,
      status: chosen === undefined ? null : own.status,
    };
  }
  const current = reading !== undefined && readingFor(reading, chosen) ? reading : undefined;
  return {
    jobs: jobs.served,
    kind: 'served',
    problem: current?.problem,
    server: chosen,
    status: current?.status ?? null,
  };
};

/**
 * The chosen server's last reading, for the whole app: taken when first
 * read, whenever `check` is called (the app comes to the front, the
 * choice changes, a job's question failed), one check at a time — a
 * request while one is out runs once after it — and again every 30 s
 * while the model is not on the server yet. `take` is a reading a job
 * made itself (its status check before it asks): every screen sees a
 * server that stopped answering at once. `read` answers undefined while
 * the own model is chosen; it never rejects. A reading of a server no
 * longer chosen (`chosen`, undefined while not known yet) is dropped: a
 * job's check of the server before can end after the check the change
 * started, which brings the new one.
 */
export const createServerWatch = ({
  chosen,
  read,
  start,
}: {
  readonly chosen: () => ModelChoice | undefined;
  readonly read: () => Promise<ServerReading | undefined>;
  /** Called once, on the first subscription, with `check`: wire it to the foreground and the choice. */
  readonly start: (check: () => void) => void;
}) => {
  let reading: ServerReading | undefined;
  let started = false;
  let out = false;
  let again = false;
  let recheck: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();

  const take = (next: ServerReading | undefined) => {
    const now = chosen();
    const stale =
      now !== undefined &&
      (next === undefined ? now.kind !== 'own' : now.kind === 'own' || !readingFor(next, now));
    if (stale) {
      return;
    }
    reading = next;
    for (const listener of listeners) {
      listener();
    }
    clearTimeout(recheck);
    if (next?.status === 'not-ready') {
      recheck = setTimeout(check, NOT_READY_RECHECK_MS);
    }
  };

  const check = () => {
    if (out) {
      again = true;
      return;
    }
    out = true;
    clearTimeout(recheck);
    void read().then((next) => {
      out = false;
      take(next);
      if (again) {
        again = false;
        check();
      }
    });
  };

  return {
    check,
    get: (): ServerReading | undefined => reading,
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      if (!started) {
        started = true;
        check();
        start(check);
      }
      return () => listeners.delete(listener);
    },
    take,
  };
};

/**
 * The Create lesson's demo, on the real editor: it stands in while the
 * Assistant's own model is not here. With a server chosen there is
 * nothing to download: the lesson is the Assistant on it, or its notice.
 */
export const demoesLesson = (lesson: string | undefined, assistant: Assistant): boolean =>
  lesson === 'create' &&
  assistant.kind === 'own' &&
  assistant.status !== null &&
  assistant.status !== 'ready';

/** Where the Assistant's own model stands, for the lesson's banner; none while a server is chosen. */
export const ownStateOf = (assistant: Assistant): AssistantModelState | undefined =>
  assistant.kind === 'own' ? assistant.state : undefined;
