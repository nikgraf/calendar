import {
  type PendingOp,
  pendingOpDiff,
  type PendingOpDiffLine,
  type TaskRecord,
} from '@calendar/core';
import { CalendarRepo, DeviceSettingsRepo, EventRepo, TaskRepo } from '@calendar/db';
import { Effect } from 'effect';
import type { SqlError } from 'effect/sql/SqlError';
import { readPrimaryTimeZone } from './deviceSettings.ts';

/** What a queued change is about and what it does, as the lists of changes show it. */
export interface OpDescription {
  /**
   * Field by field (`pendingOpDiff`). Absent when the op has no snapshot
   * to compare against: no details.
   */
  readonly diff?: ReadonlyArray<PendingOpDiffLine>;
  readonly title?: string;
}

/**
 * Each op's subject and its lines, in the ops' order: for the
 * unsynced-changes list, and for a change Google turns down for good,
 * which is described while its item and Google's copy of it are still
 * there. The lines are computed here, not shipped as records: the list is
 * re-read on every drain step, and the UIs only render lines.
 */
export const describeOps = (
  ops: ReadonlyArray<PendingOp>,
): Effect.Effect<
  ReadonlyArray<OpDescription>,
  SqlError,
  CalendarRepo | DeviceSettingsRepo | EventRepo | TaskRepo
> =>
  Effect.gen(function* () {
    const taskRepo = yield* TaskRepo;
    const eventRepo = yield* EventRepo;
    const calendars = yield* (yield* CalendarRepo).list();
    const taskLists = yield* taskRepo.listLists();
    const calendarName = (accountId: string, calendarId: string) =>
      calendars.find((calendar) => calendar.accountId === accountId && calendar.id === calendarId)
        ?.summary;
    // Not every op carries its subject. A task op has no payload: it is
    // the title it sets, or the local row's — for a queued move, the row
    // already in the target. An event's move has none either: its row is
    // in the calendar it moves to. A color change is about its calendar.
    // Without one the lists showed Google's id.
    const titleOf = (op: PendingOp): Effect.Effect<string | undefined, SqlError> => {
      if (op.payload !== undefined || op.taskTitle !== undefined) {
        return Effect.succeed(op.payload?.title ?? op.taskTitle);
      }
      if (op.taskListId !== undefined) {
        return Effect.map(
          taskRepo.get(op.accountId, op.targetTaskListId ?? op.taskListId, op.eventId),
          (task) => task?.title,
        );
      }
      if (op.kind === 'calendarColor') {
        return Effect.succeed(calendarName(op.accountId, op.calendarId));
      }
      return Effect.map(
        eventRepo.getById(op.accountId, op.targetCalendarId ?? op.calendarId, op.eventId),
        (event) => event?.title,
      );
    };
    const titles = yield* Effect.forEach(ops, titleOf, { concurrency: 1 });
    const timeZone = yield* readPrimaryTimeZone;
    // Google's copy of each held task: what a task change is shown against.
    const copies = new Map<string, TaskRecord>();
    for (const accountId of new Set(
      ops.filter((op) => op.taskListId !== undefined).map((op) => op.accountId),
    )) {
      for (const copy of yield* taskRepo.listCopies(accountId)) {
        copies.set(`${accountId}:${copy.id}`, copy);
      }
    }
    // The tasks a reorder names: its old and new parent, the sibling it follows.
    const named = new Map<string, string>();
    for (const op of ops) {
      const listId = op.taskListId;
      if (op.kind !== 'reorderTask' || listId === undefined) {
        continue;
      }
      const before = copies.get(`${op.accountId}:${op.eventId}`)?.parentId;
      for (const id of [op.taskParent, op.taskPrevious, before]) {
        const key = id === undefined ? undefined : `${op.accountId}:${listId}:${id}`;
        if (id !== undefined && key !== undefined && !named.has(key)) {
          const task = yield* taskRepo.get(op.accountId, listId, id);
          if (task) {
            named.set(key, task.title);
          }
        }
      }
    }
    const context = {
      calendarName,
      taskBefore: (accountId: string, taskId: string) => copies.get(`${accountId}:${taskId}`),
      taskListName: (accountId: string, taskListId: string) =>
        taskLists.find((list) => list.accountId === accountId && list.id === taskListId)?.title,
      taskTitle: (accountId: string, taskListId: string, taskId: string) =>
        named.get(`${accountId}:${taskListId}:${taskId}`),
      timeZone,
    };
    return ops.map((op, index) => {
      const diff = pendingOpDiff(op, context);
      const title = titles[index];
      return {
        ...(diff === undefined ? {} : { diff }),
        ...(title === undefined ? {} : { title }),
      };
    });
  });
