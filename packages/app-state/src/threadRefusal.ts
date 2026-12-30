import type { ReminderChange } from '@calendar/ai';
import {
  isTaskMoveLossy,
  type ItemKind,
  type RecurringScope,
  taskMoveLossSummary,
} from '@calendar/core';
import { applyAlarmChange } from './draftExtras.ts';
import type { OpenedOccurrence } from './eventForm.ts';
import { recurringTimesError, repeatScopeError } from './eventSave.ts';
import type { QuickAddItem } from './quickAddItem.ts';
import { recurrenceKey } from './repeatState.ts';
import type { ReminderFields } from './taskEditorModel.ts';

/**
 * What a stored event can take from a turn. A new item takes whatever
 * the words say; a saved one is bound by where it lives and, for a
 * series, by the scope the form is at — the rules Save checks, asked
 * here before a turn lands, so what cannot be saved is never shown as
 * if it were done.
 */
export interface TurnLimits {
  /** The event's calendar takes a guest list (an Apple calendar's does not: none added, none taken off). */
  readonly canInvite: boolean;
  /**
   * The event can go to another calendar here: a series moves as a whole,
   * so at "This event" or "This and following" its calendar stays, as the
   * form's picker does.
   */
  readonly canMoveCalendar: boolean;
  /**
   * How the event repeats can be changed here: a stored series whose rule
   * the app holds. Not a single stored event (an update cannot give it a
   * rule), nor a series read through from Apple.
   */
  readonly repeatEditable: boolean;
  /** A stored series: the occurrence as the form opened it, and the scope it is at. */
  readonly series?:
    | {
        readonly opened: OpenedOccurrence;
        readonly scope: RecurringScope;
      }
    | undefined;
}

/**
 * Why a turn that gives a to-do a time cannot be taken where its list
 * keeps none, or undefined. A Google task has a due day only: Save sends
 * no time, so a card that showed one would promise what is never
 * written. Only a turn that changes the time — one the draft already
 * carries (a first phrase's, kept for a list that holds it) is not this
 * turn's.
 */
export const todoTimeRefusal = (
  before: QuickAddItem,
  after: QuickAddItem,
  keepsTime: boolean,
): string | undefined =>
  !keepsTime &&
  after.kind === 'task' &&
  after.prefill.time !== undefined &&
  (before.kind !== 'task' || before.prefill.time !== after.prefill.time)
    ? 'This list keeps a due day only — a time can’t be saved here.'
    : undefined;

/**
 * Why a turn that gives a to-do an alert cannot be taken where its list
 * keeps none, or undefined. Only a Reminders list holds alerts: a Google
 * task's Save sends none, so a card that showed one would promise what is
 * never written. A turn that only takes alerts off promises nothing.
 */
export const todoAlertRefusal = (
  after: QuickAddItem,
  alerts: boolean,
  keepsAlerts: boolean,
): string | undefined =>
  alerts && !keepsAlerts && after.kind === 'task'
    ? 'This list keeps no alerts — an alert can’t be saved here.'
    : undefined;

/**
 * Why a turn that changes a to-do's repeat cannot be taken, or undefined.
 * Only a turn that changes the rule counts: one the draft already carries
 * is not this turn's.
 *
 * - A saved reminder whose rule the form cannot show (`editable` false:
 *   "change it in Reminders") keeps that rule: Save never writes another,
 *   so no turn may promise one, or take it off.
 * - Only a Reminders list holds a repeat (`kept`): a Google task's Save
 *   sends none, so a card that showed one would promise a to-do that
 *   comes back, and it never would. A turn that takes the repeat off
 *   promises nothing.
 */
export const todoRepeatRefusal = (
  before: QuickAddItem,
  after: QuickAddItem,
  rule: { readonly editable: boolean; readonly kept: boolean },
): string | undefined => {
  if (
    after.kind !== 'task' ||
    recurrenceKey(before.prefill.recurrence) === recurrenceKey(after.prefill.recurrence)
  ) {
    return undefined;
  }
  if (!rule.editable) {
    return 'How this reminder repeats can’t be changed here.';
  }
  return !rule.kept && after.prefill.recurrence !== undefined
    ? 'This list keeps no repeat — a repeat can’t be saved here.'
    : undefined;
};

/**
 * Why a turn cannot give a to-do what where it lands keeps none of — a
 * time, an alert, a repeat — or a rule the form cannot show, or undefined.
 * `lands` is the kind the to-do lands as: an event where the form offers
 * no to-do kind for it (no list at all, or none loaded yet), which keeps
 * them all; a Google task, which keeps no repeat; or a reminder. A time and
 * alerts are asked of the list the draft holds (`timed`): a to-do the turn
 * makes of an event is asked about them by the kind switch instead.
 */
export const todoKeepsRefusal = (
  before: QuickAddItem,
  after: QuickAddItem,
  {
    alerts,
    editable,
    lands,
    timed,
  }: {
    readonly alerts: boolean;
    readonly editable: boolean;
    readonly lands: ItemKind;
    readonly timed: boolean;
  },
): string | undefined =>
  lands === 'event'
    ? undefined
    : (todoTimeRefusal(before, after, timed) ??
      todoAlertRefusal(after, alerts, timed) ??
      todoRepeatRefusal(before, after, { editable, kept: lands === 'reminder' }));

