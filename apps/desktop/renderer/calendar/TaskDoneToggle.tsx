import {
  guardMutation,
  useBackendMutations,
  useCurrentTask,
  useListColorLookup,
} from '@calendar/app-state';
import type { TaskRecord } from '@calendar/core';
import { useState } from 'react';
import { TaskCheckMark } from './TaskCheck.tsx';

/**
 * The task editors' Done checkbox: it completes (or reopens) the task at
 * once, like the chips' checkbox, rather than on Save. The editor's record
 * is a snapshot, and the task can be ticked beside it (its chip, the
 * inbox, a sync), so the box follows the task as it is now.
 */
export function TaskDoneToggle({ task: opened }: { task: TaskRecord }) {
  const { completeTask } = useBackendMutations();
  const listColorOf = useListColorLookup();
  const [task, setTask] = useState(opened);
  // What a press here asked for, shown at once and until the task's status
  // changes or the write is refused. A repeating reminder checked off can
  // advance in place, still open: an emptied box would invite a second tick.
  const [asked, setAsked] = useState<boolean | null>(null);
  const current = useCurrentTask(task);
  if (current !== null && current !== task) {
    setTask(current);
    if (current.status !== task.status) {
      setAsked(null);
    }
  }
  // A refused write is told as everywhere (a notice), and the box goes back.
  const save = guardMutation(
    'update the task',
    async (change: Parameters<typeof completeTask>[0]) => {
      try {
        await completeTask(change);
      } catch (error) {
        setAsked(null);
        throw error;
      }
    },
  );
  const done = asked ?? task.status === 'completed';
  return (
    <button
      aria-checked={done}
      className="flex cursor-pointer items-center gap-2 self-start text-sm outline-none"
      data-testid="task-done"
      onClick={() => {
        setAsked(!done);
        void save({
          accountId: task.accountId,
          status: done ? 'needsAction' : 'completed',
          taskId: task.id,
          taskListId: task.listId,
        });
      }}
      role="checkbox"
      type="button"
    >
      <TaskCheckMark checked={done} listColor={listColorOf(task)} size="row" />
      Done
    </button>
  );
}
