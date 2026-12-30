import { copyAfterTurn, type CopyWait } from './copyWait.ts';
import {
  isFinderPhrase,
  type FinderReader,
  type Heard,
  NO_SLOT_FITS,
  type NotesChange,
  type PhraseReader,
  proposeSlots,
  type QuickAddPrefill,
  readExtras,
  readingsFor,
  type QuickAddTaskPrefill,
  type ReminderChange,
  type SessionSink,
  type TurnDraft,
} from '@calendar/ai';
import {
  type AttendeeInput,
  type BackendClient,
  canonicalReminders,
  type EventRecord,
  EventReminders,
  type EventVisibility,
  type FreeSlot,
  type GeoLocation,
  draftMinutes,
  normalizeLocationKey,
  type PlaceCandidate,
  type RecurringScope,
  ReminderOverride,
  Temporal,
} from '@calendar/core';
import { Cache, Effect } from 'effect';
import { useEffect, useRef, useState } from 'react';
import {
  changedDraftFields,
  describeDraftItem,
  draftChanges,
  lastDayOf,
  type StepField,
  summarizeChange,
  timesOf,
} from './draftChanges.ts';
import {
  type ContainerChange,
  containerChange,
  containerNames,
  type DraftContainers,
} from './draftContainers.ts';
import {
  alertMinutesOf,
  applyAlarmChange,
  applyNotesChange,
  applyReminderChange,
  describeAlarmChange,
  describeNotesChange,
  describeReminderChange,
} from './draftExtras.ts';
import {
  applyGuestChange,
  type GuestChange,
  guestLabel,
  guestsNamed,
  sameChoice,
  type InviteeChoice,
  resolveInvitees,
} from './draftInvitees.ts';
import { type PlaceChange, type PlaceChoice, settlePlace } from './draftPlaces.ts';
import { type Asked, askedAfterTurn } from './draftQuestions.ts';
import type { EventEditorPrefill } from './editorModel.ts';
import type { LastCarry } from './editorSwitch.ts';
import type { Conversion } from './taskForm.ts';
import { useLatest } from './latest.ts';
import { type OtherReading, otherReadings, type ReadingOutcome } from './otherReadings.ts';
import { convertQuickAddItem, type QuickAddItem } from './quickAddItem.ts';
import {
  recurrenceKey,
  recurrenceKeyOn,
  type RepeatFields,
  ruleOnDay,
  seedRepeatFields,
} from './repeatState.ts';
import {
  beginTurn,
  EMPTY_TRACE,
  endTurn,
  finishedSession,
  openRead,
  savedItem,
  sessionInvitees,
  sessionPlace,
  type SessionTrace,
  tracedPick,
  turnNotes,
  type TurnNotes,
  withPick,
  withSaved,
  withTracedReadings,
} from './sessionTrace.ts';
import type { ReminderFields } from './taskEditorModel.ts';
import {
  beginSearch,
  endSearch,
  letGoBy,
  nextRequest,
  noRequests,
  questionOpens,
  type ThreadRequests,
  unscopeSearch,
} from './threadRequests.ts';

/**
 * The thread behind a new item: what the user said, turn by turn, and the
 * drafts those words made. One phrase starts it (or a capture, with every
 * event a paste held); each later utterance refines the drafts — a change
 * is a new turn, never a new item — and Undo takes the last turn back.
 * The form shows the focused draft and the calendar draws them all, so a
 * draft is seen before anything is written; nothing is saved until Save.
 *
 * Pure state and transitions here, tested without React; `useDraftThread`
 * threads them into a hook with the model calls.
 */

/**
 * What the form holds of a draft beyond its prefill — guests, notes,
 * notifications, the calendar or list picked, a to-do's own fields —
 * kept per draft so they never follow the form to the next draft, and
 * written with it by "Add all".
 */
export interface DraftExtras {
  readonly attendees: ReadonlyArray<AttendeeInput>;
  /** The calendar picked for the draft (`accountId:calendarId`), when the form showed it as an event. */
  readonly calendarKey?: string | undefined;
  readonly description: string;
  /** Coordinates picked for the location text, while they still match it. */
  readonly geo?: GeoLocation | undefined;
  /**
   * What the form of the other kind held for the draft: a to-do's calendar
   * and place as an event, an event's list as a to-do. On show only once
   * the draft is of that kind again.
   */
  readonly hidden?:
    | {
        readonly calendarKey?: string | undefined;
        readonly listKey?: string | undefined;
        readonly location?: string | undefined;
      }
    | undefined;
  /** The list picked for the draft (`accountId:listId`), when the form showed it as a to-do. */
  readonly listKey?: string | undefined;
  /** The location text kept as said: no place for it, none looked up (`keepLocationText`). */
  readonly locationAsSaid?: string | undefined;
  /** A to-do's Reminders-only fields, when the form showed the draft as one. */
  readonly reminder?: ReminderFields | undefined;
  /** The notifications as edited; undefined while untouched (the calendar's default). */
  readonly reminders: EventReminders | undefined;
  /**
   * An event's repeat fields as typed, when the form showed the draft as
   * one: its item's rule cannot tell an end day that was emptied from no
   * end. They count while they make that rule (`repeatFieldsFor`).
   */
  readonly repeat?: RepeatFields | undefined;
  /** The saved series this step edits or replaces. Unchosen still asks on conversion. */
  readonly series?:
    | {
        readonly conversion?: {
          readonly carry: LastCarry;
          readonly event: EventEditorPrefill;
          readonly repeat: RepeatFields;
          readonly task: Conversion;
        };
        readonly scope: RecurringScope | undefined;
      }
    | undefined;
  /** A to-do's notes, when the form showed the draft as one. */
  readonly taskNotes?: string | undefined;
  /** A to-do whose due day the form let go of: its stored day is a placeholder. */
  readonly undated?: boolean | undefined;
  /** A to-do's link the event took over: the event form has no field for it, Save writes it. */
  readonly url?: string | undefined;
  /** The private mark of the event the draft is a copy of (`askActCopy`): no control shows or sets it. */
  readonly visibility?: EventVisibility | undefined;
}

export interface Draft {
  /**
   * How many questions the turn that brought the open ones asked together
   * (`askedAfterTurn`), by kind: what "Question 2 of 2" counts against
   * once the first was answered. Absent with nothing to ask.
   */
  readonly asked?: Asked | undefined;
  /**
   * A copy of an entry an answer found, while it waits on today for a
   * day of its own (`CopyWait`): a turn that gives it one ends the wait
   * (`copyAfterTurn`).
   */
  readonly copyOf?: CopyWait | undefined;
  /**
   * Set once the form held the draft, a turn gave it guests or a capture
   * its notes; absent for a draft the form never showed.
   */
  readonly extras?: DraftExtras | undefined;
  readonly id: string;
  /**
   * Names the words invited that found no one contact, for the user to
   * pick from (`draftInvitees.ts`). They stay until picked, dismissed,
   * said again or answered by a turn that names the person; Undo brings
   * back the ones a turn settled.
   */
  readonly inviteeChoices?: ReadonlyArray<InviteeChoice> | undefined;
  readonly item: QuickAddItem;
  /**
   * The places the last turn's location text could mean, for the user to
   * pick from (`draftPlaces.ts`) — the one taken marked. It stays until
   * one is picked, the text kept as said, the choice dismissed, or a turn
   * sets another place; going back brings back the one a step settled.
   */
  readonly placeChoice?: PlaceChoice | undefined;
  /**
   * The free slots a finder phrase found for the draft, best first, the
   * draft sitting in one of them: the form offers them as chips, the grid
   * draws the others as candidates. Found for that phrase's constraints,
   * so the next turn drops them (Undo brings them back).
   */
  readonly slots?: ReadonlyArray<FreeSlot> | undefined;
}

/**
 * What a turn did to one draft: its item as it should be, the slots found
 * for it (if any), and its extras where the turn changed them (a to-do
 * placed in a slot is dated) — so the state before the turn, which Undo
 * restores, is the one the thread held.
 */
export interface DraftChange {
  /** The calendar or list the words named: where the draft goes from this turn on. */
  readonly container?: ContainerChange | undefined;
  readonly extras?: DraftExtras | undefined;
  /** Whom the turn invited or took off: applied to the draft's guests as they are when it lands. */
  readonly guests?: GuestChange | undefined;
  readonly id: string;
  readonly item: QuickAddItem;
  /** What the words did to the notes: applied to the draft's as they are when it lands. */
  readonly notes?: NotesChange | undefined;
  /** What the turn's location text could mean: a place taken, a choice left, or nothing. */
  readonly place?: PlaceChange | undefined;
  /** What the words did to the notifications: applied to the draft's as they are when it lands. */
  readonly reminders?: ReminderChange | undefined;
  /** The words gave the day, even where it is the day the draft held (a refinement's `saidDay`). */
  readonly saidDay?: boolean | undefined;
  readonly slots?: ReadonlyArray<FreeSlot> | undefined;
}

/** A phrase said or typed to the thread: one step of its history. */
export interface PhraseStep {
  /**
   * The drafts the turn made or changed, by id: whose words these are
   * (`turnsOf`). A turn that changed nothing is nobody's, and neither are
   * the words drafts came with that were not said to make them
   * (`StartOptions.unsaid`).
   */
  readonly drafts: ReadonlyArray<string>;
  readonly id: string;
  readonly kind: 'phrase';
  /** What the turn did to the drafts, in words — the thread's visible history. */
  readonly summary: string;
  readonly utterance: string;
}

/**
 * An edit made by hand in the form: the fields it changed on one draft.
 * Further edits to the same fields join the step (a title typed letter by
 * letter is one step); an edit to another field starts the next.
 */
export interface EditStep {
  readonly drafts: ReadonlyArray<string>;
  readonly fields: ReadonlyArray<StepField>;
  readonly id: string;
  readonly kind: 'edit';
}

/** What a pick settles: a contact for a name, a place for a text, a free slot. */
export type PickKind = 'guest' | 'place' | 'slot';

/** A choice the thread offered, taken by hand: a contact, a place or a free slot. */
export interface PickStep {
  readonly drafts: ReadonlyArray<string>;
  readonly id: string;
  readonly kind: 'pick';
  readonly pick: PickKind;
}

/**
 * One step of a thread, oldest first in `steps`: what happened to the
 * drafts between two of the states the thread can go back to — a phrase,
 * an edit by hand, a choice picked.
 */
export type DraftStep = EditStep | PhraseStep | PickStep;

/**
 * How the form came to hold what a fold reads from it: an edit, or a pick
 * among what the thread offered — a contact picked for a `name` settles
 * that open choice in the same step, so going back over it reopens it.
 */
export type HandStep =
  | { readonly kind: 'edit' }
  | { readonly kind: 'pick'; readonly name?: string | undefined; readonly pick: PickKind };

/** The drafts at one moment of the thread, and the one the form shows. */
export interface Snapshot {
  readonly drafts: ReadonlyArray<Draft>;
  readonly focused: number;
}

/** A step the thread stepped back over, with the drafts as it left them: what going forward restores. */
export interface StepAhead {
  readonly after: Snapshot;
  readonly step: DraftStep;
}

/**
 * Words said to the thread that left every draft as it was. They are
 * answered in the conversation and make no step: there is no other
 * version to go back to. They stand after the step that was the newest
 * when they were said.
 */
export interface NoChangeTurn {
  /** The step they followed, by id; undefined: none yet (a saved item as it opened). */
  readonly after: string | undefined;
  /** The one draft they were said to, by id; undefined for words said to several. */
  readonly draft: string | undefined;
  readonly id: string;
  /**
   * What the turn could not do, in a sentence for the answer ("At most 5
   * notifications."): its words asked for what the draft cannot hold.
   */
  readonly note: string | undefined;
  /** For dictated words: the recogniser's other readings that would change something. */
  readonly readings: ReadonlyArray<OtherReading>;
  readonly utterance: string;
}

export interface DraftThreadState extends Snapshot {
  /**
   * The steps stepped back over, nearest first. Empty unless an older step
   * is shown (`stepTo`): the thread is then a preview until that step is
   * kept (`keepShown`, which lets these go) or the newest is shown again.
   */
  readonly ahead: ReadonlyArray<StepAhead>;
  /** The drafts as they were before each step, oldest first: what going back restores. */
  readonly history: ReadonlyArray<Snapshot>;
  /** Words that changed nothing, oldest first, each after the step it followed. */
  readonly noChange: ReadonlyArray<NoChangeTurn>;
  /** What happened, oldest first: one entry per `history` snapshot. */
  readonly steps: ReadonlyArray<DraftStep>;
  /**
   * Moves on every change the form must take over (a turn, an undo, a
   * focus, a removal) and stays on the form's own edits (`foldForm`),
   * so a panel re-applies the focused draft exactly when it should.
   */
  readonly version: number;
}

/**
 * The day words are said on and the time of day (`HH:MM`), read at one
 * moment so the two never straddle midnight: a weekday named on that
 * weekday is today only until its start.
 */
