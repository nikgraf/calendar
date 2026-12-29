import { listedBirthdayLead } from '@calendar/app-state';
import {
  addBirthdayReminder,
  BIRTHDAY_LEAD_DAYS,
  birthdayLeadOf,
  birthdayLeadParts,
  type BirthdayReminder,
  firstFreeBirthdayLead,
  isCustomBirthdayLead,
  leadDaysLabel,
  MAX_BIRTHDAY_LEAD_DAYS,
  moveBirthdayReminder,
  removeBirthdayReminder,
  setBirthdayReminderTime,
} from '@calendar/core';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button } from './ui/Button.tsx';
import { CONTROL_CLASS } from './ui/buttonStyles.ts';

/**
 * A reminder's time field that saves when it is done with — on blur or
 * Enter, or as it goes away (the dialog closed with Escape, the window
 * closed), never per keystroke. Every keystroke is a whole time to the
 * field ("1" of "19" reads 01:00; a 12-hour clock reads AM until the
 * last segment), and a saved time re-plans at once: for a birthday today
 * a time moved past now stays silent, and the time meant after it fires
 * then. `onCommit` applies the time
 * to the list as last drawn (see `BirthdayReminderList`).
 */
export function ReminderTimeInput({
  label,
  onCommit,
  value,
}: {
  label: string;
  onCommit: (time: string) => Promise<void>;
  value: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  // The typed time not yet saved, for the cleanup and beforeunload, which
  // would read a stale `draft`.
  const pending = useRef<string | null>(null);
  const commitRef = useRef(onCommit);
  useEffect(() => {
    commitRef.current = onCommit;
  }, [onCommit]);
  useEffect(() => {
    // Neither an unmount (Escape closing the dialog) nor a closing window
    // blurs the field first. A window closing waits for the save: its rpc
    // client goes with it and would cut an unfinished save off. Electron
    // cancels a close that beforeunload marks, without asking.
    const holdClose = (event: BeforeUnloadEvent) => {
      const time = pending.current;
      if (time === null) {
        return;
      }
      pending.current = null;
      event.preventDefault();
      // Electron's documented way to cancel a close; Chromium's is the line above.
      // eslint-disable-next-line typescript/no-deprecated -- Electron reads it
      event.returnValue = false;
      void commitRef.current(time).finally(() => window.close());
    };
    window.addEventListener('beforeunload', holdClose);
    return () => {
      window.removeEventListener('beforeunload', holdClose);
      const time = pending.current;
      pending.current = null;
      if (time !== null) {
        void commitRef.current(time);
      }
    };
  }, []);
  const commit = () => {
    const time = pending.current;
    pending.current = null;
    setDraft(null);
    if (time !== null) {
      void commitRef.current(time);
    }
  };
  return (
    <input
      aria-label={label}
      className="rounded-control bg-fill px-2 py-0.5 text-sm text-ink"
      onBlur={commit}
      onChange={(change) => {
        const time = change.target.value;
        if (time) {
          pending.current = time;
          setDraft(time);
        }
      }}
      onKeyDown={(key) => {
        if (key.key === 'Enter') {
          commit();
        }
      }}
      type="time"
      value={draft ?? value}
    />
  );
}

/** The pop-up's value for "Custom…", which is no lead. */
const CUSTOM = 'custom';

/** A pop-up as a button: the control face, as wide as its row gives it. */
const POPUP_CLASS = `h-7 min-w-0 rounded-control px-2 text-sm text-ink ${CONTROL_CLASS}`;

/** A custom lead while it is typed: the number as text (it may be empty), and its unit. */
interface CustomDraft {
  readonly count: string;
  readonly unit: 'days' | 'weeks';
}

/**
 * The fields a custom lead is typed into, in place of the row's pop-up:
 * a number, days or weeks, then Set. Nothing is saved before Set (or
 * Enter): a number half typed is another lead, and every lead re-plans
 * the reminders. A lead another row holds is refused in words.
 */
function CustomLeadFields({
  label,
  leadDays,
  onCancel,
  onSet,
  taken,
}: {
  label: string;
  /** The row's lead, which the fields start from. */
  leadDays: number;
  onCancel: () => void;
  onSet: (leadDays: number) => void;
  /** Whether another reminder already has this lead. */
  taken: (leadDays: number) => boolean;
}) {
  const [draft, setDraft] = useState<CustomDraft>(() => {
    const { count, unit } = birthdayLeadParts(leadDays);
    return { count: String(count), unit };
  });
  const typed = draft.count.trim() === '' ? null : Number(draft.count);
  const lead = typed === null || !Number.isFinite(typed) ? null : birthdayLeadOf(typed, draft.unit);
  const refused = lead !== null && taken(lead);
  const set = () => {
    if (lead !== null && !refused) {
      onSet(lead);
    }
  };
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-2">
      <input
        aria-label={`Custom lead, ${label}`}
        autoFocus
        className="w-14 rounded-control bg-fill px-2 py-0.5 text-sm text-ink"
        max={draft.unit === 'weeks' ? MAX_BIRTHDAY_LEAD_DAYS / 7 : MAX_BIRTHDAY_LEAD_DAYS}
        min={0}
        onChange={(change) => setDraft({ ...draft, count: change.target.value })}
        onKeyDown={(key) => {
          if (key.key === 'Enter') {
            set();
          }
        }}
        type="number"
        value={draft.count}
      />
      <select
        aria-label={`Custom unit, ${label}`}
        className={POPUP_CLASS}
        onChange={(change) =>
          setDraft({ ...draft, unit: change.target.value === 'weeks' ? 'weeks' : 'days' })
        }
        value={draft.unit}
      >
        <option value="days">days</option>
        <option value="weeks">weeks</option>
      </select>
      {/* Left out where Set and Cancel would not fit beside it: the rows around say it. */}
      <span className="text-ink-secondary @max-[18rem]:hidden">before</span>
      <Button disabled={lead === null || refused} onClick={set} size="xs">
        Set
      </Button>
      <Button onClick={onCancel} size="xs">
        Cancel
      </Button>
      {refused && lead !== null ? (
        <span className="basis-full text-xs text-warning" role="status">
          There is already a reminder {leadDaysLabel(lead).toLowerCase()}.
        </span>
      ) : null}
    </span>
  );
}

