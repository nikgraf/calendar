import { buildMonthGrid, Temporal, weekRun } from '@calendar/core';
import { useState } from 'react';
import { IconButton } from '../../ui/IconButton.tsx';
import { ChevronLeftIcon, ChevronRightIcon } from '../../ui/icons.tsx';

const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

/**
 * The sidebar's month at a glance: the days the main view shows are
 * highlighted (a rolled week crosses two rows), today filled, and a day
 * click picks it. It can be browsed away from the focused month until the
 * calendar is sent somewhere (`jump`: Today, the arrows) or enters another
 * month (the sidebar keys it by the focused one).
 */
export function MiniMonth({
  focused,
  jump,
  onPick,
  today,
  visible,
}: {
  focused: Temporal.PlainDate;
  /** How often the calendar was sent to a day (`MonthJump.count`). */
  jump: number;
  onPick: (date: Temporal.PlainDate) => void;
  today: Temporal.PlainDate;
  /** The main view's first and last day; null highlights nothing (the month view). */
  visible: { readonly end: Temporal.PlainDate; readonly start: Temporal.PlainDate } | null;
}) {
  // The month browsed to, until the next jump.
  const [browsed, setBrowsed] = useState<{
    readonly jump: number;
    readonly month: Temporal.PlainYearMonth;
  } | null>(null);
  const shown = browsed?.jump === jump ? browsed.month : Temporal.PlainYearMonth.from(focused);
  const weeks = buildMonthGrid(shown, today);
  return (
    <div className="flex flex-col gap-1.5 px-3.5 pt-2 pb-3">
      <div className="flex items-center justify-between pl-1">
        <span className="text-sm font-semibold">
          {/* Through a PlainDate: the polyfill refuses to format an iso8601 PlainYearMonth. */}
          {shown
            .toPlainDate({ day: 1 })
            .toLocaleString('en-US', { month: 'long', year: 'numeric' })}
        </span>
        <span className="flex">
          <IconButton
            label="Previous month"
            onClick={() => setBrowsed({ jump, month: shown.subtract({ months: 1 }) })}
            size="sm"
          >
            <ChevronLeftIcon size={14} />
          </IconButton>
          <IconButton
            label="Next month"
            onClick={() => setBrowsed({ jump, month: shown.add({ months: 1 }) })}
            size="sm"
          >
            <ChevronRightIcon size={14} />
          </IconButton>
        </span>
      </div>
      <div className="grid grid-cols-7 text-center text-[10.5px] font-medium text-ink-secondary">
        {WEEKDAYS.map((day, index) => (
          <span key={`${day}${String(index)}`}>{day}</span>
        ))}
      </div>
      <div className="flex flex-col gap-px">
        {weeks.map((week) => {
          const [first] = week;
          if (!first) {
            return null;
          }
          const run = visible ? weekRun(week, visible.start, visible.end) : null;
          return (
            <div className="grid grid-cols-7" key={first.date.toString()}>
              {run ? (
                <span
                  aria-hidden
                  className="rounded-control bg-selection"
                  style={{ gridColumn: `${run.from + 1} / ${run.to + 2}`, gridRow: 1 }}
                />
              ) : null}
              {week.map((day, column) => (
                <button
                  aria-label={day.date.toLocaleString('en-US', {
                    day: 'numeric',
                    month: 'long',
                    weekday: 'long',
                  })}
                  className="flex h-6.5 items-center justify-center"
                  data-in-view={run && column >= run.from && column <= run.to ? true : undefined}
                  data-testid={`mini-day-${day.date.toString()}`}
                  key={day.date.toString()}
                  onClick={() => onPick(day.date)}
                  // The highlight shares the row's one grid line, under the days.
                  style={{ gridColumn: column + 1, gridRow: 1 }}
                  type="button"
                >
                  <span
                    className={`flex size-5.5 items-center justify-center rounded-full text-xs ${
                      day.isToday
                        ? 'bg-primary font-semibold text-on-primary'
                        : day.inMonth
                          ? 'text-ink'
                          : 'text-ink-secondary'
                    }`}
                  >
                    {day.date.day}
                  </span>
                </button>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}
