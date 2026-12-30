import {
  type DraftOccurrence,
  type MonthJump,
  type MonthWeeks,
  useAwaitingReply,
  useShadedWeekdays,
} from '@calendar/app-state';
import {
  type BirthdayOccurrence,
  birthdayChipLabel,
  calendarTaskKey,
  eventIdentity,
  type EventRecord,
  formatClockTime,
  groupByDate,
  groupEventsByDay,
  isShadedDay,
  MONTH_SCROLL_ROWS,
  monthCellChips,
  monthCellLabel,
  monthScrollWeek,
  monthScrollWindow,
  overdueLabel,
  partitionCalendarTasks,
  taskCalendarDate,
  taskChipLabel,
  type TaskRecord,
  taskRepeats,
  Temporal,
} from '@calendar/core';
import { useMemo, useRef } from 'react';
import type { ColorLookup } from './colors.ts';
import { EnvelopeIcon } from '../ui/icons.tsx';
import { isElement } from '../ui/domTargets.ts';
import { firstClicksOnly } from '../ui/firstClick.ts';
import { DraftMonthChip } from './DraftBlock.tsx';
import { TaskCheck } from './TaskCheck.tsx';
import { eventLook, lookColors, stripes, useTint } from './tint.ts';
import { useMonthScroll } from './useMonthScroll.ts';

// A cell's height around its chips: the padding (4 + 4), the bottom
// hairline and the day number's line. Each chip takes 16 px and the 2 px
// gap above it; the "+N more" line 12 px and its gap.
const CELL_CHROME_PX = 29;
const CHIP_SLOT_PX = 18;
const MORE_LINE_PX = 14;

// A cell's items: the editor's drafts on the day and where the focused
// one was, then the day's events (all-day first), then birthdays, then
// tasks. A cell shows as many chips as its height holds, and "+N more"
// only for what does not fit. Drafts lead because they are what the editor
// beside is making: "+N more" hides everything else first. Events come next because they carry the
// calendar's color and are what the month grid showed before; a day full
// of tasks must not push them into "+N more". Each chip opens its own
// item (a draft's focuses it in the editor); the cell (and "+N more")
// opens the day.
type CellItem =
  | { readonly birthday: BirthdayOccurrence; readonly kind: 'birthday' }
  | { readonly draft: DraftOccurrence; readonly kind: 'draft' }
  | { readonly event: EventRecord; readonly kind: 'event' }
  | { readonly kind: 'task'; readonly task: TaskRecord };

const CHIP =
  'flex h-4 w-full shrink-0 items-center gap-1 truncate rounded-event px-1 text-left text-[11px] leading-4';

