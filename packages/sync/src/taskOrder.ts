import { placedTask, provisionalPosition, type TaskRecord } from '@calendar/core';
import type { PendingOpRepoShape, TaskRepoShape } from '@calendar/db';
import type { GcalTask, GoogleRequestError, GoogleTasksClientShape } from '@calendar/google';
import { Effect } from 'effect';
import type { SqlError } from 'effect/sql/SqlError';

/** A task's place in its list as Google holds it. */
export interface TaskOrderEntry {
  readonly id: string;
  readonly parentId: string | undefined;
  readonly position: string | undefined;
}

export const taskOrderEntry = (item: GcalTask): TaskOrderEntry => ({
  id: item.id,
  parentId: item.parent,
  position: item.position,
});

/**
 * A list's order on Google: one paged order-only listing. Every insert,
 * delete and move renumbers the siblings without bumping their `updated`,
 * so no `updatedMin` pull brings it (verified live).
 */
export const readTaskOrder = (
  tasksClient: GoogleTasksClientShape,
  accountId: string,
  listId: string,
): Effect.Effect<ReadonlyArray<TaskOrderEntry>, GoogleRequestError> =>
  Effect.gen(function* () {
    const entries: Array<TaskOrderEntry> = [];
    let pageToken: string | undefined;
    do {
      const page = yield* tasksClient.listTasks({
        accountId,
        params: { orderOnly: true, pageToken },
        taskListId: listId,
      });
      for (const item of page.items ?? []) {
        if (!item.deleted) {
          entries.push(taskOrderEntry(item));
        }
      }
      pageToken = page.nextPageToken;
    } while (pageToken !== undefined);
    return entries;
  });

/**
 * Google's order written onto a list's rows, pending ones included (their
 * queued edits do not touch the order), and onto Google's copies of the
 * held ones — the place a discarded reorder or delete puts a task back
 * at; then the moves into the list and the reorders still queued are
 * replayed over the rows in queue order, as Google will apply them — a
 * moved task at the top, a reordered one by its parent and previous
 * sibling. `landedOpId` is a reorder that just landed and is
 * still in the queue: its place is already in `entries`.
 */
export const makeApplyTaskOrder =
  (deps: { readonly pendingOpRepo: PendingOpRepoShape; readonly taskRepo: TaskRepoShape }) =>
  (
    accountId: string,
    listId: string,
    entries: ReadonlyArray<TaskOrderEntry>,
    landedOpId?: string,
  ): Effect.Effect<void, SqlError> =>
    Effect.gen(function* () {
      const { pendingOpRepo, taskRepo } = deps;
      yield* taskRepo.refreshHierarchy(accountId, listId, entries);
      const google = new Map(entries.map((entry) => [entry.id, entry]));
      // The tasks of this list deleted here whose delete still waits, where
      // Google has them and then where the reorders queued for them put
      // them: a reorder queued before the delete may go right after one.
      // Left out, that reorder found no such sibling and was drawn last.
      const deleted = new Map<string, TaskRecord>();
      for (const copy of yield* taskRepo.listCopies(accountId)) {
        const entry = copy.listId === listId ? google.get(copy.id) : undefined;
        const placed = entry ? placedTask(copy, entry) : copy;
        if (entry && (entry.parentId !== copy.parentId || entry.position !== copy.position)) {
          yield* taskRepo.putCopy(placed);
        }
        if (copy.listId === listId && !(yield* taskRepo.get(accountId, listId, copy.id))) {
          deleted.set(copy.id, placed);
        }
      }
      for (const queued of yield* pendingOpRepo.listAll) {
        if (queued.id === landedOpId || queued.accountId !== accountId) {
          continue;
        }
        // A task its own queued move brings into this list arrives at the
        // top of it. Where it was here before (it moved out and comes
        // back), Google still lists it under its old parent until the
        // moves land: the row stays out of it, or that parent's next move
        // took it along here and nowhere on Google.
        if (queued.kind === 'moveTask' && queued.targetTaskListId === listId) {
          const back = yield* taskRepo.get(accountId, listId, queued.eventId);
          if (back?.parentId !== undefined) {
            const top = (yield* taskRepo.listSiblings(accountId, listId, undefined)).filter(
              (sibling) => sibling.id !== back.id,
            );
            yield* taskRepo.updateLocal({
              accountId,
              changes: { parentId: null, position: provisionalPosition(top, undefined) },
              listId,
              taskId: back.id,
            });
          }
          continue;
        }
        if (queued.calendarId !== listId) {
          continue;
        }
        if (queued.kind !== 'reorderTask') {
          continue;
        }
        const row = yield* taskRepo.get(accountId, listId, queued.eventId);
        const gone = row ? undefined : deleted.get(queued.eventId);
        if (row === undefined && gone === undefined) {
          continue;
        }
        const siblings = [
          ...(yield* taskRepo.listSiblings(accountId, listId, queued.taskParent)),
          ...[...deleted.values()].filter((task) => task.parentId === queued.taskParent),
        ].filter((sibling) => sibling.id !== queued.eventId);
        const position = provisionalPosition(siblings, queued.taskPrevious);
        if (gone) {
          deleted.set(
            gone.id,
            placedTask(gone, {
              ...(queued.taskParent === undefined ? {} : { parentId: queued.taskParent }),
              position,
            }),
          );
          continue;
        }
        yield* taskRepo.updateLocal({
          accountId,
          changes: { parentId: queued.taskParent ?? null, position },
          listId,
          taskId: queued.eventId,
        });
      }
    });
