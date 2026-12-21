import { SegmentedControl } from '../ui/SegmentedControl.tsx';
import {
  REMINDER_PRIORITY_OPTIONS,
  reminderAlarmOptions,
  reminderLocationAlarmsNote,
  type useTaskEditorModel,
} from '@calendar/app-state';
import type { TaskRecord } from '@calendar/core';
import { TaskDoneToggle } from './TaskDoneToggle.tsx';
import { DueMode } from './DueMode.tsx';
import { RepeatRuleFields } from './RepeatRuleFields.tsx';
import { FIELD_CLASS, LABEL_CLASS } from '../ui/fieldStyles.ts';
import { TaskListSelect } from './TaskListSelect.tsx';
import { useFieldFlash } from '../ui/useFlash.ts';

/**
 * The Reminders form — what EventKit can do that Google Tasks cannot: a
 * due time, priority, an alert, a repeat rule, a URL, and moving between
 * lists. Same Title placeholder as the Google form so the shell and the
 * e2e suite stay provider-agnostic; the panel's footer carries Delete,
 * Cancel and Save.
 */
export function ReminderEditorForm({
  task,
  taskModel,
}: {
  task: TaskRecord | undefined;
  taskModel: ReturnType<typeof useTaskEditorModel>;
}) {
  // What the last turn changed tints and fades back (the thread's flash).
  const titleFlash = useFieldFlash<HTMLInputElement>('title');
  // A field drawn only in its mode takes its mark once it is drawn: the
  // step's mark arrives a commit before the values that draw the field.
  const dateFlash = useFieldFlash<HTMLInputElement>(taskModel.dated ? 'date' : null);
  const timeFlash = useFieldFlash<HTMLInputElement>(
    taskModel.dated && taskModel.timed ? 'time' : null,
  );
  const placeNote = reminderLocationAlarmsNote(task?.locationAlarms);
  return (
    <fieldset className="flex flex-col gap-4" disabled={taskModel.readOnly}>
      {taskModel.error ? (
        <p className="select-text rounded-control bg-fill p-2 text-sm text-danger">
          {taskModel.error}
        </p>
      ) : null}
      {taskModel.readOnly ? (
        <p
          className="rounded-control bg-fill p-2 text-sm text-ink-secondary"
          data-testid="task-read-only"
        >
          This list is read-only in Reminders.
        </p>
      ) : null}
      <div className="flex flex-col gap-2">
        <input
          autoFocus={!task}
          className={`${FIELD_CLASS} py-2 text-base`}
          data-switch-anchor
          onChange={(input) => taskModel.setTitle(input.target.value)}
          placeholder="Title"
          ref={titleFlash}
          value={taskModel.title}
        />
        {task ? <TaskDoneToggle task={task} /> : null}
      </div>
      <TaskListSelect disabled={Boolean(task) && !taskModel.canMoveList} taskModel={taskModel} />
      <div className="flex flex-col gap-2">
        <DueMode taskModel={taskModel} withTime />
        {taskModel.dated ? (
          <div className="flex gap-3">
            <input
              aria-label="Due date"
              className={`${FIELD_CLASS} min-w-0 flex-1`}
              onChange={(input) => taskModel.setDueDate(input.target.value)}
              ref={dateFlash}
              type="date"
              value={taskModel.dueDate}
            />
            {taskModel.timed ? (
              <input
                aria-label="Due time"
                className={`${FIELD_CLASS} min-w-0 flex-1`}
                onChange={(input) => taskModel.setDueTime(input.target.value)}
                ref={timeFlash}
                type="time"
                value={taskModel.dueTime}
              />
            ) : null}
          </div>
        ) : null}
      </div>
      <div>
        <span className={LABEL_CLASS}>Priority</span>
        <SegmentedControl
          className="mt-1 w-full"
          grow
          label="Priority"
          onChange={(value) =>
            taskModel.setPriority(
              REMINDER_PRIORITY_OPTIONS.find((option) => option.label === value)?.value,
            )
          }
          options={REMINDER_PRIORITY_OPTIONS.map((option) => ({
            label: option.label,
            value: option.label,
          }))}
          size="sm"
          value={
            REMINDER_PRIORITY_OPTIONS.find((option) => option.value === taskModel.priority)
              ?.label ?? 'None'
          }
        />
      </div>
      <label className={LABEL_CLASS}>
        Alert
        <select
          className={`${FIELD_CLASS} mt-1`}
          data-testid="reminder-alarm"
          onChange={(input) =>
            taskModel.setAlarm(input.target.value === '' ? undefined : Number(input.target.value))
          }
          value={taskModel.alarm === undefined ? '' : String(taskModel.alarm)}
        >
          {reminderAlarmOptions(taskModel.alarm).map((option) => (
            <option
              key={option.label}
              value={option.value === undefined ? '' : String(option.value)}
            >
              {option.label}
            </option>
          ))}
        </select>
      </label>
      {placeNote === null ? null : (
        <p className="text-xs text-ink-secondary" data-testid="reminder-location-alarm">
          {placeNote}
        </p>
      )}
      {taskModel.recurrenceUnsupported ? (
        <p className="text-xs text-ink-secondary">
          This reminder repeats on a schedule Solunivo cannot edit — change it in Reminders.
        </p>
      ) : taskModel.dated ? (
        // Only a reminder with a due day repeats.
        <RepeatRuleFields anchorDate={taskModel.dueDate} state={taskModel} />
      ) : null}
      <label className={LABEL_CLASS}>
        URL
        <input
          className={`${FIELD_CLASS} mt-1`}
          onChange={(input) => taskModel.setUrl(input.target.value)}
          placeholder="https://"
          type="url"
          value={taskModel.url}
        />
      </label>
      <label className={LABEL_CLASS}>
        Notes
        <textarea
          className={`${FIELD_CLASS} mt-1 min-h-16`}
          onChange={(input) => taskModel.setNotes(input.target.value)}
          placeholder="Add notes"
          value={taskModel.notes}
        />
      </label>
    </fieldset>
  );
}
