import type { PendingOpDiffLine, RejectedChange, RejectionCause } from '../backend.ts';
import { isRecord } from '../guards.ts';
import { Temporal } from '../time/temporal.ts';
import { plainDateLabel } from './conflict.ts';

/**
 * The words for a change Google turned down for good (`RejectedChange`):
 * what the toast says, what became of the item, and why. Both apps read
 * them from here, so a toast and the list it leads to never disagree.
 */

type Named = Pick<RejectedChange, 'cause' | 'copy' | 'kind' | 'title'>;

/**
 * Whether Google turned the change down. The other two were given up
 * before anything was sent, so their words do not name Google.
 */
const reachedGoogle = (cause: RejectionCause): boolean =>
  cause !== 'noDestination' && cause !== 'unreadable';

const NOUN: Record<RejectedChange['kind'], 'calendar' | 'event' | 'task'> = {
  calendarColor: 'calendar',
  completeTask: 'task',
  create: 'event',
  createTask: 'task',
  delete: 'event',
  deleteTask: 'task',
  move: 'event',
  moveTask: 'task',
  reorderTask: 'task',
  rsvp: 'event',
  update: 'event',
  updateTask: 'task',
};

/** The item by its title in quotes, or "an event" / "a task" when the change names none. */
const subject = ({ kind, title }: Named): string => {
  if (title === undefined) {
    return NOUN[kind] === 'event' ? 'an event' : `a ${NOUN[kind]}`;
  }
  return `“${title.trim() === '' ? '(no title)' : title}”`;
};

/** One rejected change as a sentence: the toast's line. */
export const rejectedHeadline = (change: Named): string => {
  const what = subject(change);
  if (!reachedGoogle(change.cause)) {
    return `Your change to ${what} could not be sent.`;
  }
  switch (change.kind) {
    case 'calendarColor':
      return change.title === undefined
        ? 'Google rejected a calendar’s new color.'
        : `Google rejected the new color of ${what}.`;
    case 'create':
    case 'createTask':
      // A copy is an item the person moved or converted, not a new one.
      if (change.copy === true) {
        return `Google rejected your change to ${what}.`;
      }
      return change.title === undefined
        ? `Google rejected a new ${NOUN[change.kind]}.`
        : `Google rejected your new ${NOUN[change.kind]} ${what}.`;
    case 'delete':
    case 'deleteTask':
      return `Google did not delete ${what}.`;
    case 'move':
    case 'moveTask':
    case 'reorderTask':
      return `Google did not move ${what}.`;
    case 'rsvp':
      return `Google rejected your answer to ${what}.`;
    case 'completeTask':
    case 'update':
    case 'updateTask':
      return `Google rejected your change to ${what}.`;
  }
};

/** What a toast says for the changes it stands for: the one by name, several by their number. */
export const rejectedNoticeText = (changes: ReadonlyArray<Named>): string => {
  const [only] = changes;
  if (changes.length === 1 && only !== undefined) {
    return rejectedHeadline(only);
  }
  return changes.every((change) => reachedGoogle(change.cause))
    ? `Google rejected ${String(changes.length)} changes.`
    : `${String(changes.length)} changes could not be saved.`;
};

/** What became of the item, so nobody has to guess why it looks as it did before. */
export const rejectionOutcome = ({ copy, kind }: Pick<RejectedChange, 'copy' | 'kind'>): string => {
  switch (kind) {
    case 'calendarColor':
      return 'The calendar has its earlier color again.';
    case 'create':
    case 'createTask':
      return copy === true ? 'It is back where it was.' : `The new ${NOUN[kind]} was removed.`;
    case 'delete':
    case 'deleteTask':
      return `The ${NOUN[kind]} is back.`;
    case 'move':
    case 'moveTask':
    case 'reorderTask':
      return 'It is back where it was.';
    case 'completeTask':
    case 'rsvp':
    case 'update':
    case 'updateTask':
      return 'It is back as Google has it.';
  }
};

const WHY: Record<RejectionCause, string> = {
  changedOnGoogle: 'It changed on Google before your change arrived.',
  forbidden: 'Google says this account may not make this change.',
  gone: 'The task, or the place it was moved to, is gone on Google.',
  nested: 'Google Tasks keeps subtasks one level deep.',
  noDestination: 'The change did not say where to move it.',
  refused: 'Google did not accept the change as it was sent.',
  scope: 'The account no longer allows this app to make the change. Connect it again in Settings.',
  unreadable: 'The saved change could not be read on this device.',
};

/** Why Google (or the queue) turned it down, in plain words; `detail` holds Google's own. */
export const rejectionWhy = (cause: RejectionCause): string => WHY[cause];

/** "Tue, Sep 22, 9:05 AM" in `timeZone`: when it was turned down. No year: one is kept a month at most. */
const whenLabel = (at: number, timeZone: string): string => {
  const moment = Temporal.Instant.fromEpochMilliseconds(at).toZonedDateTimeISO(timeZone);
  const time = moment.toPlainTime().toLocaleString('en-US', { hour: 'numeric', minute: '2-digit' });
  return `${plainDateLabel(moment.toPlainDate().toString())}, ${time}`;
};

/**
 * What an opened rejected change shows, as lines like a waiting change's:
 * what it would have changed, then where the item is now, why it was
 * turned down, Google's own words when it gave any, and when.
 */
export const rejectedDetailLines = (
  change: RejectedChange,
  timeZone: string,
): ReadonlyArray<PendingOpDiffLine> => [
  ...(change.diff ?? []),
  { after: rejectionOutcome(change), before: null, label: 'Now' },
  { after: rejectionWhy(change.cause), before: null, label: 'Why' },
  ...(change.detail === undefined
    ? []
    : [{ after: change.detail, before: null, label: 'Google’s answer' }]),
  { after: whenLabel(change.at, timeZone), before: null, label: 'Rejected' },
];

/** Long enough for Google's sentence and its reason, short enough for a list. */
const ANSWER_MAX = 300;

const capped = (text: string): string =>
  text.length > ANSWER_MAX ? `${text.slice(0, ANSWER_MAX - 1)}…` : text;

/**
 * Google's answer to a refused write as a line a person can read. The
 * clients hand the error body on as JSON text
 * (`{"error":{"message":"Forbidden","errors":[{"reason":"forbiddenForNonOrganizer"}]}}`):
 * its message, with the first reason in brackets when that says more,
 * after the status. A body that is not such an object is shown as it is,
 * capped.
 */
export const googleAnswer = (body: string, status?: number): string => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    parsed = undefined;
  }
  const error = isRecord(parsed) ? parsed['error'] : undefined;
  const message = isRecord(error) && typeof error['message'] === 'string' ? error['message'] : '';
  const errors = isRecord(error) && Array.isArray(error['errors']) ? error['errors'] : [];
  const first: unknown = errors[0];
  const reason = isRecord(first) && typeof first['reason'] === 'string' ? first['reason'] : '';
  const said =
    message === ''
      ? body.trim()
      : reason === '' || reason === message
        ? message
        : `${message} (${reason})`;
  return capped(status === undefined ? said : `${String(status)}: ${said}`);
};

/** How long a rejected change stays on the list: an older one goes with the next sync pass, or with the next one kept. */
export const REJECTED_KEEP_MS = 30 * 24 * 60 * 60 * 1000;

/** The most rejected changes kept: past it the oldest go first. */
export const REJECTED_KEEP_MAX = 100;
