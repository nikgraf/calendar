import { Schema } from 'effect';
import {
  type FinderReader,
  type Heard,
  ModelUnavailableError,
  type PhraseReader,
  type ReminderChange,
  type SessionSink,
} from '@calendar/ai';
import {
  type BackendClient,
  type CalendarInfo,
  type Contact,
  type DraftShift,
  type FreeSlot,
  type PlaceCandidate,
  type ItemKind,
  type TaskListInfo,
  type TaskRecord,
  Temporal,
} from '@calendar/core';
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { errorMessage } from './action.ts';
import {
  batchErrorOf,
  type BatchStop,
  draftCalendarKey,
  draftListKey,
  planAddAll,
  stopAfterLeaving,
} from './addAll.ts';
import {
  type DraftFocusRequest,
  useDraftFocusRequest,
  useRevealDraftDay,
  useSetDraftPreviews,
} from './draftAtoms.ts';
import { type CreatedItem, useRevealCreatedItem } from './createdItem.ts';
import {
  candidatePreviews,
  type DraftPreview,
  drawnOnce,
  previewOfPrefill,
  samePlace,
  todoPreview,
  wasPreview,
} from './draftPreview.ts';
import type { DraftField, DraftKeeps } from './draftChanges.ts';
import { type ContainerChange, draftContainers } from './draftContainers.ts';
import {
  type Draft,
  type DraftExtras,
  type FormSnapshot,
  type HandStep,
  QUESTION_OPEN,
  stepRule,
  threadLine,
  updateDraft,
  useDraftThread,
} from './draftThread.ts';
import {
  type EditorConfirm,
  type EditorConfirmAnswer,
  type EditorConfirmRequest,
  type EventEditorSeed,
  useEventEditorModel,
} from './editorModel.ts';
import { useEditorKinds } from './editorKinds.ts';
import type { EditorSourceKind } from './editorSwitch.ts';
import { livePlaceChoice } from './draftPlaces.ts';
import { editorQuestions } from './draftQuestions.ts';
import { editorDiscard, formReading, useFormChanged } from './editorUnsaved.ts';
import { blankPrefill } from './eventForm.ts';
import { rescheduledEventExclusion } from './findTimeModel.ts';
import { useBackendMutations } from './hooks.ts';
import { useLatest } from './latest.ts';
import { useOneWrite } from './oneWrite.ts';
import type { QuickAddItem } from './quickAddItem.ts';
import { repeatFieldsFor } from './repeatState.ts';
import { type TaskEditorSeed, useTaskEditorModel } from './taskEditorModel.ts';
import {
  guestsRefusal,
  type ReminderOnly,
  reminderOnlyAfter,
  todoKeepsRefusal,
  todoMoveRefusal,
  turnInvites,
  type TurnLimits,
  turnRefusal,
} from './threadRefusal.ts';
import { movedFrom, noChangeLines, shownMarks } from './threadSteps.ts';

/**
 * Drafts an editor opens with already made, as one thread: a capture's
 * events, or the copy of an entry an Ask answer found (`askActOpening`).
 */
export interface ThreadSeed {
  /** The day of the entry a copy was made of (`StartOptions.copyOf`). */
  readonly copyOf?: string | undefined;
  /** What the first draft holds beyond its item: where a copy goes. */
  readonly extras?: DraftExtras | undefined;
  readonly items: ReadonlyArray<QuickAddItem>;
  /** A caveat about the drafts, shown with the thread (the text was cut short). */
  readonly note?: string | undefined;
  /**
   * A copy from an answer: `utterance` is the question that found the
   * entry, a heading over the draft and not words said to it, so the
   * first turn reads none before it (`StartOptions.unsaid`).
   */
  readonly origin?: 'answer' | undefined;
  /** The text the drafts were read from: each draft's notes (`StartOptions.source`). */
  readonly source?: string | undefined;
  readonly utterance: string;
}

/**
 * A part of the form a step can change, which the form then marks (the
 * editor's `marks`): a draft's own fields, its guests, notes and
 * notifications, and the calendar or list it goes to.
 */
export type FlashField = DraftField | 'calendar' | 'guests' | 'list' | 'notes' | 'reminders';

/**
 * Existing event (edit mode), a prefilled slot (create mode), or a thread
 * of drafts. The Create with AI lesson opens a new item with a phrase
 * already in the quick-add field (`quickAddText`) and its frame above it
 * (`lesson`). An act from an Ask answer opens with words to say
 * (`said`): the Assistant's field holds them and sends them itself once
 * the thread holds its draft (`useSaidOnOpen`).
 */
export type EditorSeed = EventEditorSeed & {
  readonly lesson?: 'create' | undefined;
  readonly quickAddText?: string | undefined;
  readonly said?: string | undefined;
  readonly thread?: ThreadSeed | undefined;
};

/** What the Assistant's field holds as the editor opens: the words it says itself, or the lesson's phrase. */
export const openingWords = (seed: EditorSeed): string | undefined =>
  seed.said ?? seed.quickAddText;

/**
 * The words an editor opened with to say (`EditorSeed.said`), sent once
 * as typed words are (`send`: the quick-add field's `submit`, which shows
 * them on their way and keeps them in the field with the message when
 * they fail): as soon as the thread holds the draft they are about — the
 * copy the editor started with, or the saved item once its form has
 * settled — and the form has taken it in.
 */
export const useSaidOnOpen = ({
  editor,
  said,
  send,
}: {
  readonly editor: {
    readonly applying: boolean;
    readonly drafts: ReadonlyArray<unknown>;
  };
  readonly said: string | undefined;
  readonly send: (words: string) => Promise<void>;
}): void => {
  const sent = useRef(false);
  const due = said !== undefined && editor.drafts.length > 0 && !editor.applying;
  // The sender is the latest render's.
  const sendSaid = useEffectEvent(() => {
    if (said !== undefined) {
      void send(said);
    }
  });
  // Once, when the draft is there.
  useEffect(() => {
    if (due && !sent.current) {
      sent.current = true;
      sendSaid();
    }
  }, [due]);
};

/** A draft whose calendar has no color yet (no writable calendar): a neutral hue. */
const NO_CALENDAR_COLOR = '#8a8a8a';

/**
 * The calls a person makes by hand in the event form. A turn fills the
 * form through other doors (`applyPrefill`, `restoreExtras`, the editor's
 * own slot moves), so these tell the two apart.
 */
const EVENT_EDITS = [
  'addAttendee',
  'addReminder',
  'applyPlace',
  'applySlot',
  'keepLocationText',
  'pickPlace',
  'removeAttendee',
  'removeReminder',
  'setCalendarKey',
  'setDate',
  'setDescription',
  'setEndDate',
  'setEndTime',
  'setGuestText',
  'setIsAllDay',
  'setLocation',
  'setReminderMinutes',
  'setRepeat',
  'setRepeatCount',
  'setRepeatEnds',
  'setRepeatInterval',
  'setRepeatMonthly',
  'setRepeatOrdinal',
  'setRepeatOrdinalWeekday',
  'setRepeatUntil',
  'setScope',
  'setStartTime',
  'setTitle',
  'setUseDefaultReminders',
  'toggleWeekday',
] as const satisfies ReadonlyArray<keyof ReturnType<typeof useEventEditorModel>>;

