import type { useEventEditorModel } from '@calendar/app-state';
import {
  ALL_DAY_REMINDER_PRESET_MINUTES,
  MAX_REMINDER_OVERRIDES,
  REMINDER_PRESET_MINUTES,
  reminderLabel,
} from '@calendar/core';
import { FIELD_CLASS as field } from '../ui/fieldStyles.ts';
import { useFieldFlash } from '../ui/useFlash.ts';
import { FormSection } from './FormSection.tsx';
import { Button } from '../ui/Button.tsx';
import { IconButton } from '../ui/IconButton.tsx';
import { XIcon } from '../ui/icons.tsx';

/**
 * The event's reminders. Google: a "calendar default" checkbox (what it
 * stands for in the caption) or explicit rows; Apple: rows only, since
 * EventKit alarms are always explicit. Email reminders set elsewhere are
 * shown, never edited — they ride along on the write-back. A read-only
 * event lists what it has.
 */
export function RemindersFields({ model }: { model: ReturnType<typeof useEventEditorModel> }) {
  const {
    addReminder,
    calendarDefaultReminders,
    canUseDefaultReminders,
    isAllDay,
    readOnly,
    reminders,
    removeReminder,
    setReminderMinutes,
    setUseDefaultReminders,
  } = model;
  // What the step on show changed is marked, a field drawn later as it is drawn (`useFlash`).
  const remindersFlash = useFieldFlash<HTMLDivElement>('reminders');
  const presets = isAllDay ? ALL_DAY_REMINDER_PRESET_MINUTES : REMINDER_PRESET_MINUTES;
  const options = (current: number) =>
    [...new Set<number>([...presets, current])].sort((a, b) => a - b);
  const defaultCaption =
    calendarDefaultReminders.length === 0
      ? 'none'
      : calendarDefaultReminders
          .map((minutes) => reminderLabel(minutes, isAllDay).toLowerCase())
          .join(', ');
  const useDefault = canUseDefaultReminders && reminders.useDefault;
  const full = reminders.overrides.length >= MAX_REMINDER_OVERRIDES;
  // The next offset to add: the first preset the event does not have yet.
  const nextPreset = presets.find(
    (minutes) =>
      !reminders.overrides.some(
        (override) => override.method === 'popup' && override.minutes === minutes,
      ),
  );

  if (readOnly) {
    const listed = useDefault
      ? calendarDefaultReminders.map((minutes) => reminderLabel(minutes, isAllDay))
      : reminders.overrides.map(
          (override) =>
            `${override.method === 'email' ? 'Email · ' : ''}${reminderLabel(override.minutes, isAllDay)}`,
        );
    return (
      <FormSection label="Notifications" testId="event-reminders">
        <ul className="text-sm text-ink-secondary">
          {listed.length === 0 ? <li className="text-ink-secondary">None</li> : null}
          {listed.map((label) => (
            <li key={label}>{label}</li>
          ))}
        </ul>
      </FormSection>
    );
  }

  return (
    <FormSection label="Notifications" ref={remindersFlash} testId="event-reminders">
      {canUseDefaultReminders ? (
        <label className="flex items-center gap-2 text-sm">
          <input
            aria-label="Use calendar default"
            checked={reminders.useDefault}
            onChange={(change) => setUseDefaultReminders(change.target.checked)}
            type="checkbox"
          />
          Use calendar default ({defaultCaption})
        </label>
      ) : null}
      {useDefault ? null : (
        <div className="flex flex-col gap-1">
          {reminders.overrides.map((override, index) =>
            override.method === 'email' ? (
              <p className="text-sm text-ink-secondary" key={`email-${String(index)}`}>
                Email · {reminderLabel(override.minutes, isAllDay)}
              </p>
            ) : (
              <div className="flex items-center gap-2" key={`popup-${String(index)}`}>
                <select
                  aria-label={`Notification ${String(index + 1)}`}
                  className={field}
                  data-testid={`event-reminder-${String(index)}`}
                  onChange={(change) => setReminderMinutes(index, Number(change.target.value))}
                  value={override.minutes}
                >
                  {options(override.minutes).map((minutes) => (
                    <option key={minutes} value={minutes}>
                      {reminderLabel(minutes, isAllDay)}
                    </option>
                  ))}
                </select>
                <IconButton
                  label={`Remove notification ${String(index + 1)}`}
                  onClick={() => removeReminder(index)}
                  size="sm"
                >
                  <XIcon size={12} />
                </IconButton>
              </div>
            ),
          )}
          {reminders.overrides.length === 0 ? (
            <p className="text-sm text-ink-secondary">None</p>
          ) : null}
          <Button
            className="self-start"
            data-testid="event-reminder-add"
            disabled={full || nextPreset === undefined}
            onClick={() => nextPreset !== undefined && addReminder(nextPreset)}
            size="xs"
            title={full ? `At most ${String(MAX_REMINDER_OVERRIDES)} notifications` : undefined}
          >
            Add notification
          </Button>
        </div>
      )}
    </FormSection>
  );
}
