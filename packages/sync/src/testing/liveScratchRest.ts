/**
 * The live Google suites' admin side, as plain `fetch`: throwaway
 * calendars and task lists, the "other device" edits a test makes behind the
 * app's back, and the sweep that removes what a crashed run left behind.
 *
 * Only import modules Node 24 can run by stripping types. The iOS sidecar
 * (`scripts/google-live-scratch.ts`) shares it with the Effect wrapper
 * `OtherDevice` (`otherDevice.ts`), which sends the same calls over the
 * app's own HttpClient so they reach the fake Google under `pnpm test`.
 */

import { requireLiveScopes } from '@calendar/google/oauth/liveScopes';

const CALENDAR_BASE = 'https://www.googleapis.com/calendar/v3';
const TASKS_BASE = 'https://tasks.googleapis.com/tasks/v1';
const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const USERINFO_ENDPOINT = 'https://openidconnect.googleapis.com/v1/userinfo';

/**
 * A run's tag: `gh-<run>-<attempt>` on CI, `local-<pid>` on a developer's
 * Mac. The sweep deletes by name, so a name is a run's only in this exact
 * shape: a calendar someone called `e2e-2024-notes` or a task called
 * `live-stream prep` is not.
 */
const RUN_TAG = String.raw`(?:gh-\d+-\d+|local-\d+)`;
const RUN_TAG_ONLY = new RegExp(`^${RUN_TAG}$`);
/** Every scratch resource is named `e2e-<unixSeconds>-<runTag>[-suffix]`. */
const SCRATCH_PREFIX = 'e2e-';
const SCRATCH_NAME = new RegExp(String.raw`^e2e-(\d{10})-(${RUN_TAG})(?:-[a-z0-9]+)*$`);
/** Every title a run writes starts `live-<runTag>-`. */
const LIVE_TITLE = new RegExp(`^live-${RUN_TAG}-`);

/** How a call reaches Google: `fetch` sends it, as itself or over the app's own HttpClient. */
export type RestFetch = (url: string, init: RequestInit) => Promise<Response>;

/**
 * What every call below sends with: the transport and the access token.
 * Global `fetch` is the real Google; `OtherDevice` passes the app's own
 * HttpClient, so under `pnpm test` the same calls reach the fake.
 */
export interface RestAccess {
  readonly fetch: RestFetch;
  readonly token: string;
}

export interface LiveOAuth {
  readonly clientId: string;
  readonly clientSecret?: string | undefined;
  readonly refreshToken: string;
}

// @effect-diagnostics-next-line extendsNativeError:off -- this module is plain fetch, Effect-free on purpose: Node runs it as-is for the iOS sidecar (scripts/google-live-scratch.ts) and the desktop e2e, which throw and catch this by instanceof.
export class LiveScratchError extends Error {
  readonly body: string;
  readonly status: number;
  constructor(status: number, body: string, url: string) {
    super(`Google answered ${status} for ${url}: ${body.slice(0, 400)}`);
    this.name = 'LiveScratchError';
    this.body = body;
    this.status = status;
  }
}

/** The event fields the suites read back; the wire carries more. */
export interface LiveEvent {
  readonly attendees?: ReadonlyArray<{
    readonly email?: string;
    readonly organizer?: boolean;
    readonly responseStatus?: string;
    readonly self?: boolean;
  }>;
  readonly description?: string;
  readonly end?: { readonly date?: string; readonly dateTime?: string; readonly timeZone?: string };
  readonly etag?: string;
  readonly extendedProperties?: { readonly private?: Record<string, string> };
  readonly iCalUID?: string;
  readonly id: string;
  readonly location?: string;
  readonly organizer?: { readonly email?: string; readonly self?: boolean };
  readonly originalStartTime?: { readonly date?: string; readonly dateTime?: string };
  readonly recurrence?: ReadonlyArray<string>;
  readonly recurringEventId?: string;
  readonly reminders?: {
    readonly overrides?: ReadonlyArray<{ readonly method: string; readonly minutes: number }>;
    readonly useDefault: boolean;
  };
  readonly start?: {
    readonly date?: string;
    readonly dateTime?: string;
    readonly timeZone?: string;
  };
  readonly status?: string;
  readonly summary?: string;
  readonly transparency?: string;
  readonly updated?: string;
  readonly visibility?: string;
}

export interface LiveTask {
  readonly completed?: string;
  readonly deleted?: boolean;
  readonly due?: string;
  readonly hidden?: boolean;
  readonly id: string;
  readonly notes?: string;
  readonly parent?: string;
  readonly position?: string;
  readonly status?: string;
  readonly title?: string;
  readonly updated?: string;
}

