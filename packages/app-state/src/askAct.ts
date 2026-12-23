import type { AskAct } from '@calendar/ai';
import {
  type AskAnswer,
  type BackendClient,
  type CalendarInfo,
  calendarKey,
  editorDatesOf,
  EventSearchHit,
  geoMatches,
  isCalendarWritable,
  isMarkedPrivate,
  type SearchBestHit,
  type TaskListInfo,
  type TaskRecord,
  Temporal,
  toZonedDateTime,
} from '@calendar/core';
import { Effect } from 'effect';
import type { DraftExtras } from './draftThread.ts';
import type { EventEditorPrefill } from './editorModel.ts';
import { findCurrentEvent } from './notificationTarget.ts';
import type { QuickAddItem } from './quickAddItem.ts';
import type { EditorSeed } from './threadEditor.ts';

/**
 * Something done with what an answer found, asked in words in Ask your
 * calendar ("plan another one next Friday", "move it to 3"): the model
 * says which of the two acts the words are (`tunedAsk`), and the code
 * here finds the entry they are about and hands it to the editor — a copy
 * as a draft, or the entry itself — with the words as the first turn of
 * its thread. Nothing is written from here: the editor's Save writes.
 *
 * The answer's row is the entry as the question found it. An act reads
 * it again from the store first (`askActEntryNow`): an act before it, a
 * sync or another device may have changed it since, and an editor opened
 * on the old row would write the old fields back on Save.
 */

/** The calendars and lists there are: what says whether an entry can be changed or copied into. */
interface Containers {
  readonly calendars: ReadonlyArray<CalendarInfo>;
  readonly taskLists: ReadonlyArray<TaskListInfo>;
}

const titleOf = (row: SearchBestHit): string =>
  (row.kind === 'event' ? row.hit.event.title : row.task.title) || 'Untitled';

/** Whether the row's calendar or list refuses writes; one the app does not know is taken as writable. */
const readOnly = (row: SearchBestHit, { calendars, taskLists }: Containers): boolean => {
  if (row.kind === 'task') {
    const { accountId, listId } = row.task;
    return taskLists.some(
      (list) => list.accountId === accountId && list.id === listId && list.readOnly === true,
    );
  }
  const { accountId, calendarId } = row.hit.event;
  return calendars.some(
    (calendar) =>
      calendar.accountId === accountId &&
      calendar.id === calendarId &&
      !isCalendarWritable(calendar),
  );
};

/** Why `act` cannot be done with `row`: a change needs a calendar or a list that takes writes. */
export const askActRefusal = (
  act: AskAct,
  row: SearchBestHit,
  containers: Containers,
): string | undefined =>
  act === 'change' && readOnly(row, containers)
    ? `“${titleOf(row)}” can’t be changed: its ${row.kind === 'event' ? 'calendar' : 'list'} is read-only.`
    : undefined;

/**
 * The entry an act is about, from the answer before it: the one a "last"
 * or "next" question found, or the only one a count or a list stands on.
 * Several, none, or an entry that cannot be changed is a reason said in
 * the thread instead — an act never guesses which one was meant.
 */
export const askActTarget = (
  act: AskAct,
  found: { readonly answer: AskAnswer; readonly rows: ReadonlyArray<SearchBestHit> } | undefined,
  containers: Containers,
): { readonly row: SearchBestHit } | { readonly reason: string } => {
  if (found === undefined) {
    return { reason: 'Ask about an event or a to-do first, then say what to do with it.' };
  }
  const [row] = found.rows;
  if (row === undefined) {
    return { reason: 'Nothing was found, so there is nothing to plan or change.' };
  }
  if (found.rows.length > 1 && (found.answer === 'count' || found.answer === 'list')) {
    return {
      reason: 'Several were found. Ask for the last or the next one, then say what to do with it.',
    };
  }
  const refusal = askActRefusal(act, row, containers);
  return refusal === undefined ? { row } : { reason: refusal };
};

/** What reads an entry again: an event by its days and its id, a to-do by its id. */
export type AskActLookup = Pick<BackendClient, 'getEvent' | 'getEventsInRange' | 'getTask'>;

/**
 * An answer's entry as it is stored now, or null when it is not found
 * again: deleted, or moved where the lookup does not follow it — an
 * event is looked for in the calendar the row names (`lookUpEvent`) and
 * a Google task on its list; only a reminder is followed to another
 * list, by EventKit's stable id (the backend's `getTask`). The row is a
 * copy from when the question was asked; this is what an editor may open
 * on. Rejects when the backend cannot say, which is not the same as
 * gone.
 */
export const askActEntryNow = async (
  backend: AskActLookup,
  row: SearchBestHit,
): Promise<SearchBestHit | null> => {
  if (row.kind === 'task') {
    const { accountId, id, listId } = row.task;
    const task = await Effect.runPromise(backend.getTask({ accountId, listId, taskId: id }));
    return task === null ? null : { kind: 'task', task };
  }
  const event = await findCurrentEvent(backend, row.hit.event);
  return event === null
    ? null
    : { hit: EventSearchHit.make({ event, repeating: row.hit.repeating }), kind: 'event' };
};