/** …and in the to-do form. */
const TASK_EDITS = [
  'addDueDate',
  'clearDueDate',
  'setAlarm',
  'setDueDate',
  'setDueTime',
  'setListKey',
  'setNotes',
  'setPriority',
  'setRepeat',
  'setRepeatCount',
  'setRepeatEnds',
  'setRepeatInterval',
  'setRepeatMonthly',
  'setRepeatOrdinal',
  'setRepeatOrdinalWeekday',
  'setRepeatUntil',
  'setTimed',
  'setTitle',
  'setUrl',
  'toggleWeekday',
] as const satisfies ReadonlyArray<keyof ReturnType<typeof useTaskEditorModel>>;

/** A call's result that answers later. */
const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  typeof value === 'object' &&
  value !== null &&
  'then' in value &&
  typeof value.then === 'function';

/**
 * The model with each of `edits` reporting its call first — the form's
 * hand edits, as the forms receive the model; the editor's own calls go
 * to the model itself and report nothing. A call that answers later (a
 * picked place's coordinates, a kind switch that asks first) reports
 * again once it has: what it changed is in the form only then.
 */
export const reportingEdits = <Model extends object>(
  model: Model,
  edits: ReadonlyArray<keyof Model>,
  onEdit: () => void,
): Model => {
  const reporting = { ...model };
  for (const key of edits) {
    const call = model[key];
    if (typeof call === 'function') {
      // eslint-disable-next-line typescript/no-unsafe-type-assertion -- the wrapper passes its arguments and result through, but TypeScript cannot give it the signature of a member picked by a generic key.
      reporting[key] = ((...args: Array<unknown>) => {
        onEdit();
        const result: unknown = Reflect.apply(call, undefined, args);
        if (isThenable(result)) {
          // Either way it settles: a refusal changed nothing, which reads as nothing.
          void Promise.resolve(result).then(
            () => onEdit(),
            () => onEdit(),
          );
        }
        return result;
      }) as Model[typeof key];
    }
  }
  return reporting;
};

/**
 * The id the form goes by on the calendar while a new item's thread holds
 * no draft yet (no phrase said): no draft of the thread's has it, so a
 * click on its block focuses nothing.
 */
export const FORM_DRAFT_ID = 'form';

/**
 * Every draft as the calendar draws it: the focused one from the live
 * form (`live`) in the calendar or list the form has picked, an event with
 * the free slots offered beside it as candidates and, when the step on
 * show moved it, an outline where it stood before (`movedFrom`); the
 * others as the thread holds them, each in the color of the calendar or
 * list it would be written to (its own, else the form's —
 * `draftCalendarKey`, `draftListKey`). A to-do is drawn where its stored
 * to-do would be: on its day, at its time only on a list that keeps one,
 * and nowhere while it has no due day. A new item's editor before its
 * first phrase (`formAsDraft`) has no draft yet: its form is drawn as the
 * one it will be.
 */
export const threadPreviews = (
  drafts: ReadonlyArray<Draft>,
  focused: number,
  live: QuickAddItem,
  {
    calendarKey,
    calendars,
    formAsDraft = false,
    listKey = '',
    movedFrom,
    saved,
    taskLists = [],
    timeZone,
    undated = false,
  }: {
    /** The form's calendar. */
    readonly calendarKey: string;
    readonly calendars: ReadonlyArray<CalendarInfo>;
    /** A new item's editor: the form is drawn while the thread holds no draft. */
    readonly formAsDraft?: boolean | undefined;
    /** The form's to-do list. */
    readonly listKey?: string | undefined;
    /**
     * The focused draft as it was before the step on show, when that step
     * changed its day or hours: where it stood is outlined. Not where a
     * saved item still stands — its own block is the trace there — and
     * not when the form is back at that place.
     */
    readonly movedFrom?: Draft | undefined;
    /**
     * A saved item's thread: the item as it opened, and whether the form
     * is at one occurrence of a series. The calendar draws the item
     * itself, so its draft is drawn only once it is somewhere else — the
     * item's own block then shows where it was — and, at one occurrence,
     * without the series' rule.
     */
    readonly saved?: { readonly instance: boolean; readonly opened: Draft | undefined } | undefined;
    readonly taskLists?: ReadonlyArray<TaskListInfo> | undefined;
    readonly timeZone: string;
    /** The form's to-do has no due day. */
    readonly undated?: boolean | undefined;
  },
): ReadonlyArray<DraftPreview> => {
  const colorOf = (key: string) =>
    calendars.find((calendar) => `${calendar.accountId}:${calendar.id}` === key)?.colorHex ??
    NO_CALENDAR_COLOR;
  const listOf = (key: string) => taskLists.find((list) => `${list.accountId}:${list.id}` === key);
  /** An item as drawn in a calendar (an event) or on a list (a to-do). */
  const previewOf = (
    id: string,
    item: QuickAddItem,
    where: { calendar: string; focused: boolean; list: string; undated: boolean },
  ) =>
    item.kind === 'event'
      ? previewOfPrefill(id, item.prefill, {
          color: colorOf(where.calendar),
          focused: where.focused,
          timeZone,
        })
      : todoPreview(id, item.prefill, {
          color: listOf(where.list)?.colorHex,
          focused: where.focused,
          keepsTime: listOf(where.list)?.provider === 'apple',
          undated: where.undated,
        });
  /**
   * A draft before or as saved, where it stood: in the form's calendar (a
   * calendar moves no event), on its own list (a list decides whether a
   * to-do keeps its time).
   */
  const placeOf = (draft: Draft) =>
    previewOf(draft.id, draft.item, {
      calendar: calendarKey,
      focused: false,
      list: draftListKey(draft, taskLists, listKey),
      undated: draft.extras?.undated === true,
    });
  const thread = drafts.length === 0 && formAsDraft ? [{ id: FORM_DRAFT_ID, item: live }] : drafts;
  return thread.flatMap((draft, index) => {
    if (index === focused) {
      const preview = previewOf(draft.id, live, {
        calendar: calendarKey,
        focused: true,
        list: listKey,
        undated,
      });
      const candidates =
        live.kind === 'event'
          ? candidatePreviews(draft, live.prefill, { color: colorOf(calendarKey) })
          : [];
      const opened = saved?.opened ? placeOf(saved.opened) : undefined;
      // The saved item's own block stands for a draft only of its kind: a
      // to-do's chip is not the event (or the series) it is turning into.
      const standsAsOpened = (other: DraftPreview | undefined) =>
        samePlace(opened, other) && opened?.item === other?.item;
      if (saved?.opened && standsAsOpened(preview)) {
        return candidates;
      }
      const before = movedFrom ? placeOf(movedFrom) : undefined;
      const was =
        before && preview && !samePlace(before, preview) && !standsAsOpened(before)
          ? wasPreview(before)
          : undefined;
      const once = preview && saved?.instance ? drawnOnce(preview) : preview;
      return [...(once ? [once] : []), ...candidates, ...(was ? [was] : [])];
    }
    const preview = previewOf(draft.id, draft.item, {
      calendar: draftCalendarKey(draft, calendars, calendarKey),
      focused: false,
      list: draftListKey(draft, taskLists, listKey),
      undated: draft.extras?.undated === true,
    });
    return preview ? [preview] : [];
  });
};

/**
 * Runs `then` once each time `value` has become another one — never for
 * the value the editor opened with. For what the thread holds that was
 * right only under a value of the form's: the scope its free slots were
 * searched at, the rule its states were seeded with.
 */
const useOnChange = <A>(value: A, then: () => void): void => {
  const seen = useRef(value);
  const changed = useEffectEvent(() => then());
  // A change is handled once, when it happens.
  useEffect(() => {
    if (seen.current !== value) {
      seen.current = value;
      changed();
    }
  }, [value]);
};