/** What a to-do draft holds that only a Reminders list keeps. */
export interface ReminderOnly {
  readonly alarms: number;
  readonly dueTime: boolean;
  readonly priority: boolean;
  readonly recurrence: boolean;
}

/**
 * What a to-do holds that only a Reminders list keeps, once a turn made
 * its item `after`: the Reminders-only fields it has, with the alerts
 * the turn itself takes off or adds counted, and the repeat its item
 * has. "Put it on Errands without alerts" leaves no alert to lose, so it
 * is a move like any other.
 */
export const reminderOnlyAfter = (
  fields: ReminderFields | undefined,
  after: QuickAddItem,
  reminders: ReminderChange | undefined,
): ReminderOnly => {
  const alarms = fields?.alarms ?? [];
  return {
    alarms: (reminders ? applyAlarmChange(alarms, reminders).alarms : alarms).length,
    dueTime: after.kind === 'task' && after.prefill.time !== undefined,
    priority: fields?.priority !== undefined,
    recurrence: after.kind === 'task' && after.prefill.recurrence !== undefined,
  };
};

/** A to-do going to the list a turn names. */
export interface TodoMove {
  /** It is on a Reminders list now. */
  readonly fromReminders: boolean;
  /** The list the turn names, as the picker calls it. */
  readonly name: string;
  /** It is a stored to-do: Save asks before it moves one. */
  readonly stored: boolean;
  /** The named list is a Reminders list. */
  readonly toReminders: boolean;
}

/**
 * Why a turn that names a Google list for a new reminder cannot be taken,
 * or undefined: its time of day, alerts, priority and repeat have no home
 * there, and Save would write the to-do without them. By hand the Task |
 * Reminder switch asks before it lets them go (`switchEditorMode`); words
 * have no such question, so the turn says what would go and where the
 * question is asked. A stored reminder is not held here: its move is
 * asked at Save.
 */
export const todoMoveRefusal = (held: ReminderOnly, move: TodoMove): string | undefined => {
  if (move.stored || !move.fromReminders || move.toReminders) {
    return undefined;
  }
  // A new to-do holds no alert at a place: only Reminders sets one.
  const loss = { ...held, leavesParent: false, locationAlarms: 0, subtasksUnnested: 0, url: false };
  const summary = taskMoveLossSummary(loss, `Moving it to ${move.name}`);
  return isTaskMoveLossy(loss) && summary ? `${summary} Choose “Task” to move it.` : undefined;
};

/**
 * Why a turn that changes the guests cannot be taken where the calendar
 * takes no guest list, or undefined: invited or taken off, either is a
 * list such a calendar's write refuses — and its form shows none, so a
 * card that listed them would promise what is never written.
 */
export const guestsRefusal = (guests: boolean, canInvite: boolean): string | undefined =>
  guests && !canInvite ? 'This calendar’s guests can’t be changed here.' : undefined;

/**
 * Whether guests a turn changes can be saved: in the calendar the turn
 * names (`named`), else where the draft is (`own`) — and, for a stored
 * event, in the calendar it is stored in too (`stored`). Save writes a
 * stored event's changes there before it moves it, and a calendar that
 * takes no guest list refuses the whole update: "move it to Work and
 * invite Anna" said to an Apple event would open a draft Save turns down.
 */
export const turnInvites = ({
  named,
  own,
  stored,
}: {
  readonly named: boolean | undefined;
  readonly own: boolean;
  readonly stored: boolean | undefined;
}): boolean => (named ?? own) && (stored ?? true);

const ruleOf = (item: QuickAddItem): string =>
  recurrenceKey(item.kind === 'event' ? item.prefill.recurrence : undefined);

/** An event's time fields, as a turn compares them. */
const timesOf = (item: QuickAddItem): string =>
  item.kind === 'event'
    ? [
        item.prefill.date,
        item.prefill.endDate ?? item.prefill.date,
        item.prefill.isAllDay,
        item.prefill.startTime,
        item.prefill.endTime,
      ].join('|')
    : '';

/**
 * Why a turn on a stored event cannot be taken, in the sentence Save
 * would refuse it with, or undefined: a changed rule where none can be
 * written or at "This event"; what a series' times may not change to;
 * guests where the calendar holds none — invited or taken off, since
 * either is a guest list such a calendar's write refuses; another
 * calendar (`moves`) for a part of a series.
 */
export const turnRefusal = (
  before: QuickAddItem,
  after: QuickAddItem,
  guests: boolean,
  limits: TurnLimits,
  moves = false,
): string | undefined => {
  const ruleChanged = ruleOf(before) !== ruleOf(after);
  if (ruleChanged && !limits.repeatEditable) {
    return 'How this event repeats can’t be changed here.';
  }
  const { series } = limits;
  const seriesError =
    series === undefined
      ? undefined
      : (repeatScopeError({ dirty: ruleChanged, isRecurring: true, scope: series.scope }) ??
        (after.kind === 'event'
          ? recurringTimesError({
              date: after.prefill.date,
              endDate: after.prefill.endDate ?? after.prefill.date,
              isAllDay: after.prefill.isAllDay,
              opened: series.opened,
              scope: series.scope,
              // What this turn changed: Save checks the form as a whole.
              timesChanged: timesOf(before) !== timesOf(after),
            })
          : undefined));
  return (
    seriesError ??
    guestsRefusal(guests, limits.canInvite) ??
    (moves && !limits.canMoveCalendar ? 'Choose “All events” to move a series.' : undefined)
  );
};