/** What the thread says when an act's entry is not found again. */
export const askActGone = (row: SearchBestHit): string =>
  `“${titleOf(row)}” is no longer where it was found. Ask about it again, then say what to do with it.`;

/** What the thread says of an act, once the editor has it. */
export const askActSentence = (act: AskAct, row: SearchBestHit): string =>
  act === 'new'
    ? `Opened a draft like “${titleOf(row)}”.`
    : `Opened “${titleOf(row)}” to change it.`;

/** What a draft holds beyond its item before any form showed it: nothing. */
const BLANK: DraftExtras = { attendees: [], description: '', reminders: undefined };

const timeOf = (epochMs: number, timeZone: string): string =>
  toZonedDateTime(epochMs, timeZone).toPlainTime().toString({ smallestUnit: 'minute' });

/**
 * Another one like an entry, as a draft on `today`: its title, its times
 * and length, its place, and the calendar or list it is in when that can
 * take a new one. Not its guests, notes or repeat — "another lunch with
 * Sarah" invites nobody and is one lunch. A private entry's copy is
 * private too, or its title would be read by whoever shares the calendar;
 * a "public" one's is not public: the form shows no such mark, so nobody
 * would know. Today is where it waits for the
 * day: the words that asked for it usually say one, and a turn that says
 * none leaves it there to be seen. `day` is the entry's own, which a
 * stretch said of it ("two weeks after that") counts from; none for a
 * to-do without a due day.
 */
export const askActCopy = (
  row: SearchBestHit,
  { calendars, taskLists, timeZone, today }: Containers & { timeZone: string; today: string },
): {
  readonly day: string | undefined;
  readonly extras: DraftExtras;
  readonly item: QuickAddItem;
} => {
  if (row.kind === 'task') {
    const { task } = row;
    const offered = taskLists.some(
      (list) => list.accountId === task.accountId && list.id === task.listId && !list.readOnly,
    );
    return {
      day: task.dueDate,
      extras: {
        ...BLANK,
        ...(offered ? { listKey: `${task.accountId}:${task.listId}` } : {}),
        // Its stored day is a placeholder then: the form shows none.
        ...(task.dueDate === undefined ? { undated: true } : {}),
      },
      item: {
        kind: 'task',
        prefill: {
          date: today,
          ...(task.dueDate !== undefined && task.dueTime !== undefined
            ? { time: task.dueTime }
            : {}),
          title: task.title,
        },
      },
    };
  }
  const { event } = row.hit;
  const days = editorDatesOf(event, timeZone);
  const span = Temporal.PlainDate.from(days.date).until(days.endDate).days;
  const location = event.location?.trim();
  const calendar = calendars.find(
    (each) => each.accountId === event.accountId && each.id === event.calendarId,
  );
  const prefill: EventEditorPrefill = {
    date: today,
    ...(span > 0 ? { endDate: Temporal.PlainDate.from(today).add({ days: span }).toString() } : {}),
    // An all-day event's times are the form's own until it is given a time.
    endTime: event.isAllDay ? '10:00' : timeOf(event.endUtc, timeZone),
    isAllDay: event.isAllDay,
    ...(location ? { location } : {}),
    startTime: event.isAllDay ? '09:00' : timeOf(event.startUtc, timeZone),
    title: event.title,
  };
  return {
    day: days.date,
    extras: {
      ...BLANK,
      ...(calendar !== undefined && isCalendarWritable(calendar)
        ? { calendarKey: calendarKey(calendar) }
        : {}),
      // Coordinates the entry already holds for this text go with it.
      ...(location && geoMatches(event.geo, location) ? { geo: event.geo } : {}),
      ...(isMarkedPrivate(event) ? { visibility: event.visibility } : {}),
    },
    item: { kind: 'event', prefill },
  };
};

/** What the editor opens with for an act: its seed, and the to-do when the words change one. */
export interface AskActOpening {
  readonly seed: EditorSeed;
  readonly task?: TaskRecord | undefined;
}

/**
 * The editor an act opens. "Plan another": a new item whose thread
 * starts as the copy (`askActCopy`), under the question that found the
 * entry. "Change it": the entry itself. Either way the act's own words
 * are said to that thread once it holds its draft (`EditorSeed.said`),
 * so they read the draft as a later turn does and change only what they
 * say.
 */
export const askActOpening = (
  {
    act,
    found,
    row,
  }: { readonly act: AskAct; readonly found: string; readonly row: SearchBestHit },
  words: string,
  context: Containers & { readonly timeZone: string; readonly today: string },
): AskActOpening => {
  const initialDate = Temporal.PlainDate.from(context.today);
  if (act === 'change') {
    return row.kind === 'task'
      ? { seed: { initialDate, said: words }, task: row.task }
      : { seed: { event: row.hit.event, initialDate, said: words } };
  }
  const { day, extras, item } = askActCopy(row, context);
  return {
    seed: {
      initialDate,
      said: words,
      thread: {
        ...(day === undefined ? {} : { copyOf: day }),
        extras,
        items: [item],
        origin: 'answer',
        utterance: found,
      },
    },
  };
};