/**
 * A new item's editor as a thread, shared by the desktop's side panel
 * and the iOS edit sheet: both editor models and the kind control, the
 * draft thread behind them, and everything between — the form takes the
 * focused draft over whenever the thread moves (a turn, an undo, a focus,
 * a removal) and its edits go back into the thread; a phrase goes to the
 * thread (a first one makes drafts, a later one changes them, one that
 * asks for free time proposes slots); each draft keeps the calendar or
 * list picked for it, and another draft taking the form shows as it was
 * left; a save among several drafts writes the focused one and keeps the
 * editor open on the next; "Add all" writes the others as they stand,
 * events and to-dos alike, then the focused one through its form. The
 * drafts are published for the calendar to draw (`useDraftPreviews`), the
 * focused draft's day is asked to be shown (`useOnDraftReveal`), and a
 * click on a draft block focuses it (`useRequestDraftFocus`), a drag of
 * the focused one moves the form's times (`useRequestDraftShift`).
 *
 * The platforms render it: the form, the turns, the pager, the chips.
 */
/** A calendar's default popup notifications, minutes before; undefined where it has none on record (Apple). */
const defaultMinutesOf = (
  calendars: ReadonlyArray<CalendarInfo>,
  key: string,
): ReadonlyArray<number> | undefined =>
  calendars
    .find((calendar) => `${calendar.accountId}:${calendar.id}` === key)
    ?.defaultReminders?.filter((override) => override.method === 'popup')
    .map((override) => override.minutes);

/**
 * The form's edits by hand, counted, and the step the ones the thread has
 * not read yet make: `take` hands it over once. A pick and the edits it
 * makes are one step: the pick's.
 */
const useHandEdits = () => {
  const [count, setCount] = useState(0);
  const unread = useRef<HandStep | undefined>(undefined);
  const edited = (how: HandStep = { kind: 'edit' }) => {
    unread.current = unread.current?.kind === 'pick' ? unread.current : how;
    setCount((edits) => edits + 1);
  };
  const take = (): HandStep | undefined => {
    const how = unread.current;
    unread.current = undefined;
    return how;
  };
  return { count, edited, take };
};

/**
 * Runs `onShift` for each drag of a draft block made while this editor is
 * open. The last editor's drag is still the latest request when another
 * opens, and both call their form by one id (`FORM_DRAFT_ID`).
 */
const useDraftShifts = (
  request: DraftFocusRequest | null,
  onShift: (id: string, shift: DraftShift) => void,
): void => {
  const [atOpen] = useState(request?.nonce);
  const take = useEffectEvent(() => {
    if (request?.shift && request.nonce !== atOpen) {
      onShift(request.id, request.shift);
    }
  });
  // The nonce names the drag.
  useEffect(() => take(), [request?.nonce]);
};

type ToggleCompletion = ReturnType<typeof useTaskEditorModel>['toggleCompletion'];

/**
 * Mark as Done, whose question over unsaved edits comes from the form and
 * not through `confirm`: it counts as asked too, so that the editor still
 * holds the edits while it is up.
 */
const countingQuestion = (
  toggle: ToggleCompletion,
  whileAsked: (question: () => Promise<boolean>) => Promise<boolean>,
): ToggleCompletion =>
  toggle && ((confirmDiscard) => toggle(confirmDiscard && (() => whileAsked(confirmDiscard))));

