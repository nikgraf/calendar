import type { useTaskEditorModel } from '@calendar/app-state';
import { SegmentedControl, type SegmentedOption } from '../ui/SegmentedControl.tsx';
import { LABEL_CLASS } from '../ui/fieldStyles.ts';

/** What a task's due row holds: no day, a day, or a day at a time (Reminders only). */
type DueMode = 'date' | 'none' | 'time';

type TaskModel = Pick<
  ReturnType<typeof useTaskEditorModel>,
  'addDueDate' | 'clearDueDate' | 'dated' | 'setTimed' | 'timed'
>;

/**
 * The Due label and its mode, one segmented control: None · Date, and
 * · Date & time where the provider keeps a time (`withTime`, Reminders).
 * The form draws the fields of the chosen mode below it, so no field
 * sits there disabled waiting for a checkbox. None is left out where the
 * model keeps the day (a conversion, a read-only reminder, a rule the
 * form cannot show); a Google task's form without it keeps no control at
 * all. With no day, it says where the task shows instead.
 */
export function DueMode({ taskModel, withTime }: { taskModel: TaskModel; withTime: boolean }) {
  const { addDueDate, clearDueDate, dated, setTimed, timed } = taskModel;
  const mode: DueMode = !dated ? 'none' : withTime && timed ? 'time' : 'date';
  const options: Array<SegmentedOption<DueMode>> = [
    ...(clearDueDate ? [{ label: 'None', testId: 'task-due-none', value: 'none' as const }] : []),
    { label: 'Date', testId: 'task-due-date', value: 'date' },
    ...(withTime
      ? [{ label: 'Date & time', testId: 'task-due-time', value: 'time' as const }]
      : []),
  ];
  const choose = (next: DueMode) => {
    if (next === 'none') {
      clearDueDate?.();
      return;
    }
    addDueDate();
    // A Google list keeps the time it does not show, for a flip back to Reminders.
    if (withTime) {
      setTimed(next === 'time');
    }
  };
  return (
    <div>
      <span className={LABEL_CLASS}>Due</span>
      {options.length > 1 ? (
        <SegmentedControl
          className="mt-1 w-full"
          grow
          label="Due"
          onChange={choose}
          options={options}
          size="sm"
          value={mode}
        />
      ) : null}
      {mode === 'none' ? (
        <p className="mt-2 text-sm text-ink-secondary" data-testid="task-no-due-date">
          Shown on today until it is done.
        </p>
      ) : null}
    </div>
  );
}
