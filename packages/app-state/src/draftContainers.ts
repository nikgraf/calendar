import type { TunedContainers } from '@calendar/ai';
import {
  type CalendarInfo,
  calendarKey,
  foldSearchText,
  isCalendarWritable,
  type TaskListInfo,
  taskListKeyOf,
} from '@calendar/core';
import { offeredTaskLists } from './taskEditorChanges.ts';

/**
 * The calendars and to-do lists a phrase can put a draft in ("in my Work
 * calendar", "on the shopping list"). The Assistant's prompt lists their
 * names, its answer may write one of them (`tuned.ts`), and here the name
 * becomes the calendar or list it stands for. Nothing here reads the
 * words: a name is looked up, never guessed.
 */

/** A calendar or a to-do list by the key the forms hold (`accountId:id`) and its name. */
export interface NamedContainer {
  readonly key: string;
  readonly name: string;
}

/** Where a draft can go, in the pickers' order: an event's calendars, a to-do's lists. */
export interface DraftContainers {
  readonly calendars: ReadonlyArray<NamedContainer>;
  readonly lists: ReadonlyArray<NamedContainer>;
}

/**
 * What the pickers offer a new item: the calendars that can be written
 * and the lists that take to-dos, in the order the app holds them.
 */
export const draftContainers = (
  calendars: ReadonlyArray<CalendarInfo>,
  taskLists: ReadonlyArray<TaskListInfo>,
): DraftContainers => ({
  calendars: calendars
    .filter(isCalendarWritable)
    .map((calendar) => ({ key: calendarKey(calendar), name: calendar.summary })),
  lists: offeredTaskLists(taskLists, undefined).map((list) => ({
    key: taskListKeyOf(list),
    name: list.title,
  })),
});

/** The names a turn's prompt lists: what the reader is given with each phrase. */
export const containerNames = ({ calendars, lists }: DraftContainers): TunedContainers => ({
  calendars: calendars.map((calendar) => calendar.name),
  lists: lists.map((list) => list.name),
});

/** The account a key belongs to: what stands before its first colon. */
const accountOf = (key: string): string => key.slice(0, Math.max(key.indexOf(':'), 0));

/**
 * The calendar or list a name stands for, the whole name with case and
 * accents folded (as the prompt's list was built, `shownNames`). Two
 * accounts can each hold a "Family": the one the draft is in (`current`)
 * stays, else the one in its account, else the first the picker lists.
 * Undefined for a name nothing here carries.
 */
export const containerNamed = (
  name: string | undefined,
  candidates: ReadonlyArray<NamedContainer>,
  current: string | undefined,
): NamedContainer | undefined => {
  if (name === undefined) {
    return undefined;
  }
  const folded = foldSearchText(name.trim());
  const named = candidates.filter((each) => foldSearchText(each.name.trim()) === folded);
  const account = current === undefined ? undefined : accountOf(current);
  return (
    named.find((each) => each.key === current) ??
    named.find((each) => accountOf(each.key) === account) ??
    named[0]
  );
};

/** What a turn's words did to where a draft goes: the calendar or list they named. */
export interface ContainerChange extends NamedContainer {
  readonly kind: 'calendar' | 'list';
}

/**
 * The calendar or list a turn's result names, for a draft of `kind` that
 * is in `current` now: an event's calendar, a to-do's list — the other
 * kind's name is nothing to this draft.
 */
export const containerChange = (
  named: { readonly calendar?: string | undefined; readonly list?: string | undefined },
  kind: 'event' | 'task',
  containers: DraftContainers | undefined,
  current: string | undefined,
): ContainerChange | undefined => {
  if (containers === undefined) {
    return undefined;
  }
  const found =
    kind === 'event'
      ? containerNamed(named.calendar, containers.calendars, current)
      : containerNamed(named.list, containers.lists, current);
  return found === undefined
    ? undefined
    : { ...found, kind: kind === 'event' ? 'calendar' : 'list' };
};