/**
 * Birthday reminders as rows: when (a pop-up of the named leads and
 * Custom…), at what time, and a button that removes the row; "Add
 * reminder" under them. A lead holds one reminder, so a row's pop-up
 * leaves out the leads the other rows have. A custom lead reads like the
 * named ones once set ("4 days before"). Shared by Settings (everyone,
 * and one person) and the birthday detail in the calendar.
 */
export function BirthdayReminderList({
  disabled = false,
  onChange,
  reminders,
}: {
  disabled?: boolean;
  /** Saves the list; a time field closing its window waits for the promise. */
  onChange: (reminders: ReadonlyArray<BirthdayReminder>) => Promise<unknown> | void;
  reminders: ReadonlyArray<BirthdayReminder>;
}) {
  // The list as last drawn, for a time field saving late (left, or going
  // away). By then a change from elsewhere may have replaced the list — a
  // reset in Settings, an import — and the one from the field's own
  // render would bring it back; a lead no longer there drops the time.
  // Synced in a layout effect: a removed field's unmount runs after it.
  const latest = useRef({ onChange, reminders });
  useLayoutEffect(() => {
    latest.current = { onChange, reminders };
  });
  // The row whose custom lead is being typed, by its lead.
  const [customFor, setCustomFor] = useState<number | null>(null);
  if (customFor !== null && !listedBirthdayLead({ leadDays: customFor }, reminders)) {
    // Render-phase state adjustment (the React "derive from props" pattern):
    // the row went away (another window reset the list). A reminder
    // added at that lead later is not the one being typed into.
    setCustomFor(null);
  }
  // A lead the row already has, or one another row holds, saves nothing.
  const move = (from: number, to: number) => {
    const moved = moveBirthdayReminder(reminders, from, to);
    if (moved) {
      void onChange(moved);
    }
  };
  // A time already there saves nothing: for a person on the general
  // reminders, a save would give them their own list.
  const commitTime = async (lead: BirthdayReminder['leadDays'], time: string) => {
    const current = latest.current;
    const reminder = current.reminders.find((candidate) => candidate.leadDays === lead);
    if (reminder && reminder.time !== time) {
      await current.onChange(setBirthdayReminderTime(current.reminders, lead, time));
    }
  };
  const takenByOther = (own: number, lead: number): boolean =>
    lead !== own && reminders.some((reminder) => reminder.leadDays === lead);
  const free = firstFreeBirthdayLead(reminders);
  return (
    // A container: its rows fit themselves to the width they get, which
    // is a third of the Settings window beside the people, and less in
    // the Alerts lesson's panel.
    <fieldset
      className="@container flex min-w-0 flex-col gap-1"
      data-testid="birthday-reminder-list"
      disabled={disabled}
    >
      {reminders.length === 0 ? (
        <p className="py-1 text-sm text-ink-secondary" data-testid="birthday-reminders-none">
          No reminders.
        </p>
      ) : null}
      {reminders.map(({ leadDays, time }) => {
        const label = leadDaysLabel(leadDays);
        const lower = label.toLowerCase();
        return (
          // A minimum height: the custom fields may wrap in a narrow panel.
          <div className="flex min-h-8 items-center gap-2 text-sm" key={leadDays}>
            {customFor === leadDays ? (
              <CustomLeadFields
                label={lower}
                leadDays={leadDays}
                onCancel={() => setCustomFor(null)}
                onSet={(lead) => {
                  setCustomFor(null);
                  move(leadDays, lead);
                }}
                taken={(lead) => takenByOther(leadDays, lead)}
              />
            ) : (
              <>
                <select
                  aria-label={`Reminder ${lower}`}
                  // Gives way before the time and Remove leave the row.
                  className={`${POPUP_CLASS} w-36 min-w-0`}
                  onChange={(change) => {
                    const picked = change.target.value;
                    if (picked === CUSTOM) {
                      setCustomFor(leadDays);
                      return;
                    }
                    move(leadDays, Number(picked));
                  }}
                  value={String(leadDays)}
                >
                  {BIRTHDAY_LEAD_DAYS.filter((lead) => !takenByOther(leadDays, lead)).map(
                    (lead) => (
                      <option key={lead} value={String(lead)}>
                        {leadDaysLabel(lead)}
                      </option>
                    ),
                  )}
                  {isCustomBirthdayLead(leadDays) ? (
                    <option value={String(leadDays)}>{label}</option>
                  ) : null}
                  <option value={CUSTOM}>Custom…</option>
                </select>
                <label className="flex shrink-0 items-center gap-2 text-ink-secondary">
                  {/* The word goes first where the row has no room for it. */}
                  <span className="@max-[19rem]:hidden">at</span>
                  <ReminderTimeInput
                    label={`Time ${lower}`}
                    onCommit={(next) => commitTime(leadDays, next)}
                    value={time}
                  />
                </label>
                <Button
                  aria-label={`Remove the reminder ${lower}`}
                  className="ml-auto w-6 shrink-0 px-0!"
                  onClick={() => void onChange(removeBirthdayReminder(reminders, leadDays))}
                  size="xs"
                  title="Remove"
                >
                  −
                </Button>
              </>
            )}
          </div>
        );
      })}
      {free === undefined ? null : (
        <div className="flex h-8 items-center">
          <Button
            data-testid="birthday-reminder-add"
            onClick={() => void onChange(addBirthdayReminder(reminders, free))}
            size="xs"
          >
            Add reminder
          </Button>
        </div>
      )}
    </fieldset>
  );
}
