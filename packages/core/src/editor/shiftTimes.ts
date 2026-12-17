import { DRAG_SNAP_MINUTES } from '../time/dragMath.ts';
import { Temporal } from '../time/temporal.ts';
import type { EditorTimeFields } from './eventDraft.ts';

/**
 * What a drag does to a draft's times: a `move` shifts all of it, a
 * `resize` its end alone. An all-day draft has no minutes to shift.
 */
export interface DraftShift {
  readonly days: number;
  readonly kind: 'move' | 'resize';
  readonly minutes: number;
}

/** An end at midnight, as the editor's one-day events write it (`slotTimes`). */
const DAY_END = '23:59';

const wallClock = (date: string, time: string): Temporal.PlainDateTime =>
  Temporal.PlainDate.from(date).toPlainDateTime(Temporal.PlainTime.from(time));

/** The last row of a day a draft can start in. */
const LAST_START = 24 * 60 - DRAG_SNAP_MINUTES;

/**
 * How far a move may go in minutes: its start stays on its day. The days
 * of a drag are counted apart (`DraftShift.days`), and a start carried over
 * midnight would leave the days on screen, or the days a rule names.
 */
export const minutesWithinDay = (startTime: string, minutes: number): number => {
  const { hour, minute } = Temporal.PlainTime.from(startTime);
  const start = hour * 60 + minute;
  // Started later than the last row: it stays there, or moves up.
  return Math.min(Math.max(minutes, -start), Math.max(LAST_START - start, 0));
};

/**
 * The editor's fields after a drag, in wall-clock time as the fields are:
 * the draft keeps its length as it moves, and a resized one at least a
 * quarter hour, or its first day. Undefined while a field is half typed:
 * there is nothing whole to shift.
 */
export const shiftEditorTimes = (
  fields: EditorTimeFields,
  shift: DraftShift,
): (EditorTimeFields & { readonly endDate: string }) | undefined => {
  try {
    const { date, startTime } = fields;
    const endDate = fields.endDate ?? date;
    const startDays = shift.kind === 'move' ? shift.days : 0;
    if (fields.isAllDay) {
      const first = Temporal.PlainDate.from(date).add({ days: startDays });
      const last = Temporal.PlainDate.from(endDate).add({ days: shift.days });
      return {
        ...fields,
        date: first.toString(),
        endDate: (Temporal.PlainDate.compare(last, first) < 0 ? first : last).toString(),
      };
    }
    const start = wallClock(date, startTime)
      .add({ days: startDays })
      .add({ minutes: shift.kind === 'move' ? shift.minutes : 0 });
    const atDayEnd = fields.endTime === DAY_END;
    const dragged = wallClock(endDate, fields.endTime)
      .add({ minutes: atDayEnd ? 1 : 0 })
      .add({ days: shift.days })
      .add({ minutes: shift.minutes });
    const shortest = start.add({ minutes: DRAG_SNAP_MINUTES });
    const end =
      shift.kind === 'resize' && Temporal.PlainDateTime.compare(dragged, shortest) < 0
        ? shortest
        : dragged;
    const atMidnight = end.hour === 0 && end.minute === 0;
    const dayBefore = end.toPlainDate().subtract({ days: 1 });
    // A one-day event's midnight, and that of a longer one written so.
    const endsItsDay = atMidnight && (atDayEnd || dayBefore.equals(start.toPlainDate()));
    return {
      ...fields,
      date: start.toPlainDate().toString(),
      endDate: (endsItsDay ? dayBefore : end.toPlainDate()).toString(),
      endTime: endsItsDay ? DAY_END : end.toPlainTime().toString({ smallestUnit: 'minute' }),
      startTime: start.toPlainTime().toString({ smallestUnit: 'minute' }),
    };
  } catch {
    return undefined;
  }
};