export interface LiveCalendarListEntry {
  readonly accessRole?: string;
  readonly backgroundColor?: string;
  readonly deleted?: boolean;
  readonly id: string;
  readonly primary?: boolean;
  readonly summary?: string;
}

export interface LiveTaskList {
  readonly id: string;
  readonly title?: string;
}

/**
 * `tag` if it has a run tag's shape. A run under any other tag is refused
 * before it creates anything: the sweep would never know its leftovers,
 * and each leaked calendar counts against Google's daily creation cap.
 */
export const checkedRunTag = (tag: string): string => {
  if (!RUN_TAG_ONLY.test(tag)) {
    throw new Error(
      `GOOGLE_LIVE_RUN_TAG must be gh-<run>-<attempt> or local-<pid>, not "${tag}": ` +
        'the sweep knows a run by that shape',
    );
  }
  return tag;
};

export const scratchName = (runTag: string, suffix?: string): string => {
  const tag = checkedRunTag(runTag);
  const name = `${SCRATCH_PREFIX}${Math.floor(Date.now() / 1000)}-${tag}${suffix ? `-${suffix}` : ''}`;
  if (!SCRATCH_NAME.test(name)) {
    throw new Error(
      `the scratch suffix "${suffix}" must be lowercase letters and digits, in parts joined ` +
        'by dashes: the sweep knows a scratch name by that shape',
    );
  }
  return name;
};

/** A scratch name's parts, `null` for anything `scratchName` did not make. */
export const parseScratchName = (
  name: string | undefined,
): { readonly createdAt: number; readonly runTag: string } | null => {
  const [, seconds, runTag] = SCRATCH_NAME.exec(name ?? '') ?? [];
  return seconds === undefined || runTag === undefined
    ? null
    : { createdAt: Number(seconds) * 1000, runTag };
};

/** Whether a run wrote this title (`live-<runTag>-…`). */
export const isLiveTitle = (title: string | undefined): boolean => LIVE_TITLE.test(title ?? '');

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Refresh-token grant → a one-hour access token (the app's TokenManager does the same). */
export const mintAccessToken = async (oauth: LiveOAuth): Promise<string> => {
  const form = new URLSearchParams({
    client_id: oauth.clientId,
    grant_type: 'refresh_token',
    refresh_token: oauth.refreshToken,
    ...(oauth.clientSecret ? { client_secret: oauth.clientSecret } : {}),
  });
  const response = await fetch(TOKEN_ENDPOINT, {
    body: form.toString(),
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    method: 'POST',
  });
  const text = await response.text();
  if (!response.ok) {
    throw new LiveScratchError(response.status, text, TOKEN_ENDPOINT);
  }
  const parsed: unknown = JSON.parse(text);
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !('access_token' in parsed) ||
    typeof parsed.access_token !== 'string' ||
    !parsed.access_token
  ) {
    throw new LiveScratchError(response.status, 'Missing access token', TOKEN_ENDPOINT);
  }
  requireLiveScopes('scope' in parsed ? parsed.scope : undefined);
  return parsed.access_token;
};

const isRateLimited = (error: unknown): boolean =>
  error instanceof LiveScratchError &&
  (error.status === 429 ||
    (error.status === 403 && /ateLimitExceeded|quotaExceeded|usageLimits/.test(error.body)));