const saidNow = (timeZone: string): { readonly clock: string; readonly referenceDate: string } => {
  const now = Temporal.Now.plainDateTimeISO(timeZone);
  return {
    clock: now.toPlainTime().toString({ smallestUnit: 'minute' }),
    referenceDate: now.toPlainDate().toString(),
  };
};

export const EMPTY_THREAD: DraftThreadState = {
  ahead: [],
  drafts: [],
  focused: 0,
  history: [],
  noChange: [],
  steps: [],
  version: 0,
};

/**
 * The words that changed nothing, without those said after a step that
 * was let go of (Undo, "Use this" on an older one, a turn from it): they
 * were said to a version that is gone.
 */
const keptTurns = (
  turns: ReadonlyArray<NoChangeTurn>,
  steps: ReadonlyArray<DraftStep>,
): ReadonlyArray<NoChangeTurn> =>
  turns.filter((turn) => turn.after === undefined || steps.some((step) => step.id === turn.after));

/**
 * The words that changed nothing, once some steps left the line while
 * the rest stayed where they were (the edits of a draft that was
 * written): those said after a step that left follow the nearest step
 * before it that stayed.
 */
const reanchored = (
  turns: ReadonlyArray<NoChangeTurn>,
  before: ReadonlyArray<DraftStep>,
  after: ReadonlyArray<DraftStep>,
): ReadonlyArray<NoChangeTurn> => {
  const stays = new Set(after.map((step) => step.id));
  return turns.map((turn) => {
    if (turn.after === undefined || stays.has(turn.after)) {
      return turn;
    }
    const at = before.findIndex((step) => step.id === turn.after);
    const anchor = before.slice(0, Math.max(at, 0)).findLast((step) => stays.has(step.id));
    return { ...turn, after: anchor?.id };
  });
};

/**
 * A saved item as the first state of its own thread: one draft, read from
 * the form the item opened in, and no step yet. A phrase then changes it
 * as it changes any draft, an edit by hand is a step from the start, and
 * the state before the first step is the item as saved, never nothing.
 */
export const openThread = (
  base: FormSnapshot,
  id: () => string = nextDraftId,
): DraftThreadState => ({
  ...EMPTY_THREAD,
  drafts: [{ ...(base.extras ? { extras: base.extras } : {}), id: id(), item: base.item }],
});

/** A turn's words name someone to invite or to take off. */
const changesGuests = (change: GuestChange | undefined): boolean =>
  change !== undefined && change.invited.length + change.remove.length > 0;

/** The steps that are phrases, oldest first: what was said to the thread. */
export const phraseSteps = (state: DraftThreadState): ReadonlyArray<PhraseStep> =>
  state.steps.filter((step) => step.kind === 'phrase');

let counter = 0;
/** A fresh id for a draft or a turn; injectable so tests read stable ids. */
export const nextDraftId = (): string => {
  counter += 1;
  return `draft-${counter}`;
};

/** What a draft holds beyond its item before the form ever showed it: nothing. */
const BLANK_EXTRAS: DraftExtras = { attendees: [], description: '', reminders: undefined };

/**
 * A turn's guests folded into a draft: its guest list (on its extras,
 * blank ones for a draft the form never held) and its open choices, plus
 * what changed in words — "invites Tom Baker", "uninvites Anna", "which
 * Tom?", "no contact “Sarah”".
 */
const withGuests = (
  draft: Draft,
  change: GuestChange | undefined,
): { readonly draft: Draft; readonly said: ReadonlyArray<string> } => {
  if (change === undefined || draft.item.kind !== 'event') {
    return { draft, said: [] };
  }
  const extras = draft.extras ?? BLANK_EXTRAS;
  const { added, attendees, choices, removed } = applyGuestChange(
    extras.attendees,
    draft.inviteeChoices ?? [],
    change,
  );
  const said = [
    ...(added.length > 0 ? [`invites ${added.map(guestLabel).join(', ')}`] : []),
    ...(removed.length > 0 ? [`uninvites ${removed.map(guestLabel).join(', ')}`] : []),
    ...change.choices.map((choice) =>
      choice.contacts.length > 0 ? `which ${choice.name}?` : `no contact “${choice.name}”`,
    ),
  ];
  const { inviteeChoices: _choices, ...rest } = draft;
  return {
    draft: {
      ...rest,
      extras: { ...extras, attendees },
      ...(choices.length > 0 ? { inviteeChoices: choices } : {}),
    },
    said,
  };
};

/** The draft with its count of questions as a turn leaves it (`askedAfterTurn`). */
const withAsked = (before: Draft | undefined, after: Draft): Draft => {
  const { asked: _asked, ...rest } = after;
  const asked = askedAfterTurn(before, after);
  return asked === undefined ? rest : { ...rest, asked };
};

/**
 * A turn's place folded into a draft: the best one that resembles the
 * text becomes the location, pin and all (its text replaces what was
 * said, so a dictated "Cafe Zentral" reads Café Central), and the rest
 * stay on the draft to pick from; with none resembling it the text
 * stays as said and the hits wait as the choice. What it says: "3
 * places" beside the place taken, "which “Kaffee Sperl”?" for a choice
 * alone.
 */
const withPlace = (
  draft: Draft,
  change: PlaceChange | undefined,
): { readonly draft: Draft; readonly said: ReadonlyArray<string> } => {
  if (change === undefined || draft.item.kind !== 'event') {
    return { draft, said: [] };
  }
  const { placeChoice: _choice, ...rest } = draft;
  const { choice, taken } = settlePlace(change);
  const chosen = choice ? { placeChoice: choice } : {};
  if (taken) {
    return {
      draft: {
        ...rest,
        // A place taken anew: a text kept as said before is said no more.
        extras: { ...(draft.extras ?? BLANK_EXTRAS), geo: taken.geo, locationAsSaid: undefined },
        item: {
          kind: 'event',
          prefill: { ...draft.item.prefill, location: taken.geo.source },
        },
        ...chosen,
      },
      said:
        choice && choice.candidates.length > 1
          ? [`${String(choice.candidates.length)} places`]
          : [],
    };
  }
  return {
    draft: { ...rest, ...chosen },
    said: choice ? [`which “${choice.text}”?`] : [],
  };
};

/**
 * A turn's note folded into a draft: on the notes an event's form holds
 * (`description`), or a to-do's own (`taskNotes`), blank ones for a
 * draft the form never held. What it says: "adds a note".
 */
const withNotes = (
  draft: Draft,
  change: NotesChange | undefined,
): { readonly draft: Draft; readonly said: ReadonlyArray<string> } => {
  if (change === undefined) {
    return { draft, said: [] };
  }
  const extras = draft.extras ?? BLANK_EXTRAS;
  const next: DraftExtras =
    draft.item.kind === 'task'
      ? { ...extras, taskNotes: applyNotesChange(extras.taskNotes ?? '', change) }
      : { ...extras, description: applyNotesChange(extras.description, change) };
  return { draft: { ...draft, extras: next }, said: [describeNotesChange(change)] };
};

/**
 * A turn's alerts folded into a to-do draft: its Reminders alarms
 * (`applyAlarmChange`), kept with its other Reminders-only fields, which
 * only a Reminders list writes, as it does the due time. What it says:
 * "alerts 10 minutes before".
 */
const withAlarms = (
  draft: Draft,
  change: ReminderChange,
): { readonly draft: Draft; readonly said: ReadonlyArray<string> } => {
  const extras = draft.extras ?? BLANK_EXTRAS;
  // Fields the form never held: only the alarms are this turn's (`alarmsOnly`).
  const fields = extras.reminder ?? {
    alarms: [],
    alarmsOnly: true,
    repeat: seedRepeatFields(undefined),
    url: '',
  };
  const applied = applyAlarmChange(fields.alarms, change);
  const said = describeAlarmChange(applied);
  if (applied.alarms === fields.alarms) {
    return { draft, said };
  }
  return {
    draft: { ...draft, extras: { ...extras, reminder: { ...fields, alarms: applied.alarms } } },
    said,
  };
};

/**
 * A turn's notifications folded into an event draft: popups at the
 * minutes said, on the draft's own or in place of them
 * (`applyReminderChange`). What it says: "notifies 30 minutes before".
 * A to-do's are its alerts (`withAlarms`).
 */
const withReminders = (
  draft: Draft,
  change: ReminderChange | undefined,
): { readonly draft: Draft; readonly said: ReadonlyArray<string> } => {
  if (change === undefined) {
    return { draft, said: [] };
  }
  if (draft.item.kind === 'task') {
    return withAlarms(draft, change);
  }
  const extras = draft.extras ?? BLANK_EXTRAS;
  const applied = applyReminderChange(extras.reminders, change);
  const said = describeReminderChange(change, applied, draft.item.prefill.isAllDay);
  if (applied.reminders === extras.reminders) {
    return { draft, said };
  }
  return { draft: { ...draft, extras: { ...extras, reminders: applied.reminders } }, said };
};

/** Where a draft goes as it holds it: an event's calendar, a to-do's list; undefined for one never given any. */
const containerOf = (draft: Draft): string | undefined =>
  draft.item.kind === 'task' ? draft.extras?.listKey : draft.extras?.calendarKey;

/**
 * The calendar or the list a turn's words named, folded into a draft: an
 * event's calendar, a to-do's list (the other kind's is nothing to it),
 * kept with the draft as a pick in the form is, on blank extras for a
 * draft the form never held. What it says: "in Work", "on Shopping" —
 * nothing for the one the draft is in already.
 */
const withContainer = (
  draft: Draft,
  change: ContainerChange | undefined,
): { readonly draft: Draft; readonly said: ReadonlyArray<string> } => {
  const fits = change?.kind === (draft.item.kind === 'task' ? 'list' : 'calendar');
  if (change === undefined || !fits || containerOf(draft) === change.key) {
    return { draft, said: [] };
  }
  const extras = draft.extras ?? BLANK_EXTRAS;
  return change.kind === 'calendar'
    ? {
        draft: { ...draft, extras: { ...extras, calendarKey: change.key } },
        said: [`in ${change.name}`],
      }
    : {
        draft: { ...draft, extras: { ...extras, listKey: change.key } },
        said: [`on ${change.name}`],
      };
};

/** "… · 3 free slots" when a turn found alternatives beside the draft's own. */
const withSlots = (summary: string, slots: ReadonlyArray<FreeSlot> | undefined): string =>
  slots && slots.length > 1 ? `${summary} · ${String(slots.length)} free slots` : summary;

export interface StartOptions {
  /** The calendar or list the phrase named: where the first draft goes. */
  readonly container?: ContainerChange | undefined;
  /** The day of the entry the first draft is a copy of (`Draft.copyOf`). */
  readonly copyOf?: string | undefined;
  /** What the form already held: the first draft's. */
  readonly extras?: DraftExtras | undefined;
  /** Whom the phrase invited: the first draft's guests. */
  readonly guests?: GuestChange | undefined;
  readonly id?: (() => string) | undefined;
  /** The note the phrase added: the first draft's, after what the form held. */
  readonly notes?: NotesChange | undefined;
  /** What the phrase's place could mean: the first draft's. */
  readonly place?: PlaceChange | undefined;
  /** The notifications the phrase asked for: the first draft's. */
  readonly reminders?: ReminderChange | undefined;
  /** A finder phrase's slots: the first draft's (it sits in the best one). */
  readonly slots?: ReadonlyArray<FreeSlot> | undefined;
  /**
   * The text the drafts were read from (a capture's paste, share or
   * photo): the notes of every draft, since each may be saved alone.
   */
  readonly source?: string | undefined;
  /**
   * The utterance is a heading, not words said to the drafts (a copy of
   * a found entry, under the question that found it): the first turn
   * then reads no words before it (`turnsOf`), as a saved item's does.
   */
  readonly unsaid?: boolean | undefined;
}

/**
 * A capture's text as a draft's notes, there to change or delete in the
 * form before anything is written: under the notes the draft already
 * holds, which stay.
 */
const withSource = (draft: Draft, source: string | undefined): Draft =>
  source?.trim() ? withNotes(draft, { kind: 'add', text: source.trim() }).draft : draft;

/**
 * The first turn: the phrase (or the paste) and every draft it made. What
 * the form already held (guests or notes typed before the phrase) goes
 * with the draft, the phrase's own note and notifications on top — a
 * phrase makes one draft, so the extras are its, as are the slots a
 * finder phrase found. A capture makes several, and each holds the text
 * it was read from as its notes (`source`).
 */
