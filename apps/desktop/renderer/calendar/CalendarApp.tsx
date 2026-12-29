import {
  type BirthdayOccurrence,
  deleteTakes,
  EMPTY_SEARCH_QUERY,
  eventIdentity,
  type EventRecord,
  findSameEvent,
  isNonEmpty,
  isRecord,
  type ItemKind,
  LESSON_CREATE_PHRASE,
  LESSON_ASK_QUESTION,
  lastOf,
  type LessonId,
  type NotificationTarget,
  PAN_BUFFER_DAYS,
  parseNotificationTarget,
  type RecurringScope,
  type TaskRecord,
  Temporal,
  toZonedDateTime,
  utcMsToPlainDate,
  weekStart,
} from '@calendar/core';
import {
  type AskActOpening,
  defaultTodoKind,
  draftOccurrences,
  type EditorSeed,
  eventStartDay,
  findCurrentEvent,
  findNotificationEvent,
  findNotificationTask,
  type QuickAddItem,
  useAccounts,
  useBirthdaysInRangeStable,
  useCalendarNavigation,
  useCalendars,
  useCaptureModel,
  useDraftPreviews,
  useEventReadOnlyLookup,
  useEventsInRangeStable,
  useGuardedMutations,
  useListColorLookup,
  useOnDraftReveal,
  useOverdueTasksStable,
  useGridRefreshing,
  useRequestDraftFocus,
  useRequestDraftShift,
  useSearch,
  useSearchField,
  useTaskLists,
  useTaskReadOnlyLookup,
  useTasksInRangeStable,
  useTimeZones,
  useToday,
  useUpdateViewPreferences,
  useNewEventSettings,
  useViewPreferences,
} from '@calendar/app-state';
import {
  type SetStateAction,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { backend } from '../backend.ts';
import { useAssistant } from '../ai/assistantModel.ts';
import { desktopTextRecognizer } from '../ai/desktopTextRecognizer.ts';
import { Dialog, isDialogOpen, openDialogCount } from '../Dialog.tsx';
import { NoticeStack } from '../NoticeStack.tsx';
import { parseLessonId } from '../onboarding/lessons.ts';
import { requestSetup } from '../onboarding/setupRequests.ts';
import type { ScreenPoint } from '../ui/popoverPlacement.ts';
import { SlidingColumn } from '../ui/SlidingColumn.tsx';
import { useMediaQuery } from '../useMediaQuery.ts';
import { BirthdayDetail } from './BirthdayDetail.tsx';
import { CaptureDialog } from './CaptureDialog.tsx';
import { requestCodeImport } from '../settingsCode/codeImportRequests.ts';
import { captureSourceOf, isCapturable, readPaste, settingsCodeOf } from './captureClipboard.ts';
import { makeColorLookup } from './colors.ts';
import { useGridAnchor } from './gridAnchor.ts';
import { MonthView } from './MonthView.tsx';
import { DragGhost } from './panel/DragGhost.tsx';
import { closeEnded, closeWaits, type PendingClose, writeTakes } from './editorClose.ts';
import { EditorPanel } from './panel/EditorPanel.tsx';
import { EventInspector, type InspectorActions } from './panel/EventInspector.tsx';
import { LessonPanel, type PanelLessonId } from './panel/LessonPanel.tsx';
import { SearchOrAsk, useAskMode } from './panel/SearchOrAsk.tsx';
import { type TodayColumnInputs, todayScope, todayShown } from './panel/todayColumn.ts';
import { TodayRail } from './panel/TodayRail.tsx';
import { Sidebar } from './sidebar/Sidebar.tsx';
import { useUnsyncedList } from './sidebar/unsyncedList.ts';
import { Toolbar } from './Toolbar.tsx';
import { useEventDrag } from './useEventDrag.ts';
import { HOUR_HEIGHT, useWeekStrip, visibleColumns, WeekView } from './WeekView.tsx';

type MainView = 'day' | 'month' | 'week';

/** The sidebar's width and each right-hand column's, in px (`w-58`, `w-[360px]`). */
const SIDEBAR_WIDTH = 232;
const PANEL_WIDTH = 360;

/**
 * What the side panel shows: nothing (closed, the grid gets its width),
 * search (⌘F), an event's inspector after a click on the grid or a search
 * result, an inline editor (Edit, a slot, New, a task chip or result), or
 * a Getting started lesson around a settings section. Today is a column
 * of its own beside it (`todayColumn.ts`). A panel opened from a search
 * result goes back to the results when it closes (`fromSearch`). The
 * inspector's `event` is kept current (see CalendarBody); an editor's
 * seed is the draft's start and stays put.
 */
type PanelState =
  | { readonly kind: 'closed' }
  | {
      readonly kind: 'search';
      /**
       * The Search lesson, numbered per opening: its banner above
       * the field until the first change. Opened again while it is up, the
       * new number tells the panel the restarted thread is no change.
       */
      readonly lesson?: number | undefined;
      /** Opened by ⌘F or the toolbar: the field's text is selected (typing replaces it). */
      readonly selectText: boolean;
    }
  | { readonly id: PanelLessonId; readonly kind: 'lesson' }
  | {
      readonly event: EventRecord;
      readonly fromSearch?: boolean | undefined;
      readonly kind: 'inspector';
    }
  | {
      readonly fromSearch?: boolean | undefined;
      readonly kind: 'editEvent';
      /** Convert from the inspector: the to-do kind to switch to on open. */
      readonly mode?: ItemKind | undefined;
      /** Distinct per opening: a second slot click must not reuse the first draft. */
      readonly opening: number;
      /**
       * The view the editor starts on: the Assistant for "+ New", ⌘N, ⌘K,
       * a capture and the Create lesson; the form (unset) for a slot
       * picked on the grid and for a saved event.
       */
      readonly opensOn?: 'assistant' | undefined;
      readonly seed: EditorSeed;
    }
  | {
      readonly fromSearch?: boolean | undefined;
      readonly kind: 'editTask';
      readonly opening: number;
      /** The Assistant, for words from an Ask answer that change the to-do (`said`): it says them. */
      readonly opensOn?: 'assistant' | undefined;
      readonly said?: string | undefined;
      readonly task: TaskRecord;
    };

/** Where the panel goes once the editor it was asked over (`from`, its opening) lets go. */
interface Leaving {
  /** What goes with the change once it is made (the grid's day, a capture let go, Ask left). */
  readonly after: (() => void) | undefined;
  readonly from: number;
  readonly next: PanelState;
}

const CLOSED: PanelState = { kind: 'closed' };
/** Back from a search result: the same results, the text left as it was. */
const RESULTS: PanelState = { kind: 'search', selectText: false };

/** Whether the panel is search or something opened from its results. */
const isSearching = (panel: PanelState): boolean =>
  panel.kind === 'search' ||
  (panel.kind !== 'closed' && panel.kind !== 'lesson' && panel.fromSearch === true);

/**
 * The longest an editor's close after its write waits for the grid: a
 * range read again and again (a sync landing page after page) must not
 * hold it up.
 */
const CLOSE_WAIT_MS = 1000;

/** Where closing a panel leads: from a search result back to the results, else closed. */
const backFrom = (panel: PanelState): PanelState =>
  panel.kind !== 'search' && isSearching(panel) ? RESULTS : CLOSED;

/**
 * Whether `next` shows what the editor in `editor` has just written: its
 * to-do or a subtask, its event or another of the series. Asked for before
 * the write, it may be gone by now, or its old values would be saved again.
 */
const asksForWritten = (editor: PanelState, next: PanelState): boolean => {
  if (editor.kind === 'editTask') {
    return next.kind === 'editTask' && writeTakes(editor.task, next.task);
  }
  return (
    editor.kind === 'editEvent' &&
    editor.seed.event !== undefined &&
    next.kind === 'inspector' &&
    deleteTakes(editor.seed.event, 'series', next.event)
  );
};

let openings = 0;
/** A fresh identity for an editor opening; the panel is keyed by it. */
const nextOpening = (): number => {
  openings += 1;
  return openings;
};

/** Keys and pastes inside a field belong to the field, not the calendar. */
const isTyping = (target: EventTarget | null) => {
  if (!isRecord(target)) {
    return false;
  }
  const { isContentEditable, tagName } = target;
  return Boolean(
    isContentEditable ||
    (typeof tagName === 'string' && ['INPUT', 'SELECT', 'TEXTAREA'].includes(tagName)),
  );
};

/** The days the sidebar's month marks as on show: none while the month view is. */
const visibleRange = (view: string, days: ReadonlyArray<Temporal.PlainDate>) =>
  view === 'month' || !isNonEmpty(days) ? null : { end: lastOf(days), start: days[0] };

/** The desktop draws day, week and month; an iOS-only view falls back to the week. */
const mainViewOf = (view: string | undefined): MainView =>
  view === 'day' || view === 'month' ? view : 'week';

/**
 * Waits for the device-local time zones before drawing anything: a first
 * frame in the device zone followed by a re-layout in the primary zone
 * would, near midnight with a distant primary, also seed the focused day
 * and "today" with the wrong date. The view preferences resolve with the
 * same initial atoms, so the gate never shows — and the last view opens
 * without a flash of the default. So does the default calendar, which an
 * editor reads once as it opens.
 */
export function CalendarApp() {
  const zones = useTimeZones();
  const prefs = useViewPreferences();
  const newEvents = useNewEventSettings();
  if (!zones.loaded || prefs === null || newEvents === null) {
    return <div className="flex h-screen bg-canvas" />;
  }
  return (
    <CalendarBody
      initialView={mainViewOf(prefs.lastView)}
      primary={zones.primary}
      secondary={zones.secondary}
    />
  );
}

function CalendarBody({
  initialView,
  primary: timeZone,
  secondary: secondaryZones,
}: {
  initialView: MainView;
  primary: string;
  secondary: ReadonlyArray<string>;
}) {
  const {
    days,
    endSlide,
    focused,
    goToDay,
    goToday,
    jump,
    onMonthWeeks,
    panByDays,
    range,
    scrollToDay,
    setFocused,
    showMonth,
    slide,
    step,
    switchView,
    title,
    view,
  } = useCalendarNavigation({
    dayBuffer: PAN_BUFFER_DAYS,
    initialView,
    timeZone,
    titleStyle: 'long',
  });
  const prefs = useViewPreferences();
  const updatePrefs = useUpdateViewPreferences();
  const sidebarCollapsed = prefs?.sidebarCollapsed ?? false;
  // The sidebar foot's list, kept here: the rejected-change toast opens it too.
  const unsyncedList = useUnsyncedList();
  // Today yields on a narrow window (a 1024px laptop window with the
  // sidebar open leaves the week ~50px a column with it), and steps aside
  // for the panel where the grid would be left too little beside both,
  // until the toolbar button asks for it (`todayColumn.ts`). The grid
  // keeps ~85px a day: the sidebar, 360 px for each column and the week.
  const roomForToday = useMediaQuery('(min-width: 1180px)');
  const roomForBoth = useMediaQuery(`(min-width: ${sidebarCollapsed ? '1308px' : '1540px'})`);
  const [todayAtRest, setTodayAtRest] = useState<boolean | null>(null);
  const [todayBeside, setTodayBeside] = useState<boolean | null>(null);
  const changeView = (next: MainView) => {
    switchView(next);
    updatePrefs({ lastView: next });
  };

  const [panel, showPanel] = useState<PanelState>(CLOSED);
  // Today beside the panel is asked for per opening: forgotten once it closes.
  if (panel.kind === 'closed' && todayBeside !== null) {
    setTodayBeside(null);
  }
  const todayInputs: TodayColumnInputs = {
    atRest: todayAtRest,
    beside: todayBeside,
    panelOpen: panel.kind !== 'closed',
    roomForBoth,
    roomForToday,
  };
  const todayIsShown = todayShown(todayInputs);
  const toggleToday = () =>
    (todayScope(todayInputs) === 'beside' ? setTodayBeside : setTodayAtRest)(!todayIsShown);
  // The panel as last committed, for a way out asked for later (a click, a key, a reply).
  const panelNow = useRef(panel);
  useLayoutEffect(() => {
    panelNow.current = panel;
  }, [panel]);
  // Whether the open editor holds something (`EditorPanel`'s `onUnsaved`), by its opening.
  const editorHolds = useRef<{ readonly opening: number; readonly unsaved: boolean } | null>(null);
  // A panel asked for over an editor that holds something: the editor asks
  // first (`DiscardConfirm`), and Discard goes there; so does a Save or a
  // Delete pressed instead, once it is through (`endClose`).
  const [leaving, setLeaving] = useState<Leaving | null>(null);
  /**
   * Every way the panel changes but an editor's own close after its write
   * (`closeEditor`, `closeDeleted`): one that would take an editor holding
   * something off the panel — Cancel, the X, Escape, another event, slot
   * or chip, "+ New", search, a lesson, a paste, a notification — is held
   * while the editor asks. A change within the same editor goes through.
   * `after` goes with the change, only once it is made: Keep Editing
   * leaves the grid's day, the Ask thread and a capture under way as they
   * were.
   */
  const setPanel = useCallback((update: SetStateAction<PanelState>, after?: () => void) => {
    const current = panelNow.current;
    const holds =
      'opening' in current &&
      editorHolds.current?.opening === current.opening &&
      editorHolds.current.unsaved;
    if (!holds) {
      showPanel(update);
      after?.();
      return;
    }
    const next = typeof update === 'function' ? update(current) : update;
    if (next === current || ('opening' in next && next.opening === current.opening)) {
      showPanel(next);
      after?.();
      return;
    }
    setLeaving({ after, from: current.opening, next });
  }, []);
  // The question shows while the editor it was asked over is up.
  const asked = leaving !== null && 'opening' in panel && leaving.from === panel.opening;
  const leaveFor = ({ after, next }: Leaving) => {
    setLeaving(null);
    showPanel(next);
    after?.();
  };
  const answerLeaving = (discard: boolean) => {
    if (discard && leaving !== null) {
      leaveFor(leaving);
      return;
    }
    setLeaving(null);
  };
  const reportUnsaved = (opening: number) => (unsaved: boolean) => {
    editorHolds.current = { opening, unsaved };
  };
  const searching = isSearching(panel);
  const [searchFocus, setSearchFocus] = useState(0);
  const searchScroll = useRef(0);
  const readSearchScroll = useCallback(() => searchScroll.current, []);
  const saveSearchScroll = useCallback((top: number) => {
    searchScroll.current = top;
  }, []);
  const [viewBirthday, setViewBirthday] = useState<BirthdayOccurrence | null>(null);
  // ⌘K: bumped per press, so an open new-item editor refocuses its field.
  const [quickAddFocus, setQuickAddFocus] = useState(0);
  const editing = panel.kind === 'editEvent' || panel.kind === 'editTask';
  const openEditor = (seed: EditorSeed) =>
    setPanel({ kind: 'editEvent', opening: nextOpening(), seed });
  /** A new item on the focused day, on the Assistant: "+ New", ⌘N, and ⌘K into its field. */
  const openNew = useCallback(
    () =>
      setPanel({
        kind: 'editEvent',
        opening: nextOpening(),
        opensOn: 'assistant',
        seed: { initialDate: focused, initialHour: 9 },
      }),
    [focused, setPanel],
  );

  // The editor's drafts, as the grid and the month draw them: every draft
  // of the thread (every occurrence of a repeating one, a to-do once it
  // has a day) and a new item's form before its first phrase, hatched, the
  // focused one outlined. The editor publishes them (the draft atoms), asks
  // for its focused draft's day, and hears about a click on a draft.
  const draftPreviews = useDraftPreviews();
  const requestDraftFocus = useRequestDraftFocus();
  useOnDraftReveal(goToDay);

  // Captured events open the editor as one thread of drafts on the first
  // one's day: each is seen on the grid before anything is written, with
  // the text it was read from (`source`) in its notes.
  const openThread = (
    items: ReadonlyArray<QuickAddItem>,
    utterance: string,
    source: string,
    note?: string,
  ) => {
    const first = items[0];
    if (!first) {
      return;
    }
    setPanel(
      {
        kind: 'editEvent',
        opening: nextOpening(),
        opensOn: 'assistant',
        seed: {
          initialDate: Temporal.PlainDate.from(first.prefill.date),
          thread: { items, ...(note ? { note } : {}), source, utterance },
        },
      },
      () => goToDay(Temporal.PlainDate.from(first.prefill.date)),
    );
  };
  // Several events found: the same thread, with a draft each (the review
  // list the dialog used to show), and its warning when some may be missing.
  const { jobs } = useAssistant();
  const capture = useCaptureModel({
    capture: jobs.capture,
    onMany: (prefills, missingNote, notes) =>
      openThread(
        prefills.map((prefill) => ({ kind: 'event', prefill })),
        'From your paste',
        notes,
        missingNote,
      ),
    onSingle: (prefill, notes) =>
      openThread([{ kind: 'event', prefill }], 'From your paste', notes),
    recognizer: desktopTextRecognizer,
    timeZone,
  });

  // A clicked event reminder: the occurrence's day, with it in the
  // inspector. An event deleted since opens nothing. A capture under way
  // is dismissed, as on iOS: its dialog would cover the event, and a parse
  // still running would replace the inspector with its editor.
  const openNotificationTarget = useEffectEvent((target: NotificationTarget) => {
    if (target.kind === 'task') {
      // A clicked task reminder opens the task's editor, done or not; one gone since opens nothing.
      void findNotificationTask(backend, target).then((task) => {
        if (task) {
          setPanel({ kind: 'editTask', opening: nextOpening(), task }, capture.dismiss);
        }
      });
      return;
    }
    void findNotificationEvent(backend, target).then((event) => {
      if (event) {
        setPanel({ event, kind: 'inspector' }, () => {
          capture.dismiss();
          goToDay(eventStartDay(event, timeZone));
        });
      }
    });
  });
  useEffect(
    () =>
      window.calendarBridge.onNotificationOpen((value) => {
        const target = parseNotificationTarget(value);
        if (target) {
          openNotificationTarget(target);
        }
      }),
    [],
  );

  const events = useEventsInRangeStable(range.startUtc, range.endUtc);
  const drafts = useMemo(
    () => draftOccurrences(draftPreviews, range.startUtc, range.endUtc, timeZone),
    [draftPreviews, range.startUtc, range.endUtc, timeZone],
  );
  // The inspector follows its event: it shows the row the grid has now,
  // not the one that was clicked — a refresh landing after it opened (the
  // write it was opened right after, a sync pass, an agent's edit) shows
  // there, and Edit and Convert start from it. While the grid has no such
  // row (another week, a range still loading, a deleted event) the last
  // version seen stays up, and the backend is asked where the event is
  // now: an edit made since shows, and an event that is gone closes the
  // inspector — back to the results when it was opened from one, as its
  // own Delete does.
  const inspected = panel.kind === 'inspector' ? findSameEvent(events, panel.event) : undefined;
  if (panel.kind === 'inspector' && inspected !== undefined && inspected !== panel.event) {
    // Render-phase state adjustment (the React "derive from props" pattern);
    // an inspector, never an editor: nothing to ask.
    showPanel({ ...panel, event: inspected });
  }
  const unlisted =
    panel.kind === 'inspector' && inspected === undefined ? eventIdentity(panel.event) : undefined;
  const lookUpInspected = useEffectEvent((isCurrent: () => boolean) => {
    if (panel.kind !== 'inspector') {
      return;
    }
    const identity = eventIdentity(panel.event);
    void findCurrentEvent(backend, panel.event).then(
      (found) => {
        if (!isCurrent()) {
          return;
        }
        setPanel((current) =>
          current.kind !== 'inspector' || eventIdentity(current.event) !== identity
            ? current
            : found === null
              ? backFrom(current)
              : { ...current, event: found },
        );
      },
      // The backend could not say: the last version seen stays up.
      () => {},
    );
  });
  useEffect(() => {
    if (unlisted === undefined) {
      return;
    }
    // Asked again with every list the grid gets while the row is missing;
    // an answer overtaken by a newer list (or by the row's return) is dropped.
    let current = true;
    lookUpInspected(() => current);
    return () => {
      current = false;
    };
  }, [events, unlisted]);
  // Tasks use date bounds even when a reminder also carries a due time.
  const tasks = useTasksInRangeStable(
    utcMsToPlainDate(range.startUtc),
    utcMsToPlainDate(range.endUtc),
  );
  const birthdays = useBirthdaysInRangeStable(
    utcMsToPlainDate(range.startUtc),
    utcMsToPlainDate(range.endUtc),
  );
  // Open tasks due before today are drawn on today, whatever the window.
  const today = useToday(timeZone);
  const overdue = useOverdueTasksStable(today);
  const { completeTask } = useGuardedMutations();
  const toggleTask = (task: TaskRecord) =>
    void completeTask({
      accountId: task.accountId,
      status: task.status === 'completed' ? 'needsAction' : 'completed',
      taskId: task.id,
      taskListId: task.listId,
    });
  const taskLists = useTaskLists();
  const listColorOf = useListColorLookup();
  const isTaskReadOnly = useTaskReadOnlyLookup();
  const isEventReadOnly = useEventReadOnlyLookup();
  const calendars = useCalendars();
  const accounts = useAccounts();
  const colorOf = useMemo(() => makeColorLookup(calendars), [calendars]);

  // Search lives here, not in its panel: it stays current while a result
  // is open (an edit or a delete made there updates it) and is there at
  // once on the way back, words and tokens. Closed, it searches nothing;
  // the field is kept for the next ⌘F.
  const searchField = useSearchField({ calendars, taskLists, timeZone });
  const search = useSearch(searching ? searchField.state.query : EMPTY_SEARCH_QUERY, timeZone);
  // Words that say what to do with an answer's entry ("plan another one
  // next Friday", "move it to 3") open the editor on the Assistant, which
  // says them to the copy or to the entry itself; closed, it goes back to
  // the thread. Read once the thread is no longer what the panel shows
  // (closed, or a result or the grid's event opened meanwhile), they open
  // nothing, and the thread says so.
  const openAskAct = ({ seed, task }: AskActOpening): boolean => {
    if (panelNow.current.kind !== 'search') {
      return false;
    }
    if (task) {
      setPanel({
        fromSearch: true,
        kind: 'editTask',
        opening: nextOpening(),
        opensOn: 'assistant',
        said: seed.said,
        task,
      });
      return true;
    }
    const { event } = seed;
    setPanel(
      { fromSearch: true, kind: 'editEvent', opening: nextOpening(), opensOn: 'assistant', seed },
      event ? () => goToDay(eventStartDay(event, timeZone)) : undefined,
    );
    return true;
  };
  const ask = useAskMode({ calendars, onAct: openAskAct, taskLists, timeZone });

  // The drag hook lives here, not in the week view: the panel's task rows
  // drag onto the grid and lane too, and the hook reads their rects.
  const gridRef = useRef<HTMLDivElement>(null);
  const laneRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  // The open inspector, for the Delete key.
  const inspector = useRef<InspectorActions>(null);
  // Where the pointer rests, for the question that key asks: it opens clear of it.
  const pointer = useRef<ScreenPoint | null>(null);
  const notePointer = ({ clientX, clientY }: React.PointerEvent) => {
    pointer.current = { x: clientX, y: clientY };
  };
  const gridAnchor = useGridAnchor();
  const strip = useWeekStrip(days, slide);
  const visible = visibleColumns(days.length, slide);
  const requestDraftShift = useRequestDraftShift();
  const drag = useEventDrag({
    gridRef,
    hourHeight: HOUR_HEIGHT,
    isEventReadOnly,
    laneRef,
    onDraftShift: requestDraftShift,
    onEventClick: (event) => setPanel({ event, kind: 'inspector' }),
    onTaskClick: (task) => setPanel({ kind: 'editTask', opening: nextOpening(), task }),
    scrollerRef: scrollRef,
    strip,
    timeZone,
    visible,
  });

  const captureOpen = capture.state.kind !== 'idle';
  // The window's own modal dialogs; the panel's editors are not dialogs
  // (they never join the dialog stack, so a real dialog over them — the
  // agent approval, a capture — keeps Escape and Enter).
  const dialogOpen = captureOpen || viewBirthday !== null;
  useEffect(() => {
    const onKeyDown = (key: KeyboardEvent) => {
      const command = key.metaKey || key.ctrlKey;
      // Any dialog of this window counts — the agent approval dialog too,
      // which App opens over the calendar without it knowing.
      const anyDialog = dialogOpen || isDialogOpen();
      if (key.key === 'Escape') {
        // Escape leaves the panel's inspector, editor or search, from
        // anywhere in the window but a dialog (which takes its own Escape
        // first); a result opened from search goes back to the results.
        // While an editor asks whether to discard, it answers Keep Editing.
        if (asked && !anyDialog) {
          setLeaving(null);
          return;
        }
        // Ask goes back to its search, wherever the focus is.
        if (!anyDialog && panel.kind === 'search' && ask.asking) {
          ask.leave();
          setSearchFocus((count) => count + 1);
          return;
        }
        if (!anyDialog && panel.kind !== 'closed') {
          setPanel(backFrom(panel));
        }
        return;
      }
      if (command && key.key.toLowerCase() === 'f') {
        key.preventDefault();
        // ⌘F opens search, or takes it back to its field — not from under
        // a dialog, and not over an open editor, whose draft it would drop.
        if (!anyDialog && !editing) {
          ask.leave();
          setPanel({ kind: 'search', selectText: true });
          setSearchFocus((count) => count + 1);
        }
        return;
      }
      if (command && key.key.toLowerCase() === 'k') {
        key.preventDefault();
        // ⌘K goes to the Assistant's field: the open editor's (which
        // brings that view forward, where it has one), else a new item's —
        // not from under a dialog, whose Escape and Enter the field would
        // otherwise take.
        if (anyDialog) {
          return;
        }
        if (editing) {
          setQuickAddFocus((count) => count + 1);
        } else {
          openNew();
        }
        return;
      }
      // The rest are single keys for the calendar itself: not while a
      // dialog or an editor is open, or while typing.
      if (anyDialog || editing || isTyping(key.target) || key.altKey) {
        return;
      }
      if (command && key.key.toLowerCase() === 'n') {
        key.preventDefault();
        openNew();
      } else if (!command && key.key.toLowerCase() === 't') {
        goToday();
      } else if (!command && key.key === 'ArrowLeft') {
        step(-1);
      } else if (!command && key.key === 'ArrowRight') {
        step(1);
      } else if ((key.key === 'Backspace' || key.key === 'Delete') && !key.repeat) {
        // Delete on the selected event (the one its inspector shows) asks
        // first, beside its block: the eyes are there, and often the pointer.
        // Without one, the key is left alone.
        if (inspector.current) {
          key.preventDefault();
          inspector.current.askDelete(pointer.current);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [ask, asked, dialogOpen, editing, goToday, openNew, panel, setPanel, step]);

  // ⌘V on the calendar itself: an email or a screenshot becomes events to
  // review; a settings code (the iPhone's, through Universal Clipboard)
  // opens the import preview instead. Not while a dialog is open or a field has focus — those pastes
  // are theirs. The stock Edit › Paste menu role fires the same event.
  // Capture's notice of the Assistant's model is the one dialog that takes
  // a paste, while nothing is over it: once the download lands it asks for
  // the paste again.
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const noticeAlone =
        capture.state.kind === 'unavailable' && viewBirthday === null && openDialogCount() === 1;
      if ((!noticeAlone && (dialogOpen || isDialogOpen())) || isTyping(event.target)) {
        return;
      }
      const pasted = readPaste(event.clipboardData);
      const code = settingsCodeOf(pasted);
      if (code) {
        event.preventDefault();
        requestCodeImport(code);
        return;
      }
      if (!isCapturable(pasted)) {
        return;
      }
      event.preventDefault();
      void captureSourceOf(pasted).then((source) => {
        if (source) {
          capture.start(source);
        }
      });
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [capture, dialogOpen, viewBirthday]);

  // An editor closes itself — Save and Delete once the write's reply is
  // back — only while the panel still holds its opening: a reply landing
  // after another chip, slot or event was opened leaves that one up. It
  // closes once the grid holds the write too: the write invalidated the
  // range before its reply, so the rows are being read again, and closing
  // at once took the drafts off over rows from before the write (a moved
  // event stood back at its old time, where a click opened a new event's
  // form). At most CLOSE_WAIT_MS. Its write holds until then (`onClose`
  // resolves once the editor is let go): Save and Delete stay taken, as
  // pressed again in the wait they wrote the item a second time. Each
  // close waits and ends on its own (`editorClose.ts`). It leads where the
  // editor was asked to go meanwhile (Save pressed under the question): a
  // paste's events found over the editor would otherwise be gone unseen.
  // Not to the item the write was about (`asksForWritten`): that just closes.
  const refreshing = useGridRefreshing(
    range.startUtc,
    range.endUtc,
    utcMsToPlainDate(range.startUtc),
    utcMsToPlainDate(range.endUtc),
    today,
  );
  const [closing, setClosing] = useState<PendingClose | null>(null);
  const closeEditor = (opening: number) => () =>
    new Promise<void>((done) => {
      const current = panelNow.current;
      if (!closeWaits('opening' in current ? current.opening : undefined, opening)) {
        done();
        return;
      }
      setClosing({ done, opening });
    });
  // A close lets its write go once it is over or replaced (its editor is
  // gone either way), and when the window goes.
  useEffect(() => {
    if (closing === null) {
      return undefined;
    }
    return () => closing.done();
  }, [closing]);
  const endClose = useEffectEvent((ended: PendingClose) => {
    setClosing((waiting) => closeEnded(waiting, ended));
    if (asked && leaving.from === ended.opening && !asksForWritten(panel, leaving.next)) {
      leaveFor(leaving);
      return;
    }
    showPanel((current) =>
      'opening' in current && current.opening === ended.opening ? backFrom(current) : current,
    );
  });
  useEffect(() => {
    if (closing === null) {
      return undefined;
    }
    const close = () => endClose(closing);
    if (!refreshing) {
      close();
      return undefined;
    }
    const timer = setTimeout(close, CLOSE_WAIT_MS);
    return () => clearTimeout(timer);
  }, [closing, refreshing]);
  // Cancel, the X and the lesson's Skip: the same way back, asked about
  // while the editor holds something.
  const cancelEditor = (opening: number) => () =>
    setPanel((current) =>
      'opening' in current && current.opening === opening ? backFrom(current) : current,
    );
  // The inspector's Delete likewise, once the write answers: it closes the
  // panel only while that shows an event the delete took (`deleteTakes`:
  // this one, or a sibling with a series' scope) — an inspector, or an
  // editor that Edit or Convert opened meanwhile, since the event is gone.
  const closeDeleted = (deleted: EventRecord) => (scope: RecurringScope) =>
    showPanel((current) => {
      const shown =
        current.kind === 'inspector'
          ? current.event
          : current.kind === 'editEvent'
            ? current.seed.event
            : undefined;
      return shown !== undefined && deleteTakes(deleted, scope, shown)
        ? backFrom(current)
        : current;
    });
  const openSearch = () =>
    setPanel({ kind: 'search', selectText: true }, () => {
      ask.leave();
      setSearchFocus((count) => count + 1);
    });
  // A Getting started lesson, from the sidebar card or the settings
  // window (`openLesson`): Create with AI is the editor on today with
  // the phrase in its quick-add field; Ask your calendar is the Ask
  // thread asking its question; the rest frame a settings section in the panel.
  const openLesson = (id: LessonId) => {
    switch (id) {
      case 'create': {
        const day = Temporal.PlainDate.from(today);
        setPanel(
          {
            kind: 'editEvent',
            opening: nextOpening(),
            opensOn: 'assistant',
            seed: {
              initialDate: day,
              initialHour: 12,
              lesson: 'create',
              quickAddText: LESSON_CREATE_PHRASE,
            },
          },
          () => goToDay(day),
        );
        return;
      }
      case 'search': {
        // Ask your calendar, a new thread asking the lesson's question.
        setPanel({ kind: 'search', lesson: nextOpening(), selectText: false }, () =>
          ask.start(LESSON_ASK_QUESTION),
        );
        return;
      }
      case 'alerts':
      case 'contacts':
      case 'otherDevice':
      case 'zones':
        setPanel({ id, kind: 'lesson' });
    }
  };
  const onLessonOpen = useEffectEvent((value: unknown) => {
    const id = parseLessonId(value);
    if (id) {
      openLesson(id);
    }
  });
  useEffect(() => window.calendarBridge.onLessonOpen((value) => onLessonOpen(value)), []);
  // A result: its day in the grid (its own week, even after a pan rolled
  // the window elsewhere), and the occurrence in the inspector. A timed one
  // out of the time grid's view is scrolled into it, so its outlined block
  // shows (the grid rests on the morning).
  const openSearchEvent = (event: EventRecord) => {
    const day = eventStartDay(event, timeZone);
    goToDay(day);
    setPanel({ event, fromSearch: true, kind: 'inspector' });
    const scroller = scrollRef.current;
    if (scroller && !event.isAllDay && view !== 'month') {
      const start = toZonedDateTime(event.startUtc, timeZone);
      const top = (start.hour + start.minute / 60) * HOUR_HEIGHT;
      // Other days than these bring an all-day lane of their own, still to
      // be laid out: whether the block shows now says nothing, so it goes
      // an hour below the grid's top anyway.
      const sameDays =
        isNonEmpty(days) &&
        Temporal.PlainDate.compare(view === 'week' ? weekStart(day) : day, days[0]) === 0;
      if (
        !sameDays ||
        top < scroller.scrollTop ||
        top + HOUR_HEIGHT > scroller.scrollTop + scroller.clientHeight
      ) {
        // The grid's place is the code's now: as the lane fills in, the
        // grid goes back to this offset, so the hour stays where it is put.
        const scrollTop = Math.max(0, top - HOUR_HEIGHT);
        gridAnchor.byCode(scrollTop);
        scroller.scrollTo({ top: scrollTop });
      }
    }
  };
  /** The event open in the panel: its block carries the grid's one outline. */
  const selectedEvent =
    panel.kind === 'inspector'
      ? panel.event
      : panel.kind === 'editEvent'
        ? panel.seed.event
        : undefined;
  const selectedKey = selectedEvent ? eventIdentity(selectedEvent) : undefined;
  const panelKey =
    panel.kind === 'inspector'
      ? // By identity: an occurrence edited on its own keeps its inspector.
        `inspect:${eventIdentity(panel.event)}`
      : panel.kind === 'editEvent'
        ? `event:${panel.seed.event?.id ?? 'new'}:${String(panel.opening)}`
        : panel.kind === 'editTask'
          ? `task:${panel.task?.id ?? 'new'}:${String(panel.opening)}`
          : panel.kind === 'lesson'
            ? `lesson:${panel.id}`
            : panel.kind;

  return (
    <div
      className="flex h-screen flex-col bg-canvas text-ink"
      onPointerDownCapture={notePointer}
      onPointerMoveCapture={notePointer}
    >
      <Toolbar
        onNew={openNew}
        onSearch={() => (panel.kind === 'search' ? setPanel(CLOSED) : openSearch())}
        onStep={step}
        onSwitchView={changeView}
        onToday={goToday}
        onToggleSidebar={() => updatePrefs({ sidebarCollapsed: !sidebarCollapsed })}
        onToggleToday={toggleToday}
        searchActive={searching}
        sidebarCollapsed={sidebarCollapsed}
        title={title}
        todayShown={todayIsShown}
        view={view}
      />

      <div className="flex min-h-0 flex-1">
        <SlidingColumn edge="left" open={!sidebarCollapsed} width={SIDEBAR_WIDTH}>
          <Sidebar
            accounts={accounts}
            calendars={calendars}
            focused={focused}
            onManageAccounts={() => void window.calendarBridge.openSettings('accounts')}
            onOpenLesson={openLesson}
            onOpenSetup={requestSetup}
            onPickDay={scrollToDay}
            today={Temporal.PlainDate.from(today)}
            unsyncedList={unsyncedList}
            visible={visibleRange(view, days)}
          />
        </SlidingColumn>

        {/* Positioned for the notice stack: toasts and the conflict banner
            stay over the grid, clear of the sidebar and the panel. */}
        <div className="relative flex min-w-0 flex-1 flex-col">
          {view === 'month' ? (
            <MonthView
              birthdays={birthdays}
              colorOf={colorOf}
              drafts={drafts}
              events={events}
              focused={focused}
              jump={jump}
              listColorOf={listColorOf}
              onBirthdayClick={(birthday) => setViewBirthday(birthday)}
              onDraftClick={requestDraftFocus}
              onEventClick={(event) => setPanel({ event, kind: 'inspector' })}
              onSelectDay={(date) => {
                setFocused(date);
                changeView('day');
              }}
              onShowMonth={showMonth}
              onTaskClick={(task) => setPanel({ kind: 'editTask', opening: nextOpening(), task })}
              onToggleTask={toggleTask}
              onWeeks={onMonthWeeks}
              overdue={overdue}
              selectedKey={selectedKey}
              tasks={tasks}
              timeZone={timeZone}
              today={today}
            />
          ) : isNonEmpty(days) ? (
            <WeekView
              birthdays={birthdays}
              colorOf={colorOf}
              days={days}
              drafts={drafts}
              drag={drag}
              events={events}
              gridAnchor={gridAnchor}
              gridRef={gridRef}
              isEventReadOnly={isEventReadOnly}
              isTaskReadOnly={isTaskReadOnly}
              jump={jump.count}
              laneRef={laneRef}
              listColorOf={listColorOf}
              onAllDayDrag={(first, last) =>
                openEditor({ initialAllDay: { endDate: last.toString() }, initialDate: first })
              }
              onBirthdayClick={(birthday) => setViewBirthday(birthday)}
              onDraftClick={requestDraftFocus}
              onEventClick={(event) => setPanel({ event, kind: 'inspector' })}
              onNavigate={panByDays}
              onSlideEnd={endSlide}
              onSlotClick={(date, hour) => openEditor({ initialDate: date, initialHour: hour })}
              onSlotDrag={(date, times) => openEditor({ initialDate: date, initialTimes: times })}
              onTaskClick={(task) => setPanel({ kind: 'editTask', opening: nextOpening(), task })}
              onToggleTask={toggleTask}
              overdue={overdue}
              scrollRef={scrollRef}
              secondaryZones={secondaryZones}
              selectedKey={selectedKey}
              slide={slide}
              tasks={tasks}
              timeZone={timeZone}
              today={today}
              visible={visible}
            />
          ) : null}
          <NoticeStack
            conflicts
            onRejectedDetails={(id) => {
              // The list is in the sidebar's foot: a hidden sidebar comes back for it.
              if (sidebarCollapsed) {
                updatePrefs({ sidebarCollapsed: false });
              }
              unsyncedList.setOpen(true);
              unsyncedList.setExpandedId(id ?? null);
            }}
            placement="column"
          />
        </div>

        {/* The panel (search, an inspector, an editor, a lesson) and Today:
            two columns, so whatever the panel holds, Today stays where the
            toolbar button left it. */}
        <SlidingColumn edge="right" open={panel.kind !== 'closed'} width={PANEL_WIDTH}>
          {panel.kind === 'closed' ? null : (
            <aside
              className="flex w-[360px] shrink-0 flex-col border-l border-hairline bg-surface-subtle"
              data-panel-kind={panel.kind}
              data-testid="panel"
              key={panelKey}
            >
              {panel.kind === 'search' ? (
                <SearchOrAsk
                  ask={ask}
                  calendars={calendars}
                  field={searchField}
                  focusSignal={searchFocus}
                  lesson={panel.lesson}
                  onClose={() => setPanel(CLOSED)}
                  onFocusSearch={() => setSearchFocus((count) => count + 1)}
                  onLessonEnd={() =>
                    setPanel((current) =>
                      current.kind === 'search' ? { ...current, lesson: undefined } : current,
                    )
                  }
                  onOpenEvent={openSearchEvent}
                  onOpenTask={(task) =>
                    setPanel({ fromSearch: true, kind: 'editTask', opening: nextOpening(), task })
                  }
                  readScrollTop={readSearchScroll}
                  saveScrollTop={saveSearchScroll}
                  search={search}
                  selectText={panel.selectText}
                  taskLists={taskLists}
                  timeZone={timeZone}
                />
              ) : panel.kind === 'inspector' ? (
                <EventInspector
                  actions={inspector}
                  calendars={calendars}
                  event={panel.event}
                  onBack={panel.fromSearch ? () => setPanel(RESULTS) : undefined}
                  onClose={() => setPanel(CLOSED)}
                  onConvert={(scope) =>
                    setPanel({
                      fromSearch: panel.fromSearch,
                      kind: 'editEvent',
                      mode: defaultTodoKind(taskLists),
                      opening: nextOpening(),
                      seed: { event: panel.event, initialDate: focused, initialScope: scope },
                    })
                  }
                  onDeleted={closeDeleted(panel.event)}
                  onEdit={() =>
                    setPanel({
                      fromSearch: panel.fromSearch,
                      kind: 'editEvent',
                      opening: nextOpening(),
                      seed: { event: panel.event, initialDate: focused },
                    })
                  }
                  timeZone={timeZone}
                />
              ) : panel.kind === 'lesson' ? (
                <LessonPanel id={panel.id} onClose={() => setPanel(CLOSED)} />
              ) : panel.kind === 'editEvent' ? (
                <EditorPanel
                  asked={asked}
                  calendars={calendars}
                  initialKind={panel.mode}
                  onAnswer={answerLeaving}
                  onCancel={cancelEditor(panel.opening)}
                  onCapture={capture.start}
                  onClose={closeEditor(panel.opening)}
                  onUnsaved={reportUnsaved(panel.opening)}
                  opensOn={panel.opensOn}
                  quickAddFocus={quickAddFocus}
                  seed={panel.seed}
                  taskLists={taskLists}
                  timeZone={timeZone}
                />
              ) : (
                <EditorPanel
                  asked={asked}
                  calendars={calendars}
                  onAnswer={answerLeaving}
                  onCancel={cancelEditor(panel.opening)}
                  onCapture={capture.start}
                  onClose={closeEditor(panel.opening)}
                  onUnsaved={reportUnsaved(panel.opening)}
                  opensOn={panel.opensOn}
                  quickAddFocus={quickAddFocus}
                  seed={{ initialDate: focused, said: panel.said }}
                  task={panel.task}
                  taskLists={taskLists}
                  timeZone={timeZone}
                />
              )}
            </aside>
          )}
        </SlidingColumn>
        <SlidingColumn edge="right" open={todayIsShown} width={PANEL_WIDTH}>
          <aside
            className="flex w-[360px] shrink-0 flex-col border-l border-hairline bg-surface-subtle"
            data-panel-kind="rail"
            data-testid="today-panel"
          >
            <TodayRail
              colorOf={colorOf}
              drag={drag}
              onEditTask={(task) => setPanel({ kind: 'editTask', opening: nextOpening(), task })}
              onOpenEvent={(event) => setPanel({ event, kind: 'inspector' })}
              onShowInvitation={({ event }) =>
                setPanel({ event, kind: 'inspector' }, () =>
                  goToDay(eventStartDay(event, timeZone)),
                )
              }
              timeZone={timeZone}
            />
          </aside>
        </SlidingColumn>
      </div>

      <DragGhost drag={drag} />

      {/* Progress and errors only: the events found open the editor as drafts. */}
      {capture.state.kind !== 'idle' && capture.state.kind !== 'review' ? (
        <CaptureDialog onClose={capture.dismiss} state={capture.state} />
      ) : null}

      {viewBirthday ? (
        <Dialog
          key={`birthday:${viewBirthday.record.id}:${viewBirthday.date}`}
          label="Birthday"
          onClose={() => setViewBirthday(null)}
          panelClassName="max-h-[85vh] w-[420px] overflow-y-auto rounded-popover bg-surface-raised p-6 shadow-2xl"
          zIndex={30}
        >
          <h2 className="mb-4 text-lg font-semibold">Birthday</h2>
          <BirthdayDetail
            occurrence={viewBirthday}
            onClose={() => setViewBirthday(null)}
            timeZone={timeZone}
          />
        </Dialog>
      ) : null}
    </div>
  );
}
