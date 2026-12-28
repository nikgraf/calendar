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
  // What the newest press here asked for, shown at once and until the
  // task's status changes or the write is refused. A repeating reminder
  // checked off can advance in place, still open: an emptied box would
  // invite a second tick.
  const [asked, setAsked] = useState<{ readonly done: boolean } | null>(null);
  // Presses whose write is not back: until then a new status may be an
  // earlier press's, and must not take back the newest.
  const [pending, setPending] = useState(0);
  const current = useCurrentTask(task);
  if (current !== null && current !== task) {
    setTask(current);
    if (current.status !== task.status && pending === 0) {
      setAsked(null);
    }
  }
  const done = asked ? asked.done : task.status === 'completed';
  const press = async () => {
    const next = { done: !done };
    const change = {
      accountId: task.accountId,
      status: next.done ? ('completed' as const) : ('needsAction' as const),
      taskId: task.id,
      taskListId: task.listId,
    };
    setAsked(next);
    setPending((count) => count + 1);
    try {
      await completeTask(change);
    } catch (error) {
      setAsked((latest) => (latest === next ? null : latest));
      setPending((count) => count - 1);
      throw error;
    }
    setPending((count) => count - 1);
  };
  return (
    <button
      aria-checked={done}
      className="flex cursor-pointer items-center gap-2 self-start text-sm outline-none"
      data-testid="task-done"
      // A refused write is told as everywhere, by a notice.
      onClick={() => void guardMutation('update the task', press)()}
      role="checkbox"
      type="button"
    >
      <TaskCheckMark checked={done} listColor={listColorOf(task)} size="row" />
      Done
    </button>
  );
}
