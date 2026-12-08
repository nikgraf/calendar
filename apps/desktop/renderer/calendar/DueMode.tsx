import type { useTaskEditorModel } from '@calendar/app-state';
import { SegmentedControl } from '../ui/SegmentedControl.tsx';
import { LABEL_CLASS } from '../ui/fieldStyles.ts';
import { useFieldFlash } from '../ui/useFlash.ts';
import { type DueMode as Mode, dueModeOf, dueModes } from './dueModes.ts';

const LABEL: Record<Mode, string> = { date: 'Date', none: 'None', time: 'Date & time' };
const TEST_ID: Record<Mode, string> = {
  date: 'task-due-date',
  none: 'task-due-none',
  time: 'task-due-time',
};

type TaskModel = Pick<
  ReturnType<typeof useTaskEditorModel>,
  'addDueDate' | 'clearDueDate' | 'dated' | 'setTimed' | 'timed'
>;

/**
 * The Due label and its mode, one segmented control: None · Date, and
 * · Date & time where the provider keeps a time (`withTime`, Reminders).
 * The form draws the fields of the chosen mode below it, so no field
 * sits there disabled waiting for a checkbox. None is left out where the
 * model keeps the day (`dueModes`); a Google task's form without it keeps
 * no control at all. With no day, it says where the task shows instead.
 */
export function DueMode({ taskModel, withTime }: { taskModel: TaskModel; withTime: boolean }) {
  const { addDueDate, clearDueDate, dated, setTimed, timed } = taskModel;
  const mode = dueModeOf({ dated, timed, withTime });
  // A step that took the day or the time away marks the control, as the
  // event form's All-day marks a step that took the hours away.
  const flash = useFieldFlash<HTMLDivElement>(!dated ? 'date' : withTime && !timed ? 'time' : null);
  const options = dueModes({ canClear: clearDueDate !== undefined, dated, withTime }).map(
    (value) => ({ label: LABEL[value], testId: TEST_ID[value], value }),
  );
  const choose = (next: Mode) => {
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
          ref={flash}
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
