import {
  type BirthdayOccurrence,
  calendarTaskKey,
  eventIdentity,
  type EventRecord,
  type MonthWeekChip,
  monthWeekLayout,
  monthWeekSpans,
  type TaskRecord,
  type Temporal,
} from '@calendar/core';

// A week's chips: each day's events (all-day first), then birthdays, then
// tasks, as on the Mac. Events lead because they carry the calendar's
// color, so a day full of tasks pushes none of them into "+N". An item on
// several days of the week is one chip across them (core `monthWeek`).
export type WeekItem =
  | { readonly birthday: BirthdayOccurrence; readonly kind: 'birthday' }
  | { readonly event: EventRecord; readonly kind: 'event' }
  | { readonly kind: 'task'; readonly task: TaskRecord };

const weekItemKey = (item: WeekItem): string =>
  item.kind === 'event'
    ? `event:${eventIdentity(item.event)}`
    : item.kind === 'birthday'
      ? `birthday:${item.birthday.record.id}:${item.birthday.date}`
      : calendarTaskKey(item.task);

/** What the month list groups once for the days it loads, as a week reads it. */
export interface WeekSource {
  readonly birthdaysByDay: ReadonlyMap<string, ReadonlyArray<BirthdayOccurrence>>;
  readonly eventsByDay: ReadonlyMap<string, ReadonlyArray<EventRecord>>;
  readonly tasksByDay: ReadonlyMap<string, ReadonlyArray<TaskRecord>>;
  readonly today: string;
  /** Overdue and undated tasks: they lead today's cell until they are done. */
  readonly todayTasks: ReadonlyArray<TaskRecord>;
}

export interface WeekDay {
  readonly birthdays: ReadonlyArray<BirthdayOccurrence>;
  readonly date: Temporal.PlainDate;
  readonly events: ReadonlyArray<EventRecord>;
  readonly iso: string;
  readonly isToday: boolean;
  readonly tasks: ReadonlyArray<TaskRecord>;
}

export interface WeekChip extends MonthWeekChip<WeekItem> {
  /**
   * In the calendar's tint from edge to edge: an all-day event, and any
   * event on more than one day, which reads as one line only when filled.
   * A timed event on a single day is a dot and its title, as on the Mac.
   */
  readonly filled: boolean;
  /** The event is on the Sunday before too: the chip's left end stays square. */
  readonly fromBefore: boolean;
  /** The event is on the Monday after too: the chip's right end stays square. */
  readonly intoNext: boolean;
  /** Unique in its week. */
  readonly key: string;
}

/** The week starting on `monday`: its days, the chips its `lanes` hold and each column's "+N". */
export const weekChips = (
  monday: Temporal.PlainDate,
  source: WeekSource,
  lanes: number,
): {
  readonly chips: ReadonlyArray<WeekChip>;
  readonly days: ReadonlyArray<WeekDay>;
  readonly more: ReadonlyArray<number>;
} => {
  const days = Array.from({ length: 7 }, (_, index): WeekDay => {
    const date = monday.add({ days: index });
    const iso = date.toString();
    const isToday = iso === source.today;
    return {
      birthdays: source.birthdaysByDay.get(iso) ?? [],
      date,
      events: source.eventsByDay.get(iso) ?? [],
      iso,
      isToday,
      tasks: (isToday ? source.todayTasks : []).concat(source.tasksByDay.get(iso) ?? []),
    };
  });
  const layout = monthWeekLayout(
    monthWeekSpans(
      days.map((day): ReadonlyArray<WeekItem> => [
        ...day.events.map((event): WeekItem => ({ event, kind: 'event' })),
        ...day.birthdays.map((birthday): WeekItem => ({ birthday, kind: 'birthday' })),
        ...day.tasks.map((task): WeekItem => ({ kind: 'task', task })),
      ]),
      weekItemKey,
    ),
    lanes,
  );
  const onDay = (date: Temporal.PlainDate, event: EventRecord): boolean => {
    const key = eventIdentity(event);
    return (source.eventsByDay.get(date.toString()) ?? []).some(
      (other) => eventIdentity(other) === key,
    );
  };
  return {
    chips: layout.chips.map((chip): WeekChip => {
      const { item } = chip;
      const fromBefore =
        item.kind === 'event' &&
        chip.first === 0 &&
        onDay(monday.subtract({ days: 1 }), item.event);
      const intoNext =
        item.kind === 'event' && chip.last === 6 && onDay(monday.add({ days: 7 }), item.event);
      return {
        ...chip,
        filled:
          item.kind === 'event' &&
          (item.event.isAllDay || chip.last > chip.first || fromBefore || intoNext),
        fromBefore,
        intoNext,
        key: `${weekItemKey(item)}:${String(chip.first)}`,
      };
    }),
    days,
    more: layout.more,
  };
};