export function MonthView({
  birthdays,
  colorOf,
  drafts,
  events,
  focused,
  jump,
  listColorOf,
  onBirthdayClick,
  onDraftClick,
  onEventClick,
  onSelectDay,
  onShowMonth,
  onTaskClick,
  onToggleTask,
  onWeeks,
  overdue,
  selectedKey,
  tasks,
  timeZone,
  today: todayIso,
}: {
  birthdays: ReadonlyArray<BirthdayOccurrence>;
  colorOf: ColorLookup;
  /**
   * The editor's drafts, one per occurrence in the month, and where the
   * focused one was. The free slots a finder phrase offers stay in the
   * editor's chips: a cell has no hours to put them beside.
   */
  drafts: ReadonlyArray<DraftOccurrence>;
  events: ReadonlyArray<EventRecord>;
  /** The titled day: its month is the one in view. */
  focused: Temporal.PlainDate;
  /** The last time the view was sent to `focused`: the list moves to it (core `monthScrollJump`). */
  jump: MonthJump;
  listColorOf: (task: TaskRecord) => string | undefined;
  onBirthdayClick: (birthday: BirthdayOccurrence) => void;
  /** A draft's chip was clicked: the editor focuses that draft. */
  onDraftClick: (draftId: string) => void;
  onEventClick: (event: EventRecord) => void;
  onSelectDay: (date: Temporal.PlainDate) => void;
  /** Scrolling brought another month into view: it takes the title. */
  onShowMonth: (month: Temporal.PlainYearMonth) => void;
  onTaskClick: (task: TaskRecord) => void;
  onToggleTask: (task: TaskRecord) => void;
  /** The weeks on screen changed (the navigation places a new item against them). */
  onWeeks: (weeks: MonthWeeks) => void;
  /** Open tasks due before today; listed on today's cell, not on their past day. */
  overdue: ReadonlyArray<TaskRecord>;
  /** `calendarId:id` of the event open in the side panel. */
  selectedKey: string | undefined;
  tasks: ReadonlyArray<TaskRecord>;
  timeZone: string;
  today: string;
}) {
  const tintOf = useTint();
  const awaitingReply = useAwaitingReply();
  const shaded = useShadedWeekdays();
  const yearMonth = Temporal.PlainYearMonth.from(focused);
  const { base, rowHeight, rows, scrollerRef } = useMonthScroll({
    focused,
    jump,
    onShowMonth,
    onWeeks,
  });

  // One pass over each kind for the days the navigation loads, not one
  // filter + sort per cell, nor one per row scrolled into view.
  const { days: windowDays, first: windowFirst } = monthScrollWindow(yearMonth);
  const windowKey = windowFirst.toString();
  const { draftsByDay, eventsByDay, tracesByDay } = useMemo(() => {
    const cellDays = Array.from({ length: windowDays }, (_, index) =>
      Temporal.PlainDate.from(windowKey).add({ days: index }),
    );
    return {
      // Grouped apart, as grouping sorts a day by time: the drafts lead a
      // cell, the trace of where the focused one was follows them.
      draftsByDay: groupEventsByDay(
        drafts.filter((draft) => draft.kind === 'draft'),
        cellDays,
        timeZone,
      ),
      eventsByDay: groupEventsByDay(events, cellDays, timeZone),
      tracesByDay: groupEventsByDay(
        drafts.filter((draft) => draft.kind === 'was'),
        cellDays,
        timeZone,
      ),
    };
  }, [drafts, events, timeZone, windowDays, windowKey]);
  const calendarTasks = partitionCalendarTasks([...tasks, ...overdue], todayIso, timeZone);
  const tasksByDay = groupByDate(calendarTasks.allDay.concat(calendarTasks.timed), (task) =>
    taskCalendarDate(task, todayIso, timeZone),
  );
  // Overdue and undated tasks lead today's cell until they are done.
  const todayTasks = calendarTasks.overdue.concat(calendarTasks.undated);
  const overdueKeys = new Set(calendarTasks.overdue.map(calendarTaskKey));
  const birthdaysByDay = groupByDate(birthdays, (birthday) => birthday.date);

  // Whether the press under way began on a chip or its checkbox: let go on
  // the cell around it, it was given up and must not open the day.
  const pressedChipRef = useRef(false);
  const onCellPointerDown = (press: React.PointerEvent) => {
    pressedChipRef.current =
      isElement(press.target) &&
      press.target.closest('button, [role="button"]') !== press.currentTarget;
  };

  const chip = (item: CellItem) => {
    if (item.kind === 'draft') {
      return (
        <DraftMonthChip
          className={CHIP}
          key={`draft:${item.draft.key}`}
          occurrence={item.draft}
          onClick={onDraftClick}
          timeZone={timeZone}
        />
      );
    }
    if (item.kind === 'task') {
      const { task } = item;
      const done = task.status === 'completed';
      const isOverdue = overdueKeys.has(calendarTaskKey(task));
      // The list accent only where the lane draws one: a colored
      // Reminders list. Google lists stay neutral.
      const listColor = listColorOf(task);
      return (
        <span
          className={`${CHIP} bg-fill ${isOverdue ? 'text-danger' : 'text-ink'}`}
          data-overdue={isOverdue ? '' : undefined}
          key={calendarTaskKey(task)}
          title={isOverdue ? `${task.title} · ${overdueLabel(task, todayIso)}` : task.title}
        >
          <TaskCheck
            aria-label={done ? `Reopen task ${task.title}` : `Complete task ${task.title}`}
            checked={done}
            listColor={listColor}
            onClick={(mouse) => {
              mouse.stopPropagation();
              onToggleTask(task);
            }}
            overdue={isOverdue}
            size="month"
          />
          <button
            className={`min-w-0 flex-1 truncate text-left ${
              done ? 'text-ink-secondary line-through' : ''
            }`}
            onClick={(mouse) => {
              mouse.stopPropagation();
              onTaskClick(task);
            }}
            type="button"
          >
            {taskChipLabel(task, { overdue: isOverdue, repeats: taskRepeats(task) })}
          </button>
        </span>
      );
    }
    if (item.kind === 'birthday') {
      const { birthday } = item;
      const label = birthdayChipLabel(birthday);
      return (
        <button
          className={`${CHIP} bg-event-blush text-on-event-blush`}
          data-birthday={birthday.record.id}
          key={`birthday:${birthday.record.id}:${birthday.date}`}
          onClick={(mouse) => {
            mouse.stopPropagation();
            onBirthdayClick(birthday);
          }}
          title={label}
          type="button"
        >
          <span className="truncate">{label}</span>
        </button>
      );
    }
    const { event } = item;
    const color = colorOf(event);
    const tint = tintOf(color);
    const look = eventLook(event, awaitingReply(event));
    const selected = selectedKey === eventIdentity(event);
    const { fill, text } = lookColors(tint, look);
    return (
      <button
        className={`${CHIP} ${selected ? 'ring-2 ring-primary' : ''}`}
        data-color={color}
        data-selected={selected ? '' : undefined}
        key={eventIdentity(event)}
        onClick={(mouse) => {
          mouse.stopPropagation();
          onEventClick(event);
        }}
        style={
          event.isAllDay
            ? {
                backgroundColor: fill,
                backgroundImage: look.tentative ? stripes(tint.edge) : undefined,
                color: text,
              }
            : { color: look.declined ? text : 'var(--text)' }
        }
        title={event.title}
        type="button"
      >
        {event.isAllDay ? null : (
          <>
            <span
              aria-hidden
              className="size-1.5 shrink-0 rounded-full"
              style={{ backgroundColor: tint.edge }}
            />
            <span className="shrink-0 text-ink-secondary">
              {formatClockTime(event.startUtc, timeZone)}
            </span>
          </>
        )}
        {look.awaiting ? (
          <EnvelopeIcon
            aria-label="Awaiting your reply"
            className="shrink-0"
            role="img"
            size={11}
          />
        ) : null}
        <span className={`truncate ${look.declined ? 'line-through' : ''}`}>{event.title}</span>
      </button>
    );
  };

  const room = {
    fits: Math.floor((rowHeight - CELL_CHROME_PX) / CHIP_SLOT_PX),
    fitsWithMore: Math.floor((rowHeight - CELL_CHROME_PX - MORE_LINE_PX) / CHIP_SLOT_PX),
  };

  const cell = (date: Temporal.PlainDate) => {
    const iso = date.toString();
    const isToday = iso === todayIso;
    const inMonth = date.month === yearMonth.month && date.year === yearMonth.year;
    const dayEvents = eventsByDay.get(iso) ?? [];
    const dayBirthdays = birthdaysByDay.get(iso) ?? [];
    const dayTasks = (isToday ? todayTasks : []).concat(tasksByDay.get(iso) ?? []);
    const items: ReadonlyArray<CellItem> = [
      ...(draftsByDay.get(iso) ?? [])
        .concat(tracesByDay.get(iso) ?? [])
        .map((draft): CellItem => ({ draft, kind: 'draft' })),
      ...dayEvents.map((event): CellItem => ({ event, kind: 'event' })),
      ...dayBirthdays.map((birthday): CellItem => ({ birthday, kind: 'birthday' })),
      ...dayTasks.map((task): CellItem => ({ kind: 'task', task })),
    ];
    const { more, shown } = monthCellChips(items.length, room);
    const weekend = isShadedDay(shaded, date);
    return (
      // A div, not a button: the chips inside are buttons of their own.
      <div
        aria-label={monthCellLabel(date, {
          birthdays: dayBirthdays.length,
          events: dayEvents.length,
          tasks: dayTasks.length,
        })}
        // A weekend day outside the month keeps the weekend shade; its
        // dimmed number already says it is outside.
        className={`flex min-h-0 cursor-default flex-col items-stretch gap-0.5 overflow-hidden border-r border-b border-hairline p-1 text-left -outline-offset-3 ${
          weekend ? 'bg-weekend' : inMonth ? 'bg-surface' : 'bg-surface-subtle'
        } hover:bg-selection`}
        data-day={iso}
        data-weekend={weekend ? 'true' : undefined}
        key={iso}
        onClick={(mouse) => {
          // A click without a press (VoiceOver, a script) has no detail.
          if (mouse.detail === 0 || !pressedChipRef.current) {
            onSelectDay(date);
          }
        }}
        onKeyDown={(key) => {
          if (key.target === key.currentTarget && (key.key === 'Enter' || key.key === ' ')) {
            key.preventDefault();
            onSelectDay(date);
          }
        }}
        onPointerDown={onCellPointerDown}
        role="button"
        tabIndex={0}
      >
        {/* The first of a month names it: the list runs on past its end. */}
        <span
          className={`flex h-5 shrink-0 items-center gap-1 self-start text-xs font-semibold ${
            inMonth ? 'text-ink-secondary' : 'text-ink-secondary/70'
          }`}
        >
          {date.day === 1 ? <span>{date.toLocaleString('en-US', { month: 'short' })}</span> : null}
          <span
            className={
              isToday
                ? 'flex size-5 items-center justify-center rounded-full bg-primary text-on-primary'
                : undefined
            }
          >
            {date.day}
          </span>
        </span>
        {items.slice(0, shown).map(chip)}
        {more > 0 ? (
          <span className="h-3 shrink-0 px-1 text-[10px] leading-3 text-ink-secondary">
            +{more} more
          </span>
        ) : null}
      </div>
    );
  };

  return (
    // A ticked to-do moves below the others: a double click's second would tick the next.
    <div
      className="flex min-h-0 flex-1 flex-col"
      data-testid="month-grid"
      onClickCapture={firstClicksOnly}
    >
      <div className="grid shrink-0 grid-cols-7 border-b border-hairline bg-surface">
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((label) => (
          <div className="px-2 py-1.5 text-xs font-medium text-ink-secondary" key={label}>
            {label}
          </div>
        ))}
      </div>
      {/* Scrolls natively, then settles on a week; only the rows near the
          viewport are drawn, each where it sits in the whole list. The
          scroll bar keeps its room when a jump stops a coasting trackpad. */}
      <div
        className="min-h-0 flex-1 overflow-y-auto [overflow-anchor:none] [scrollbar-gutter:stable]"
        data-testid="month-scroller"
        ref={scrollerRef}
      >
        <div className="relative" style={{ height: MONTH_SCROLL_ROWS * rowHeight }}>
          {rowHeight > 0
            ? rows.map((row) => {
                const monday = monthScrollWeek(base, row);
                return (
                  <div
                    className="absolute inset-x-0 grid grid-cols-7"
                    data-week={monday.toString()}
                    key={monday.toString()}
                    style={{ height: rowHeight, top: row * rowHeight }}
                  >
                    {Array.from({ length: 7 }, (_, index) => cell(monday.add({ days: index })))}
                  </div>
                );
              })
            : null}
        </div>
      </div>
    </div>
  );
}