export const useThreadEditor = ({
  backend,
  calendars,
  confirm,
  finder,
  initialKind,
  onClose,
  onSaved,
  reader,
  seed,
  sessions,
  sourceKind,
  task,
  taskLists,
  taskSeed,
  timeZone,
}: {
  /** The events a finder phrase searches between. */
  readonly backend: BackendClient;
  readonly calendars: ReadonlyArray<CalendarInfo>;
  readonly confirm: EditorConfirm;
  /** How a finder phrase is read: the job set's `finder` (`tunedFinder` or `generalFinder`). */
  readonly finder: FinderReader;
  /** The kind to open on: a to-do for a "+" that wants one, or Convert. */
  readonly initialKind?: ItemKind | undefined;
  /** The editor's own close (see the event model): a promise keeps the write in force until it settles. */
  readonly onClose: () => void | Promise<void>;
  /** Save went through, as an event or a task. */
  readonly onSaved?: (() => void) | undefined;
  /** How the Assistant reads a phrase: its own model, through `tunedReader`. */
  readonly reader: PhraseReader;
  readonly seed: EditorSeed;
  /** Where the thread's record goes while Keep Assistant Sessions is on; none: nothing is kept. */
  readonly sessions?: SessionSink | undefined;
  readonly sourceKind: EditorSourceKind;
  /** Present when the editor was opened from a task (task edit mode). */
  readonly task?: TaskRecord | undefined;
  readonly taskLists: ReadonlyArray<TaskListInfo>;
  /** A new to-do's start: undated (an inbox add) and the list to open in. */
  readonly taskSeed?: Pick<TaskEditorSeed, 'dated' | 'listKey'> | undefined;
  readonly timeZone: string;
}) => {
  const mutations = useBackendMutations();
  // The form's calendar, where a draft that has none of its own would go (set below, once the form is made).
  const formCalendar = useRef('');
  const thread = useDraftThread({
    backend,
    // What a phrase can name: the calendars and lists the pickers offer a new item.
    containers: draftContainers(calendars, taskLists),
    defaultRemindersOf: (draft) =>
      defaultMinutesOf(calendars, draftCalendarKey(draft, calendars, formCalendar.current)),
    finder,
    reader,
    sessions,
    timeZone,
  });
  const { drafts, focused, version } = thread.state;
  const focusedDraft = drafts[focused];
  // An older step is on show (`stepTo`): the thread is a preview until
  // that step is kept or the newest is shown again.
  const previewing = thread.state.ahead.length > 0;
  const threadRef = useLatest(thread.state);
  const reveal = useRevealDraftDay();
  const revealCreated = useRevealCreatedItem();
  const setPreviews = useSetDraftPreviews();
  const focusRequest = useDraftFocusRequest();

  // A save among several drafts writes the focused one and keeps the
  // editor open on the next: the model's own close is held back once. The
  // focus cannot move while a write runs (`settled` below), so the draft
  // removed is the one that was written.
  const keepOpen = useRef(false);
  const closingAll = useRef(false);
  const saved = (created?: CreatedItem) => {
    if (created) {
      revealCreated(created);
    }
    onSaved?.();
    // The session log's: the item as the form wrote it, before its draft leaves.
    thread.wrote(readForm());
    const current = threadRef.current;
    if (current.drafts.length > 1 && !closingAll.current) {
      keepOpen.current = true;
      thread.remove(current.focused);
    }
  };
  const close = (): void | Promise<void> => {
    if (keepOpen.current) {
      keepOpen.current = false;
      return;
    }
    return onClose();
  };

  // A write's own question (a lossy move, a delete, Mark as Done over edits) is no write yet:
  // while it is asked, leaving would lose what the form holds (`writing`).
  const [asking, setAsking] = useState(0);
  const whileAsked = useCallback(async <A>(question: () => Promise<A>): Promise<A> => {
    setAsking((open) => open + 1);
    try {
      return await question();
    } finally {
      setAsking((open) => open - 1);
    }
  }, []);
  const dropForQuestion = useLatest(thread.dropForQuestion);
  const askFirst = useCallback(
    async (request: EditorConfirmRequest): Promise<EditorConfirmAnswer> => {
      // A yes to a write's question writes the form as it is then: an answer
      // of the Assistant's landing as it is given would be written unseen. A
      // switch writes nothing, and asks again if it drops more by then
      // (`agreeLoss`), so what is being read may land.
      if (request.kind !== 'switch') {
        dropForQuestion.current();
      }
      return whileAsked(() => confirm(request));
    },
    [confirm, dropForQuestion, whileAsked],
  );

  const taskModel = useTaskEditorModel({
    confirm: askFirst,
    onClose: close,
    onSaved: saved,
    seed: {
      convertFromEvent: seed.event,
      dated: taskSeed?.dated,
      existing: task,
      initialDate: seed.initialDate.toString(),
      initialTime: seed.initialTimes?.startTime,
      kind: initialKind === 'event' ? undefined : initialKind,
      listKey: taskSeed?.listKey,
    },
    taskLists,
  });
  const eventModel = useEventEditorModel({
    calendars,
    confirm: askFirst,
    onClose: close,
    onSaved: saved,
    seed: { ...seed, convertFromTask: task },
    timeZone,
  });
  useLayoutEffect(() => {
    formCalendar.current = eventModel.calendarKey;
  });
  const kinds = useEditorKinds({
    calendars,
    confirm: askFirst,
    eventModel,
    initialKind,
    previewEventToTask: mutations.previewEventToTask,
    sourceKind,
    taskLists,
    taskModel,
    timeZone,
  });
  const { apply, mode } = kinds;
  // "Add all" and a Save never overlap, and the focus stays put while
  // either runs: a draft written is the one that was shown.
  const write = useOneWrite();
  const writing = eventModel.busy || taskModel.busy || write.busy;
  // Nothing moves by hand while a write runs, nor while an older step is
  // on show: that one is looked at, and kept or left.
  const settled = !writing && !previewing;
  const [stopped, setStopped] = useState<BatchStop | null>(null);

  /** The form as the thread's item: what a turn starts from and what the preview draws. */
  const currentItem = (): QuickAddItem =>
    mode === 'event'
      ? { kind: 'event', prefill: eventModel.toPrefill() }
      : { kind: 'task', prefill: taskModel.toPrefill() };
  /**
   * What the form holds beyond the item: the event form's extras, and the
   * calendar picked for an event — or a to-do's list, notes, undated state
   * and Reminders-only fields. What the form of the other kind has for the
   * draft goes with it (`hidden`), and `showDraft` gives it back.
   */
  const todoExtras = () => ({
    listKey: taskModel.listKey,
    reminder: taskModel.reminderFields(),
    taskNotes: taskModel.notes,
    undated: !taskModel.dated,
  });
  const eventExtras = () => ({ ...eventModel.extras(), calendarKey: eventModel.calendarKey });
  // Keep what Save replaces with the visible fields, including the hidden
  // event whose repeat another change of scope will read.
  const seriesExtras = (): DraftExtras['series'] => {
    if (sourceKind !== 'event' || !eventModel.isRecurring) {
      return undefined;
    }
    if (mode === 'event') {
      return { scope: eventModel.scopeChosen ? eventModel.scope : undefined };
    }
    return {
      conversion: {
        carry: kinds.lastCarry(),
        event: eventModel.toPrefill(),
        repeat: eventModel.repeatFields,
        task: taskModel.conversion(),
      },
      scope: taskModel.convertScope,
    };
  };
  const currentExtras = (): DraftExtras => {
    const series = seriesExtras();
    return mode === 'event'
      ? {
          ...eventExtras(),
          hidden: { listKey: taskModel.listKey },
          repeat: eventModel.repeatFields,
          series,
        }
      : {
          ...eventModel.extras(),
          ...todoExtras(),
          hidden: { calendarKey: eventModel.calendarKey, location: eventModel.location },
          series,
        };
  };
  // The latest render's readers, for a turn that reads the form after an await.
  // The draft whose fields the form holds as rendered: set with the fields
  // themselves, so a reading names the draft it is of — after the focus
  // moved, the form shows the draft that left until it has taken the
  // other in.
  const [formOf, setFormOf] = useState<string | undefined>(undefined);
  const latest = useLatest({ extras: currentExtras, item: currentItem, shown: formOf });
  const readForm = (): FormSnapshot => ({
    extras: latest.current.extras(),
    item: latest.current.item(),
    ...(latest.current.shown === undefined ? {} : { shown: latest.current.shown }),
  });

  // Drafts the editor opened with (a capture) start the thread once.
  const { start } = thread;
  const startSeeded = useEffectEvent(() => {
    if (seed.thread) {
      const { copyOf, extras, items, origin, source, utterance } = seed.thread;
      start(
        items,
        utterance,
        origin === 'answer'
          ? { copyOf, ...(extras ? { extras } : {}), origin, unsaid: true }
          : { source },
      );
    }
  });
  // The editor is keyed per opening; the seed is read once.
  useEffect(() => startSeeded(), []);

  // A saved item is the first state of its own thread (`openThread`): a
  // phrase changes it, an edit by hand is a step from the start, and the
  // state before the first step is the item as saved. It opens once the
  // form holds all the item opened with — a series waits for its master's
  // answer, since the rule that brings is the form's own and no edit. Not
  // for an item that cannot be written, nor an editor opened to convert
  // (its form switches kind as it opens).
  const opensConverting =
    sourceKind === 'event' && initialKind !== undefined && initialKind !== 'event';
  const savedOpen =
    (sourceKind === 'event' && !eventModel.readOnly && !opensConverting) ||
    (sourceKind === 'task' && !taskModel.readOnly);
  const assistant: 'new' | 'none' | 'saved' =
    sourceKind === 'new' ? 'new' : savedOpen ? 'saved' : 'none';
  const seedReady = assistant === 'saved' && (sourceKind === 'task' || eventModel.ruleAnswered);
  // The form as one reading, against how it opened (`useFormChanged`).
  const formChanged = useFormChanged({
    isNew: sourceKind === 'new',
    kind: kinds.kind,
    mode,
    // The form on show only: a to-do's notes carried into the hidden event
    // form on a round trip through Event are no change of the to-do's, nor
    // is the list a look at Task picked one of the event's.
    reading: formReading({
      extras: mode === 'event' ? eventExtras() : todoExtras(),
      item: currentItem(),
      ruleDirty: eventModel.repeatDirty,
    }),
  });
  const { open } = thread;
  // The readers are the latest render's.
  const openSaved = useEffectEvent(() => open(readForm()));
  // Once, when the form has settled.
  useEffect(() => {
    if (seedReady) {
      openSaved();
    }
  }, [seedReady]);

  // A to-do whose due date the form had cleared: a turn that leaves its
  // day alone must not put the day back (applying a prefill dates it).
  const undated = useRef<{ readonly date: string } | null>(null);

  /**
   * A to-do's own, once the form holds its item: its list and
   * Reminders-only fields where the form had held it as one, its notes,
   * and a day the form had let go of — unless the thread dated it itself
   * (a slot placement says so in the extras; a retained time says
   * nothing, a reminder keeps its time while undated).
   */
  const applyTodoFields = (draft: Draft) => {
    const { extras, item } = draft;
    if (item.kind === 'task') {
      const listKey = draftListKey(draft, taskLists, '');
      if (listKey !== '') {
        taskModel.setListKey(listKey);
      }
      if (extras?.reminder?.alarmsOnly) {
        // Only a turn's alert: what the switch of kind carried stays.
        taskModel.restoreAlarms(extras.reminder.alarms);
      } else if (extras?.reminder) {
        taskModel.restoreReminderFields(extras.reminder, item.prefill);
      }
      taskModel.setNotes(extras?.taskNotes ?? '');
      const placed = extras?.undated === false;
      if (!placed && (extras?.undated || undated.current?.date === item.prefill.date)) {
        taskModel.clearDueDate?.();
      }
    }
    undated.current = null;
  };

  /**
   * The draft the form shows, changed by a phrase, or the first one: the
   * form takes its item through the kind control's `apply` (a phrase read
   * as the other kind switches, with the switch's question), and what the
   * form holds beyond the item follows the draft — all of it at once,
   * with the take-in below, while the kind stays. When it changes, the
   * item and all it holds follow once the switch has settled, the apply
   * held open until then: the switch fills the form from the other one,
   * and what the phrase gave (a note, a notification) goes over that.
   * What the step changed is marked from the thread itself
   * (`shownMarks`), not from here.
   */
  const applyDraft = (draft: Draft) => {
    const taken = apply(draft.item);
    if (isThenable(taken)) {
      setOpenApplies((open) => open + 1);
      void Promise.resolve(taken)
        .then(() => {
          eventModel.restoreExtras(draft.extras, true);
          applyTodoFields(draft);
        })
        .finally(() => setOpenApplies((open) => open - 1));
    } else {
      // The form starts clean for a draft it never held: nothing typed
      // for another draft — guests, notes, notifications — follows it.
      eventModel.restoreExtras(draft.extras, true);
      applyTodoFields(draft);
    }
  };

  /**
   * Another draft takes the form (a focus, a removal, an Undo that moved
   * the focus): it shows as it was left — its kind, its calendar or list,
   * everything the form held for it — or clean, in the calendar and list
   * the form has, for a draft it never held. Not a kind switch: nothing
   * carries over from the draft that left, nothing is asked.
   */
  const showDraft = (draft: Draft) => {
    const { item } = draft;
    // The hidden form too: it still has what the draft that left was given.
    const extras = draft.extras && {
      ...draft.extras,
      calendarKey: draft.extras.calendarKey ?? draft.extras.hidden?.calendarKey,
      listKey: draft.extras.listKey ?? draft.extras.hidden?.listKey,
    };
    undated.current = null;
    eventModel.restoreExtras(extras);
    taskModel.setListKey(draftListKey({ ...draft, extras }, taskLists, taskModel.listKey));
    taskModel.restoreReminderFields(extras?.reminder, item.prefill);
    taskModel.setNotes(extras?.taskNotes ?? '');
    const series = extras?.series;
    const conversion = series?.conversion;
    if (series) {
      eventModel.setScope(series.scope);
    }
    const as = kinds.show(item, conversion?.carry);
    if (as.kind === 'event') {
      // As typed for this draft, never as the one that left had it.
      eventModel.restoreRepeatFields(
        repeatFieldsFor(as.prefill.recurrence, extras?.repeat, as.prefill.date),
      );
    } else {
      if (conversion) {
        eventModel.applyPrefill(conversion.event);
        eventModel.restoreRepeatFields(conversion.repeat);
        taskModel.restoreConversion(conversion.task);
      }
      eventModel.setLocation(extras?.hidden?.location ?? '');
      if (extras?.undated) {
        taskModel.clearDueDate?.();
      }
    }
  };

  // Whatever the thread did (a turn, an undo, a focus, a removal), the
  // form takes the focused draft over and the calendar shows its day.
  // The form's own edits leave the version alone, so they never re-apply.
  // Another draft than the one shown is shown as it was left (`showDraft`);
  // the same one changed by a turn or an Undo — or the first one, which
  // replaces what the form held before the phrase — is applied, which may
  // switch the kind and ask about a loss. The thread emptied (the first
  // turn undone): the form goes back to the blank it opened as, so
  // nothing undone can still be saved.
  // A layout effect: what it sets renders in the commit right after the
  // one that shows the step in the step control and the card, in the
  // same task and before paint, so nothing on screen or reading the page
  // sees them a step apart — only that first commit's own effects still
  // do: its layout effects, and its passive ones, which React flushes
  // before the follow-up render. A passive take-in ran a task after a
  // turn's commit, the step drawn and the form a step behind (the steps
  // locked meanwhile), and an Undo's agreed only because the day revealed
  // here (a store write, rendered at once) pulled the form's updates into
  // the same render. Only a kind switch takes longer — it may ask first —
  // and it holds an apply open until it has settled (`applying`).
  const applied = useRef(0);
  const wasPreviewing = useRef(false);
  // The draft the form shows, by id; none before the first and after the last.
  const shown = useRef<string | undefined>(undefined);
  // The form is still taking the thread in while a version is unseen here
  // or an apply is open — a kind switch's question holds one open for as
  // long as it is asked. Counted, not compared: a new thread restarts the
  // version, and applies can settle out of order.
  const [seenVersion, setSeenVersion] = useState(version);
  const [openApplies, setOpenApplies] = useState(0);
  const takeIn = useEffectEvent(() => {
    // A step put on show (`stepTo`: an older one, or forward again out of
    // a preview) is taken over exactly as it was — its kind, what the form
    // held for it — like another draft: nothing is carried over or asked.
    const restored = previewing || wasPreviewing.current;
    wasPreviewing.current = previewing;
    if (focusedDraft) {
      const another = shown.current !== undefined && shown.current !== focusedDraft.id;
      shown.current = focusedDraft.id;
      // With the fields applyDraft sets, in the take-in's own commit.
      setFormOf(focusedDraft.id);
      if (another || restored) {
        showDraft(focusedDraft);
      } else {
        applyDraft(focusedDraft);
      }
      // A day the form cleared is stored as '' until repaired: nothing to show.
      try {
        reveal(Temporal.PlainDate.from(focusedDraft.item.prefill.date));
      } catch {
        // The form shows the field; the calendar stays where it is.
      }
    } else if (version > 0 && sourceKind === 'new') {
      shown.current = undefined;
      setFormOf(undefined);
      eventModel.applyPrefill(blankPrefill(seed));
      eventModel.resetRepeat(undefined);
      eventModel.restoreExtras(undefined);
      // The to-do form too, back to the blank it opened as.
      const blank = { date: seed.initialDate.toString(), title: '' };
      taskModel.applyPrefill(blank);
      taskModel.setNotes('');
      taskModel.restoreReminderFields(undefined, blank);
      if (taskSeed?.dated === false) {
        taskModel.clearDueDate?.();
      }
    }
  });
  // The version names exactly what the form must take over.
  useLayoutEffect(() => {
    if (version === applied.current) {
      return;
    }
    applied.current = version;
    setSeenVersion(version);
    takeIn();
  }, [version]);

  // Each edit made by hand in the form, counted: hands-free dictation
  // stops listening at the first one, and the thread reads the form once
  // the edit has rendered — what it changed is a step one can go back
  // over (`foldForm`). Not while the form is still taking a change of the
  // thread's in: its fields are then between two drafts. Once it has
  // taken one in, the form's own reading of that draft is kept as the
  // draft (no step): the next edit by hand is told from it exactly, and
  // not from how the thread happened to write the same values.
  const { count: userEdits, edited, take: takeUnread } = useHandEdits();
  const applying = seenVersion !== version || openApplies > 0;
  const { record, update } = thread;
  const wasApplying = useRef(false);
  const endedPreview = useRef(false);
  // The readers are the latest render's.
  const readEdits = useEffectEvent((tookIn: boolean) => {
    const how = takeUnread();
    // An older step on show is locked: there is nothing by hand to read,
    // and what it holds stays as the thread kept it.
    if (previewing || threadRef.current.drafts.length === 0) {
      return;
    }
    const form = readForm();
    if (how !== undefined) {
      record(form, how);
    } else if (tookIn) {
      update(threadRef.current.focused, form.item, form.extras);
    }
  });
  // The count names the edits.
  useEffect(() => {
    const tookIn = (wasApplying.current && !applying) || (endedPreview.current && !previewing);
    wasApplying.current = applying;
    endedPreview.current = previewing;
    if (!applying) {
      readEdits(tookIn);
    }
  }, [userEdits, applying, previewing]);

  // The steps: one back or forward, or to one by its position; "Use this"
  // keeps the one on show and lets the later ones go. Not while a write
  // runs, a phrase is being read or the form is still taking a step in.
  const stepsLocked = thread.busy || writing || applying;
  // Every step, oldest first: the steps below and the saved item's first drafts read it.
  const line = threadLine(thread.state);
  // Which draft the form shows, and how many there are, stays as it is
  // while the form is between two states of one: the pager, Remove and
  // "Add all" wait for a write, an older step on show and an apply —
  // a kind switch's question holds one open for as long as it is asked.
  const draftsSettled = settled && !applying;
  // A kind switch by hand that asks first ("Switch to task?") leaves the
  // form between two kinds until it is answered: counted as an apply like
  // a phrase's own switch, so the focus, the steps and dictation wait.
  // Uncounted, the answer landed on whichever draft was focused by then.
  const switchKind: typeof kinds.switchTo = async (next, scope) => {
    setOpenApplies((open) => open + 1);
    try {
      return await kinds.switchTo(next, scope);
    } finally {
      setOpenApplies((open) => open - 1);
    }
  };
  const steps = {
    /** How many steps are applied: the one on show, counted from 1 (0: before the first). */
    at: thread.state.steps.length,
    back: () => {
      if (!stepsLocked) {
        thread.stepBy(-1);
      }
    },
    forward: () => {
      if (!stepsLocked) {
        thread.stepBy(1);
      }
    },
    /** Every step, oldest first, the ones stepped back over dimmed. */
    line,
    locked: stepsLocked,
    /** Words that changed nothing, by the position of the step they follow (`noChangeLines`). */
    noChange: noChangeLines(thread.state),
    of: thread.state.steps.length + thread.state.ahead.length,
    show: (position: number) => {
      if (!stepsLocked) {
        thread.show(position);
      }
    },
    use: () => {
      if (!stepsLocked) {
        thread.keep();
        // Kept, the step on show is the newest: what lands next is a turn's, not a step put on show.
        wasPreviewing.current = false;
      }
    },
  };

  /**
   * The form moves into a free slot the thread offered (a chip, a
   * candidate block), and the calendar shows its day — a slot can lie
   * outside the days on view, and only a turn reveals on its own. A pick
   * by hand: it changes the date and times as the fields would.
   */
  const moveToSlot = (slot: FreeSlot) => {
    edited({ kind: 'pick', pick: 'slot' });
    eventModel.applySlot(slot);
    reveal(Temporal.PlainDate.from(slot.date));
  };

  /**
   * The names a turn invited that found no one contact, for the focused
   * event — only while its calendar can invite (an Apple calendar's form
   * cannot hold guests). Picking a contact puts the guest in the form;
   * the step that records it takes the name off the list, so going back
   * over the pick asks again. A name let go of just leaves the list.
   */
  const inviteeChoices =
    mode === 'event' && eventModel.canInvite ? (focusedDraft?.inviteeChoices ?? []) : [];
  const pickInvitee = (name: string, contact: Contact) => {
    if (!settled) {
      return;
    }
    edited({ kind: 'pick', name, pick: 'guest' });
    eventModel.addAttendee({ displayName: contact.displayName, email: contact.email });
  };
  const dismissInvitee = (name: string) => {
    if (settled) {
      thread.dropChoice(focused, name);
    }
  };

  /**
   * The places the focused event's last turn could have meant, the one
   * the field reads marked — while it reads that text or one of them
   * (`livePlaceChoice`). A pick makes a place the form's, pin and all,
   * as a hand edit; "as said" gives the text back as it was said, pin
   * gone. Either settles the choice (the step that records it takes it
   * off the draft, so going back over it asks again), as dismissing it
   * does.
   */
  const placeChoice =
    mode === 'event' ? livePlaceChoice(focusedDraft?.placeChoice, eventModel.location) : undefined;
  const pickPlaceChoice = (candidate: PlaceCandidate) => {
    if (!settled) {
      return;
    }
    edited({ kind: 'pick', pick: 'place' });
    eventModel.applyPlace(candidate.geo);
  };
  const keepPlace = () => {
    if (!settled || placeChoice === undefined) {
      return;
    }
    edited({ kind: 'pick', pick: 'place' });
    eventModel.keepLocationText(placeChoice.text);
  };
  /** The coordinates the form vouches for now, for the chips to tell a held place from its text. */
  const placeGeo = eventModel.extras().geo;
  const dismissPlace = () => {
    if (settled) {
      thread.dropPlace(focused);
    }
  };

  /**
   * What the Assistant asks about the focused draft, one at a time
   * (`draftQuestions.ts`): the place the field still reads, then the
   * names, numbered among those its turn brought. An answer is a pick
   * above; Skip leaves the form as it is and moves on to the next.
   */
  const questions = editorQuestions({
    applying,
    canInvite: eventModel.canInvite,
    draft: focusedDraft,
    event: mode === 'event',
    guests: inviteeChoices,
    livePlace: placeChoice,
  });
  const skipQuestion = () => {
    const { current } = questions;
    if (current?.kind === 'place') {
      dismissPlace();
    } else if (current?.kind === 'guest') {
      dismissInvitee(current.choice.name);
    }
  };

  /**
   * Another draft takes the form; the form's edits stay on the one leaving
   * it. Not mid-write, and not while the form is still taking a draft in
   * (a kind switch's question is open): its fields are between two drafts
   * then, and the answer would land on the draft focused meanwhile.
   */
  const switchFocus = (index: number) => {
    if (index === focused || drafts[index] === undefined || !settled || applying) {
      return;
    }
    setStopped(stopAfterLeaving(stopped, drafts[focused]?.id));
    thread.update(focused, currentItem(), currentExtras());
    thread.focus(index);
  };
  const takeFocusRequest = useEffectEvent(() => {
    if (!focusRequest) {
      return;
    }
    const index = threadRef.current.drafts.findIndex((draft) => draft.id === focusRequest.id);
    if (index !== -1) {
      // Mid-write the click is dropped (`switchFocus` checks), like the pager.
      switchFocus(index);
      // A candidate of the focused draft: the form moves into its slot.
      if (focusRequest.slot && index === focused && mode === 'event' && settled) {
        moveToSlot(focusRequest.slot);
      }
    }
  });
  // A click is handled once, when it arrives.
  useEffect(() => takeFocusRequest(), [focusRequest?.nonce]);
  // The focused draft, or the form itself before the first phrase: an edit
  // by hand, dropped mid-write like a click.
  useDraftShifts(focusRequest, (id, shift) => {
    if (id === (focusedDraft?.id ?? FORM_DRAFT_ID) && mode === 'event' && settled && !applying) {
      edited();
      eventModel.shiftTimes(shift);
    }
  });

  // The phrase goes to the thread: the first makes the draft(s), the rest
  // change them, one that asks for free time proposes slots. The model's
  // own failure modes become the field's message.
  // What a stored event can take from a turn (`turnRefusal`): a new item
  // takes whatever the words say — but for a time on a to-do whose list
  // keeps none (`keepsTime`), which goes for a saved to-do too.
  const limits: TurnLimits | undefined =
    sourceKind === 'event' && eventModel.existing
      ? {
          canInvite: eventModel.canInvite,
          canMoveCalendar: eventModel.canMoveCalendar,
          repeatEditable: eventModel.repeatLoaded,
          series: eventModel.openedOccurrence
            ? { opened: eventModel.openedOccurrence, scope: eventModel.scope }
            : undefined,
        }
      : undefined;
  /**
   * Whether a draft keeps a time of day: an event does, a to-do only on a
   * list that holds one — a Reminders list. A Google task has a due day
   * only, and Save sends no time: a turn that gives one is refused
   * (`todoTimeRefusal`), and the card shows none a draft carries from
   * elsewhere (a first phrase, a list switched since).
   */
  const listKeepsTime = (key: string): boolean =>
    taskLists.find((list) => `${list.accountId}:${list.id}` === key)?.provider === 'apple';
  const keepsTime = (draft: Draft): boolean => {
    if (draft.item.kind !== 'task') {
      return true;
    }
    if (draft.id === focusedDraft?.id) {
      return taskModel.provider === 'apple';
    }
    return listKeepsTime(draftListKey(draft, taskLists, taskModel.listKey));
  };
  /**
   * Whether a draft's guests are kept: an event's on a calendar that takes
   * a guest list. An Apple calendar's form holds none and its write
   * refuses one, so a turn that changes the guests there is refused
   * (`guestsRefusal`) and the card lists none a first phrase invited.
   */
  const calendarInvites = (key: string): boolean =>
    (calendars.find((each) => `${each.accountId}:${each.id}` === key)?.provider ?? 'google') ===
    'google';
  /** The calendar a draft would be written to: the form's for the one it shows. */
  const calendarOf = (draft: Draft): string =>
    draft.id === focusedDraft?.id
      ? eventModel.calendarKey
      : draftCalendarKey(draft, calendars, eventModel.calendarKey);
  const keepsGuests = (draft: Draft): boolean => {
    if (draft.item.kind !== 'event' || draft.id === focusedDraft?.id) {
      return draft.item.kind !== 'event' || eventModel.canInvite;
    }
    return calendarInvites(calendarOf(draft));
  };
  /**
   * What a to-do draft holds that only a Reminders list keeps, once a
   * turn made it `after` and changed its alerts (`reminders`): the form's
   * own fields for the draft it shows.
   */
  const reminderOnly = (
    draft: Draft,
    after: QuickAddItem,
    reminders: ReminderChange | undefined,
  ): ReminderOnly =>
    reminderOnlyAfter(
      draft.id === focusedDraft?.id ? taskModel.reminderFields() : draft.extras?.reminder,
      after,
      reminders,
    );
  /**
   * Why a turn cannot be taken (`Refuse`). A turn that names a calendar
   * or a list is held to what that one keeps: a time said with "on my
   * Reminders list" is kept there, guests invited with "in the Home
   * calendar" are not where Home takes none — nor for a stored event
   * whose own calendar takes none (`turnInvites`) — and a new reminder does not
   * go to a list that would drop what it holds (`todoMoveRefusal`). A
   * stored event's own limits (`turnRefusal`) count where it lives, and a
   * part of a series does not move.
   */
  const refuseTurn = (
    draft: Draft,
    after: QuickAddItem,
    guests: boolean,
    reminders: ReminderChange | undefined,
    container?: ContainerChange,
  ): string | undefined => {
    const alerts = (reminders?.add.length ?? 0) > 0;
    const timed = container?.kind === 'list' ? listKeepsTime(container.key) : keepsTime(draft);
    // Where a to-do the turn leaves lands: on the list the turn names, or
    // its own; the form's own draft (a first phrase's) and the focused one
    // where the form puts a to-do (`todoLanding`, as `apply` does — from
    // the event form the kind a new to-do opens in, whatever list it holds).
    const lands: ItemKind =
      container?.kind !== 'list' && (draft.id === FORM_DRAFT_ID || draft.id === focusedDraft?.id)
        ? kinds.todoLanding()
        : timed
          ? 'reminder'
          : 'task';
    const stored = eventModel.existing;
    const invites = turnInvites({
      named: container?.kind === 'calendar' ? calendarInvites(container.key) : undefined,
      own: keepsGuests(draft),
      stored:
        stored === undefined
          ? undefined
          : calendarInvites(`${stored.accountId}:${stored.calendarId}`),
    });
    const moves = container?.kind === 'calendar' && container.key !== calendarOf(draft);
    return (
      todoKeepsRefusal(draft.item, after, {
        alerts,
        // A saved reminder's rule the form cannot show stays as stored.
        editable: !(draft.id === focusedDraft?.id && taskModel.recurrenceUnsupported),
        lands,
        timed,
      }) ??
      (container?.kind === 'list' && draft.item.kind === 'task'
        ? todoMoveRefusal(reminderOnly(draft, after, reminders), {
            fromReminders: keepsTime(draft),
            name: container.name,
            stored: taskModel.existing !== undefined,
            toReminders: timed,
          })
        : undefined) ??
      (limits
        ? turnRefusal(draft.item, after, guests, { ...limits, canInvite: invites }, moves)
        : guestsRefusal(guests, invites))
    );
  };
  // The latest render's: the kind or the list may be switched while a phrase is read.
  const latestRefuse = useLatest(refuseTurn);
  /**
   * What of a draft is saved where it goes: what its card and row show
   * (`cardLines`, `describeDraft`). A to-do's alerts and repeat go where
   * its time does: only a Reminders list holds them.
   */
  const keeps = (draft: Draft): DraftKeeps => ({
    alerts: keepsTime(draft),
    guests: keepsGuests(draft),
    repeat: keepsTime(draft),
    time: keepsTime(draft),
  });
  // A saved series' free slots were searched at the scope the form was at
  // ("All events" leaves the series' own occurrences out of the way, "This
  // event" only the one): at another scope they no longer hold, so they
  // are let go of, with a search still out. A new item has no scope.
  useOnChange(eventModel.scope, thread.dropSlots);
  // A saved series' rule that arrives after its thread opened (the master
  // was read late, or the rule changed elsewhere): the form has seeded
  // itself with it again by now, and the thread's states follow.
  useOnChange(eventModel.ruleKey, () => {
    const { item } = readForm();
    if (assistant !== 'saved' || item.kind !== 'event') {
      return;
    }
    // A step had given the item another rule than it opened with: that
    // one is the draft's still (`reseedRule` leaves it), so the form shows
    // it again — it seeded itself with the arrived rule, and Save would
    // send none.
    const kept = stepRule(threadRef.current);
    thread.reseedRule(item.prefill.recurrence);
    if (kept !== undefined) {
      eventModel.resetRepeat(kept.recurrence);
    }
  });
  const onPhrase = async (text: string, heard?: Heard): Promise<string | undefined> => {
    if (previewing) {
      return 'An earlier step is on show — use it or go forward first.';
    }
    // Their answer would come in under the question, or as it is answered.
    if (asking > 0) {
      return QUESTION_OPEN;
    }
    try {
      const item = currentItem();
      // An undated to-do: its stored day is a placeholder the form had let go of.
      undated.current =
        threadRef.current.drafts.length > 0 && item.kind === 'task' && !taskModel.dated
          ? { date: item.prefill.date }
          : null;
      return await thread.phrase(text, {
        // A saved item's thread starts as that item: its words only change it.
        canStart: sourceKind === 'new',
        // The event being moved is not in its own way.
        exclude:
          sourceKind === 'event'
            ? rescheduledEventExclusion(
                eventModel.existing,
                eventModel.scope,
                eventModel.masterSeries,
              )
            : undefined,
        fallbackDate: seed.initialDate.toString(),
        heard,
        read: readForm,
        refuse: (...turn) => latestRefuse.current(...turn),
      });
    } catch (error) {
      return Schema.is(ModelUnavailableError)(error)
        ? 'The Assistant’s model is not available.'
        : "That couldn't be read — try rephrasing.";
    }
  };

  // What the step on show changed, for the form and the cards to mark.
  const labels = {
    calendar: (key: string) =>
      calendars.find((calendar) => `${calendar.accountId}:${calendar.id}` === key)?.summary ?? key,
    list: (key: string) =>
      taskLists.find((list) => `${list.accountId}:${list.id}` === key)?.title ?? key,
  };
  const marks = shownMarks(thread.state, labels);

  // The drafts as the calendar draws them, sent when something changed;
  // none once the editor goes.
  const liveItem = currentItem();
  const previews = threadPreviews(drafts, focused, liveItem, {
    calendarKey: eventModel.calendarKey,
    calendars,
    formAsDraft: assistant === 'new',
    listKey: taskModel.listKey,
    movedFrom: movedFrom(thread.state, marks),
    saved:
      assistant === 'saved'
        ? {
            instance: eventModel.isRecurring && eventModel.scope === 'instance',
            // The item as saved: the drafts before the first step, else the one there is.
            opened: line[0]?.before.drafts[0] ?? drafts[0],
          }
        : undefined,
    taskLists,
    timeZone,
    undated: liveItem.kind === 'task' && !taskModel.dated,
  });
  const previewKey = JSON.stringify(previews);
  const sendPreviews = useEffectEvent(() => setPreviews(previews));
  // The key is the previews' content.
  useEffect(() => sendPreviews(), [previewKey]);
  const clearPreviews = useEffectEvent(() => setPreviews([]));
  // The editor going is what clears the drafts.
  useEffect(() => () => clearPreviews(), []);

  // "Add all": the other drafts as they stand, events and to-dos alike,
  // each into the calendar or list picked for it (`planAddAll`) — each
  // checked as Save would check the form, the first one that fails shown
  // in the form with the reason — then the focused one through its form,
  // which closes the editor. A failed write stops the batch with its
  // reason; what was written has left the thread, the rest stays.
  const canAddAll = drafts.length > 1;
  const forms = useLatest({ event: eventModel, mode, todo: taskModel });
  const addAll = () =>
    write.run(async () => {
      setStopped(null);
      // The form's edits go into the thread first: should the batch stop
      // short, the focused draft is still what the user last saw.
      const form = readForm();
      const current = updateDraft(
        threadRef.current,
        threadRef.current.focused,
        form.item,
        form.extras,
      );
      thread.update(current.focused, form.item, form.extras);
      const plan = planAddAll(current, {
        calendars,
        // A draft the form never showed goes where the form points now.
        defaults: { calendarKey: eventModel.calendarKey, listKey: taskModel.listKey },
        taskLists,
        timeZone,
      });
      if (plan.kind === 'blocked') {
        const blocking = current.drafts[plan.index];
        setStopped(blocking ? { id: blocking.id, reason: plan.reason } : null);
        thread.focus(plan.index);
        return;
      }
      for (const planned of plan.writes) {
        try {
          await (planned.kind === 'event'
            ? mutations.createEvent(planned.event)
            : mutations.createTask(planned.task));
        } catch (error) {
          setStopped({ id: planned.id, reason: errorMessage(error) });
          return;
        }
        // The session log's: the draft as it stood, before it leaves.
        const written = current.drafts.find((draft) => draft.id === planned.id);
        if (written) {
          thread.wrote({ extras: written.extras, item: written.item, shown: written.id });
        }
        // Written: out of the thread, so a failing form save cannot add it twice.
        thread.removeMany([planned.id]);
      }
      closingAll.current = true;
      try {
        // The form as it is now: a turn may have landed while the others were written.
        await forms.current[forms.current.mode].save();
      } finally {
        closingAll.current = false;
      }
    });

  // Closing now would lose something put in here (`editorUnsaved`):
  // Cancel, a swipe down and another item opened over the editor ask first.
  const discard = editorDiscard({
    assistant,
    draftKinds: drafts.map((draft) => draft.item.kind),
    formChanged,
    kind: kinds.kind,
    mode,
    previewing,
    readOnly: { event: eventModel.readOnly, todo: taskModel.readOnly },
    sourceKind,
    userEdits,
    writing: writing && asking === 0,
  });

  return {
    addAll,
    /** The form is still taking the thread's last change in: the next phrase waits. */
    applying,
    /**
     * Whether the assistant can work on what is open: a new item, a saved
     * one that can be written (its thread starts as that item), or not at
     * all (a read-only item, a birthday, an editor opened to convert).
     */
    assistant,
    batchError: batchErrorOf(stopped, drafts),
    canAddAll,
    /** A name let go of: no contact is picked for it. */
    dismissInvitee,
    /** The place row let go of; the field keeps what it reads. */
    dismissPlace,
    drafts,
    /** The pager, Remove and "Add all" may act: no write, no older step on show, no apply open. */
    draftsSettled,
    /** For the forms: the setters a person moves count as `userEdits`. */
    eventModel: reportingEdits(eventModel, EVENT_EDITS, edited),
    focused,
    focusedDraft,
    /** Names the focused event's turns invited that need a contact picked. */
    inviteeChoices,
    /** The location text back as said, pin gone; the row stays. */
    keepPlace,
    keeps,
    /** The kind control's switch counts as an edit too. */
    kinds: reportingEdits({ ...kinds, switchTo: switchKind }, ['switchTo'], edited),
    /** How a calendar or a list is named in a step's changes (`lineChanges`). */
    labels,
    liveItem,
    /** The fields the step on show changed, marked until another step is shown. */
    marks,
    moveToSlot,
    onPhrase,
    /** The phrase being read is let go of: dictation reads it again, grown (`useQuickAddModel`). */
    dropPhrase: thread.drop,
    /** A contact picked for a name a turn invited: the guest joins the form. */
    pickInvitee,
    /** A place picked among a turn's candidates: the form takes its text and pin. */
    pickPlaceChoice,
    /** The places the focused event's last turn could have meant, the one the form holds among them. */
    placeChoice,
    /** The coordinates the form vouches for now: which chip is held, if any. */
    placeGeo,
    /** The question asked now and its number (`questionsAsked`). */
    questions,
    /** An older step is on show: the form is locked and Save is off until it is kept or left. */
    previewing,
    settled,
    /** The question on show let go of: the form stays as it is. */
    skipQuestion,
    /** The thread's steps and the way through them. */
    steps,
    switchFocus,
    taskModel: reportingEdits(
      { ...taskModel, toggleCompletion: countingQuestion(taskModel.toggleCompletion, whileAsked) },
      TASK_EDITS,
      edited,
    ),
    thread,
    /**
     * Closing now would lose something put in here: a new item's drafts,
     * or a form that differs from how it opened (`editorUnsaved`).
     */
    unsaved: discard.unsaved,
    /** What Cancel, a swipe down or another item opened over the editor asks while it is `unsaved`. */
    unsavedQuestion: discard.question,
    /** Moves at each edit made by hand in the form (the phrase field's `editKey`: dictation ends). */
    userEdits,
    write,
    /**
     * A Save, a delete or "Add all" is being written, its question (if
     * any) answered: what the form shows lands whether the editor stays.
     */
    writing: writing && asking === 0,
  };
};