export const startThread = (
  items: ReadonlyArray<QuickAddItem>,
  utterance: string,
  {
    container,
    copyOf,
    extras,
    guests,
    id = nextDraftId,
    notes,
    place,
    reminders,
    slots,
    source,
    unsaid = false,
  }: StartOptions = {},
): DraftThreadState => {
  let invited: ReadonlyArray<string> = [];
  const drafts = items.map((item, index) => {
    const draft = withSource(
      {
        ...(index === 0 && copyOf !== undefined
          ? { copyOf: { day: copyOf, waits: item.prefill.date } }
          : {}),
        ...(extras ? { extras } : {}),
        id: id(),
        item,
        ...(index === 0 && slots ? { slots } : {}),
      },
      source,
    );
    if (index > 0) {
      return draft;
    }
    const placed = withPlace(draft, place);
    const first = withGuests(placed.draft, guests);
    const noted = withNotes(first.draft, notes);
    const reminded = withReminders(noted.draft, reminders);
    const contained = withContainer(reminded.draft, container);
    invited = [...placed.said, ...first.said, ...noted.said, ...reminded.said, ...contained.said];
    return withAsked(undefined, contained.draft);
  });
  const summary =
    drafts.length === 1 && drafts[0]
      ? [
          withSlots(
            `${drafts[0].item.prefill.title || 'Untitled'} · ${describeDraftItem(drafts[0].item)}`,
            slots,
          ),
          ...invited,
        ].join(' · ')
      : `${String(drafts.length)} drafts`;
  return {
    ahead: [],
    drafts,
    focused: 0,
    history: [{ drafts: [], focused: 0 }],
    noChange: [],
    steps: [
      {
        drafts: unsaid ? [] : drafts.map((draft) => draft.id),
        id: id(),
        kind: 'phrase',
        summary,
        utterance,
      },
    ],
    version: 1,
  };
};

/**
 * The drafts an utterance addresses: all of them when it says so ("all",
 * "both", "alle", "beide"), else the focused one. A word like "every"
 * is left alone — "every week" is a repeat, not an address — and so is
 * the "all" of "all day".
 */
export const refineTargets = (state: DraftThreadState, utterance: string): ReadonlyArray<Draft> => {
  if (/\b(?:all(?![- ]day)|both|alle|beide)\b/i.test(utterance)) {
    return state.drafts;
  }
  const focused = state.drafts[state.focused];
  return focused ? [focused] : [];
};

/**
 * The words said to one draft, oldest first: the turns that made it or
 * changed its item. A bare turn leans on them ("it's in Graz" takes the
 * place of an earlier "it's in Vienna"), and what was said to another
 * draft, or changed nothing, is not this one's.
 */
export const turnsOf = (state: DraftThreadState, draftId: string): ReadonlyArray<string> =>
  phraseSteps(state).flatMap((turn) => (turn.drafts.includes(draftId) ? [turn.utterance] : []));

/** The draft without the slots a turn found for it. */
const withoutSlots = ({ slots: _slots, ...draft }: Draft): Draft => draft;

/**
 * The draft as a turn or an edit by hand leaves its copy's wait
 * (`copyAfterTurn`): the same draft where the wait goes on, or where
 * there is none.
 */
const waitAfter = (
  draft: Draft,
  day: { readonly date: string; readonly saidDay: boolean } | undefined,
): Draft => {
  if (draft.copyOf === undefined || day === undefined) {
    return draft;
  }
  if (copyAfterTurn(draft.copyOf, day) !== undefined) {
    return draft;
  }
  const { copyOf: _ended, ...rest } = draft;
  return rest;
};

/** The day a turn's change gives its draft, as `waitAfter` reads it. */
const dayOf = (
  change: DraftChange | undefined,
): { readonly date: string; readonly saidDay: boolean } | undefined =>
  change === undefined
    ? undefined
    : { date: change.item.prefill.date, saidDay: change.saidDay === true };

/**
 * A to-do the form held undated, as a turn that gave it a day, a time or
 * a repeat leaves it: dated — the day is the words' now, no placeholder
 * the form may clear again (and undated once more with Undo). The day
 * counts as given when it is another one, and when the words said it
 * (`saidDay`): the placeholder is today, and "today" leaves it as it
 * reads. A repeat starts on a day ("every day" from today): an undated
 * to-do saves none, so a card that showed one would promise a rule never
 * written. A turn about none of them leaves the state alone.
 */
const datedBy = (draft: Draft, change: DraftChange): Pick<Draft, 'extras'> | undefined => {
  const before = draft.item;
  const after = change.item;
  return draft.extras?.undated &&
    before.kind === 'task' &&
    after.kind === 'task' &&
    (change.saidDay === true ||
      before.prefill.date !== after.prefill.date ||
      before.prefill.time !== after.prefill.time ||
      (after.prefill.recurrence !== undefined &&
        recurrenceKey(before.prefill.recurrence) !== recurrenceKey(after.prefill.recurrence)))
    ? { extras: { ...draft.extras, undated: false } }
    : undefined;
};

/**
 * The repeat fields typed for a draft go once a turn gives it another
 * rule: kept, an end day that was emptied came back with the next rule
 * that reads like the one it was typed for. An answer that leaves the
 * rule carries it as the draft wrote it (`refinedItem`), on any day.
 */
const withOwnRepeat = (before: Draft, after: Draft): Draft => {
  const { extras, item } = after;
  const rule = item.prefill.recurrence;
  if (
    extras === undefined ||
    recurrenceKey(before.item.prefill.recurrence) === recurrenceKey(rule)
  ) {
    return after;
  }
  const { repeat: _typed, ...kept } = extras;
  return {
    ...after,
    extras: kept.reminder
      ? { ...kept, reminder: { ...kept.reminder, repeat: seedRepeatFields(rule) } }
      : kept,
  };
};

