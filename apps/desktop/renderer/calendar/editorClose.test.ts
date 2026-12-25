import { TaskRecord } from '@calendar/core';
import { describe, expect, it } from 'vite-plus/test';
import { closeEnded, closeWaits, type PendingClose, writeTakes } from './editorClose.ts';

const close = (opening: number): PendingClose => ({ done: () => undefined, opening });

const task = (id: string, overrides: Partial<TaskRecord> = {}) =>
  TaskRecord.make({
    accountId: 'acc',
    id,
    listId: 'list',
    provider: 'google',
    status: 'needsAction',
    title: id,
    updatedAt: 1,
    ...overrides,
  });

describe("An editor's close after its write", () => {
  it('waits for the grid only while its editor is on the panel', () => {
    expect(closeWaits(5, 5)).toBe(true);
    // A late reply: another editor was opened while the write ran.
    expect(closeWaits(6, 5)).toBe(false);
    // Or the panel closed.
    expect(closeWaits(undefined, 5)).toBe(false);
  });

  it('ends only itself: a close asked meanwhile waits on', () => {
    const older = close(5);
    const newer = close(6);
    expect(closeEnded(older, older)).toBeNull();
    // The older close's timer fires after the newer editor asked to close.
    expect(closeEnded(newer, older)).toBe(newer);
    expect(closeEnded(null, older)).toBeNull();
  });

  it('takes the to-do it wrote and its subtasks along, and no other', () => {
    const trip = task('trip');
    expect(writeTakes(trip, trip)).toBe(true);
    expect(writeTakes(trip, task('tickets', { parentId: 'trip' }))).toBe(true);
    expect(writeTakes(trip, task('milk'))).toBe(false);
    // The same id in another list or account is another to-do.
    expect(writeTakes(trip, task('trip', { listId: 'other' }))).toBe(false);
    expect(writeTakes(trip, task('trip', { accountId: 'other' }))).toBe(false);
    // A subtask's write leaves its parent as it is.
    expect(writeTakes(task('tickets', { parentId: 'trip' }), trip)).toBe(false);
  });
});