const request = async <A>(
  access: RestAccess,
  method: 'DELETE' | 'GET' | 'PATCH' | 'POST' | 'PUT',
  url: string,
  body?: unknown,
): Promise<A> => {
  const response = await access.fetch(url, {
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    headers: {
      authorization: `Bearer ${access.token}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    method,
  });
  const text = await response.text();
  if (!response.ok) {
    throw new LiveScratchError(response.status, text, url);
  }
  // eslint-disable-next-line typescript/no-unsafe-type-assertion -- a test-only client of Google's REST JSON, free of Effect and workspace imports by design (so no Schema): each caller names the shape Google documents for its endpoint.
  return (text ? JSON.parse(text) : undefined) as A;
};

/** Throttled, a 5xx, or no answer at all: nothing Google decided. */
const isTransient = (error: unknown): boolean =>
  isRateLimited(error) || !(error instanceof LiveScratchError) || error.status >= 500;

/** Google throttles secondary-calendar creation: back off a few times before giving up. */
const withRateLimitRetry = async <A>(
  run: () => Promise<A>,
  retryable: (error: unknown) => boolean = isRateLimited,
): Promise<A> => {
  for (let attempt = 0; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (attempt >= 5 || !retryable(error)) {
        throw error;
      }
      await sleep(1000 * 2 ** attempt);
    }
  }
};

const calendarUrl = (calendarId: string, suffix = ''): string =>
  `${CALENDAR_BASE}/calendars/${encodeURIComponent(calendarId)}${suffix}`;
const eventUrl = (calendarId: string, eventId: string, query = ''): string =>
  calendarUrl(calendarId, `/events/${encodeURIComponent(eventId)}${query}`);
const listUrl = (listId: string, suffix = ''): string =>
  `${TASKS_BASE}/lists/${encodeURIComponent(listId)}${suffix}`;

// ---- calendars and task lists ----

export const createCalendar = (
  access: RestAccess,
  summary: string,
): Promise<{ readonly id: string }> =>
  withRateLimitRetry(() =>
    request<{ id: string }>(access, 'POST', `${CALENDAR_BASE}/calendars`, { summary }),
  );

/** calendars.delete — removes a secondary calendar outright (not just the subscription). */
export const deleteCalendar = (access: RestAccess, calendarId: string): Promise<void> =>
  withRateLimitRetry(() => request<void>(access, 'DELETE', calendarUrl(calendarId)));

export const listCalendarList = async (
  access: RestAccess,
): Promise<ReadonlyArray<LiveCalendarListEntry>> => {
  const items: Array<LiveCalendarListEntry> = [];
  let pageToken: string | undefined;
  do {
    const url = new URL(`${CALENDAR_BASE}/users/me/calendarList`);
    url.searchParams.set('maxResults', '250');
    if (pageToken) {
      url.searchParams.set('pageToken', pageToken);
    }
    const page = await request<{
      items?: ReadonlyArray<LiveCalendarListEntry>;
      nextPageToken?: string;
    }>(access, 'GET', url.toString());
    items.push(...(page.items ?? []));
    pageToken = page.nextPageToken;
  } while (pageToken);
  return items;
};

export const getCalendarListEntry = (
  access: RestAccess,
  calendarId: string,
): Promise<LiveCalendarListEntry> =>
  request(
    access,
    'GET',
    `${CALENDAR_BASE}/users/me/calendarList/${encodeURIComponent(calendarId)}`,
  );

/** calendarList.insert: puts a calendar that is already there, a public one say, in the account's list. */
export const subscribeCalendar = (access: RestAccess, calendarId: string): Promise<void> =>
  withRateLimitRetry(() =>
    request<void>(access, 'POST', `${CALENDAR_BASE}/users/me/calendarList`, { id: calendarId }),
  );

/** calendarList.delete: takes it out of the list again; the calendar itself stays. */
export const unsubscribeCalendar = (access: RestAccess, calendarId: string): Promise<void> =>
  withRateLimitRetry(() =>
    request<void>(
      access,
      'DELETE',
      `${CALENDAR_BASE}/users/me/calendarList/${encodeURIComponent(calendarId)}`,
    ),
  );

export const createTaskList = (
  access: RestAccess,
  title: string,
): Promise<{ readonly id: string }> =>
  withRateLimitRetry(() =>
    request<{ id: string }>(access, 'POST', `${TASKS_BASE}/users/@me/lists`, { title }),
  );

export const deleteTaskList = (access: RestAccess, listId: string): Promise<void> =>
  withRateLimitRetry(() =>
    request<void>(access, 'DELETE', `${TASKS_BASE}/users/@me/lists/${encodeURIComponent(listId)}`),
  );

export const listTaskLists = async (access: RestAccess): Promise<ReadonlyArray<LiveTaskList>> => {
  const items: Array<LiveTaskList> = [];
  let pageToken: string | undefined;
  do {
    const url = new URL(`${TASKS_BASE}/users/@me/lists`);
    url.searchParams.set('maxResults', '100');
    if (pageToken) {
      url.searchParams.set('pageToken', pageToken);
    }
    const page = await request<{ items?: ReadonlyArray<LiveTaskList>; nextPageToken?: string }>(
      access,
      'GET',
      url.toString(),
    );
    items.push(...(page.items ?? []));
    pageToken = page.nextPageToken;
  } while (pageToken);
  return items;
};

/**
 * The address the token signs in as (OpenID userinfo: the suites' tokens
 * carry the `email` scope, and `google-live-token.mjs` took
 * `GOOGLE_LIVE_EMAIL` from the same claim). Every job starts with this
 * one read, so a 5xx or a dropped connection is tried again: a blip here
 * would otherwise fail a whole nightly job before it began.
 */
export const tokenEmail = async (access: RestAccess): Promise<string | undefined> => {
  const info = await withRateLimitRetry(
    () => request<{ readonly email?: string } | undefined>(access, 'GET', USERINFO_ENDPOINT),
    isTransient,
  );
  return info?.email;
};

const sameAddress = (a: string, b: string): boolean =>
  a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Deletes every scratch calendar and task list older than `maxAgeMs` —
 * what a crashed or cancelled run left behind. Younger ones may belong to
 * a run still in flight (a local run overlapping CI), so they stay.
 * A delete that fails is left for the next sweep and never fails the
 * suite; the account check and the listings do.
 *
 * It deletes by name, which is only safe in the account the names were
 * made in: a token that does not sign in as `email` (the address the run
 * names as the live test account) is refused before anything is listed.
 * Every job sweeps before it creates or writes, so a token and an address
 * that disagree stop the run there. A pair minted together in the wrong
 * account agrees: the check cannot tell.
 */
export const sweep = async (
  access: RestAccess,
  options: { readonly email: string; readonly maxAgeMs: number; readonly now?: number },
): Promise<{ readonly calendars: number; readonly lists: number }> => {
  const signedInAs = await tokenEmail(access);
  if (signedInAs === undefined || !sameAddress(signedInAs, options.email)) {
    // Neither address is named: this lands in CI logs.
    throw new Error(
      (signedInAs === undefined
        ? 'Google names no address for the live refresh token'
        : 'the live refresh token does not sign in as GOOGLE_LIVE_EMAIL') +
        ': nothing was deleted. Mint both again, signed in as the live test account ' +
        '(`node scripts/google-live-token.mjs --write`).',
    );
  }
  const cutoff = (options.now ?? Date.now()) - options.maxAgeMs;
  const stale = (name: string | undefined): boolean => {
    const parsed = parseScratchName(name);
    return parsed !== null && parsed.createdAt < cutoff;
  };
  let calendars = 0;
  for (const entry of await listCalendarList(access)) {
    if (!entry.primary && stale(entry.summary)) {
      try {
        await deleteCalendar(access, entry.id);
        calendars++;
      } catch {
        // Leave it for the next sweep.
      }
    }
  }
  let lists = 0;
  for (const list of await listTaskLists(access)) {
    if (stale(list.title)) {
      try {
        await deleteTaskList(access, list.id);
        lists++;
      } catch {
        // Leave it for the next sweep.
      }
      continue;
    }
    // A run's task that landed outside its scratch list (a UI flow whose
    // list pick missed) would otherwise stay forever: tasks titled
    // `live-<runTag>-…` in the account's own lists go once they are stale too.
    try {
      for (const task of await listTasks(access, list.id)) {
        const updated = Date.parse(task.updated ?? '');
        if (!task.deleted && isLiveTitle(task.title) && updated < cutoff) {
          await deleteTask(access, list.id, task.id).catch(() => undefined);
        }
      }
    } catch {
      // Leave them for the next sweep.
    }
  }
  return { calendars, lists };
};

// ---- "the other device": raw event and task writes, never If-Match, never mail ----

export const getEvent = (
  access: RestAccess,
  calendarId: string,
  eventId: string,
): Promise<LiveEvent> => request(access, 'GET', eventUrl(calendarId, eventId));

/** events.insert; forwards `id` when given (a client-generated id can be re-posted for a 409). */
export const insertEvent = (
  access: RestAccess,
  calendarId: string,
  event: Record<string, unknown>,
): Promise<LiveEvent> =>
  request(access, 'POST', calendarUrl(calendarId, '/events?sendUpdates=none'), event);

export const patchEvent = (
  access: RestAccess,
  calendarId: string,
  eventId: string,
  changes: Record<string, unknown>,
): Promise<LiveEvent> =>
  request(access, 'PATCH', eventUrl(calendarId, eventId, '?sendUpdates=none'), changes);

/** events.update — a full replace: a field the body leaves out is cleared, unlike PATCH. */
export const putEvent = (
  access: RestAccess,
  calendarId: string,
  eventId: string,
  event: Record<string, unknown>,
): Promise<LiveEvent> =>
  request(access, 'PUT', eventUrl(calendarId, eventId, '?sendUpdates=none'), event);

export const deleteEvent = (
  access: RestAccess,
  calendarId: string,
  eventId: string,
): Promise<void> =>
  request<void>(access, 'DELETE', eventUrl(calendarId, eventId, '?sendUpdates=none'));

/** events.list with a free-text `q` — how the UI suites find what they just saved. */
export const findEvents = async (
  access: RestAccess,
  calendarId: string,
  q: string,
): Promise<ReadonlyArray<LiveEvent>> => {
  const url = new URL(calendarUrl(calendarId, '/events'));
  url.searchParams.set('q', q);
  url.searchParams.set('showDeleted', 'true');
  url.searchParams.set('maxResults', '50');
  const page = await request<{ items?: ReadonlyArray<LiveEvent> }>(access, 'GET', url.toString());
  return page.items ?? [];
};

/**
 * events.list by `iCalUID`, deleted ones included: a series' master and
 * every exception Google holds for it, cancelled ones too.
 */
export const listSeries = async (
  access: RestAccess,
  calendarId: string,
  iCalUID: string,
): Promise<ReadonlyArray<LiveEvent>> => {
  const url = new URL(calendarUrl(calendarId, '/events'));
  url.searchParams.set('iCalUID', iCalUID);
  url.searchParams.set('showDeleted', 'true');
  url.searchParams.set('maxResults', '250');
  const page = await request<{ items?: ReadonlyArray<LiveEvent> }>(access, 'GET', url.toString());
  return page.items ?? [];
};

/** events.instances: a series' occurrences as Google expands them (cancelled ones left out). */
export const listInstances = async (
  access: RestAccess,
  calendarId: string,
  eventId: string,
): Promise<ReadonlyArray<LiveEvent>> => {
  const page = await request<{ items?: ReadonlyArray<LiveEvent> }>(
    access,
    'GET',
    eventUrl(calendarId, eventId, '/instances?maxResults=250'),
  );
  return page.items ?? [];
};

export const getTask = (access: RestAccess, listId: string, taskId: string): Promise<LiveTask> =>
  request(access, 'GET', listUrl(listId, `/tasks/${encodeURIComponent(taskId)}`));

/** `parent`: inserted as a subtask of that task. */
export const insertTask = (
  access: RestAccess,
  listId: string,
  task: Record<string, unknown>,
  parent?: string,
): Promise<LiveTask> =>
  request(
    access,
    'POST',
    listUrl(
      listId,
      parent === undefined ? '/tasks' : `/tasks?parent=${encodeURIComponent(parent)}`,
    ),
    task,
  );

export const patchTask = (
  access: RestAccess,
  listId: string,
  taskId: string,
  changes: Record<string, unknown>,
): Promise<LiveTask> =>
  request(access, 'PATCH', listUrl(listId, `/tasks/${encodeURIComponent(taskId)}`), changes);

/**
 * `tasks.move`: to `destination` (another list), or inside the list under
 * `parent` (absent: the top level) right after `previous` (absent: first).
 */
export const moveTask = (
  access: RestAccess,
  listId: string,
  taskId: string,
  place: {
    readonly destination?: string;
    readonly parent?: string;
    readonly previous?: string;
  },
): Promise<LiveTask> => {
  const query = new URLSearchParams({
    ...(place.destination === undefined ? {} : { destinationTasklist: place.destination }),
    ...(place.parent === undefined ? {} : { parent: place.parent }),
    ...(place.previous === undefined ? {} : { previous: place.previous }),
  }).toString();
  return request(
    access,
    'POST',
    listUrl(listId, `/tasks/${encodeURIComponent(taskId)}/move${query ? `?${query}` : ''}`),
  );
};

export const deleteTask = (access: RestAccess, listId: string, taskId: string): Promise<void> =>
  request<void>(access, 'DELETE', listUrl(listId, `/tasks/${encodeURIComponent(taskId)}`));

/** Every task in the list, deleted and hidden ones included. */
export const listTasks = async (
  access: RestAccess,
  listId: string,
): Promise<ReadonlyArray<LiveTask>> => {
  const items: Array<LiveTask> = [];
  let pageToken: string | undefined;
  do {
    const url = new URL(listUrl(listId, '/tasks'));
    url.searchParams.set('maxResults', '100');
    url.searchParams.set('showCompleted', 'true');
    url.searchParams.set('showDeleted', 'true');
    url.searchParams.set('showHidden', 'true');
    if (pageToken) {
      url.searchParams.set('pageToken', pageToken);
    }
    const page = await request<{ items?: ReadonlyArray<LiveTask>; nextPageToken?: string }>(
      access,
      'GET',
      url.toString(),
    );
    items.push(...(page.items ?? []));
    pageToken = page.nextPageToken;
  } while (pageToken);
  return items;
};