/** What a turn that changed nothing said of its draft (a limit it met), as a sentence: "At most 5 notifications.". */
const noteOf = (said: ReadonlyArray<string>): string | undefined => {
  const text = said.join(', ');
  return text === '' ? undefined : `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
};

/** Two values that read the same as JSON: open choices and slots, compared by what they hold. */
const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** An event's time still reads as assumed: the form says so, and asks for one. */
const assumedOf = (draft: Draft): boolean =>
  draft.item.kind === 'event' && draft.item.prefill.assumedTime === true;

/** A to-do's alerts, the form's or a turn's alone (`withAlarms`), as they would be saved. */
const alarmsOf = (draft: Draft): string => (draft.extras?.reminder?.alarms ?? []).join(',');

/**
 * A turn left a draft as it was: no field its card or the form shows
 * changed (`draftChanges`, and a to-do's alerts where the form never
 * held it), no question was opened or settled, no day was given to a
 * to-do held undated (`dated`), it found no free slots of its own, it
 * named no other calendar or list than the draft's (also for a draft the
 * form never held, whose pick no card compares), and an assumed time is
 * still assumed — a time said is one the form stops asking for. The
 * slots a turn would drop are not a change of its.
 */
const leftAlone = (before: Draft, after: Draft, change: DraftChange, dated: boolean): boolean =>
  !dated &&
  alike(before, after) &&
  (change.container === undefined || containerOf(before) === containerOf(after)) &&
  (change.slots === undefined || sameJson(before.slots, change.slots));

/** Two states of a draft that read the same: its card, the form, its open questions (`leftAlone`). */
const alike = (before: Draft, after: Draft): boolean =>
  draftChanges(before, after).length === 0 &&
  alarmsOf(before) === alarmsOf(after) &&
  sameJson(before.inviteeChoices, after.inviteeChoices) &&
  sameJson(before.placeChoice, after.placeChoice) &&
  assumedOf(before) === assumedOf(after);

/**
 * What a turn changed of the focused draft's fields, in words
 * (`summarizeChange`) — and an assumed time the words said, though the
 * hours read as they did: "→ 19:00–20:00, no longer assumed".
 */
const confirmedTimes = (before: Draft, after: Draft): string => {
  const said = summarizeChange(before.item, after.item);
  return said === 'no change' && assumedOf(before) && !assumedOf(after)
    ? `→ ${timesOf(after.item)}, no longer assumed`
    : said;
};

/**
 * A turn's results folded in: the changed drafts replace their old
 * selves, the rest stay, and the state before goes to the history. A
 * changed draft keeps slots only when the turn brings its own — the old
 * ones were found for other words. The summary lists what changed on
 * the focused draft, or how many changed. A change for a draft that is
 * gone (removed or saved while the model answered) is nobody's; with
 * none left the turn is no step. Nor is one that left every draft as it
 * was (`leftAlone`): its words are kept as a turn that changed nothing,
 * after the newest step, and the drafts stay exactly as they were.
 */
export const refineThread = (
  state: DraftThreadState,
  utterance: string,
  all: ReadonlyArray<DraftChange>,
  id: () => string = nextDraftId,
): DraftThreadState => {
  const changes = all.filter((change) => state.drafts.some((draft) => draft.id === change.id));
  if (changes.length === 0) {
    return state;
  }
  const changed = new Map(changes.map((change) => [change.id, change]));
  // What the turn did to the focused draft's place, guests, notes, notifications and calendar or list, in words.
  let invited: ReadonlyArray<string> = [];
  const focused = state.drafts[state.focused];
  // The focused draft as the turn leaves it: a place taken changed its location too.
  let focusedAfter: Draft | undefined;
  const dated = new Set<string>();
  const drafts = state.drafts.map((draft) => {
    const change = changed.get(draft.id);
    if (change === undefined) {
      return draft;
    }
    const placed = withPlace(
      {
        ...waitAfter(withoutSlots(draft), dayOf(change)),
        ...(change.extras ? { extras: change.extras } : datedBy(draft, change)),
        item: change.item,
        ...(change.slots ? { slots: change.slots } : {}),
      },
      change.place,
    );
    const guested = withGuests(placed.draft, change.guests);
    const noted = withNotes(guested.draft, change.notes);
    const reminded = withReminders(noted.draft, change.reminders);
    const contained = withContainer(reminded.draft, change.container);
    const next = {
      ...reminded,
      draft: withOwnRepeat(draft, withAsked(draft, contained.draft)),
    };
    // A to-do dated on the day it already read ("today" said of one shown
    // on today): no field of the item moved, and yet it is due now.
    const due =
      draft.extras?.undated === true &&
      next.draft.extras?.undated !== true &&
      draft.item.prefill.date === next.draft.item.prefill.date;
    if (due) {
      dated.add(draft.id);
    }
    if (draft.id === focused?.id) {
      invited = [
        ...(due ? [`due ${describeDraftItem(next.draft.item)}`] : []),
        ...placed.said,
        ...guested.said,
        ...noted.said,
        ...next.said,
        ...contained.said,
      ];
      focusedAfter = next.draft;
    }
    return next.draft;
  });
  // A turn from an older step leaves what came after it behind.
  const kept = keptTurns(state.noChange, state.steps);
  if (
    drafts.every((draft, index) => {
      const change = changed.get(draft.id);
      // `drafts` maps `state.drafts`, so the draft it was is always there.
      const was = state.drafts[index];
      return (
        change === undefined ||
        was === undefined ||
        leftAlone(was, draft, change, dated.has(draft.id))
      );
    })
  ) {
    // "today" said to a copy shown on today changes no field and ends its wait.
    const waited = state.drafts.map((draft) => waitAfter(draft, dayOf(changed.get(draft.id))));
    return {
      ...state,
      ahead: [],
      drafts: waited.every((draft, index) => draft === state.drafts[index]) ? state.drafts : waited,
      noChange: [
        ...kept,
        {
          after: state.steps.at(-1)?.id,
          draft: changes.length === 1 ? changes[0]?.id : undefined,
          id: id(),
          note: noteOf(invited),
          readings: [],
          utterance,
        },
      ],
    };
  }
  // The drafts whose item the turn left another, or dated: the ones its words are said to.
  const moved = drafts.flatMap((draft, index) => {
    const was = state.drafts[index];
    return dated.has(draft.id) ||
      (was !== undefined && changedDraftFields(was.item, draft.item).length > 0)
      ? [draft.id]
      : [];
  });
  const focusedChange = focused ? changed.get(focused.id) : undefined;
  const fieldsSaid = focused && focusedAfter ? confirmedTimes(focused, focusedAfter) : '';
  const said =
    invited.length === 0
      ? fieldsSaid
      : [
          ...(fieldsSaid === 'no change' ? [] : [fieldsSaid]),
          ...invited.map((part) => `→ ${part}`),
        ].join(' · ');
  const summary =
    focused && focusedChange
      ? withSlots(
          changes.length > 1 ? `${said} (${String(changes.length)} drafts)` : said,
          focusedChange.slots,
        )
      : `${String(changes.length)} drafts changed`;
  return {
    ahead: [],
    drafts,
    focused: state.focused,
    history: [...state.history, { drafts: state.drafts, focused: state.focused }],
    noChange: kept,
    steps: [...state.steps, { drafts: moved, id: id(), kind: 'phrase', summary, utterance }],
    version: state.version + 1,
  };
};

/**
 * The other readings found for words that changed nothing, put under
 * their answer — unless the answer is gone (Undo let its step go), was
 * no answer of the kind (the turn changed something after all), or the
 * draft they were read against (`read`) reads otherwise by now (a pick
 * or an edit landed while the model read the words): what they say they
 * would do was worked out for it.
 */
export const withReadings = (
  state: DraftThreadState,
  turnId: string,
  readings: ReadonlyArray<OtherReading>,
  read: Draft,
): DraftThreadState => {
  const now = state.drafts.find((draft) => draft.id === read.id);
  return readings.length === 0 ||
    now === undefined ||
    !alike(read, now) ||
    !state.noChange.some((turn) => turn.id === turnId)
    ? state
    : {
        ...state,
        noChange: state.noChange.map((turn) => (turn.id === turnId ? { ...turn, readings } : turn)),
      };
};

/**
 * What another reading of the words would do — the summary of the step
 * it would make, and whom it would invite or take off (looked up only
 * once it is taken: a name that already names a guest, or is already
 * asked about, invites no one new; one that names neither takes no one
 * off, as `guestsNamed` and the open choices read names when the turn
 * lands) — with the draft as it would leave it, to tell two readings'
 * effects apart. Undefined where it would change nothing either.
 */
export const readingDoes = (
  state: DraftThreadState,
  change: DraftChange,
  {
    invite = [],
    uninvite = [],
  }: {
    readonly invite?: ReadonlyArray<string> | undefined;
    readonly uninvite?: ReadonlyArray<string> | undefined;
  },
): ReadingOutcome | undefined => {
  const after = refineThread(state, '', [change], () => 'reading');
  const step = after.steps.length > state.steps.length ? after.steps.at(-1) : undefined;
  const draft = state.drafts.find((each) => each.id === change.id);
  // Only an event has guests: a turn leaves a to-do's alone.
  const event = draft?.item.kind === 'event';
  const guests = draft?.extras?.attendees ?? [];
  const asked = (name: string) =>
    (draft?.inviteeChoices ?? []).some((choice) => sameChoice(choice.name, name));
  const joins = event
    ? invite.filter((name) => guestsNamed(name, guests).length === 0 && !asked(name))
    : [];
  const leaves = event
    ? uninvite.filter((name) => guestsNamed(name, guests).length > 0 || asked(name))
    : [];
  const said = [
    ...(step?.kind === 'phrase' && step.summary !== 'no change' ? [step.summary] : []),
    ...(joins.length > 0 ? [`→ invites ${joins.join(', ')}`] : []),
    ...(leaves.length > 0 ? [`→ uninvites ${leaves.join(', ')}`] : []),
  ];
  return said.length === 0
    ? undefined
    : {
        does: said.join(' · '),
        effect: JSON.stringify({
          draft: after.drafts.find((each) => each.id === change.id),
          joins,
          leaves,
        }),
      };
};

/**
 * The item moved into a free slot: an event takes the slot's day and
 * times (timed, its default-time mark gone), a to-do is due at the slot's
 * start. A nameless item takes the title the phrase gave, if any.
 */
export const itemAtSlot = (item: QuickAddItem, slot: FreeSlot, title?: string): QuickAddItem => {
  const named = item.prefill.title.trim() === '' && title ? title : item.prefill.title;
  if (item.kind === 'task') {
    return {
      kind: 'task',
      prefill: { ...item.prefill, date: slot.date, time: slot.startTime, title: named },
    };
  }
  // A slot is one day: a span the draft had ends with it.
  const { assumedTime: _assumed, endDate: _endDate, ...prefill } = item.prefill;
  return {
    kind: 'event',
    prefill: {
      ...prefill,
      date: slot.date,
      endTime: slot.endTime,
      isAllDay: false,
      startTime: slot.startTime,
      title: named,
    },
  };
};

type EventItem = Extract<QuickAddItem, { readonly kind: 'event' }>;

/** A new event draft in a free slot, titled as the phrase said, if it said. */
export const slotItem = (slot: FreeSlot, title?: string): EventItem => ({
  kind: 'event',
  prefill: {
    date: slot.date,
    endTime: slot.endTime,
    isAllDay: false,
    startTime: slot.startTime,
    title: title ?? '',
  },
});

/** Whether an event item sits in the slot: the chosen one among a draft's proposals. */
export const isAtSlot = (item: QuickAddItem, slot: FreeSlot): boolean =>
  item.kind === 'event' &&
  !item.prefill.isAllDay &&
  lastDayOf(item) === undefined &&
  item.prefill.date === slot.date &&
  item.prefill.startTime === slot.startTime &&
  item.prefill.endTime === slot.endTime;

/** `fresh` with every field `before` and `after` differ in taken from `after`. */
const mergeFields = <T extends object>(fresh: T, before: T, after: T): T => {
  const isField = (key: string): key is Extract<keyof T, string> => key in before || key in after;
  const merged = { ...fresh };
  for (const field of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (isField(field) && JSON.stringify(before[field]) !== JSON.stringify(after[field])) {
      const value = after[field];
      if (value === undefined) {
        delete merged[field];
      } else {
        merged[field] = value;
      }
    }
  }
  return merged;
};

/**
 * A turn's result folded into the form as it is now, not as it was when
 * the turn was sent: the fields the turn changed are the result's, the
 * rest the form's — an edit made while the model was answering stays.
 */
export const mergeRefinement = (
  fresh: QuickAddItem,
  before: QuickAddItem,
  after: QuickAddItem,
): QuickAddItem => {
  if (fresh.kind === 'event' && before.kind === 'event' && after.kind === 'event') {
    return {
      kind: 'event',
      prefill: mergeFields(fresh.prefill, sameRuleAs(before.prefill, after.prefill), after.prefill),
    };
  }
  if (fresh.kind === 'task' && before.kind === 'task' && after.kind === 'task') {
    return {
      kind: 'task',
      prefill: mergeFields(fresh.prefill, sameRuleAs(before.prefill, after.prefill), after.prefill),
    };
  }
  if (before.kind === after.kind) {
    // The kind was switched by hand while the model answered: the turn left it alone.
    return mergeRefinement(
      fresh,
      convertQuickAddItem(before, fresh.kind),
      convertQuickAddItem(after, fresh.kind),
    );
  }
  return after;
};

/**
 * `before` with `after`'s rule where the two repeat alike: the form
 * writes an interval of one, the answer none, and a turn that left the
 * repeat alone must not read as one that set it (`mergeFields` compares
 * values as written).
 */
const sameRuleAs = <P extends { readonly recurrence?: QuickAddPrefill['recurrence'] }>(
  before: P,
  after: P,
): P =>
  before.recurrence !== undefined &&
  after.recurrence !== undefined &&
  recurrenceKey(before.recurrence) === recurrenceKey(after.recurrence)
    ? { ...before, recurrence: after.recurrence }
    : before;

/**
 * A turn's answer as an item of the draft's kind, with the draft's own
 * rule where the answer's repeats alike on the item's day. The answer
 * lists no weekday that is the day's own (`recurrenceKeyOn`), while a
 * stored rule or the form's may: without this, a turn about anything
 * else would read as a repeat change, and Save would rewrite the rule.
 */
export const refinedItem = (before: QuickAddItem, prefill: QuickAddPrefill): QuickAddItem => {
  const item = convertQuickAddItem({ kind: 'event', prefill }, before.kind);
  const own = before.prefill.recurrence;
  const { date, recurrence } = item.prefill;
  if (
    own === undefined ||
    recurrence === undefined ||
    recurrenceKeyOn(own, date) !== recurrenceKeyOn(recurrence, date)
  ) {
    return item;
  }
  return item.kind === 'event'
    ? { kind: 'event', prefill: { ...item.prefill, recurrence: own } }
    : { kind: 'task', prefill: { ...item.prefill, recurrence: own } };
};

/** What the form holds of the draft it shows at one moment: its item and extras. */
export interface FormSnapshot {
  readonly extras?: DraftExtras | undefined;
  readonly item: QuickAddItem;
  /**
   * The draft the form shows, by id, where the reader knows it. It is the
   * focused one but for a moment after the focus moved, while the form is
   * still taking the newly focused draft in: what it reads then is the
   * draft that left.
   */
  readonly shown?: string | undefined;
}

/**
 * A form reading folded into the draft the form shows (`shown`; the
 * focused one where it names none). One that is gone takes nothing — and
 * the reading never lands on another draft.
 */
const foldShown = (state: DraftThreadState, form: FormSnapshot): DraftThreadState =>
  updateDraft(
    state,
    form.shown === undefined
      ? state.focused
      : state.drafts.findIndex((draft) => draft.id === form.shown),
    form.item,
    form.extras,
  );

/** What `landRefinement` lands: the turn's changes, and the readings of the form around it. */
interface Landing {
  readonly changes: ReadonlyArray<DraftChange>;
  /** The form now, if it was read. */
  readonly fresh?: FormSnapshot | undefined;
  /** Every draft as the turn was sent, for words said to more than the target ("both"). */
  readonly sent?: ReadonlyArray<Draft> | undefined;
  /** The form when the turn was sent, if it was read. */
  readonly submitted?: FormSnapshot | undefined;
  readonly targetId: string | undefined;
}

/**
 * A turn's changes as they land: the thread with the form as it is now
 * folded in, and each changed draft's item merged onto it as it is by
 * then (`mergeRefinement`), told from the item the turn was sent with:
 * words said to every draft keep what was done by hand to each meanwhile.
 * Where a draft's kind was switched by hand, guests, a place and a
 * calendar or list were said of the kind it no longer is, and are left out.
 */
export const landingOf = (
  state: DraftThreadState,
  { changes, fresh, sent = [], submitted, targetId }: Landing,
): { readonly base: DraftThreadState; readonly changes: ReadonlyArray<DraftChange> } => {
  const here = changes.some((change) => state.drafts.some((draft) => draft.id === change.id));
  if (fresh === undefined || submitted === undefined || !here) {
    return { base: state, changes };
  }
  const base = foldShown(state, fresh);
  return {
    base,
    changes: changes.map((change) => {
      const before =
        change.id === targetId
          ? submitted.item
          : sent.find((draft) => draft.id === change.id)?.item;
      const current = base.drafts.find((draft) => draft.id === change.id)?.item;
      if (before === undefined || current === undefined) {
        return change;
      }
      const item = mergeRefinement(current, before, change.item);
      if (current.kind === before.kind) {
        return { ...change, item };
      }
      const { container: _container, guests: _guests, place: _place, ...rest } = change;
      return { ...rest, item };
    }),
  };
};

/**
 * A refinement's changes folded in once the model answered. The form as
 * it is now (`fresh`) goes into the draft it shows first — the target
 * while that is still the focused one, else the draft focused meanwhile,
 * whose edits the turn's re-apply would otherwise wipe. Then the change
 * lands on the target: on the form's copy when it is the focused draft,
 * edits made while the model answered kept, else on its stored copy —
 * what the form held when it left — and only what the turn changed is
 * taken over.
 */
export const landRefinement = (
  state: DraftThreadState,
  {
    id,
    utterance,
    ...landing
  }: Landing & {
    /** The turn's id, for one that must find its turn again (`withReadings`). */
    readonly id?: (() => string) | undefined;
    readonly utterance: string;
  },
): DraftThreadState => {
  const { base, changes } = landingOf(state, landing);
  return refineThread(base, utterance, changes, id);
};

/**
 * A finder turn's slots folded in: the form as it is now goes into the
 * draft it shows (as above), then the target draft moves into the best
 * slot — its title kept, the slots on it. A to-do placed in a slot is
 * dated: an undated state the form held goes (and comes back with Undo).
 */
export const landPlacement = (
  state: DraftThreadState,
  {
    fresh,
    id,
    notes,
    reminders,
    slots,
    targetId,
    title,
    utterance,
  }: {
    readonly fresh?: FormSnapshot | undefined;
    /** The turn's id, for one that must find its step again (the session log's trace). */
    readonly id?: (() => string) | undefined;
    /** A note the finder phrase added beside the slot. */
    readonly notes?: NotesChange | undefined;
    /** Notifications the finder phrase asked for beside the slot. */
    readonly reminders?: ReminderChange | undefined;
    readonly slots: ReadonlyArray<FreeSlot>;
    readonly targetId: string;
    readonly title?: string | undefined;
    readonly utterance: string;
  },
): DraftThreadState => {
  const index = state.drafts.findIndex((draft) => draft.id === targetId);
  const [best] = slots;
  if (index === -1 || best === undefined) {
    return state;
  }
  const based = fresh === undefined ? state : foldShown(state, fresh);
  const draft = based.drafts[index];
  if (draft === undefined) {
    return state;
  }
  return refineThread(
    based,
    utterance,
    [
      {
        ...(draft.extras?.undated ? { extras: { ...draft.extras, undated: false } } : {}),
        id: draft.id,
        item: itemAtSlot(draft.item, best, title),
        ...(notes ? { notes } : {}),
        ...(reminders ? { reminders } : {}),
        slots,
      },
    ],
    id,
  );
};

/**
 * The last turn taken back, with whatever was done by hand since it
 * landed: the drafts as that phrase found them. Taking back the first
 * one leaves no drafts.
 */
export const undoTurn = (state: DraftThreadState): DraftThreadState => {
  const at = state.steps.findLastIndex((step) => step.kind === 'phrase');
  const previous = state.history[at];
  if (previous === undefined) {
    return state;
  }
  return {
    ahead: [],
    drafts: previous.drafts,
    focused: Math.min(previous.focused, Math.max(previous.drafts.length - 1, 0)),
    history: state.history.slice(0, at),
    noChange: keptTurns(state.noChange, state.steps.slice(0, at)),
    steps: state.steps.slice(0, at),
    version: state.version + 1,
  };
};

/** One step as the thread's history lists it: the drafts around it, and whether it was stepped back over. */
export interface StepLine {
  readonly after: Snapshot;
  readonly before: Snapshot;
  /** Stepped back over: it is still there to go forward to until the shown step is kept. */
  readonly dimmed: boolean;
  /** How many steps are applied once this one is: what `stepTo` takes to show it. */
  readonly position: number;
  readonly step: DraftStep;
}

/**
 * Every step of the thread, oldest first, with the drafts before and after
 * it — the ones stepped back over included, dimmed. Before and after are
 * read off the history, never stored twice: a step's after is the next
 * one's before.
 */
export const threadLine = (state: DraftThreadState): ReadonlyArray<StepLine> => {
  const moments: ReadonlyArray<Snapshot> = [
    ...state.history,
    { drafts: state.drafts, focused: state.focused },
    ...state.ahead.map((gone) => gone.after),
  ];
  // One more moment than steps: each step stands between two.
  return [...state.steps, ...state.ahead.map((gone) => gone.step)].flatMap((step, at) => {
    const before = moments[at];
    const after = moments[at + 1];
    return before === undefined || after === undefined
      ? []
      : [{ after, before, dimmed: at >= state.steps.length, position: at + 1, step }];
  });
};

/**
 * The thread as it stood after `position` steps (0: before the first; the
 * count of all of them: the newest), shown without letting anything go:
 * the steps after it wait in `ahead`. The form must take the drafts over,
 * so the version moves. A position that is already shown, or none there
 * is, leaves the thread as it is.
 */
export const stepTo = (state: DraftThreadState, position: number): DraftThreadState => {
  const line = threadLine(state);
  if (position === state.steps.length || position < 0 || position > line.length) {
    return state;
  }
  const shown = position === 0 ? line[0]?.before : line[position - 1]?.after;
  if (shown === undefined) {
    return state;
  }
  return {
    ahead: line.slice(position).map(({ after, step }) => ({ after, step })),
    drafts: shown.drafts,
    focused: Math.min(shown.focused, Math.max(shown.drafts.length - 1, 0)),
    history: line.slice(0, position).map(({ before }) => before),
    noChange: state.noChange,
    steps: line.slice(0, position).map(({ step }) => step),
    version: state.version + 1,
  };
};

/** "Use this": the step shown is the newest from here on, and what came after it is let go. */
export const keepShown = (state: DraftThreadState): DraftThreadState =>
  state.ahead.length === 0
    ? state
    : { ...state, ahead: [], noChange: keptTurns(state.noChange, state.steps) };

export const focusDraft = (state: DraftThreadState, index: number): DraftThreadState =>
  index >= 0 && index < state.drafts.length && index !== state.focused
    ? { ...state, focused: index, version: state.version + 1 }
    : state;

/**
 * What the form holds of a draft — its fields and what the form holds
 * beyond them — kept without a step: the form's own reading of a draft it
 * just took in (so an edit made by hand later is told from it exactly),
 * and what a draft leaves the form with when another takes it. An edit
 * made by hand goes through `foldForm`, which makes a step of it.
 */
export const updateDraft = (
  state: DraftThreadState,
  index: number,
  item: QuickAddItem,
  extras?: DraftExtras,
): DraftThreadState =>
  state.drafts[index] === undefined
    ? state
    : {
        ...state,
        drafts: state.drafts.map((draft, at) =>
          at === index
            ? waitAfter(
                { ...draft, ...(extras ? { extras } : {}), item },
                { date: item.prefill.date, saidDay: false },
              )
            : draft,
        ),
      };

/**
 * The draft without the open choice a pick answered: a contact picked
 * for a name settles that name, a place picked (or the text kept as said)
 * settles the place. An edit, or a free slot picked, settles nothing.
 */
const withoutChoice = (draft: Draft, how: HandStep): Draft => {
  if (how.kind !== 'pick') {
    return draft;
  }
  if (how.pick === 'place') {
    const { placeChoice: _choice, ...rest } = draft;
    return rest;
  }
  if (how.pick !== 'guest' || how.name === undefined || draft.inviteeChoices === undefined) {
    return draft;
  }
  const { inviteeChoices, ...rest } = draft;
  const left = inviteeChoices.filter((choice) => choice.name !== how.name);
  return left.length > 0 ? { ...rest, inviteeChoices: left } : rest;
};

/**
 * An edit made by hand, read from the form into the draft it shows. What
 * the form holds becomes the focused draft's; when that changes a field,
 * it is a step one can go back over — the drafts before go to the
 * history — and the version stays, since the form already shows it. An edit joins the newest step when that is an edit of the
 * same draft whose fields cover it, so typing is one step and not one
 * per letter; a step whose edits end where they began is no step. A
 * pick is always its own step, and settles the choice it answered.
 * Nothing to fold into (no draft yet, or an older step on show) leaves
 * the thread as it is.
 */
export const foldForm = (
  state: DraftThreadState,
  form: FormSnapshot,
  how: HandStep = { kind: 'edit' },
  id: () => string = nextDraftId,
): DraftThreadState => {
  const draft = state.drafts[state.focused];
  // An older step on show is locked: there is nothing by hand to read.
  // Nor is a reading of another draft than the focused one this one's.
  if (
    draft === undefined ||
    state.ahead.length > 0 ||
    (form.shown !== undefined && form.shown !== draft.id)
  ) {
    return state;
  }
  // A day set by hand ends a copy's wait, as one said does.
  const next = withoutChoice(
    waitAfter(
      { ...draft, ...(form.extras ? { extras: form.extras } : {}), item: form.item },
      { date: form.item.prefill.date, saidDay: false },
    ),
    how,
  );
  const drafts = state.drafts.map((each, at) => (at === state.focused ? next : each));
  const fields = draftChanges(draft, next).map((change) => change.field);
  if (fields.length === 0) {
    return { ...state, drafts };
  }
  const newest = state.steps.at(-1);
  // Words said since the newest step stand between it and this edit.
  const joins =
    how.kind === 'edit' &&
    newest?.kind === 'edit' &&
    newest.drafts[0] === draft.id &&
    fields.every((field) => newest.fields.includes(field)) &&
    !state.noChange.some((turn) => turn.after === newest.id);
  if (!joins) {
    const step: DraftStep =
      how.kind === 'pick'
        ? { drafts: [draft.id], id: id(), kind: 'pick', pick: how.pick }
        : { drafts: [draft.id], fields, id: id(), kind: 'edit' };
    return {
      ...state,
      drafts,
      history: [...state.history, { drafts: state.drafts, focused: state.focused }],
      steps: [...state.steps, step],
    };
  }
  // The step as it stands now, against the drafts it started from.
  const began = state.history.at(-1)?.drafts.find((each) => each.id === draft.id);
  const net = draftChanges(began, next).map((change) => change.field);
  return net.length === 0
    ? { ...state, drafts, history: state.history.slice(0, -1), steps: state.steps.slice(0, -1) }
    : { ...state, drafts, steps: [...state.steps.slice(0, -1), { ...newest, fields: net }] };
};

/**
 * A choice settled by hand — a contact picked (the form took the guest)
 * or the name let go. Not a turn, and the form keeps what it holds.
 */
export const dropInviteeChoice = (
  state: DraftThreadState,
  index: number,
  name: string,
): DraftThreadState => {
  const draft = state.drafts[index];
  if (draft?.inviteeChoices === undefined) {
    return state;
  }
  const { inviteeChoices, ...rest } = draft;
  const left = inviteeChoices.filter((choice) => choice.name !== name);
  return {
    ...state,
    drafts: state.drafts.map((each, at) =>
      at === index ? { ...rest, ...(left.length > 0 ? { inviteeChoices: left } : {}) } : each,
    ),
  };
};

/** A place choice settled by hand — a candidate picked (the form took it) or the text kept. Not a turn. */
export const dropPlaceChoice = (state: DraftThreadState, index: number): DraftThreadState => {
  const draft = state.drafts[index];
  if (draft?.placeChoice === undefined) {
    return state;
  }
  const { placeChoice: _choice, ...rest } = draft;
  return { ...state, drafts: state.drafts.map((each, at) => (at === index ? rest : each)) };
};

/** Some draft of the snapshot still offers free slots. */
const offered = (snapshot: Snapshot): boolean =>
  snapshot.drafts.some((draft) => draft.slots !== undefined);

/**
 * Every free slot a finder phrase found, let go of — on the drafts, and
 * on the drafts of the steps kept to go back or forward to. They were
 * searched under what no longer holds (a saved series' scope changed:
 * "All events" leaves its own occurrences out of the way, "This event"
 * does not), so none of them may be offered again. Not a step.
 */
export const dropSlots = (state: DraftThreadState): DraftThreadState => {
  if (
    !offered(state) &&
    !state.history.some(offered) &&
    !state.ahead.some((step) => offered(step.after))
  ) {
    return state;
  }
  const bare = (snapshot: Snapshot): Snapshot => ({
    drafts: snapshot.drafts.map(withoutSlots),
    focused: snapshot.focused,
  });
  return {
    ...state,
    ahead: state.ahead.map((step) => ({ ...step, after: bare(step.after) })),
    drafts: state.drafts.map(withoutSlots),
    history: state.history.map(bare),
  };
};

/**
 * A saved series' rule that became known after its thread opened (its
 * master was read late, or the rule changed elsewhere): the form seeds
 * itself with it again, and every state of the item that still holds the
 * rule the thread opened with takes it too — it is the item's own, no
 * step. A state a step gave another rule keeps that one. Left out, "As
 * saved" would be the series without its rule, and keeping that state
 * would save it so.
 */
export const reseedRule = (
  state: DraftThreadState,
  recurrence: EventEditorPrefill['recurrence'],
): DraftThreadState => {
  const base = (state.history[0] ?? state).drafts[0];
  if (base?.item.kind !== 'event') {
    return state;
  }
  const opened = recurrenceKey(base.item.prefill.recurrence);
  if (opened === recurrenceKey(recurrence)) {
    return state;
  }
  const seeded = (draft: Draft): Draft => {
    if (
      draft.id !== base.id ||
      draft.item.kind !== 'event' ||
      recurrenceKey(draft.item.prefill.recurrence) !== opened
    ) {
      return draft;
    }
    const { recurrence: _opened, ...rest } = draft.item.prefill;
    return {
      ...draft,
      item: { kind: 'event', prefill: recurrence ? { ...rest, recurrence } : rest },
    };
  };
  const through = (snapshot: Snapshot): Snapshot => ({
    drafts: snapshot.drafts.map(seeded),
    focused: snapshot.focused,
  });
  return {
    ...state,
    ahead: state.ahead.map((step) => ({ ...step, after: through(step.after) })),
    drafts: state.drafts.map(seeded),
    history: state.history.map(through),
  };
};

/**
 * The rule a step gave a saved item, where it is another than the item
 * opened with — wrapped, since "no rule" is one a step can give too.
 * Undefined where no step changed it.
 */
export const stepRule = (
  state: DraftThreadState,
): { readonly recurrence: EventEditorPrefill['recurrence'] } | undefined => {
  const base = (state.history[0] ?? state).drafts[0];
  const now = state.drafts.find((draft) => draft.id === base?.id);
  if (base?.item.kind !== 'event' || now?.item.kind !== 'event') {
    return undefined;
  }
  return recurrenceKey(base.item.prefill.recurrence) === recurrenceKey(now.item.prefill.recurrence)
    ? undefined
    : { recurrence: now.item.prefill.recurrence };
};

/** A snapshot without the drafts named, its focus clamped. */
const without = (snapshot: Snapshot, gone: ReadonlySet<string>): Snapshot => {
  const drafts = snapshot.drafts.filter((draft) => !gone.has(draft.id));
  const focusedId = snapshot.drafts[snapshot.focused]?.id;
  const kept = drafts.findIndex((draft) => draft.id === focusedId);
  return {
    drafts,
    focused: kept === -1 ? Math.min(snapshot.focused, Math.max(drafts.length - 1, 0)) : kept,
  };
};

/**
 * Drafts dropped by id, all at once (the ones "Add all" has written, or
 * one Save wrote). The focus follows its draft. The history loses them
 * too: a written draft must not come back through Undo, to be written
 * twice — and with them the steps made by hand on them alone. The
 * version moves only when the form must change — the focused draft left,
 * or none is left — never for another draft going.
 */
export const removeDrafts = (
  state: DraftThreadState,
  ids: ReadonlyArray<string>,
): DraftThreadState => {
  const gone = new Set(ids);
  if (!state.drafts.some((draft) => gone.has(draft.id))) {
    return state;
  }
  const focusedId = state.drafts[state.focused]?.id;
  const next = without(state, gone);
  const formChanges = focusedId === undefined || gone.has(focusedId) || next.drafts.length === 0;
  // What was done by hand to a draft that left goes with it: there is no
  // step to go back over once its draft is written. A phrase stays, as
  // what was said.
  const stays = (step: DraftStep) =>
    step.kind === 'phrase' || !step.drafts.every((id) => gone.has(id));
  const kept = state.steps.map(stays);
  const steps = state.steps.filter((_, at) => kept[at]);
  const ahead = state.ahead
    .filter(({ step }) => stays(step))
    .map(({ after, step }) => ({ after: without(after, gone), step }));
  return {
    ...state,
    ...next,
    ahead,
    history: state.history.filter((_, at) => kept[at]).map((snapshot) => without(snapshot, gone)),
    // Words that changed nothing stay, as what was said, after the step before.
    noChange: reanchored(
      state.noChange,
      [...state.steps, ...state.ahead.map(({ step }) => step)],
      [...steps, ...ahead.map(({ step }) => step)],
    ),
    steps,
    version: formChanges ? state.version + 1 : state.version,
  };
};

/** A draft dropped from the thread (saved, or not wanted). Not a turn: nothing to undo into. */
export const removeDraft = (state: DraftThreadState, index: number): DraftThreadState => {
  const draft = state.drafts[index];
  return draft === undefined ? state : removeDrafts(state, [draft.id]);
};

/** What the form holds of the focused draft, read by a turn before and after its model call. */
export type ReadForm = () => FormSnapshot;

/**
 * What the form held before the first phrase, as the first draft keeps
 * it: guests, notes, notifications — but not an undated to-do's state.
 * The phrase dates the draft (quick-add always did); an inbox add opened
 * undated must not clear the day the words gave ("call the bank
 * tomorrow"). Undefined stays undefined.
 */
export const firstDraftExtras = (
  extras: DraftExtras | undefined,
  kind: QuickAddItem['kind'],
): DraftExtras | undefined => {
  if (extras === undefined) {
    return undefined;
  }
  const { undated: _undated, ...kept } = extras;
  // The form's own notes, link and alerts, whichever kind it showed, go with either kind.
  const notes = kept.taskNotes ?? kept.description;
  if (kind === 'task') {
    return { ...kept, taskNotes: notes };
  }
  if (kept.reminder === undefined) {
    return { ...kept, description: notes };
  }
  // From a to-do: what the hidden event form still holds of these is not what was on show.
  const popups = kept.reminder.alarms
    .filter((offset) => offset <= 0)
    .map((offset) => ReminderOverride.make({ method: 'popup', minutes: -offset }));
  return {
    ...kept,
    description: notes,
    reminders:
      popups.length === 0
        ? undefined
        : canonicalReminders(EventReminders.make({ overrides: popups, useDefault: false })),
    url: kept.reminder.url.trim() || undefined,
  };
};

/** The form before any draft, as the draft a refusal is asked about (`formLoss`): no draft carries this id. */
const FORM_DRAFT_ID = 'form';

/**
 * A first phrase's item with the repeat the form held before it, where
 * the words gave none: a repeat picked by hand (on the event form or the
 * reminder form) stays with the draft the phrase makes, as the form's
 * other fields do, on the phrase's day (`ruleOnDay`). The words' own
 * repeat is theirs.
 */
export const withFormRule = <P extends QuickAddItem['prefill']>(
  prefill: P,
  form: FormSnapshot | undefined,
): P => {
  if (form === undefined || prefill.recurrence !== undefined) {
    return prefill;
  }
  const { date, recurrence: held } = form.item.prefill;
  return held === undefined
    ? prefill
    : { ...prefill, recurrence: ruleOnDay(held, { from: date, to: prefill.date }) };
};

/**
 * A first phrase's event with what the form held before it and the words
 * did not give: a title (a phrase that only asks for free time may name
 * none), a place, a repeat (`withFormRule`). The day and the times are
 * never the form's: the answer or the slot found always has them.
 */
export const withFormFields = (
  prefill: EventItem['prefill'],
  form: FormSnapshot | undefined,
): EventItem['prefill'] => {
  if (form === undefined) {
    return prefill;
  }
  const { item } = form;
  const location = prefill.location ?? (item.kind === 'event' ? item.prefill.location : undefined);
  return {
    ...withFormRule(prefill, form),
    ...(location === undefined ? {} : { location }),
    title: prefill.title.trim() === '' ? item.prefill.title : prefill.title,
  };
};

/**
 * Why a first phrase's to-do cannot be taken, or undefined (`Refuse`).
 * One that names a list is held to what the form held before it (a
 * reminder's alerts, priority or repeat, set by hand): it has no home on
 * that list, and a later turn's move is held for the same. Only what the
 * form held is asked there: the phrase's own time and alerts are the
 * phrase's to give, and where the list keeps none the card shows none.
 * Its own repeat is asked as a turn's is: where the list keeps none the
 * to-do would never come back, so the words are not taken.
 */
export const formLoss = (
  prefill: QuickAddTaskPrefill,
  held: DraftExtras | undefined,
  {
    container,
    ownRule,
    reminders,
  }: Pick<StartOptions, 'container' | 'reminders'> & {
    /** The draft's repeat is the phrase's own; absent, it is the form's (`withFormRule`) or none. */
    readonly ownRule?: boolean | undefined;
  },
  refuse: Refuse | undefined,
): string | undefined => {
  const { recurrence: _rule, time: _time, ...bare } = prefill;
  const kept = ownRule
    ? bare
    : { ...bare, ...(prefill.recurrence ? { recurrence: prefill.recurrence } : {}) };
  const item: QuickAddItem = { kind: 'task', prefill: kept };
  // Alerts the phrase takes off are not lost; one it adds is its own.
  const takenOff = reminders ? { ...reminders, add: [] } : undefined;
  const lost =
    container?.kind === 'list' && held?.reminder !== undefined
      ? refuse?.({ extras: held, id: FORM_DRAFT_ID, item }, item, false, takenOff, container)
      : undefined;
  if (lost !== undefined || ownRule !== true) {
    return lost;
  }
  // The phrase's time as it is, so only its repeat is the change asked about.
  const { recurrence: _own, ...before } = prefill;
  return refuse?.(
    { extras: held, id: FORM_DRAFT_ID, item: { kind: 'task', prefill: before } },
    { kind: 'task', prefill },
    false,
    undefined,
    container,
  );
};

/**
 * Why a turn cannot be taken, or undefined: what the item being changed
 * cannot hold (a stored event's limits — `turnRefusal`; a time or an
 * alert on a list that keeps none — `todoTimeRefusal`, `todoAlertRefusal`),
 * given the draft before the turn, its item after it, whether the turn
 * changes its guests (invites someone or takes someone off), what it
 * does to the notifications (a to-do's alerts: one added counts where the
 * list keeps none, ones taken off are not lost by a move), and the
 * calendar or list it names, if any: what the item can hold is then
 * asked of that one.
 */
export type Refuse = (
  draft: Draft,
  after: QuickAddItem,
  guests: boolean,
  reminders: ReminderChange | undefined,
  container?: ContainerChange,
) => string | undefined;

/**
 * Why a turn cannot land (`Refuse`), or undefined: asked of the thread as
 * it is when the answer arrives and of the changes as they land on it
 * (`landingOf`). A draft switched to a to-do while the turn was read, on
 * show still or not, is held to what its list keeps.
 */
export const landingRefusal = (
  state: DraftThreadState,
  landing: Landing,
  refuse: Refuse | undefined,
): string | undefined => {
  const { base, changes } = landingOf(state, landing);
  return changes
    .map((change) => {
      const draft = base.drafts.find((each) => each.id === change.id);
      return draft === undefined
        ? undefined
        : refuse?.(
            draft,
            change.item,
            changesGuests(change.guests),
            change.reminders,
            change.container,
          );
    })
    .find((message) => message !== undefined);
};

/** A draft as it is now, the form's reading folded in; as it was, once it is gone. */
export const draftNow = (
  state: DraftThreadState,
  fresh: FormSnapshot | undefined,
  draft: Draft,
): Draft =>
  (fresh === undefined ? state : foldShown(state, fresh)).drafts.find(
    (each) => each.id === draft.id,
  ) ?? draft;

/** What a phrase is said with. */
export interface PhraseOptions {
  /**
   * A first phrase may make the draft(s) (a new item). False for a saved
   * item, whose thread starts as that item: a phrase only ever changes it.
   */
  readonly canStart?: boolean | undefined;
  /** Rows a finder phrase does not count as busy: the event being moved itself. */
  readonly exclude?: ((event: EventRecord) => boolean) | undefined;
  /** Where an undated first phrase lands (the day being viewed). */
  readonly fallbackDate: string;
  /**
   * The phrase as dictation read it, with the other readings it weighed:
   * a place it names that finds nothing is looked for as they read it too
   * (`readingsFor`). None for words typed.
   */
  readonly heard?: Heard | undefined;
  readonly read?: ReadForm | undefined;
  readonly refuse?: Refuse | undefined;
}

/** A phrase said to a saved item before its thread has opened. */
const NOT_OPEN_YET = 'Still opening — try again in a moment.';

/** A finder phrase whose search was let go of: what it applies to changed under it. */
const SCOPE_MOVED = '“Apply to” changed while searching — send it again.';

/** A phrase said, or still being read, while the editor asks before a write. */
export const QUESTION_OPEN = 'Answer the question first, then send it again.';

/** A finder phrase on an all-day draft, or none: the length searched for. */
const DEFAULT_SLOT_MINUTES = 60;
/** How long a turn waits for a place's candidates at most; past it the text stays as said. */
const PLACE_LOOKUP_TIMEOUT = '5 seconds';
/** A turn that took the place away: nothing to choose from, the choice before it goes. */
const NO_PLACE: PlaceChange = { candidates: [], text: '' };

/**
 * The thread as a hook: the state above, what a phrase does (`phrase`:
 * the router, quick-add for a first phrase, a refinement for a later one,
 * slot proposals for one that asks for free time), and the stale-answer
 * guard. A turn that lands after the thread was cleared or another turn
 * began is dropped; a form snapshot of the focused draft (`read`) is
 * folded in first, so a turn starts from what the user sees and its
 * summary lists only what the words changed.
 */
/** The popup notifications a draft holds, in minutes before; none while it keeps the calendar's default. */
const popupMinutesOf = (reminders: EventReminders | undefined): ReadonlyArray<number> | undefined =>
  reminders === undefined || reminders.useDefault
    ? undefined
    : reminders.overrides
        .filter((override) => override.method === 'popup')
        .map((override) => override.minutes);

/**
 * A draft as a reader's turn sees it (`TurnDraft`): the item as the event
 * it would be, the addresses already invited, its notes and notifications
 * — the calendar's default ones (`defaults`) where an event keeps to them;
 * a to-do's notifications are its own alerts, and it has no default. A
 * copy still waiting on its day counts a stretch said of the entry from
 * the entry's day. A to-do without a due day says so: its day is a
 * placeholder.
 */
export const turnDraftOf = (
  draft: Draft,
  prefill: QuickAddPrefill,
  defaults?: ReadonlyArray<number>,
): TurnDraft => {
  const task = draft.item.kind === 'task';
  const notes = task ? draft.extras?.taskNotes : draft.extras?.description;
  const reminders = task
    ? alertMinutesOf(draft.extras?.reminder?.alarms)
    : popupMinutesOf(draft.extras?.reminders);
  const { copyOf } = draft;
  return {
    ...(!task && reminders === undefined && defaults !== undefined
      ? { defaultReminders: defaults }
      : {}),
    ...(copyOf !== undefined && prefill.date === copyOf.waits ? { entryDate: copyOf.day } : {}),
    guests: (draft.extras?.attendees ?? []).map((attendee) => attendee.email),
    kind: draft.item.kind,
    notes: notes?.trim() ? notes : undefined,
    prefill,
    reminders,
    ...(task && draft.extras?.undated === true ? { undated: true } : {}),
  };
};

/**
 * Whom a turn invited or took off, as guests: each invited name looked
 * up in the contacts, the draft's guests (`onList`) never offered again.
 */
const guestsOf = (
  backend: BackendClient,
  invite: ReadonlyArray<string> | undefined,
  uninvite: ReadonlyArray<string> | undefined,
  onList: ReadonlyArray<AttendeeInput> = [],
): Effect.Effect<GuestChange | undefined> =>
  Effect.gen(function* () {
    if ((invite ?? []).length === 0 && (uninvite ?? []).length === 0) {
      return undefined;
    }
    const found = yield* resolveInvitees(
      invite ?? [],
      (name) => backend.contactsNamed({ name }),
      onList,
    );
    return { ...found, invited: invite ?? [], remove: uninvite ?? [] };
  });

/**
 * What a turn's location text could mean: its candidates, past places
 * first (`placeCandidates`). None for no text; a failed or overlong
 * lookup is none found — the text stays as said, and the draft's
 * title and times never wait on a search (the handler bounds MapKit
 * itself; this bounds the call as a whole). A dictated turn's text
 * goes with the other readings of its words (`heard`), asked beside the
 * text and offered after a place it took, never taken unasked.
 */
const placesOf = (
  backend: BackendClient,
  location: string | undefined,
  heard: Heard | undefined,
): Effect.Effect<PlaceChange | undefined> =>
  Effect.gen(function* () {
    if (location === undefined || location.trim() === '') {
      return undefined;
    }
    const alternatives = heard === undefined ? [] : readingsFor(heard, location);
    const candidates = yield* backend
      .placeCandidates({ ...(alternatives.length > 0 ? { alternatives } : {}), location })
      .pipe(
        Effect.timeout(PLACE_LOOKUP_TIMEOUT),
        Effect.orElseSucceed((): ReadonlyArray<PlaceCandidate> => []),
      );
    return { candidates, text: location };
  });

export const useDraftThread = ({
  backend,
  containers,
  defaultRemindersOf,
  finder,
  reader,
  sessions,
  timeZone,
}: {
  /** The events a finder phrase searches between. */
  backend: BackendClient;
  /**
   * The calendars and to-do lists a phrase can name (`draftContainers`):
   * every turn's prompt lists their names, and a name it answers with is
   * looked up among them. None: no phrase names one.
   */
  containers?: DraftContainers | undefined;
  /** The default notifications of the calendar a draft would go to (minutes before), where known. */
  defaultRemindersOf?: ((draft: Draft) => ReadonlyArray<number> | undefined) | undefined;
  /** How a finder phrase is read: by the model chosen (`AssistantJobs`), the own one's tuned prompt or a server's general one. */
  finder: FinderReader;
  /** How a phrase and a change are read: `tunedReader` on the Assistant's own model, `generalReader` on a server. */
  reader: PhraseReader;
  /**
   * Where the thread's record goes while Keep Assistant Sessions is on
   * (`sessionLog.ts`); none: nothing is kept (the Create lesson's demo).
   */
  sessions?: SessionSink | undefined;
  timeZone: string;
}) => {
  const [state, setState] = useState<DraftThreadState>(EMPTY_THREAD);
  const [busy, setBusy] = useState(false);
  const requests = useRef<ThreadRequests>(noRequests());
  // The session log: what the thread keeps of its turns while the switch
  // is on, written once when the editor goes (`finishedSession`). Read
  // through refs: a turn ends, and the editor closes, renders later.
  const trace = useRef<SessionTrace>(EMPTY_TRACE);
  // A draft may be switched to another kind, and left, while a phrase is read.
  const latestState = useLatest(state);
  const sink = useRef(sessions);
  const ended = useRef({ state, timeZone });
  useEffect(() => {
    sink.current = sessions;
    ended.current = { state, timeZone };
  }, [sessions, state, timeZone]);
  const keeping = (): boolean => sink.current?.on() === true;
  /**
   * Where a turn landed, as far as it is known: first the thread it was
   * read from, then (from the state updater, which may run after the turn
   * ended) the thread it actually landed on, which then ends it again.
   */
  const landedOn = (
    notes: TurnNotes | undefined,
    before: DraftThreadState,
    after: DraftThreadState,
  ): void => {
    if (notes === undefined) {
      return;
    }
    notes.landed = { after, before };
    if (notes.ended !== undefined) {
      trace.current = endTurn(trace.current, notes.ended, notes, {});
    }
  };
  /**
   * An answer still on its way is dropped (it would land on drafts that
   * are no longer the ones it was asked about), and with it the wait: a
   * turn clears `busy` only while it is still the latest request.
   */
  const abandon = () => {
    nextRequest(requests.current);
    setBusy(false);
  };
  /**
   * What a phrase says whose answer no longer lands: why, with its words
   * back in the field to send again. Nothing where something else overtook
   * it (a step shown, an Undo): that was the user's next move.
   */
  const letGo = (mine: number, notes: TurnNotes | undefined): string | undefined => {
    const by = letGoBy(requests.current, mine);
    if (by === undefined) {
      return undefined;
    }
    if (notes) {
      notes.dropped = true;
    }
    return by === 'scope' ? SCOPE_MOVED : QUESTION_OPEN;
  };
  // The editor gone: other readings still to be tried are not
  // (`offerReadings`), and the thread's record is kept, if a phrase was
  // said to it and sessions are still kept.
  useEffect(
    () => () => {
      nextRequest(requests.current);
      const store = sink.current;
      if (store?.on() !== true) {
        return;
      }
      const session = finishedSession(trace.current, {
        about: store.about(),
        endedAt: Date.now(),
        ...ended.current,
      });
      trace.current = EMPTY_TRACE;
      if (session !== undefined) {
        store.keep(session);
      }
    },
    [],
  );

  /** The names every turn's prompt lists: the calendars and lists there are to choose from. */
  const names = () => (containers === undefined ? {} : containerNames(containers));

  const start = (
    items: ReadonlyArray<QuickAddItem>,
    utterance: string,
    options?: StartOptions,
  ): DraftThreadState => {
    nextRequest(requests.current);
    const started = startThread(items, utterance, options);
    setState(started);
    return started;
  };

  /**
   * Dictated words that changed nothing: the recogniser's other readings
   * of them (`otherReadings`), each read as the words were, and the ones
   * that would change the draft — and that it can hold (`refuse`) — put
   * under the answer (`withReadings`). Offered, never taken. Let go of
   * once anything else is asked (`requests`), and so is the answer.
   */
  const offerReadings = async ({
    base,
    draft,
    heard,
    mine,
    refuse,
    turnId,
    utterance,
  }: {
    readonly base: DraftThreadState;
    readonly draft: Draft;
    readonly heard: Heard;
    readonly mine: number;
    readonly refuse: Refuse | undefined;
    readonly turnId: string;
    readonly utterance: string;
  }): Promise<void> => {
    const asEvent = convertQuickAddItem(draft.item, 'event');
    if (asEvent.kind !== 'event') {
      return;
    }
    const { clock, referenceDate } = saidNow(timeZone);
    const readings = await otherReadings({
      heard,
      stillAsked: () => mine === requests.current.latest,
      utterance,
      would: async (text) => {
        const { rest } = readExtras(text);
        // Words that ask for free time are another tool's; words that
        // address every draft ("both") would not be said to this one alone.
        if (isFinderPhrase(rest) || refineTargets(base, rest).length !== 1) {
          return undefined;
        }
        const result = await reader.change({
          ...names(),
          clock,
          draft: turnDraftOf(draft, asEvent.prefill, defaultRemindersOf?.(draft)),
          referenceDate,
          said: turnsOf(base, draft.id),
          timeZone,
          utterance: text,
        });
        if (result.kind !== 'parsed') {
          return undefined;
        }
        const container = containerChange(result, draft.item.kind, containers, containerOf(draft));
        const change: DraftChange = {
          ...(container ? { container } : {}),
          id: draft.id,
          item: refinedItem(draft.item, result.prefill),
          ...(result.notes ? { notes: result.notes } : {}),
          ...(result.reminders ? { reminders: result.reminders } : {}),
          ...(result.saidDay ? { saidDay: true } : {}),
        };
        const guests =
          draft.item.kind === 'event' &&
          (result.invite?.length ?? 0) + (result.uninvite?.length ?? 0) > 0;
        return refuse?.(draft, change.item, guests, result.reminders, container) === undefined
          ? readingDoes(base, change, result)
          : undefined;
      },
    });
    if (mine === requests.current.latest) {
      setState((latest) => {
        const next = withReadings(latest, turnId, readings, draft);
        // The log keeps them only where they were put under the answer.
        if (next !== latest) {
          trace.current = withTracedReadings(trace.current, turnId, readings);
        }
        return next;
      });
    }
  };

  /**
   * A turn. `read` gives the form's current item and extras: once before
   * the model call (what the turn starts from) and once after (what the
   * form holds by then), so an edit made meanwhile is kept and only what
   * the turn changed is taken over (`mergeRefinement`). Dictated words
   * that change nothing look for their other readings after they landed
   * (`offerReadings`): the answer is not kept waiting on them.
   */
  const refine = async (
    utterance: string,
    read?: ReadForm,
    refuse?: Refuse,
    heard?: Heard,
    notes?: TurnNotes,
  ): Promise<string | undefined> => {
    if (notes) {
      notes.route = 'change';
    }
    // A draft focused meanwhile is not where the answer lands (`landRefinement`).
    const mine = nextRequest(requests.current);
    const submitted = read?.();
    const current = submitted === undefined ? state : foldShown(state, submitted);
    const focusedId = current.drafts[current.focused]?.id;
    // "all" or "both" in a note ("bring both contracts") or about the
    // notifications ("remove all reminders") addresses no other draft.
    const targets = refineTargets(current, readExtras(utterance).rest);
    if (targets.length === 0) {
      return 'Nothing to change yet.';
    }
    setBusy(true);
    try {
      const { clock, referenceDate } = saidNow(timeZone);
      const results = await Promise.all(
        targets.map(async (draft) => {
          // A to-do is refined as the event it would be, and read back as a to-do.
          const asEvent = convertQuickAddItem(draft.item, 'event');
          const reading = openRead(notes);
          const result =
            asEvent.kind === 'event'
              ? reading.done(
                  await reader.change({
                    ...names(),
                    clock,
                    draft: turnDraftOf(draft, asEvent.prefill, defaultRemindersOf?.(draft)),
                    onExchange: reading.onExchange,
                    referenceDate,
                    said: turnsOf(current, draft.id),
                    timeZone,
                    utterance,
                  }),
                )
              : undefined;
          return { draft, result };
        }),
      );
      if (mine !== requests.current.latest) {
        return letGo(mine, notes);
      }
      // One lookup per place text in a turn: "both at Figlmüller" for two
      // drafts asks MapKit once (it throttles searches).
      const changes: ReadonlyArray<DraftChange> = await Effect.runPromise(
        Effect.gen(function* () {
          const places = yield* Cache.make({
            capacity: Math.max(1, results.length),
            lookup: (location: string) =>
              placesOf(backend, location, heard).pipe(Effect.map((found) => found ?? NO_PLACE)),
          });
          return yield* Effect.all(
            results.flatMap(({ draft, result }) =>
              result?.kind === 'parsed'
                ? [
                    Effect.gen(function* () {
                      const isEvent = draft.item.kind === 'event';
                      // A place the turn set anew is looked up; one it left alone
                      // (or only re-spelled) is not; one it took away clears the
                      // choice with it.
                      const before = isEvent ? draft.item.prefill.location : undefined;
                      const after = result.prefill.location;
                      const moved =
                        isEvent &&
                        normalizeLocationKey(after ?? '') !== normalizeLocationKey(before ?? '');
                      const [guests, placeFound] = yield* Effect.all(
                        [
                          isEvent
                            ? guestsOf(
                                backend,
                                result.invite,
                                result.uninvite,
                                draft.extras?.attendees,
                              )
                            : Effect.undefined,
                          moved ? Cache.get(places, after ?? '') : Effect.undefined,
                        ],
                        { concurrency: 'unbounded' },
                      );
                      // The log keeps the first draft's: words said to several find the same.
                      if (notes && notes.place === undefined && notes.invited === undefined) {
                        notes.invited = sessionInvitees(guests);
                        notes.place = sessionPlace(placeFound);
                        notes.uninvited = guests?.remove;
                      }
                      const container = containerChange(
                        result,
                        draft.item.kind,
                        containers,
                        containerOf(draft),
                      );
                      return {
                        ...(container ? { container } : {}),
                        ...(guests ? { guests } : {}),
                        id: draft.id,
                        item: refinedItem(draft.item, result.prefill),
                        ...(result.notes ? { notes: result.notes } : {}),
                        ...(placeFound ? { place: placeFound } : {}),
                        ...(result.reminders ? { reminders: result.reminders } : {}),
                        ...(result.saidDay ? { saidDay: true } : {}),
                      };
                    }),
                  ]
                : [],
            ),
            { concurrency: 'unbounded' },
          );
        }),
      );
      if (mine !== requests.current.latest) {
        return letGo(mine, notes);
      }
      if (changes.length === 0) {
        const rejected = results.find(({ result }) => result?.kind === 'rejected')?.result;
        return rejected?.kind === 'rejected'
          ? rejected.reason
          : "That couldn't be read — try rephrasing.";
      }
      const fresh = read?.();
      // What the item cannot hold is said, and nothing of the turn lands.
      const refused = landingRefusal(
        latestState.current,
        { changes, fresh, sent: current.drafts, submitted, targetId: focusedId },
        refuse,
      );
      if (refused !== undefined) {
        return refused;
      }
      const turnId = nextDraftId();
      const landing = {
        changes,
        fresh,
        id: () => turnId,
        sent: current.drafts,
        submitted,
        targetId: focusedId,
        utterance,
      };
      // The thread it was read from first (whether its readings are worth
      // trying), then the thread it lands on, which wins: a draft removed
      // meanwhile takes nothing (`landedOn`). React may run the updater at
      // once, so the guess goes before it.
      const landed = landRefinement(current, landing);
      landedOn(notes, current, landed);
      setState((latest) => {
        const next = landRefinement(latest, landing);
        landedOn(notes, latest, next);
        return next;
      });
      // One draft addressed: its readings are one turn each.
      const [only] = targets;
      if (
        heard !== undefined &&
        only !== undefined &&
        targets.length === 1 &&
        landed.noChange.some((turn) => turn.id === turnId)
      ) {
        void offerReadings({ base: current, draft: only, heard, mine, refuse, turnId, utterance });
      }
      return undefined;
    } catch {
      if (notes) {
        notes.failed = true;
      }
      return 'The Assistant’s model is not available.';
    } finally {
      if (mine === requests.current.latest) {
        setBusy(false);
      }
    }
  };

  /**
   * A finder phrase: the free slots it finds, the best one as the draft.
   * With no draft yet a new event draft sits in it, titled as the phrase
   * said (as the form, if it did not: `withFormFields`); otherwise the
   * focused draft moves there, its title kept and its own length searched
   * for unless the phrase states one. The slots go with the draft for the
   * form to offer; the next turn drops them.
   * A note or notifications said with it (`readExtras`) go on the draft too.
   */
  const place = async (
    utterance: string,
    read: ReadForm | undefined,
    { notes, reminders, rest }: ReturnType<typeof readExtras>,
    { canStart, exclude, refuse }: Pick<PhraseOptions, 'canStart' | 'exclude' | 'refuse'>,
    kept?: TurnNotes,
  ): Promise<string | undefined> => {
    if (kept) {
      kept.route = 'finder';
    }
    const mine = beginSearch(requests.current);
    const said = {
      ...(notes ? { notes } : {}),
      ...(reminders ? { reminders } : {}),
    };
    const submitted = read?.();
    const current = submitted === undefined ? state : foldShown(state, submitted);
    const target = current.drafts[current.focused];
    // The draft's whole length: an overnight one ends on the next day.
    const length =
      target?.item.kind === 'event' && !target.item.prefill.isAllDay
        ? draftMinutes(target.item.prefill, timeZone)
        : 0;
    setBusy(true);
    try {
      const result = await proposeSlots(finder, backend, {
        ...(exclude ? { exclude } : {}),
        fallbackDurationMinutes: length > 0 ? length : DEFAULT_SLOT_MINUTES,
        phrase: rest,
        referenceDate: Temporal.Now.plainDateISO(timeZone).toString(),
        timeZone,
      });
      if (mine !== requests.current.latest) {
        return letGo(mine, kept);
      }
      if (result.kind === 'rejected') {
        return result.reason;
      }
      const [best] = result.slots;
      if (best === undefined) {
        return NO_SLOT_FITS;
      }
      if (kept) {
        kept.freeSlots = result.slots.length;
      }
      if (target === undefined) {
        if (canStart === false) {
          return NOT_OPEN_YET;
        }
        const form = read?.();
        const found = slotItem(best, result.title);
        const started = startThread(
          [{ kind: 'event', prefill: withFormFields(found.prefill, form) }],
          utterance,
          { extras: firstDraftExtras(form?.extras, 'event'), ...said, slots: result.slots },
        );
        setState(started);
        if (kept) {
          kept.landed = { after: started, before: current };
        }
        return undefined;
      }
      // The notifications said with it land on the draft too: a to-do's
      // alert counts, where its list keeps none.
      const fresh = read?.();
      const held = draftNow(latestState.current, fresh, target);
      const refused = refuse?.(held, itemAtSlot(held.item, best, result.title), false, reminders);
      if (refused !== undefined) {
        return refused;
      }
      const turnId = nextDraftId();
      const landing = {
        fresh,
        id: () => turnId,
        ...said,
        slots: result.slots,
        targetId: target.id,
        title: result.title,
        utterance,
      };
      // The guess first, the real landing after it (see `refine`).
      landedOn(kept, current, landPlacement(current, landing));
      setState((latest) => {
        const next = landPlacement(latest, landing);
        landedOn(kept, latest, next);
        return next;
      });
      return undefined;
    } catch {
      if (kept) {
        kept.failed = true;
      }
      return 'The Assistant’s model is not available.';
    } finally {
      endSearch(requests.current, mine);
      if (mine === requests.current.latest) {
        setBusy(false);
      }
    }
  };

  /**
   * What a phrase in the field does: one that asks for free time proposes
   * slots (`isFinderPhrase`, read by the code, so a phrase never has to
   * say which it is); otherwise the first phrase makes the draft(s)
   * through quick-add — what the form held before it goes with them — and
   * every later one refines. Resolves the message for the field, or
   * nothing when the phrase was taken. A model that cannot answer throws.
   */
  const route = async (
    text: string,
    { canStart, exclude, fallbackDate, heard, read, refuse }: PhraseOptions,
    notes: TurnNotes | undefined,
  ): Promise<string | undefined> => {
    // The finder's cue is read in the words about the event, not in a
    // note or a notification said with them.
    const extras = readExtras(text);
    if (isFinderPhrase(extras.rest)) {
      return place(text, read, extras, { canStart, exclude, refuse }, notes);
    }
    if (state.drafts.length > 0) {
      return refine(text, read, refuse, heard, notes);
    }
    // A saved item's thread has its draft from the start (`openThread`):
    // words that arrive before it has are not a new item's.
    if (canStart === false) {
      return NOT_OPEN_YET;
    }
    const mine = requests.current.latest;
    const reading = openRead(notes);
    const result = reading.done(
      await reader.first({
        ...names(),
        ...saidNow(timeZone),
        fallbackDate,
        onExchange: reading.onExchange,
        phrase: text,
        timeZone,
      }),
    );
    // Cleared or undone meanwhile: a draft from before must not come back.
    if (mine !== requests.current.latest) {
      return letGo(mine, notes);
    }
    if (result.kind === 'rejected') {
      return result.reason;
    }
    const [guests, placeFound] =
      result.kind === 'parsed'
        ? await Effect.runPromise(
            Effect.all(
              [
                guestsOf(backend, result.invite, undefined),
                placesOf(backend, result.prefill.location, heard),
              ],
              { concurrency: 'unbounded' },
            ),
          )
        : [undefined, undefined];
    if (mine !== requests.current.latest) {
      return letGo(mine, notes);
    }
    // What the form held before the phrase: the first draft's, and where a name is looked up from.
    const form = read?.();
    const held = firstDraftExtras(form?.extras, result.kind === 'task' ? 'task' : 'event');
    const container =
      result.kind === 'task'
        ? containerChange(result, 'task', containers, held?.listKey)
        : containerChange(result, 'event', containers, held?.calendarKey);
    const todo = result.kind === 'task' ? withFormRule(result.prefill, form) : undefined;
    const lost =
      result.kind === 'task' && todo !== undefined
        ? formLoss(
            todo,
            held,
            {
              container,
              ownRule: result.prefill.recurrence !== undefined,
              reminders: result.reminders,
            },
            refuse,
          )
        : undefined;
    if (lost !== undefined) {
      return lost;
    }
    const started = start(
      [
        result.kind === 'task'
          ? { kind: 'task', prefill: todo ?? result.prefill }
          : { kind: 'event', prefill: withFormFields(result.prefill, form) },
      ],
      text,
      {
        ...(container ? { container } : {}),
        extras: held,
        guests,
        ...(result.notes ? { notes: result.notes } : {}),
        place: placeFound,
        ...(result.reminders ? { reminders: result.reminders } : {}),
      },
    );
    if (notes) {
      notes.invited = sessionInvitees(guests);
      notes.landed = { after: started, before: state };
      notes.place = sessionPlace(placeFound);
    }
    return undefined;
  };

  /**
   * A phrase, and what the session log keeps of it while sessions are
   * kept: the turn holds its place from the moment it is sent, and is
   * filled in once it is over — taken, answered with a message, let go of,
   * or failed (the model could not answer, which the caller hears as the
   * same throw).
   */
  const phrase = async (text: string, options: PhraseOptions): Promise<string | undefined> => {
    if (!keeping()) {
      return route(text, options, undefined);
    }
    const notes = turnNotes();
    const begun = beginTurn(trace.current, {
      at: Date.now(),
      day: Temporal.Now.plainDateISO(timeZone).toString(),
      heard: options.heard,
      text,
    });
    trace.current = begun.trace;
    try {
      const message = await route(text, options, notes);
      trace.current = endTurn(trace.current, begun.index, notes, { message });
      // Taken: a state update still to run says where it landed (`landedOn`).
      if (message === undefined) {
        notes.ended = begun.index;
      }
      return message;
    } catch (error) {
      trace.current = endTurn(trace.current, begun.index, notes, { failed: true });
      throw error;
    }
  };

  return {
    busy,
    clear: () => {
      abandon();
      setState(EMPTY_THREAD);
    },
    /**
     * The phrase being read is let go of: its answer does not land (the
     * words it was said in grew, and are read again as a whole).
     */
    drop: abandon,
    /** A choice settled by hand: a contact picked (the form took the guest) or the name let go. */
    dropChoice: (index: number, name: string) =>
      setState((latest) => dropInviteeChoice(latest, index, name)),
    /** A place choice settled by hand: a candidate picked (the form took it) or the text kept. */
    dropPlace: (index: number) => setState((latest) => dropPlaceChoice(latest, index)),
    /**
     * The free slots found so far no longer hold (`dropSlots`); a search
     * for them still out is dropped with them, and says so. A phrase
     * being read that searches for nothing lands as it would have.
     */
    dropSlots: () => {
      if (unscopeSearch(requests.current)) {
        setBusy(false);
      }
      setState((latest) => dropSlots(latest));
    },
    /** The editor asks before a write: a phrase being read does not land under the question, and says so. */
    dropForQuestion: () => {
      questionOpens(requests.current);
      setBusy(false);
    },
    focus: (index: number) => setState((latest) => focusDraft(latest, index)),
    /** A saved item's thread starts as that item (`openThread`); a thread under way stays. */
    open: (base: FormSnapshot) => {
      trace.current = { ...trace.current, origin: 'saved' };
      setState((latest) =>
        latest.drafts.length === 0 && latest.steps.length === 0 && latest.ahead.length === 0
          ? openThread(base)
          : latest,
      );
    },
    phrase,
    refine,
    remove: (index: number) => setState((latest) => removeDraft(latest, index)),
    /** A saved series' rule known only now, taken into every state that held the old one (`reseedRule`). */
    removeMany: (ids: ReadonlyArray<string>) => setState((latest) => removeDrafts(latest, ids)),
    reseedRule: (recurrence: EventEditorPrefill['recurrence']) =>
      setState((latest) => reseedRule(latest, recurrence)),
    /**
     * Drafts the editor opened with: the thread starts as them. A capture's
     * events, or the copy of an entry an answer found (`origin`).
     */
    start: (
      items: ReadonlyArray<QuickAddItem>,
      utterance: string,
      {
        origin = 'capture',
        ...options
      }: StartOptions & { readonly origin?: 'answer' | 'capture' | undefined } = {},
    ) => {
      trace.current = { ...trace.current, origin };
      start(items, utterance, options);
    },
    state,
    undo: () => {
      abandon();
      setState((latest) => undoTurn(latest));
    },
    /** "Use this": the step shown stays, what came after it goes (`keepShown`). */
    keep: () => setState((latest) => keepShown(latest)),
    /**
     * Another step is shown (`stepTo`); an answer still on its way would
     * land on drafts that are no longer the shown ones, so it is dropped.
     */
    show: (position: number) => {
      abandon();
      setState((latest) => stepTo(latest, position));
    },
    /** One step back from the one shown, or forward again (`stepTo`). */
    stepBy: (by: -1 | 1) => {
      abandon();
      setState((latest) => stepTo(latest, latest.steps.length + by));
    },
    /**
     * The form read into the draft it shows after an edit by hand: a field
     * it changed is a step (`foldForm`).
     */
    record: (form: FormSnapshot, how?: HandStep) => {
      if (keeping()) {
        trace.current = withPick(
          trace.current,
          tracedPick(trace.current, state.drafts[state.focused], form, how),
        );
      }
      setState((latest) => foldForm(latest, form, how));
    },
    /** What the form holds of a draft, kept without a step (`updateDraft`). */
    update: (index: number, item: QuickAddItem, extras?: DraftExtras) =>
      setState((latest) => updateDraft(latest, index, item, extras)),
    /**
     * An item was written, as `form` holds it (the draft it names, else
     * the focused one): the session log keeps it, with what was changed
     * by hand since the last phrase. Called before the draft leaves the
     * thread (`removeDrafts` takes its history along).
     */
    wrote: (form: FormSnapshot) => {
      if (keeping()) {
        trace.current = withSaved(trace.current, savedItem(ended.current.state, form));
      }
    },
  };
};
