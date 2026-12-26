import { describe, expect, it } from 'vite-plus/test';
import { changedDraftFields, describeDraftItem, summarizeChange } from './draftChanges.ts';
import {
  dropInviteeChoice,
  dropPlaceChoice,
  dropSlots,
  EMPTY_THREAD,
  firstDraftExtras,
  focusDraft,
  foldForm,
  formLoss,
  type FormSnapshot,
  isAtSlot,
  itemAtSlot,
  keepShown,
  landPlacement,
  draftNow,
  landingOf,
  landingRefusal,
  landRefinement,
  mergeRefinement,
  refinedItem,
  openThread,
  phraseSteps,
  readingDoes,
  type Refuse,
  refineTargets,
  refineThread,
  removeDraft,
  reseedRule,
  stepRule,
  removeDrafts,
  slotItem,
  startThread,
  stepTo,
  threadLine,
  turnDraftOf,
  turnsOf,
  undoTurn,
  updateDraft,
  withFormFields,
  withFormRule,
  withReadings,
  type DraftThreadState,
} from './draftThread.ts';
import {
  Contact,
  EventReminders,
  GeoLocation,
  type PlaceCandidate,
  ReminderOverride,
} from '@calendar/core';
import { livePlaceChoice, pickedCandidate, readsAsSaid } from './draftPlaces.ts';
import { lineChanges as draftChangesOf } from './threadSteps.ts';
import { seedRepeatFields } from './repeatState.ts';
import type { QuickAddItem } from './quickAddItem.ts';
import { todoTimeRefusal } from './threadRefusal.ts';

const dinner: QuickAddItem = {
  kind: 'event',
  prefill: {
    date: '2026-08-28',
    endTime: '20:00',
    isAllDay: false,
    startTime: '19:00',
    title: 'Dinner with Teo',
  },
};
const planning: QuickAddItem = {
  kind: 'event',
  prefill: {
    date: '2026-08-29',
    endTime: '15:00',
    isAllDay: false,
    startTime: '14:00',
    title: 'Planning',
  },
};
const later: QuickAddItem = {
  kind: 'event',
  prefill: { ...dinner.prefill, endTime: '21:00', startTime: '20:00' },
};

/** Dinner repeating by a rule given as written (its parts in any order). */
const rule = (recurrence: Record<string, unknown>): QuickAddItem =>
  ({ kind: 'event', prefill: { ...dinner.prefill, recurrence } }) as QuickAddItem;

/** What the form holds of a draft at "Figlmüller": a pin at that latitude, or none. */
const pinnedAt = (lat: number | undefined) => ({
  attendees: [],
  description: '',
  geo:
    lat === undefined
      ? undefined
      : GeoLocation.make({ lat, lng: 16.375, name: 'Figlmüller', source: 'Figlmüller' }),
  reminders: undefined,
});

/** Stable ids: d1, d2, … in the order they are asked for. */
const ids = () => {
  let count = 0;
  return () => {
    count += 1;
    return `d${String(count)}`;
  };
};

describe('startThread', () => {
  it('makes a draft per item, focuses the first and records the phrase', () => {
    const state = startThread([dinner, planning], 'Dinner with Teo Friday, planning Saturday', {
      id: ids(),
    });
    expect(state.drafts.map((draft) => draft.id)).toEqual(['d1', 'd2']);
    expect(state.focused).toBe(0);
    expect(state.steps).toEqual([
      {
        drafts: ['d1', 'd2'],
        id: 'd3',
        kind: 'phrase',
        summary: '2 drafts',
        utterance: 'Dinner with Teo Friday, planning Saturday',
      },
    ]);
    // Undo of the first turn leads to nothing.
    expect(state.history).toEqual([{ drafts: [], focused: 0 }]);
  });

  it('describes a single draft in its first turn', () => {
    const state = startThread([dinner], 'Dinner with Teo next Friday', { id: ids() });
    expect(phraseSteps(state)[0]?.summary).toBe('Dinner with Teo · Fri, Aug 28 · 19:00–20:00');
  });

  it("puts the text a capture read into every draft's notes, a to-do's own", () => {
    const bank: QuickAddItem = { kind: 'task', prefill: { date: '2026-08-25', title: 'Bank' } };
    const state = startThread([dinner, planning, bank], 'From your paste', {
      id: ids(),
      source: '  Dinner Friday 19:00\nPlanning Saturday 14:00\n',
    });
    const mail = 'Dinner Friday 19:00\nPlanning Saturday 14:00';
    expect(state.drafts.map((draft) => draft.extras)).toEqual([
      { attendees: [], description: mail, reminders: undefined },
      { attendees: [], description: mail, reminders: undefined },
      { attendees: [], description: '', reminders: undefined, taskNotes: mail },
    ]);
    // The first turn says what it made, not what it noted.
    expect(phraseSteps(state)[0]?.summary).toBe('3 drafts');
    expect(
      phraseSteps(startThread([dinner], 'From your paste', { id: ids(), source: mail }))[0]
        ?.summary,
    ).toBe('Dinner with Teo · Fri, Aug 28 · 19:00–20:00');
  });

  it('keeps the notes a draft already holds, the text under them', () => {
    const state = startThread([dinner], 'From your paste', {
      extras: { ...pinnedAt(48.2), description: 'Ask about the terrace\n' },
      id: ids(),
      source: 'Dinner Friday 19:00',
    });
    expect(state.drafts[0]?.extras).toEqual({
      ...pinnedAt(48.2),
      description: 'Ask about the terrace\nDinner Friday 19:00',
    });
  });

  it('leaves a draft without extras when there is no text to keep', () => {
    for (const source of [undefined, '', ' \n ']) {
      const state = startThread([dinner, planning], 'x', { id: ids(), source });
      expect(state.drafts.map((draft) => 'extras' in draft)).toEqual([false, false]);
    }
  });
});

describe('describeDraftItem', () => {
  it('says the day and the times, or the day alone', () => {
    expect(describeDraftItem(dinner)).toBe('Fri, Aug 28 · 19:00–20:00');
    expect(
      describeDraftItem({ kind: 'event', prefill: { ...dinner.prefill, isAllDay: true } }),
    ).toBe('Fri, Aug 28');
    expect(
      describeDraftItem({
        kind: 'task',
        prefill: { date: '2026-08-25', time: '09:30', title: 'Bank' },
      }),
    ).toBe('Tue, Aug 25 · 09:30');
  });

  it('names both days of a draft that ends on a later one', () => {
    expect(
      describeDraftItem({
        kind: 'event',
        prefill: { ...dinner.prefill, endDate: '2026-08-30', isAllDay: true },
      }),
    ).toBe('Fri, Aug 28 – Sun, Aug 30');
    expect(
      describeDraftItem({
        kind: 'event',
        prefill: { ...dinner.prefill, endDate: '2026-08-29', endTime: '01:00', startTime: '23:00' },
      }),
    ).toBe('Fri, Aug 28 · 23:00 – Sat, Aug 29 · 01:00');
  });
});

describe('summarizeChange', () => {
  it('names each field that changed', () => {
    expect(summarizeChange(dinner, later)).toBe('→ 20:00–21:00');
    expect(
      summarizeChange(dinner, {
        kind: 'event',
        prefill: { ...later.prefill, date: '2026-08-27', title: 'Team dinner' },
      }),
    ).toBe('→ “Team dinner” · → Thu, Aug 27 · → 20:00–21:00');
    expect(
      summarizeChange(dinner, { kind: 'event', prefill: { ...dinner.prefill, isAllDay: true } }),
    ).toBe('→ all day');
    expect(
      summarizeChange(dinner, {
        kind: 'event',
        prefill: { ...dinner.prefill, location: "Luigi's", recurrence: { freq: 'weekly' } },
      }),
    ).toBe("→ Luigi's · → repeats weekly");
    expect(summarizeChange(dinner, dinner)).toBe('no change');
    expect(
      summarizeChange(dinner, {
        kind: 'task',
        prefill: { date: '2026-08-28', title: 'Dinner with Teo' },
      }),
    ).toBe('→ a to-do · → no time');
    // A rule changed within its frequency still says so.
    expect(
      summarizeChange(
        { kind: 'event', prefill: { ...dinner.prefill, recurrence: { freq: 'weekly' } } },
        {
          kind: 'event',
          prefill: {
            ...dinner.prefill,
            recurrence: { byDay: [{ weekday: 'MO' }], freq: 'weekly' },
          },
        },
      ),
    ).toBe('→ repeats weekly');
  });
});

describe('changedDraftFields', () => {
  it('names the fields that differ, for the form to flash', () => {
    expect(changedDraftFields(dinner, dinner)).toEqual([]);
    expect(changedDraftFields(dinner, later)).toEqual(['time']);
    // A new last day is a date change.
    expect(
      changedDraftFields(dinner, {
        kind: 'event',
        prefill: { ...dinner.prefill, endDate: '2026-08-29' },
      }),
    ).toEqual(['date']);
    expect(
      changedDraftFields(dinner, {
        kind: 'event',
        prefill: { ...later.prefill, date: '2026-08-27', location: "Luigi's", title: 'Team' },
      }),
    ).toEqual(['title', 'date', 'time', 'location']);
    expect(
      changedDraftFields(dinner, { kind: 'event', prefill: { ...dinner.prefill, isAllDay: true } }),
    ).toEqual(['time']);
    expect(
      changedDraftFields(dinner, {
        kind: 'event',
        prefill: { ...dinner.prefill, recurrence: { freq: 'daily' } },
      }),
    ).toEqual(['repeat']);
    expect(
      changedDraftFields(dinner, {
        kind: 'task',
        prefill: { date: '2026-08-28', title: 'Dinner' },
      }),
    ).toEqual(['kind', 'title', 'time']);
  });

  it('reads a repeat rule by its values, not the order its parts were written in', () => {
    const form = rule({
      byDay: [{ weekday: 'MO' }, { weekday: 'TH' }],
      freq: 'weekly',
      interval: 2,
    });
    const restated = rule({
      freq: 'weekly',
      interval: 2,
      // eslint-disable-next-line perfectionist/sort-objects -- the model's order, on purpose
      byDay: [{ weekday: 'TH' }, { weekday: 'MO' }],
    });
    expect(changedDraftFields(form, restated)).toEqual([]);
    expect(summarizeChange(form, restated)).toBe('no change');
    // An interval of one is the default either way.
    expect(
      changedDraftFields(rule({ freq: 'daily' }), rule({ freq: 'daily', interval: 1 })),
    ).toEqual([]);
    expect(
      changedDraftFields(form, rule({ byDay: [{ weekday: 'MO' }], freq: 'weekly', interval: 2 })),
    ).toEqual(['repeat']);
  });
});

describe('refineTargets', () => {
  const state = startThread([dinner, planning], 'x', { id: ids() });

  it('addresses the focused draft unless the words say all', () => {
    expect(refineTargets(state, 'at 8').map((draft) => draft.id)).toEqual(['d1']);
    // Review: "all day" is a length, not an address.
    expect(refineTargets(state, 'make it all day').map((draft) => draft.id)).toEqual(['d1']);
    expect(refineTargets(state, 'all-day').map((draft) => draft.id)).toEqual(['d1']);
    expect(refineTargets(focusDraft(state, 1), 'at 8').map((draft) => draft.id)).toEqual(['d2']);
    expect(refineTargets(state, 'move both to 8').map((draft) => draft.id)).toEqual(['d1', 'd2']);
    expect(refineTargets(state, 'alle auf 8').map((draft) => draft.id)).toEqual(['d1', 'd2']);
    // "every" is a repeat word, not an address.
    expect(refineTargets(state, 'every week').map((draft) => draft.id)).toEqual(['d1']);
  });
});

describe('refineThread and undoTurn', () => {
  it('replaces the changed drafts, keeps the rest, and records what changed', () => {
    const id = ids();
    const started = startThread([dinner, planning], 'x', { id });
    const refined = refineThread(started, 'at 8', [{ id: 'd1', item: later }], id);
    expect(refined.drafts.map((draft) => draft.item)).toEqual([later, planning]);
    expect(refined.steps.at(-1)).toEqual({
      drafts: ['d1'],
      id: 'd4',
      kind: 'phrase',
      summary: '→ 20:00–21:00',
      utterance: 'at 8',
    });
    expect(refined.history).toHaveLength(2);

    const undone = undoTurn(refined);
    expect(undone.drafts.map((draft) => draft.item)).toEqual([dinner, planning]);
    expect(undone.steps).toHaveLength(1);
    // The first turn taken back: an empty thread.
    const empty = undoTurn(undone);
    expect(empty.drafts).toEqual([]);
    expect(empty.steps).toEqual([]);
    expect(undoTurn(empty)).toBe(empty);
    // Every step the form must take over moved the version.
    expect([started.version, refined.version, undone.version, empty.version]).toEqual([1, 2, 3, 4]);
  });

  it('counts the drafts a turn changed when more than one did', () => {
    const id = ids();
    const started = startThread([dinner, planning], 'x', { id });
    const refined = refineThread(
      started,
      'both at 8',
      [
        { id: 'd1', item: later },
        { id: 'd2', item: { kind: 'event', prefill: { ...planning.prefill, startTime: '20:00' } } },
      ],
      id,
    );
    expect(phraseSteps(refined).at(-1)?.summary).toBe('→ 20:00–21:00 (2 drafts)');
  });

  it('restores the focus the turn started with', () => {
    const id = ids();
    const focused = focusDraft(startThread([dinner, planning], 'x', { id }), 1);
    const refined = refineThread(focused, 'at 8', [{ id: 'd2', item: later }], id);
    expect(undoTurn(focusDraft(refined, 0)).focused).toBe(1);
  });
});

describe('turnsOf', () => {
  it('gives a draft the words that made or changed it, and no other draft’s', () => {
    // Review: "in Vienna" said to one draft took the city off another's place.
    const id = ids();
    const started = startThread([dinner, planning], 'two things', { id });
    const first = refineThread(started, 'at 8', [{ id: 'd1', item: later }], id);
    const second = refineThread(
      first,
      'in Vienna',
      [{ id: 'd2', item: { kind: 'event', prefill: { ...planning.prefill, location: 'Vienna' } } }],
      id,
    );
    expect(turnsOf(second, 'd1')).toEqual(['two things', 'at 8']);
    expect(turnsOf(second, 'd2')).toEqual(['two things', 'in Vienna']);
    // A turn that changed nothing is no step: its words added nothing to lean on.
    const idle = refineThread(
      second,
      'in Vienna',
      [{ id: 'd2', item: second.drafts[1]!.item }],
      id,
    );
    expect(idle.steps).toBe(second.steps);
    expect(turnsOf(idle, 'd2')).toEqual(['two things', 'in Vienna']);
    // Undo takes the words back, and the ones said after them.
    const undone = undoTurn(idle);
    expect(turnsOf(undone, 'd2')).toEqual(['two things']);
    expect(undone.noChange).toEqual([]);
    expect(turnsOf(idle, 'gone')).toEqual([]);
  });

  it('gives a copy none of the words it came under: its first turn reads as a saved item’s does', () => {
    // An entry an Ask answer found, copied as a draft under the question that found it.
    const id = ids();
    const copied = startThread([dinner], 'When did I last have dinner with Teo?', {
      copyOf: '2026-08-14',
      extras: { attendees: [], calendarKey: 'acc:work', description: '', reminders: undefined },
      id,
      unsaid: true,
    });
    // The entry's own day goes with the copy, beside the day the copy waits on.
    expect(copied.drafts[0]?.copyOf).toEqual({ day: '2026-08-14', waits: '2026-08-28' });
    // The question heads the thread as its first step, with the draft it stands over.
    expect(phraseSteps(copied)).toMatchObject([
      {
        summary: 'Dinner with Teo · Fri, Aug 28 · 19:00–20:00',
        utterance: 'When did I last have dinner with Teo?',
      },
    ]);
    expect(copied.drafts[0]?.extras?.calendarKey).toBe('acc:work');
    expect(turnsOf(copied, 'd1')).toEqual([]);
    // What is said to it from then on is its own.
    const moved = refineThread(copied, 'another one at 8', [{ id: 'd1', item: later }], id);
    expect(turnsOf(moved, 'd1')).toEqual(['another one at 8']);
    expect(moved.drafts[0]?.copyOf).toEqual({ day: '2026-08-14', waits: '2026-08-28' });
    // Codex round 1: a day said ends the wait, the one it waits on too,
    // and moving back to that day does not start it again.
    const today = refineThread(moved, 'today', [{ id: 'd1', item: later, saidDay: true }], id);
    expect(today.drafts[0]).not.toHaveProperty('copyOf');
    const away = refineThread(
      moved,
      'on Monday',
      [{ id: 'd1', item: { ...later, prefill: { ...later.prefill, date: '2026-08-31' } } }],
      id,
    );
    expect(away.drafts[0]).not.toHaveProperty('copyOf');
    const back = refineThread(away, 'back to the 28th', [{ id: 'd1', item: later }], id);
    expect(back.drafts[0]).not.toHaveProperty('copyOf');
    // Codex round 2: the same for a day set in the form, and moved back there.
    const monday: QuickAddItem = { ...dinner, prefill: { ...dinner.prefill, date: '2026-08-31' } };
    const byHand = foldForm(copied, { item: monday }, { kind: 'edit' }, id);
    expect(byHand.drafts[0]).not.toHaveProperty('copyOf');
    expect(foldForm(byHand, { item: dinner }, { kind: 'edit' }, id).drafts[0]).not.toHaveProperty(
      'copyOf',
    );
    expect(updateDraft(copied, 0, monday).drafts[0]).not.toHaveProperty('copyOf');
    expect(updateDraft(copied, 0, dinner).drafts[0]?.copyOf).toEqual({
      day: '2026-08-14',
      waits: '2026-08-28',
    });
    // Undone to the copy, and once more to nothing, as any first step.
    expect(undoTurn(moved).drafts).toEqual(copied.drafts);
    expect(undoTurn(undoTurn(moved)).drafts).toEqual([]);
  });
});

describe('focus, update and remove', () => {
  const state = startThread([dinner, planning], 'x', { id: ids() });

  it('focuses within bounds only', () => {
    expect(focusDraft(state, 1).focused).toBe(1);
    expect(focusDraft(state, 2)).toBe(state);
    expect(focusDraft(state, -1)).toBe(state);
  });

  it('keeps the form edits on the draft without a turn, and without moving the version', () => {
    const edited = updateDraft(state, 0, later);
    expect(edited.drafts[0]?.item).toEqual(later);
    expect(edited.steps).toEqual(state.steps);
    expect(edited.version).toBe(state.version);
    expect(updateDraft(state, 5, later)).toBe(state);
    expect(focusDraft(state, 1).version).toBe(state.version + 1);
    // Review: another draft going must not re-apply the focused one to the form.
    expect(removeDraft(state, 1).version).toBe(state.version);
    expect(removeDraft(state, 0).version).toBe(state.version + 1);
    expect(removeDrafts(state, ['d1', 'd2']).version).toBe(state.version + 1);
  });

  it('drops several drafts by id, the focus following its draft', () => {
    const three = startThread([dinner, planning, later], 'x', { id: ids() });
    const second = focusDraft(three, 1);
    const kept = removeDrafts(second, ['d1', 'd3']);
    expect(kept.drafts.map((draft) => draft.id)).toEqual(['d2']);
    expect(kept.focused).toBe(0);
    const focusedGone = removeDrafts(second, ['d2']);
    expect(focusedGone.drafts.map((draft) => draft.id)).toEqual(['d1', 'd3']);
    expect(focusedGone.focused).toBe(1);
    expect(removeDrafts(three, ['nope'])).toBe(three);
  });

  it('drops a draft and keeps the focus on the same draft where it can', () => {
    const second = focusDraft(state, 1);
    const withoutFirst = removeDraft(second, 0);
    expect(withoutFirst.drafts.map((draft) => draft.id)).toEqual(['d2']);
    expect(withoutFirst.focused).toBe(0);
    const withoutLast = removeDraft(second, 1);
    expect(withoutLast.focused).toBe(0);
    expect(removeDraft(EMPTY_THREAD, 0)).toBe(EMPTY_THREAD);
  });

  it('keeps a written draft out of the history, so Undo cannot bring it back', () => {
    // Review: after a turn, saving one draft and undoing the turn restored it.
    const id = ids();
    const started = startThread([dinner, planning], 'x', { id });
    const refined = refineThread(started, 'at 8', [{ id: 'd1', item: later }], id);
    const saved = removeDraft(refined, 0);
    expect(saved.drafts.map((draft) => draft.id)).toEqual(['d2']);
    const undone = undoTurn(saved);
    expect(undone.drafts.map((draft) => draft.id)).toEqual(['d2']);
    expect(undone.steps).toHaveLength(1);
  });

  it('makes a step of what the form changed by hand, and none of what it did not', () => {
    const id = ids();
    const started = startThread([dinner, planning], 'x', { id });
    // Read back as it is: nothing to go back over.
    const same = foldForm(started, { item: dinner }, { kind: 'edit' }, id);
    expect(same.steps).toEqual(started.steps);
    expect(same.history).toEqual(started.history);

    const moved = foldForm(started, { item: later }, { kind: 'edit' }, id);
    expect(moved.drafts[0]?.item).toEqual(later);
    expect(moved.steps.at(-1)).toEqual({
      drafts: ['d1'],
      fields: ['time'],
      id: 'd4',
      kind: 'edit',
    });
    expect(moved.history.at(-1)?.drafts[0]?.item).toEqual(dinner);
    // The form already shows it: nothing for it to take over.
    expect(moved.version).toBe(started.version);
    // No draft to fold into: the thread stays.
    expect(foldForm(EMPTY_THREAD, { item: later })).toBe(EMPTY_THREAD);
  });

  it('joins further edits of the same field to the step, and starts another for another field', () => {
    const id = ids();
    const typed = (title: string): QuickAddItem => ({
      kind: 'event',
      prefill: { ...dinner.prefill, title },
    });
    const started = startThread([dinner], 'x', { id });
    const one = foldForm(started, { item: typed('Dinner with T') }, { kind: 'edit' }, id);
    const two = foldForm(one, { item: typed('Dinner with Tom') }, { kind: 'edit' }, id);
    // A title typed letter by letter is one step, from where it began.
    expect(two.steps).toHaveLength(2);
    expect(two.history.at(-1)?.drafts[0]?.item).toEqual(dinner);
    expect(two.drafts[0]?.item.prefill.title).toBe('Dinner with Tom');

    const timed = foldForm(
      two,
      { item: { kind: 'event', prefill: { ...later.prefill, title: 'Dinner with Tom' } } },
      { kind: 'edit' },
      id,
    );
    expect(timed.steps.map((step) => (step.kind === 'edit' ? step.fields : step.kind))).toEqual([
      'phrase',
      ['title'],
      ['time'],
    ]);
  });

  it('drops a step whose edits end where they began', () => {
    const id = ids();
    const started = startThread([dinner], 'x', { id });
    const away = foldForm(started, { item: later }, { kind: 'edit' }, id);
    const back = foldForm(away, { item: dinner }, { kind: 'edit' }, id);
    expect(back.steps).toEqual(started.steps);
    expect(back.history).toEqual(started.history);
    expect(back.drafts[0]?.item).toEqual(dinner);
  });

  it('makes a step of a place picked under the text the field already reads, and of its pin let go', () => {
    const id = ids();
    const there: QuickAddItem = {
      kind: 'event',
      prefill: { ...dinner.prefill, location: 'Figlmüller' },
    };
    const pinned = startThread([there], 'dinner at Figlmüller', {
      extras: pinnedAt(48.209),
      id,
    });
    // The other Figlmüller: the same words in the field, another point on the map.
    const other = foldForm(
      pinned,
      { extras: pinnedAt(48.212), item: there },
      { kind: 'pick', pick: 'place' },
      id,
    );
    expect(other.steps).toHaveLength(pinned.steps.length + 1);
    expect(other.steps.at(-1)).toMatchObject({ kind: 'pick', pick: 'place' });
    // Going back over it gives the first one back.
    expect(stepTo(other, 1).drafts[0]?.extras?.geo?.lat).toBe(48.209);
    // "As said": the text stays, the pin goes — a step as well.
    const said = foldForm(
      other,
      { extras: { ...pinnedAt(undefined), locationAsSaid: 'Figlmüller' }, item: there },
      { kind: 'pick', pick: 'place' },
      id,
    );
    expect(said.steps).toHaveLength(other.steps.length + 1);
    // The same pin read back is none.
    const again = foldForm(
      pinned,
      { extras: pinnedAt(48.209), item: there },
      { kind: 'pick', pick: 'place' },
      id,
    );
    expect(again.steps).toEqual(pinned.steps);
  });

  it('keeps a pick as its own step, and settles the choice it answered with it', () => {
    const id = ids();
    const asked = startThread([dinner], 'dinner, invite Mia', {
      guests: {
        add: [],
        choices: [{ contacts: [], name: 'Mia' }],
        invited: ['Mia'],
        remove: [],
      },
      id,
    });
    const mia = { displayName: 'Mia Ko', email: 'mia@example.com' };
    const extras = { attendees: [mia], description: '', reminders: undefined };
    const picked = foldForm(
      asked,
      { extras, item: dinner },
      { kind: 'pick', name: 'Mia', pick: 'guest' },
      id,
    );
    expect(picked.steps.at(-1)).toEqual({ drafts: ['d1'], id: 'd3', kind: 'pick', pick: 'guest' });
    expect(picked.drafts[0]).not.toHaveProperty('inviteeChoices');
    // Before the pick the name was still open: going back asks again.
    expect(picked.history.at(-1)?.drafts[0]?.inviteeChoices).toEqual([
      { contacts: [], name: 'Mia' },
    ]);
    // An edit right after it is not the pick's: guests again, but another step.
    const more = foldForm(
      picked,
      { extras: { ...extras, attendees: [] }, item: dinner },
      { kind: 'edit' },
      id,
    );
    expect(more.steps).toHaveLength(3);
    // A pick that put nothing new in the form still answers its question.
    const again = foldForm(
      asked,
      { item: dinner },
      { kind: 'pick', name: 'Mia', pick: 'guest' },
      id,
    );
    expect(again.steps).toEqual(asked.steps);
    expect(again.drafts[0]).not.toHaveProperty('inviteeChoices');
  });

  it('takes a turn back with what was done by hand since it landed', () => {
    const id = ids();
    const started = startThread([dinner], 'x', { id });
    const refined = refineThread(started, 'at 8', [{ id: 'd1', item: later }], id);
    const retitled = foldForm(
      refined,
      { item: { kind: 'event', prefill: { ...later.prefill, title: 'Late dinner' } } },
      { kind: 'edit' },
      id,
    );
    expect(retitled.steps.map((step) => step.kind)).toEqual(['phrase', 'phrase', 'edit']);
    const undone = undoTurn(retitled);
    expect(undone.drafts[0]?.item).toEqual(dinner);
    expect(undone.steps).toEqual(started.steps);
    expect(undone.history).toEqual(started.history);
  });

  it('lets the steps made by hand on a written draft go with it', () => {
    const id = ids();
    const started = startThread([dinner, planning], 'x', { id });
    const edited = foldForm(started, { item: later }, { kind: 'edit' }, id);
    expect(edited.steps).toHaveLength(2);
    const saved = removeDraft(edited, 0);
    expect(saved.steps).toEqual(started.steps);
    expect(saved.history).toEqual([{ drafts: [], focused: 0 }]);
    // The other draft's step stays when it is the other one that is written.
    expect(removeDraft(edited, 1).steps).toHaveLength(2);
  });

  it('shows an older step without letting the later ones go, and goes forward to them again', () => {
    const id = ids();
    const started = startThread([dinner], 'x', { id });
    const refined = refineThread(started, 'at 8', [{ id: 'd1', item: later }], id);
    const retitled = foldForm(
      refined,
      { item: { kind: 'event', prefill: { ...later.prefill, title: 'Late dinner' } } },
      { kind: 'edit' },
      id,
    );
    expect(
      threadLine(retitled).map((line) => [line.position, line.step.kind, line.dimmed]),
    ).toEqual([
      [1, 'phrase', false],
      [2, 'phrase', false],
      [3, 'edit', false],
    ]);

    const first = stepTo(retitled, 1);
    expect(first.drafts[0]?.item).toEqual(dinner);
    expect(first.steps).toHaveLength(1);
    expect(first.ahead.map((gone) => gone.step.kind)).toEqual(['phrase', 'edit']);
    // The form must take the drafts over.
    expect(first.version).toBe(retitled.version + 1);
    // Every step is still listed, the ones stepped back over dimmed, each between its own drafts.
    const line = threadLine(first);
    expect(line.map((each) => each.dimmed)).toEqual([false, true, true]);
    expect(line[1]?.before.drafts[0]?.item).toEqual(dinner);
    expect(line[1]?.after.drafts[0]?.item).toEqual(later);
    expect(line[2]?.after.drafts[0]?.item.prefill.title).toBe('Late dinner');

    // Forward again, one step and then to the newest: nothing was lost.
    const second = stepTo(first, 2);
    expect(second.drafts[0]?.item).toEqual(later);
    expect(second.ahead).toHaveLength(1);
    const newest = stepTo(second, 3);
    expect(newest.drafts).toEqual(retitled.drafts);
    expect(newest.steps).toEqual(retitled.steps);
    expect(newest.history).toEqual(retitled.history);
    expect(newest.ahead).toEqual([]);
  });

  it('shows the start before the first step, and nothing beyond the steps there are', () => {
    const id = ids();
    const started = startThread([dinner], 'x', { id });
    const refined = refineThread(started, 'at 8', [{ id: 'd1', item: later }], id);
    const start = stepTo(refined, 0);
    expect(start.drafts).toEqual([]);
    expect(start.steps).toEqual([]);
    expect(start.ahead).toHaveLength(2);
    expect(stepTo(start, 2).drafts).toEqual(refined.drafts);
    // The step on show, or none there is: the thread stays as it is.
    expect(stepTo(refined, 2)).toBe(refined);
    expect(stepTo(refined, 3)).toBe(refined);
    expect(stepTo(refined, -1)).toBe(refined);
  });

  it('keeps the step on show and lets the later ones go', () => {
    const id = ids();
    const started = startThread([dinner], 'x', { id });
    const refined = refineThread(started, 'at 8', [{ id: 'd1', item: later }], id);
    const kept = keepShown(stepTo(refined, 1));
    expect(kept.drafts[0]?.item).toEqual(dinner);
    expect(kept.steps).toEqual(started.steps);
    expect(kept.ahead).toEqual([]);
    expect(threadLine(kept)).toHaveLength(1);
    // Kept, the form already shows it: nothing to take over.
    expect(kept.version).toBe(stepTo(refined, 1).version);
    // Nothing on show to keep: the same thread.
    expect(keepShown(refined)).toBe(refined);
  });

  it('reads nothing by hand into an older step on show, and a turn from one leaves the later ones behind', () => {
    const id = ids();
    const started = startThread([dinner], 'x', { id });
    const refined = refineThread(started, 'at 8', [{ id: 'd1', item: later }], id);
    const first = stepTo(refined, 1);
    expect(foldForm(first, { item: planning })).toBe(first);
    const again = refineThread(first, 'at 9', [{ id: 'd1', item: planning }], id);
    expect(again.ahead).toEqual([]);
    expect(again.steps).toHaveLength(2);
  });

  it('keeps a written draft out of the steps stepped back over too', () => {
    const id = ids();
    const started = startThread([dinner, planning], 'x', { id });
    const refined = refineThread(started, 'at 8', [{ id: 'd1', item: later }], id);
    const edited = foldForm(refined, { item: dinner }, { kind: 'edit' }, id);
    const back = stepTo(edited, 1);
    const saved = removeDrafts(back, ['d1']);
    // The edit by hand on the written draft is gone; the phrase stays, without that draft.
    expect(saved.ahead.map((gone) => gone.step.kind)).toEqual(['phrase']);
    expect(saved.ahead[0]?.after.drafts.map((draft) => draft.id)).toEqual(['d2']);
  });

  it('opens a saved item as the first state of its thread: no step, and never nothing to go back to', () => {
    const id = ids();
    const extras = {
      attendees: [],
      calendarKey: 'acc:cal',
      description: 'Bring wine',
      reminders: undefined,
    };
    const opened = openThread({ extras, item: dinner }, id);
    expect(opened.drafts).toEqual([{ extras, id: 'd1', item: dinner }]);
    expect(opened.steps).toEqual([]);
    expect(opened.history).toEqual([]);
    // Nothing for the form to take over: it is what the form holds.
    expect(opened.version).toBe(0);

    // A phrase changes it; an edit by hand is a step from the start.
    const refined = refineThread(opened, 'at 8', [{ id: 'd1', item: later }], id);
    expect(refined.drafts[0]?.item).toEqual(later);
    expect(refined.drafts[0]?.extras).toEqual(extras);
    const edited = foldForm(opened, { extras, item: later }, { kind: 'edit' }, id);
    expect(edited.steps.map((step) => step.kind)).toEqual(['edit']);

    // Before the first step is the item as saved.
    const start = stepTo(refined, 0);
    expect(start.drafts).toEqual(opened.drafts);
    expect(undoTurn(refined).drafts).toEqual(opened.drafts);
  });

  it('starts a phrase draft with what the form already held', () => {
    const extras = {
      attendees: [{ email: 'anna@example.com' }],
      description: '',
      reminders: undefined,
    };
    expect(startThread([dinner], 'x', { extras, id: ids() }).drafts[0]?.extras).toEqual(extras);
    expect(startThread([dinner], 'x', { id: ids() }).drafts[0]).not.toHaveProperty('extras');
  });

  it('merges a turn onto the form as it is now', () => {
    // Review: an edit made while the model answered was overwritten by the turn.
    const before = dinner;
    const fresh = {
      kind: 'event' as const,
      prefill: { ...dinner.prefill, title: 'Dinner with Teo & Anna' },
    };
    const after = later;
    expect(mergeRefinement(fresh, before, after)).toEqual({
      kind: 'event',
      prefill: {
        ...dinner.prefill,
        endTime: '21:00',
        startTime: '20:00',
        title: 'Dinner with Teo & Anna',
      },
    });
    // A field the turn cleared is cleared.
    const placed = { kind: 'event' as const, prefill: { ...dinner.prefill, location: "Luigi's" } };
    expect(mergeRefinement(placed, placed, dinner).prefill).not.toHaveProperty('location');
    // A kind change takes the turn whole.
    const todo = { kind: 'task' as const, prefill: { date: '2026-08-28', title: 'Dinner' } };
    expect(mergeRefinement(fresh, before, todo)).toBe(todo);
  });

  it('keeps a kind switched by hand while the turn was read, and takes its change', () => {
    // "Move it" was read while the event was made a to-do: the answer made it an event again.
    const todo = {
      kind: 'task' as const,
      prefill: { date: dinner.prefill.date, title: 'Dinner at home' },
    };
    const moved = { kind: 'event' as const, prefill: { ...dinner.prefill, date: '2026-08-31' } };
    expect(mergeRefinement(todo, dinner, moved)).toEqual({
      kind: 'task',
      prefill: expect.objectContaining({ date: '2026-08-31', title: 'Dinner at home' }),
    });
    // The other way round.
    const sent = waterItem({});
    const event = {
      kind: 'event' as const,
      prefill: { ...dinner.prefill, date: sent.prefill.date, title: 'Water, then lunch' },
    };
    expect(mergeRefinement(event, sent, waterItem({ date: '2026-08-31' }))).toEqual({
      kind: 'event',
      prefill: { ...event.prefill, date: '2026-08-31' },
    });
  });

  it('keeps a repeat changed by hand while a turn about something else was answered', () => {
    // Review: the form's rule carries an interval of one, the answer's none, so
    // every turn read as a repeat change and put the old rule back.
    const sent = waterItem({ recurrence: { freq: 'weekly', interval: 1 } });
    const fresh = waterItem({ recurrence: { freq: 'daily', interval: 1 } });
    const renamed = waterItem({ recurrence: { freq: 'weekly' }, title: 'Water the ferns' });
    expect(mergeRefinement(fresh, sent, renamed).prefill).toEqual({
      date: '2026-08-28',
      recurrence: { freq: 'daily', interval: 1 },
      title: 'Water the ferns',
    });
    // A turn that changed the rule still takes it.
    const monthly = waterItem({ recurrence: { freq: 'monthly' } });
    expect(mergeRefinement(fresh, sent, monthly).prefill.recurrence).toEqual({ freq: 'monthly' });
  });

  it('keeps what the form holds beyond the fields with the draft', () => {
    const extras = {
      attendees: [{ email: 'anna@example.com' }],
      description: 'bring slides',
      reminders: undefined,
    };
    const edited = updateDraft(state, 0, later, extras);
    expect(edited.drafts[0]?.extras).toEqual(extras);
    // A later edit without extras keeps them.
    expect(updateDraft(edited, 0, dinner).drafts[0]?.extras).toEqual(extras);
  });
});

describe('slots on a draft', () => {
  const slots = [
    { date: '2026-08-28', endTime: '10:30', startTime: '10:00' },
    { date: '2026-08-28', endTime: '11:30', startTime: '11:00' },
    { date: '2026-08-29', endTime: '09:30', startTime: '09:00' },
  ];

  it('a finder phrase starts the thread with the draft in the best slot and the rest beside it', () => {
    const state = startThread([slotItem(slots[0]!, 'Focus')], 'find 30 min tomorrow morning', {
      id: ids(),
      slots,
    });
    expect(state.drafts[0]?.slots).toEqual(slots);
    expect(state.drafts[0]?.item).toEqual({
      kind: 'event',
      prefill: {
        date: '2026-08-28',
        endTime: '10:30',
        isAllDay: false,
        startTime: '10:00',
        title: 'Focus',
      },
    });
    expect(phraseSteps(state)[0]?.summary).toBe('Focus · Fri, Aug 28 · 10:00–10:30 · 3 free slots');
  });

  it('a finder turn moves the focused draft into the best slot, title kept, slots along; the next turn drops them, Undo brings them back', () => {
    const id = ids();
    const started = startThread([dinner], 'x', { id });
    const placed = refineThread(
      started,
      'find a slot tomorrow morning',
      [{ id: 'd1', item: itemAtSlot(dinner, slots[0]!, 'Focus'), slots }],
      id,
    );
    expect(placed.drafts[0]?.item.prefill).toMatchObject({
      date: '2026-08-28',
      endTime: '10:30',
      startTime: '10:00',
      title: 'Dinner with Teo',
    });
    expect(placed.drafts[0]?.slots).toEqual(slots);
    expect(phraseSteps(placed).at(-1)?.summary).toBe('→ 10:00–10:30 · 3 free slots');

    const moved = refineThread(placed, 'at 8', [{ id: 'd1', item: later }], id);
    expect(moved.drafts[0]).not.toHaveProperty('slots');
    expect(undoTurn(moved).drafts[0]?.slots).toEqual(slots);
  });

  it('lets go of every slot once they no longer hold, on the steps to go back and forward to as well', () => {
    const id = ids();
    const started = startThread([dinner], 'x', { id });
    const placed = refineThread(
      started,
      'find a slot tomorrow morning',
      [{ id: 'd1', item: itemAtSlot(dinner, slots[0]!, 'Focus'), slots }],
      id,
    );
    const moved = refineThread(placed, 'at 8', [{ id: 'd1', item: later }], id);
    // The finder's step is behind the newest one, and ahead of the first once stepped back.
    const dropped = dropSlots(moved);
    expect(undoTurn(dropped).drafts[0]).not.toHaveProperty('slots');
    const back = dropSlots(stepTo(moved, 1));
    expect(stepTo(back, 2).drafts[0]).not.toHaveProperty('slots');
    // The drafts themselves, where they are, and nothing else about them.
    const bare = dropSlots(placed);
    expect(bare.drafts[0]).not.toHaveProperty('slots');
    expect(bare.drafts[0]?.item).toEqual(placed.drafts[0]?.item);
    expect(bare.steps).toBe(placed.steps);
    // Nothing offered anywhere: the same thread.
    expect(dropSlots(started)).toBe(started);
  });

  it('a form edit keeps the slots', () => {
    const state = startThread([dinner], 'x', { id: ids(), slots });
    expect(updateDraft(state, 0, later).drafts[0]?.slots).toEqual(slots);
  });

  it('a single slot is no row: the summary stays plain', () => {
    const state = startThread([dinner], 'x', { id: ids(), slots: slots.slice(0, 1) });
    expect(phraseSteps(state)[0]?.summary).toBe('Dinner with Teo · Fri, Aug 28 · 19:00–20:00');
  });
});

describe('itemAtSlot, slotItem and isAtSlot', () => {
  const slot = { date: '2026-09-01', endTime: '10:30', startTime: '10:00' };

  it('moves an event into the slot, timed, the assumed-time mark gone, a blank title taken from the phrase', () => {
    expect(
      itemAtSlot(
        {
          kind: 'event',
          prefill: {
            assumedTime: true,
            date: '2026-08-28',
            endTime: '20:00',
            isAllDay: false,
            startTime: '19:00',
            title: '',
          },
        },
        slot,
        'Focus',
      ),
    ).toEqual({
      kind: 'event',
      prefill: {
        date: '2026-09-01',
        endTime: '10:30',
        isAllDay: false,
        startTime: '10:00',
        title: 'Focus',
      },
    });
    expect(itemAtSlot(dinner, slot, 'Focus').prefill.title).toBe('Dinner with Teo');
  });

  it('ends a draft that spanned days on the slot’s day', () => {
    const spanning: QuickAddItem = {
      kind: 'event',
      prefill: { ...dinner.prefill, endDate: '2026-08-29' },
    };
    const moved = itemAtSlot(spanning, slot);
    if (moved.kind !== 'event') {
      throw new Error('expected an event');
    }
    expect(moved.prefill.endDate).toBeUndefined();
    expect(isAtSlot(moved, slot)).toBe(true);
    const overnight: QuickAddItem = {
      kind: 'event',
      prefill: { ...moved.prefill, endDate: '2026-09-02' },
    };
    expect(isAtSlot(overnight, slot)).toBe(false);
  });

  it('makes a to-do due at the slot’s start', () => {
    expect(
      itemAtSlot({ kind: 'task', prefill: { date: '2026-08-28', title: 'Call the bank' } }, slot),
    ).toEqual({
      kind: 'task',
      prefill: { date: '2026-09-01', time: '10:00', title: 'Call the bank' },
    });
  });

  it('a new draft in a slot is a timed event, untitled without a phrase title', () => {
    expect(slotItem(slot)).toEqual({
      kind: 'event',
      prefill: {
        date: '2026-09-01',
        endTime: '10:30',
        isAllDay: false,
        startTime: '10:00',
        title: '',
      },
    });
  });

  it('tells the slot the item sits in', () => {
    expect(isAtSlot(slotItem(slot), slot)).toBe(true);
    expect(isAtSlot(dinner, slot)).toBe(false);
    expect(
      isAtSlot(
        {
          kind: 'event',
          prefill: {
            date: '2026-09-01',
            endTime: '10:30',
            isAllDay: true,
            startTime: '10:00',
            title: '',
          },
        },
        slot,
      ),
    ).toBe(false);
  });
});

/** A Google list's: it keeps no time. */
const refuseTime: Refuse = (draft, after) => todoTimeRefusal(draft.item, after, false);

describe('landingOf', () => {
  // Review: an answer read for an event landed on the to-do it had become
  // with what a Google list does not keep, unrefused.
  const started = startThread([dinner], 'x', { id: ids() });
  const todo = {
    kind: 'task' as const,
    prefill: { date: dinner.prefill.date, title: 'Dinner' },
  };
  const change = {
    container: { key: 'acc:home', kind: 'calendar' as const, name: 'Home' },
    guests: { add: [{ email: 'anna@example.com' }], choices: [], invited: ['Anna'], remove: [] },
    id: 'd1',
    item: { kind: 'event' as const, prefill: { ...dinner.prefill, startTime: '15:00' } },
  };

  it('gives the turn as the to-do it lands on, for the refusal to be asked of', () => {
    const { base, changes } = landingOf(started, {
      changes: [change],
      fresh: { item: todo, shown: 'd1' },
      submitted: { item: dinner, shown: 'd1' },
      targetId: 'd1',
    });
    const before = base.drafts[0]!.item;
    const [landed] = changes;
    expect(before).toEqual(todo);
    expect(landed).toEqual({
      id: 'd1',
      item: { kind: 'task', prefill: { ...todo.prefill, time: '15:00' } },
    });
    expect(todoTimeRefusal(before, landed!.item, false)).toBeDefined();
  });

  it('refuses what the to-do cannot keep, on show or left for another draft', () => {
    // Review: paged on after the switch, the answer landed a time no Google list keeps.
    const two = startThread([dinner, later], 'x', { id: ids() });
    const landing = {
      changes: [change],
      submitted: { item: dinner, shown: 'd1' },
      targetId: 'd1',
    };
    const shown = { item: todo, shown: 'd1' };
    expect(landingRefusal(two, { ...landing, fresh: shown }, refuseTime)).toBeDefined();
    const left = focusDraft(updateDraft(two, 0, todo), 1);
    const fresh = { item: later, shown: 'd2' };
    expect(landingRefusal(left, { ...landing, fresh }, refuseTime)).toBeDefined();
    // Still the event it was asked of: taken.
    expect(
      landingRefusal(two, { ...landing, fresh: { item: dinner } }, refuseTime),
    ).toBeUndefined();
    // The finder's slot is asked of the same draft.
    expect(draftNow(two, shown, two.drafts[0]!).item).toBe(todo);
    expect(draftNow(left, fresh, two.drafts[0]!).item).toBe(todo);
  });

  it('keeps what was done by hand to every draft words are said to, not only the one on show', () => {
    // "both": the second draft was opened, renamed or made a to-do while the words were read.
    const sent = startThread([dinner, planning], 'x', { id: ids() });
    const changes = [
      {
        id: 'd1',
        item: { kind: 'event' as const, prefill: { ...dinner.prefill, date: '2026-08-31' } },
      },
      {
        id: 'd2',
        item: { kind: 'event' as const, prefill: { ...planning.prefill, date: '2026-08-31' } },
      },
    ];
    const landing = {
      changes,
      sent: sent.drafts,
      submitted: { item: dinner, shown: 'd1' },
      targetId: 'd1',
    };
    const paged = focusDraft(sent, 1);
    const renamed = {
      kind: 'event' as const,
      prefill: { ...planning.prefill, title: 'Planning (edited)' },
    };
    const after = landRefinement(paged, {
      ...landing,
      fresh: { item: renamed, shown: 'd2' },
      utterance: 'both on the 31st',
    });
    expect(after.drafts.map((draft) => draft.item.prefill)).toMatchObject([
      { date: '2026-08-31', title: dinner.prefill.title },
      { date: '2026-08-31', title: 'Planning (edited)' },
    ]);
    const switched = {
      kind: 'task' as const,
      prefill: { date: planning.prefill.date, title: 'Planning' },
    };
    const turned = { ...landing, fresh: { item: switched, shown: 'd2' } };
    expect(landRefinement(paged, { ...turned, utterance: 'both' }).drafts[1]?.item).toMatchObject({
      kind: 'task',
      prefill: { date: '2026-08-31', title: 'Planning' },
    });
    // Also once the draft that was on show is gone.
    expect(
      landRefinement(removeDraft(sent, 0), { ...turned, utterance: 'both' }).drafts[0]?.item,
    ).toMatchObject({ kind: 'task', prefill: { date: '2026-08-31' } });
  });

  it('keeps guests and the calendar said while the kind stays', () => {
    const { changes } = landingOf(started, {
      changes: [change],
      fresh: { item: dinner, shown: 'd1' },
      submitted: { item: dinner, shown: 'd1' },
      targetId: 'd1',
    });
    expect(changes).toEqual([change]);
  });
});

describe('landRefinement — the answer lands on the draft it was asked about', () => {
  const edited: QuickAddItem = {
    kind: 'event',
    prefill: { ...dinner.prefill, title: 'Dinner with Teo and Ana' },
  };
  const planningEdited: QuickAddItem = {
    kind: 'event',
    prefill: { ...planning.prefill, title: 'Planning (edited)' },
  };
  const change = { id: 'd1', item: later };

  it('while the draft is still focused, the change lands on the form as it is now', () => {
    const state = startThread([dinner, planning], 'x', { id: ids() });
    const landed = landRefinement(state, {
      changes: [change],
      fresh: { item: edited },
      submitted: { item: dinner },
      targetId: 'd1',
      utterance: 'at 8',
    });
    // The title typed meanwhile stays; the times are the turn's.
    expect(landed.drafts[0]?.item.prefill).toMatchObject({
      endTime: '21:00',
      startTime: '20:00',
      title: 'Dinner with Teo and Ana',
    });
    expect(landed.drafts[1]?.item).toEqual(planning);
  });

  it('after a switch, the form is another draft’s: the target lands on its stored copy, the form’s edits stay with the draft it shows', () => {
    const id = ids();
    // The user left d1 with an edit (switchFocus stores it) and opened d2.
    const state = focusDraft(
      updateDraft(startThread([dinner, planning], 'x', { id }), 0, edited),
      1,
    );
    const landed = landRefinement(state, {
      changes: [change],
      // The form now shows d2, edited.
      fresh: { item: planningEdited },
      submitted: { item: dinner },
      targetId: 'd1',
      utterance: 'at 8',
    });
    expect(landed.drafts[0]?.item.prefill).toMatchObject({
      endTime: '21:00',
      startTime: '20:00',
      title: 'Dinner with Teo and Ana',
    });
    // d2 keeps what the form typed into it meanwhile: the turn's re-apply must not wipe it.
    expect(landed.drafts[1]?.item).toEqual(planningEdited);
    expect(landed.history.at(-1)?.drafts[1]?.item).toEqual(planningEdited);
    expect(landed.focused).toBe(1);
  });

  it('keeps a copy’s private mark with the to-do it was switched to by hand meanwhile', () => {
    const extras = {
      attendees: [],
      description: '',
      reminders: undefined,
      visibility: 'private' as const,
    };
    const todo = {
      kind: 'task' as const,
      prefill: { date: dinner.prefill.date, title: 'Dinner' },
    };
    const landed = landRefinement(startThread([dinner], 'x', { extras, id: ids() }), {
      changes: [
        { id: 'd1', item: { kind: 'event', prefill: { ...dinner.prefill, date: '2026-08-31' } } },
      ],
      fresh: { extras: { ...extras, listKey: 'acc:errands', taskNotes: '' }, item: todo },
      submitted: { extras, item: dinner },
      targetId: 'd1',
      utterance: 'move it to the 31st',
    });
    expect(landed.drafts[0]).toMatchObject({
      extras: { visibility: 'private' },
      item: { kind: 'task', prefill: { date: '2026-08-31' } },
    });
  });

  it('without a form, the change is folded in as it is', () => {
    const state = startThread([dinner], 'x', { id: ids() });
    expect(
      landRefinement(state, { changes: [change], targetId: 'd1', utterance: 'at 8' }).drafts[0]
        ?.item,
    ).toEqual(later);
  });
});

describe('landPlacement — the finder turn lands on the draft it was asked for', () => {
  const slots = [
    { date: '2026-08-29', endTime: '10:30', startTime: '10:00' },
    { date: '2026-08-29', endTime: '11:30', startTime: '11:00' },
  ];

  it('moves the focused draft from the form as it is now, slots along', () => {
    const state = startThread([dinner], 'x', { id: ids() });
    const landed = landPlacement(state, {
      fresh: { item: { kind: 'event', prefill: { ...dinner.prefill, title: 'Dinner (edited)' } } },
      slots,
      targetId: 'd1',
      title: 'Focus',
      utterance: 'find a slot tomorrow morning',
    });
    expect(landed.drafts[0]?.item.prefill).toMatchObject({
      date: '2026-08-29',
      endTime: '10:30',
      startTime: '10:00',
      title: 'Dinner (edited)',
    });
    expect(landed.drafts[0]?.slots).toEqual(slots);
  });

  it('after a switch, moves the target from its stored copy and keeps the form’s edits on the draft it shows', () => {
    const id = ids();
    const state = focusDraft(startThread([dinner, planning], 'x', { id }), 1);
    const planningEdited: QuickAddItem = {
      kind: 'event',
      prefill: { ...planning.prefill, title: 'Planning (edited)' },
    };
    const landed = landPlacement(state, {
      fresh: { item: planningEdited },
      slots,
      targetId: 'd1',
      utterance: 'find a slot tomorrow morning',
    });
    expect(landed.drafts[0]?.item.prefill).toMatchObject({
      date: '2026-08-29',
      startTime: '10:00',
      title: 'Dinner with Teo',
    });
    expect(landed.drafts[1]?.item).toEqual(planningEdited);
    expect(landed.drafts[1]).not.toHaveProperty('slots');
  });

  it('dates a to-do the form had let go of', () => {
    const todo: QuickAddItem = {
      kind: 'task',
      prefill: { date: '2026-08-28', title: 'Call the bank' },
    };
    const extras = { attendees: [], description: '', reminders: undefined, undated: true };
    const state = startThread([todo], 'x', { extras, id: ids() });
    const landed = landPlacement(state, {
      fresh: { extras, item: todo },
      slots,
      targetId: 'd1',
      utterance: 'find a slot tomorrow morning',
    });
    expect(landed.drafts[0]?.item).toEqual({
      kind: 'task',
      prefill: { date: '2026-08-29', time: '10:00', title: 'Call the bank' },
    });
    expect(landed.drafts[0]?.extras?.undated).toBe(false);
    // Undo: undated again.
    expect(undoTurn(landed).drafts[0]?.extras?.undated).toBe(true);
  });

  it('gives a to-do the alert said with the finder phrase (refused where its list keeps none)', () => {
    const todo: QuickAddItem = {
      kind: 'task',
      prefill: { date: '2026-08-28', title: 'Call the bank' },
    };
    const state = startThread([todo], 'x', { id: ids() });
    const landed = landPlacement(state, {
      reminders: { add: [10], clear: false, remove: [] },
      slots,
      targetId: 'd1',
      utterance: 'find a slot tomorrow morning, remind me 10 minutes before',
    });
    expect(landed.drafts[0]?.extras?.reminder?.alarms).toEqual([-10]);
  });

  it('is a no-op for a draft that left the thread, or no slot', () => {
    const state = startThread([dinner], 'x', { id: ids() });
    expect(landPlacement(state, { slots, targetId: 'gone', utterance: 'x' })).toBe(state);
    expect(landPlacement(state, { slots: [], targetId: 'd1', utterance: 'x' })).toBe(state);
  });
});

describe('firstDraftExtras', () => {
  it('keeps what the form held but an undated to-do’s state: the phrase dates the draft', () => {
    const extras = {
      attendees: [],
      description: 'notes',
      reminders: undefined,
      taskNotes: 'bring the card',
      undated: true,
    };
    expect(firstDraftExtras(extras, 'task')).toEqual({
      attendees: [],
      description: 'notes',
      reminders: undefined,
      taskNotes: 'bring the card',
    });
    expect(firstDraftExtras(undefined, 'task')).toBeUndefined();
  });

  it('hands the notes and link typed before the phrase to the kind it was read as', () => {
    // A note typed in a new event's form was gone once the first phrase made a to-do of it.
    const asEvent = { attendees: [], description: 'door code 4711', reminders: undefined };
    expect(firstDraftExtras(asEvent, 'task')?.taskNotes).toBe('door code 4711');
    const reminder = {
      alarms: [],
      repeat: seedRepeatFields(undefined),
      url: ' https://example.com/42 ',
    };
    const asTodo = {
      attendees: [],
      // What the hidden event form still holds is not what was on show.
      description: 'stale',
      reminder,
      reminders: undefined,
      taskNotes: 'bring cake',
      url: 'https://example.com/stale',
    };
    expect(firstDraftExtras(asTodo, 'event')).toMatchObject({
      description: 'bring cake',
      url: 'https://example.com/42',
    });
    // Review: a notification the event form held before the switch replaced the alert on show.
    const alerts = (alarms: ReadonlyArray<number>) =>
      firstDraftExtras(
        {
          ...asTodo,
          reminder: { ...reminder, alarms },
          reminders: EventReminders.make({
            overrides: [ReminderOverride.make({ method: 'popup', minutes: 10 })],
            useDefault: false,
          }),
        },
        'event',
      )?.reminders;
    expect(alerts([-30])).toEqual(
      EventReminders.make({
        overrides: [ReminderOverride.make({ method: 'popup', minutes: 30 })],
        useDefault: false,
      }),
    );
    expect(alerts([])).toBeUndefined();
    // Notes cleared in the to-do form stay cleared.
    expect(firstDraftExtras({ ...asTodo, taskNotes: '' }, 'event')?.description).toBe('');
    // A link the event form already carries stays with it.
    expect(firstDraftExtras({ ...asEvent, url: 'https://example.com/42' }, 'event')?.url).toBe(
      'https://example.com/42',
    );
  });
});

describe('formLoss', () => {
  // The form as a new reminder with an alert set by hand, before any phrase.
  const held = {
    attendees: [],
    description: '',
    listKey: 'apple-reminders:ek-groceries',
    reminder: { alarms: [-10], repeat: seedRepeatFields(undefined), url: '' },
    reminders: undefined,
  };
  const prefill = { date: '2026-08-28', time: '08:00', title: 'Buy stamps' };
  const errands = { key: 'acc:list-errands', kind: 'list' as const, name: 'Errands' };
  const asked: Array<Parameters<Refuse>> = [];
  const refuse: Refuse = (...args) => {
    asked.push(args);
    return 'Moving it to Errands drops 1 alert. Choose “Task” to move it.';
  };

  it('asks what the form held of a first phrase that names a list, and says why it is not taken', () => {
    asked.length = 0;
    expect(formLoss(prefill, held, { container: errands }, refuse)).toBe(
      'Moving it to Errands drops 1 alert. Choose “Task” to move it.',
    );
    // The form as the draft before, without the phrase's own time: only what the form held is asked.
    const item = { kind: 'task', prefill: { date: '2026-08-28', title: 'Buy stamps' } };
    expect(asked).toEqual([[{ extras: held, id: 'form', item }, item, false, undefined, errands]]);
  });

  it('hands on the alerts the phrase takes off, never the ones it adds', () => {
    asked.length = 0;
    formLoss(
      prefill,
      held,
      { container: errands, reminders: { add: [30], clear: true, remove: [] } },
      refuse,
    );
    expect(asked[0]?.[3]).toEqual({ add: [], clear: true, remove: [] });
  });

  it('asks nothing without a list, of an event form, or of a calendar', () => {
    asked.length = 0;
    expect(formLoss(prefill, held, {}, refuse)).toBeUndefined();
    const { reminder: _reminder, ...eventForm } = held;
    expect(formLoss(prefill, eventForm, { container: errands }, refuse)).toBeUndefined();
    expect(formLoss(prefill, undefined, { container: errands }, refuse)).toBeUndefined();
    expect(
      formLoss(prefill, held, { container: { ...errands, kind: 'calendar' } }, refuse),
    ).toBeUndefined();
    expect(asked).toEqual([]);
    expect(formLoss(prefill, held, { container: errands }, undefined)).toBeUndefined();
  });

  it('asks about the phrase’s own repeat as a turn’s, its time as it is, with or without a list', () => {
    const weekly = { freq: 'weekly' as const };
    const repeating = { ...prefill, recurrence: weekly };
    const untouched = { kind: 'task', prefill };
    const after = { kind: 'task', prefill: repeating };
    asked.length = 0;
    const keepsNone: Refuse = (...args) => {
      asked.push(args);
      return args[1].kind === 'task' && args[1].prefill.recurrence
        ? 'This list keeps no repeat — a repeat can’t be saved here.'
        : undefined;
    };
    expect(formLoss(repeating, undefined, { ownRule: true }, keepsNone)).toBe(
      'This list keeps no repeat — a repeat can’t be saved here.',
    );
    expect(asked).toEqual([
      [{ extras: undefined, id: 'form', item: untouched }, after, false, undefined, undefined],
    ]);
    // Named with a list, what the form held is asked first, without the phrase's repeat.
    asked.length = 0;
    formLoss(repeating, held, { container: errands, ownRule: true }, keepsNone);
    const bare = { kind: 'task', prefill: { date: '2026-08-28', title: 'Buy stamps' } };
    expect(asked).toEqual([
      [{ extras: held, id: 'form', item: bare }, bare, false, undefined, errands],
      [{ extras: held, id: 'form', item: untouched }, after, false, undefined, errands],
    ]);
    // A repeat the form held is what the form held: asked with it, never as the phrase's.
    asked.length = 0;
    expect(formLoss(repeating, held, { container: errands }, keepsNone)).toBe(
      'This list keeps no repeat — a repeat can’t be saved here.',
    );
    const heldRule = { kind: 'task', prefill: { ...bare.prefill, recurrence: weekly } };
    expect(asked).toEqual([
      [{ extras: held, id: 'form', item: heldRule }, heldRule, false, undefined, errands],
    ]);
  });
});

/** The new-event form before a first phrase, with a repeat picked by hand or none. */
const formWith = (recurrence?: { readonly freq: 'daily' | 'weekly' }): FormSnapshot => ({
  item: {
    kind: 'event',
    prefill: {
      date: '2026-08-28',
      endTime: '10:00',
      isAllDay: false,
      ...(recurrence ? { recurrence } : {}),
      startTime: '09:00',
      title: '',
    },
  },
});

/** A to-do as the merge tests hold it. */
const waterItem = (prefill: Record<string, unknown>): QuickAddItem => ({
  kind: 'task',
  prefill: { date: '2026-08-28', title: 'Water the plants', ...prefill },
});

/** A turn's answer, an all-day prefill as the reader gives it. */
const turnAnswer = (prefill: Record<string, unknown>) => ({
  date: '2026-08-31',
  endTime: '',
  isAllDay: true,
  startTime: '',
  title: 'Water the ferns',
  ...prefill,
});

describe('refinedItem', () => {
  // 2026-08-31 is a Monday: a weekly rule on Monday repeats as "weekly" from it.
  const onMonday = { byDay: [{ weekday: 'MO' as const }], freq: 'weekly' as const };
  const reminder: QuickAddItem = {
    kind: 'task',
    prefill: { date: '2026-08-31', recurrence: onMonday, title: 'Water the plants' },
  };

  it('keeps the draft’s own rule where the answer’s repeats alike on its day: a rename rewrites no rule', () => {
    // Review: the answer lists no weekday that is the day's own, a stored
    // reminder's rule may; the rename read as a repeat change and Save
    // rewrote the rule.
    const renamed = refinedItem(reminder, turnAnswer({ recurrence: { freq: 'weekly' } }));
    expect(renamed).toEqual({
      kind: 'task',
      prefill: { date: '2026-08-31', recurrence: onMonday, title: 'Water the ferns' },
    });
    expect(changedDraftFields(reminder, renamed)).toEqual(['title']);
  });

  it('takes the answer’s rule where it repeats otherwise, or where it has none', () => {
    expect(
      refinedItem(reminder, turnAnswer({ recurrence: { freq: 'daily' } })).prefill.recurrence,
    ).toEqual({ freq: 'daily' });
    // Moved to Tuesday, "weekly" is Tuesdays now: not the Mondays it was.
    expect(
      refinedItem(reminder, turnAnswer({ date: '2026-09-01', recurrence: { freq: 'weekly' } }))
        .prefill.recurrence,
    ).toEqual({ freq: 'weekly' });
    expect(refinedItem(reminder, turnAnswer({})).prefill).not.toHaveProperty('recurrence');
  });

  it('keeps an event’s own rule the same way', () => {
    const standup: QuickAddItem = {
      kind: 'event',
      prefill: { ...turnAnswer({ recurrence: onMonday }), title: 'Standup' },
    };
    expect(
      refinedItem(standup, turnAnswer({ recurrence: { freq: 'weekly' } })).prefill.recurrence,
    ).toBe(onMonday);
  });
});

describe('withFormRule', () => {
  const plants = { date: '2026-08-31', title: 'Water the plants' };

  it('gives a first phrase’s to-do the repeat the form held, where the words gave none', () => {
    expect(withFormRule(plants, formWith({ freq: 'weekly' }))).toEqual({
      ...plants,
      recurrence: { freq: 'weekly' },
    });
    expect(withFormRule(plants, formWith())).toBe(plants);
    expect(withFormRule(plants, undefined)).toBe(plants);
  });

  it('moves a monthly weekday that only followed the form’s day to the phrase’s day', () => {
    const { item } = formWith();
    const lastFriday = {
      byDay: [{ ordinal: -1, weekday: 'FR' as const }],
      freq: 'monthly' as const,
    };
    const form: FormSnapshot = {
      item: {
        kind: 'task',
        prefill: { ...plants, date: item.prefill.date, recurrence: lastFriday },
      },
    };
    expect(withFormRule(plants, form)).toEqual({
      ...plants,
      recurrence: { byDay: [{ ordinal: -1, weekday: 'MO' }], freq: 'monthly' },
    });
  });

  it('keeps the words’ own repeat over the form’s', () => {
    const daily = { ...plants, recurrence: { freq: 'daily' as const } };
    expect(withFormRule(daily, formWith({ freq: 'weekly' }))).toBe(daily);
  });
});

describe('withFormFields', () => {
  const held: FormSnapshot = {
    item: {
      kind: 'event',
      prefill: {
        date: '2026-08-28',
        endTime: '10:00',
        isAllDay: false,
        location: 'Room 4',
        recurrence: { freq: 'weekly' },
        startTime: '09:00',
        title: 'Dentist',
      },
    },
  };
  const slot = { date: '2026-08-31', endTime: '14:30', startTime: '14:00' };

  it('keeps the title, place and repeat typed before a phrase that only finds a time', () => {
    expect(withFormFields(slotItem(slot).prefill, held)).toEqual({
      ...slotItem(slot).prefill,
      location: 'Room 4',
      recurrence: { freq: 'weekly' },
      title: 'Dentist',
    });
    // A title typed in a new to-do's form too: the phrase makes an event of it.
    const todo: FormSnapshot = {
      item: { kind: 'task', prefill: { date: '2026-08-28', title: 'Dentist' } },
    };
    expect(withFormFields(slotItem(slot).prefill, todo)).toEqual(slotItem(slot, 'Dentist').prefill);
  });

  it('lets what the words give stand, and adds nothing from an empty form', () => {
    const said = {
      ...slotItem(slot, 'Checkup').prefill,
      location: 'Graz',
      recurrence: { freq: 'daily' as const },
    };
    expect(withFormFields(said, held)).toEqual(said);
    expect(withFormFields(slotItem(slot).prefill, formWith())).toEqual(slotItem(slot).prefill);
    expect(withFormFields(said, undefined)).toBe(said);
  });
});

describe('guests from the words', () => {
  const tom = { displayName: 'Tom Baker', email: 'tom@example.com' };
  const anna = { displayName: 'Anna Lee', email: 'anna@example.com' };
  const mia = Contact.make({
    displayName: 'Mia Ko',
    email: 'mia@example.com',
    id: 'g:mia',
    source: 'google',
  });
  const miaToo = Contact.make({
    displayName: 'Mia Lu',
    email: 'lu@example.com',
    id: 'g:lu',
    source: 'device',
  });
  const typed = { attendees: [anna], description: 'Bring wine', reminders: undefined };

  it('starts a draft with the guests the phrase invited, beside the ones typed before', () => {
    const state = startThread([dinner], 'dinner Friday at 7, invite Tom and Mia', {
      extras: typed,
      guests: {
        add: [tom],
        choices: [{ contacts: [mia, miaToo], name: 'Mia' }],
        invited: ['Tom', 'Mia'],
        remove: [],
      },
      id: ids(),
    });
    expect(state.drafts[0]).toMatchObject({
      extras: { attendees: [anna, tom], description: 'Bring wine' },
      inviteeChoices: [{ contacts: [mia, miaToo], name: 'Mia' }],
    });
    expect(phraseSteps(state)[0]?.summary).toBe(
      'Dinner with Teo · Fri, Aug 28 · 19:00–20:00 · invites Tom Baker · which Mia?',
    );
    // A draft the form never held gets blank extras around its guests.
    const fresh = startThread([dinner], 'invite Bo', {
      guests: {
        add: [{ email: 'bo@example.com' }],
        choices: [],
        invited: ['bo@example.com'],
        remove: [],
      },
      id: ids(),
    });
    expect(fresh.drafts[0]?.extras).toEqual({
      attendees: [{ email: 'bo@example.com' }],
      description: '',
      reminders: undefined,
    });
  });

  it('gives a to-do no guests', () => {
    const todo: QuickAddItem = { kind: 'task', prefill: { date: '2026-08-28', title: 'Call Tom' } };
    const state = startThread([todo], 'call Tom', {
      guests: { add: [tom], choices: [], invited: ['Tom'], remove: [] },
      id: ids(),
    });
    expect(state.drafts[0]).not.toHaveProperty('extras');
    expect(phraseSteps(state)[0]?.summary).toBe('Call Tom · Fri, Aug 28');
  });

  it('lands a turn’s guests on the form as it is now, says so, and Undo takes them back', () => {
    const started = startThread([dinner], 'dinner', { extras: typed, id: ids() });
    // A guest typed while the model answered stays.
    const form = { extras: { ...typed, attendees: [anna, tom] }, item: dinner };
    const landed = landRefinement(started, {
      changes: [
        {
          guests: {
            add: [{ displayName: 'Mia Ko', email: 'mia@example.com' }],
            choices: [{ contacts: [], name: 'Sarah' }],
            invited: ['Mia', 'Sarah'],
            remove: ['Anna'],
          },
          id: 'd1',
          item: dinner,
        },
      ],
      fresh: form,
      submitted: { extras: typed, item: dinner },
      targetId: 'd1',
      utterance: 'invite Mia and Sarah, remove Anna',
    });
    expect(landed.drafts[0]?.extras?.attendees).toEqual([
      tom,
      { displayName: 'Mia Ko', email: 'mia@example.com' },
    ]);
    expect(landed.drafts[0]?.inviteeChoices).toEqual([{ contacts: [], name: 'Sarah' }]);
    // Only guests changed: no "no change".
    expect(phraseSteps(landed).at(-1)?.summary).toBe(
      '→ invites Mia Ko · → uninvites Anna Lee · → no contact “Sarah”',
    );
    expect(landed.version).toBe(started.version + 1);
    // Undo: the form as the turn found it, the guest typed meanwhile kept.
    const undone = undoTurn(landed);
    expect(undone.drafts[0]?.extras?.attendees).toEqual([anna, tom]);
    expect(undone.drafts[0]).not.toHaveProperty('inviteeChoices');
  });

  it('keeps open choices through a turn about something else', () => {
    const started = startThread([dinner], 'dinner, invite Mia', {
      guests: {
        add: [],
        choices: [{ contacts: [mia, miaToo], name: 'Mia' }],
        invited: ['Mia'],
        remove: [],
      },
      id: ids(),
    });
    const moved = refineThread(started, 'at 8', [{ id: 'd1', item: later }], ids());
    expect(moved.drafts[0]?.inviteeChoices).toEqual([{ contacts: [mia, miaToo], name: 'Mia' }]);
    expect(phraseSteps(moved).at(-1)?.summary).toBe('→ 20:00–21:00');
  });

  it('settles an open choice when a later turn finds the name (contacts synced meanwhile)', () => {
    // Review: a retry that found Sarah left "No contact named Sarah" behind.
    const started = startThread([dinner], 'dinner, invite Sarah', {
      guests: {
        add: [],
        choices: [{ contacts: [], name: 'Sarah' }],
        invited: ['Sarah'],
        remove: [],
      },
      id: ids(),
    });
    const sarah = { displayName: 'Sarah Kim', email: 'sarah@example.com' };
    const found = refineThread(
      started,
      'invite sarah',
      [
        {
          guests: { add: [sarah], choices: [], invited: ['sarah'], remove: [] },
          id: 'd1',
          item: dinner,
        },
      ],
      ids(),
    );
    expect(found.drafts[0]?.extras?.attendees).toEqual([sarah]);
    expect(found.drafts[0]).not.toHaveProperty('inviteeChoices');
  });

  it('closes an open choice when a later turn names the person in full', () => {
    // "invite Mia" asked which Mia; "invite Mia Lu" left the question standing.
    const asked = startThread([dinner], 'dinner, invite Mia', {
      guests: {
        add: [],
        choices: [{ contacts: [mia, miaToo], name: 'Mia' }],
        invited: ['Mia'],
        remove: [],
      },
      id: ids(),
    });
    const lu = { displayName: 'Mia Lu', email: 'lu@example.com' };
    const answered = refineThread(
      asked,
      'invite Mia Lu',
      [
        {
          guests: { add: [lu], choices: [], invited: ['Mia Lu'], remove: [] },
          id: 'd1',
          item: dinner,
        },
      ],
      ids(),
    );
    expect(answered.drafts[0]?.extras?.attendees).toEqual([lu]);
    expect(answered.drafts[0]).not.toHaveProperty('inviteeChoices');
    expect(phraseSteps(answered).at(-1)?.summary).toBe('→ invites Mia Lu');
    // Undo brings the question back with the guest gone.
    const undone = undoTurn(answered);
    expect(undone.drafts[0]?.extras?.attendees).toEqual([]);
    expect(undone.drafts[0]?.inviteeChoices).toEqual([{ contacts: [mia, miaToo], name: 'Mia' }]);
    // A full name nobody has is its own note: the question stays.
    const unknown = refineThread(
      asked,
      'invite Mia Stone',
      [
        {
          guests: {
            add: [],
            choices: [{ contacts: [], name: 'Mia Stone' }],
            invited: ['Mia Stone'],
            remove: [],
          },
          id: 'd1',
          item: dinner,
        },
      ],
      ids(),
    );
    expect(unknown.drafts[0]?.inviteeChoices).toEqual([
      { contacts: [mia, miaToo], name: 'Mia' },
      { contacts: [], name: 'Mia Stone' },
    ]);
  });

  it('drops a choice settled by hand, without a turn or a version', () => {
    const started = startThread([dinner], 'dinner, invite Mia and Sarah', {
      guests: {
        add: [],
        choices: [
          { contacts: [mia, miaToo], name: 'Mia' },
          { contacts: [], name: 'Sarah' },
        ],
        invited: ['Mia', 'Sarah'],
        remove: [],
      },
      id: ids(),
    });
    const settled = dropInviteeChoice(started, 0, 'Mia');
    expect(settled.drafts[0]?.inviteeChoices).toEqual([{ contacts: [], name: 'Sarah' }]);
    expect(settled.version).toBe(started.version);
    expect(settled.steps).toBe(started.steps);
    expect(dropInviteeChoice(settled, 0, 'Sarah').drafts[0]).not.toHaveProperty('inviteeChoices');
    expect(dropInviteeChoice(settled, 3, 'Sarah')).toBe(settled);
  });
});

const figl = (source: string): PlaceCandidate => ({
  address: 'Wollzeile 5',
  geo: GeoLocation.make({ lat: 48.209, lng: 16.375, name: 'Figlmüller', source }),
  match: 'words',
  source: 'mapkit',
});
const said = (location: string): QuickAddItem => ({
  kind: 'event',
  prefill: { ...dinner.prefill, location },
});

describe('places from the words', () => {
  const central: PlaceCandidate = {
    geo: GeoLocation.make({
      lat: 48.21,
      lng: 16.365,
      name: 'Café Central',
      source: 'Café Central',
    }),
    match: 'phonetic',
    source: 'history',
  };

  it('takes a past place without asking: the text becomes its, the pin with it, the text as said a chip away', () => {
    const state = startThread([said('Cafe Zentral')], 'dinner at Cafe Zentral', {
      id: ids(),
      place: { candidates: [central], text: 'Cafe Zentral' },
    });
    expect(state.drafts[0]).toMatchObject({
      extras: { attendees: [], geo: central.geo },
      item: { prefill: { location: 'Café Central' } },
      // Review: a lone taken place left no way back to the text as said.
      placeChoice: { candidates: [central], text: 'Cafe Zentral' },
    });
    // One place is no count worth saying.
    expect(phraseSteps(state)[0]?.summary).toBe('Dinner with Teo · Fri, Aug 28 · 19:00–20:00');
  });

  it('a place taken anew lets go of a text kept as said', () => {
    // Review: "As said" travels with the draft (a turn re-gives the text to
    // the form); a turn that moves the place must not carry it along.
    const kept = startThread([said('Figlmüller')], 'dinner at Figlmüller', {
      extras: {
        attendees: [],
        description: '',
        locationAsSaid: 'Figlmüller',
        reminders: undefined,
      },
      id: ids(),
    });
    expect(kept.drafts[0]?.extras?.locationAsSaid).toBe('Figlmüller');
    const moved = refineThread(
      kept,
      'at Cafe Zentral',
      [
        {
          id: 'd1',
          item: said('Cafe Zentral'),
          place: { candidates: [central], text: 'Cafe Zentral' },
        },
      ],
      ids(),
    );
    expect(moved.drafts[0]?.extras).toMatchObject({ geo: central.geo });
    expect(moved.drafts[0]?.extras?.locationAsSaid).toBeUndefined();
  });

  it('a turn that takes the place away takes its choice with it', () => {
    // Review: the old choice lingered, hidden, and came back with the same text retyped.
    const started = startThread([said('Figlmüller')], 'dinner at Figlmüller', {
      id: ids(),
      place: { candidates: [figl('A'), figl('B')], text: 'Figlmüller' },
    });
    const cleared = refineThread(
      started,
      'remove the location',
      [{ id: 'd1', item: dinner, place: { candidates: [], text: '' } }],
      ids(),
    );
    expect(cleared.drafts[0]).not.toHaveProperty('placeChoice');
  });

  it('takes the best of several and keeps the rest to pick from; a text nobody knows stays', () => {
    const two = [figl('Figlmüller, Wollzeile 5'), figl('Figlmüller, Bäckerstraße 6')];
    const state = startThread([said('Figlmüller')], 'dinner at Figlmüller', {
      id: ids(),
      place: { candidates: two, text: 'Figlmüller' },
    });
    expect(state.drafts[0]).toMatchObject({
      extras: { geo: two[0]!.geo },
      item: { prefill: { location: 'Figlmüller, Wollzeile 5' } },
      placeChoice: { candidates: two, text: 'Figlmüller' },
    });
    expect(phraseSteps(state)[0]?.summary).toContain('2 places');
    // A hit that does not resemble the text is offered, not taken.
    const other: PlaceCandidate = { ...figl('Kaffeeweg'), match: 'search' };
    const offered = startThread([said('Kaffee Sperl')], 'at Kaffee Sperl', {
      id: ids(),
      place: { candidates: [other], text: 'Kaffee Sperl' },
    });
    expect(offered.drafts[0]).toMatchObject({
      item: { prefill: { location: 'Kaffee Sperl' } },
      placeChoice: { candidates: [other] },
    });
    expect(offered.drafts[0]?.extras).toBeUndefined();
    expect(phraseSteps(offered)[0]?.summary).toContain('which “Kaffee Sperl”?');
    const none = startThread([said('Room 4')], 'dinner in Room 4', {
      id: ids(),
      place: { candidates: [], text: 'Room 4' },
    });
    expect(none.drafts[0]).not.toHaveProperty('placeChoice');
    expect(phraseSteps(none)[0]?.summary).not.toContain('which');
  });

  it('a turn that sets a place replaces the choice and says the place it took; Undo brings the choice back', () => {
    const started = startThread([said('Figlmüller')], 'dinner at Figlmüller', {
      id: ids(),
      place: { candidates: [figl('A'), figl('B')], text: 'Figlmüller' },
    });
    const moved = refineThread(
      started,
      'at Cafe Zentral instead',
      [
        {
          id: 'd1',
          item: said('Cafe Zentral'),
          place: { candidates: [central], text: 'Cafe Zentral' },
        },
      ],
      ids(),
    );
    expect(moved.drafts[0]).toMatchObject({
      item: { prefill: { location: 'Café Central' } },
      // The new turn's own row, the lone place taken on it.
      placeChoice: { candidates: [central], text: 'Cafe Zentral' },
    });
    // The summary names the place taken, not the text said.
    expect(phraseSteps(moved).at(-1)?.summary).toBe('→ Café Central');
    expect(undoTurn(moved).drafts[0]?.placeChoice?.text).toBe('Figlmüller');
    // A turn about something else keeps the choice.
    const kept = refineThread(
      started,
      'at 8',
      [
        {
          id: 'd1',
          item: { kind: 'event', prefill: { ...later.prefill, location: 'Figlmüller' } },
        },
      ],
      ids(),
    );
    expect(kept.drafts[0]?.placeChoice?.text).toBe('Figlmüller');
  });

  it('applies to the form while the location reads its text or one of its places', () => {
    // Review: an edited or cleared location kept the old chips, whose pick put the old place over it.
    const choice = {
      candidates: [figl('Figlmüller, A'), figl('Figlmüller, B')],
      text: 'Figlmüller',
    };
    expect(livePlaceChoice(choice, 'Figlmüller')).toBe(choice);
    expect(livePlaceChoice(choice, '  figlmüller ')).toBe(choice);
    expect(livePlaceChoice(choice, 'Figlmüller, B')).toBe(choice);
    const b = choice.candidates[1]!;
    expect(pickedCandidate(choice, 'Figlmüller, B', b.geo)).toBe(b);
    // Review: the text alone said nothing about the pin — held means the pin is its.
    expect(pickedCandidate(choice, 'Figlmüller, B', undefined)).toBeUndefined();
    expect(pickedCandidate(choice, 'Figlmüller', b.geo)).toBeUndefined();
    expect(readsAsSaid(choice, 'figlmüller', undefined)).toBe(true);
    // A past place whose text is the text as said is that chip, not "as said".
    const ownText = {
      candidates: [{ ...figl('Figlmüller'), source: 'history' as const }],
      text: 'Figlmüller',
    };
    const own = ownText.candidates[0]!;
    expect(readsAsSaid(ownText, 'Figlmüller', own.geo)).toBe(false);
    expect(pickedCandidate(ownText, 'Figlmüller', own.geo)).toBe(own);
    // …until the pin is let go: then it is the text as said.
    expect(readsAsSaid(ownText, 'Figlmüller', undefined)).toBe(true);
    expect(livePlaceChoice(choice, 'Figlmüller Lugeck')).toBeUndefined();
    expect(livePlaceChoice(choice, '')).toBeUndefined();
    expect(livePlaceChoice(undefined, 'Figlmüller')).toBeUndefined();
  });

  it('drops a choice settled by hand, without a turn or a version', () => {
    const started = startThread([said('Figlmüller')], 'dinner at Figlmüller', {
      id: ids(),
      place: { candidates: [figl('A'), figl('B')], text: 'Figlmüller' },
    });
    const settled = dropPlaceChoice(started, 0);
    expect(settled.drafts[0]).not.toHaveProperty('placeChoice');
    expect(settled.version).toBe(started.version);
    expect(settled.steps).toBe(started.steps);
    expect(dropPlaceChoice(settled, 0)).toBe(settled);
  });
});

const popup = (minutes: number) => ReminderOverride.make({ method: 'popup', minutes });

describe('notes and notifications from the words', () => {
  const typed = { attendees: [], description: 'Bring wine', reminders: undefined };

  it('starts a draft with the phrase’s note after what was typed, and its notifications', () => {
    const state = startThread([dinner], 'dinner Friday at 7, note: ask about the trip', {
      extras: typed,
      id: ids(),
      notes: { kind: 'add', text: 'ask about the trip' },
      reminders: { add: [30], clear: false, remove: [] },
    });
    expect(state.drafts[0]?.extras).toEqual({
      attendees: [],
      description: 'Bring wine\nask about the trip',
      reminders: EventReminders.make({ overrides: [popup(30)], useDefault: false }),
    });
    expect(phraseSteps(state)[0]?.summary).toBe(
      'Dinner with Teo · Fri, Aug 28 · 19:00–20:00 · adds a note · notifies 30 minutes before',
    );
    // A draft the form never held gets blank extras around them.
    const fresh = startThread([dinner], 'dinner, remind me an hour before', {
      id: ids(),
      reminders: { add: [60], clear: false, remove: [] },
    });
    expect(fresh.drafts[0]?.extras).toEqual({
      attendees: [],
      description: '',
      reminders: EventReminders.make({ overrides: [popup(60)], useDefault: false }),
    });
  });

  it('gives a to-do its note as its own notes, and its notifications as its alerts', () => {
    const todo: QuickAddItem = { kind: 'task', prefill: { date: '2026-08-28', title: 'Call Tom' } };
    const state = startThread([todo], 'call Tom, note: about the invoice', {
      id: ids(),
      notes: { kind: 'add', text: 'about the invoice' },
      reminders: { add: [30], clear: false, remove: [] },
    });
    expect(state.drafts[0]?.extras).toEqual({
      attendees: [],
      description: '',
      reminder: { alarms: [-30], alarmsOnly: true, repeat: seedRepeatFields(undefined), url: '' },
      reminders: undefined,
      taskNotes: 'about the invoice',
    });
    expect(phraseSteps(state)[0]?.summary).toBe(
      'Call Tom · Fri, Aug 28 · adds a note · alerts 30 minutes before',
    );
  });

  it('lands a turn’s note and notifications on the form as it is now, says so, and Undo takes them back', () => {
    const started = startThread([dinner], 'dinner', { extras: typed, id: ids() });
    // A notification picked while the model answered stays.
    const form = {
      extras: {
        ...typed,
        reminders: EventReminders.make({ overrides: [popup(15)], useDefault: false }),
      },
      item: dinner,
    };
    const landed = landRefinement(started, {
      changes: [
        {
          id: 'd1',
          item: dinner,
          notes: { kind: 'add', text: 'ask about the trip' },
          reminders: { add: [60], clear: false, remove: [] },
        },
      ],
      fresh: form,
      submitted: { extras: typed, item: dinner },
      targetId: 'd1',
      utterance: 'note: ask about the trip, and an hour before as well',
    });
    expect(landed.drafts[0]?.extras).toEqual({
      attendees: [],
      description: 'Bring wine\nask about the trip',
      reminders: EventReminders.make({ overrides: [popup(15), popup(60)], useDefault: false }),
    });
    expect(phraseSteps(landed).at(-1)?.summary).toBe('→ adds a note · → notifies 1 hour before');
    const undone = undoTurn(landed);
    expect(undone.drafts[0]?.extras).toEqual(form.extras);
  });

  it('a finder turn carries the note and notifications said with it onto the draft it places', () => {
    const started = startThread([dinner], 'dinner', { id: ids() });
    const slot = { date: '2026-08-31', endTime: '10:00', startTime: '09:00' };
    const placed = landPlacement(started, {
      notes: { kind: 'add', text: 'bring the deck' },
      reminders: { add: [10], clear: false, remove: [] },
      slots: [slot],
      targetId: 'd1',
      utterance: 'find an hour Monday morning, remind me 10 minutes before, note: bring the deck',
    });
    expect(placed.drafts[0]?.extras).toEqual({
      attendees: [],
      description: 'bring the deck',
      reminders: EventReminders.make({ overrides: [popup(10)], useDefault: false }),
    });
    expect(phraseSteps(placed).at(-1)?.summary).toContain('notifies 10 minutes before');
  });

  it('makes no step of a removal that finds nothing to take off', () => {
    const started = startThread([dinner], 'dinner', { id: ids() });
    const moved = refineThread(
      started,
      'remove the 15 minute reminder',
      [{ id: 'd1', item: dinner, reminders: { add: [], clear: false, remove: [15] } }],
      ids(),
    );
    expect(moved.drafts).toBe(started.drafts);
    expect(moved.steps).toBe(started.steps);
    expect(moved.noChange.map((turn) => turn.utterance)).toEqual(['remove the 15 minute reminder']);
  });
});

describe('a calendar or a list from the words', () => {
  const inPersonal = {
    attendees: [],
    calendarKey: 'acc:personal',
    description: '',
    reminders: undefined,
  };
  const work = { key: 'acc:work', kind: 'calendar', name: 'Work' } as const;
  const shopping = { key: 'acc:shopping', kind: 'list', name: 'Shopping' } as const;
  const milk: QuickAddItem = { kind: 'task', prefill: { date: '2026-08-28', title: 'Buy milk' } };

  it('starts a draft in the calendar the phrase named, and says so', () => {
    const state = startThread([dinner], 'dinner with Teo Friday at 7 in my work calendar', {
      container: work,
      extras: inPersonal,
      id: ids(),
    });
    expect(state.drafts[0]?.extras).toEqual({ ...inPersonal, calendarKey: 'acc:work' });
    expect(phraseSteps(state)[0]?.summary).toBe(
      'Dinner with Teo · Fri, Aug 28 · 19:00–20:00 · in Work',
    );
    // The calendar the form already points at is nothing to say.
    const same = startThread([dinner], 'dinner in my work calendar', {
      container: work,
      extras: { ...inPersonal, calendarKey: 'acc:work' },
      id: ids(),
    });
    expect(phraseSteps(same)[0]?.summary).toBe('Dinner with Teo · Fri, Aug 28 · 19:00–20:00');
  });

  it('keeps the private mark a copy came with, wherever the words send it, and through Undo', () => {
    const marked = { ...inPersonal, visibility: 'private' } as const;
    const copy = startThread([dinner], 'when was dinner with Teo?', { extras: marked, id: ids() });
    const sent = refineThread(copy, 'in my work calendar, and invite Anna', [
      {
        container: work,
        guests: {
          add: [{ email: 'anna@example.com' }],
          choices: [],
          invited: ['Anna'],
          remove: [],
        },
        id: 'd1',
        item: dinner,
      },
    ]);
    expect(sent.drafts[0]?.extras).toMatchObject({
      attendees: [{ email: 'anna@example.com' }],
      calendarKey: 'acc:work',
      visibility: 'private',
    });
    expect(undoTurn(sent).drafts[0]?.extras).toEqual(marked);
  });

  it('starts a to-do on the list the phrase named, on blank extras for a form that held none', () => {
    const state = startThread([milk], 'put milk on the shopping list', {
      container: shopping,
      id: ids(),
    });
    expect(state.drafts[0]?.extras).toEqual({
      attendees: [],
      description: '',
      listKey: 'acc:shopping',
      reminders: undefined,
    });
    expect(phraseSteps(state)[0]?.summary).toBe('Buy milk · Fri, Aug 28 · on Shopping');
  });

  it('leaves a draft where it is for the other kind’s name', () => {
    const state = startThread([dinner], 'dinner', {
      container: shopping,
      extras: inPersonal,
      id: ids(),
    });
    expect(state.drafts[0]?.extras).toEqual(inPersonal);
    expect(phraseSteps(state)[0]?.summary).toBe('Dinner with Teo · Fri, Aug 28 · 19:00–20:00');
  });

  it('moves a draft with a later turn: a step of its own, marked as the calendar, undone as one', () => {
    const started = startThread([dinner], 'dinner', { extras: inPersonal, id: ids() });
    const moved = refineThread(
      started,
      'move it to work',
      [{ container: work, id: 'd1', item: dinner }],
      ids(),
    );
    expect(moved.drafts[0]?.extras?.calendarKey).toBe('acc:work');
    expect(phraseSteps(moved).at(-1)?.summary).toBe('→ in Work');
    expect(
      draftChangesOf(threadLine(moved).at(-1)!, undefined, {
        calendar: (key) => key.split(':')[1]!,
      }),
    ).toEqual([{ field: 'calendar', from: 'personal', to: 'work' }]);
    expect(undoTurn(moved).drafts[0]?.extras?.calendarKey).toBe('acc:personal');
  });

  it('says a move beside what else the turn changed', () => {
    const started = startThread([dinner], 'dinner', { extras: inPersonal, id: ids() });
    const moved = refineThread(
      started,
      'an hour later, and put it in work',
      [{ container: work, id: 'd1', item: later }],
      ids(),
    );
    expect(phraseSteps(moved).at(-1)?.summary).toBe('→ 20:00–21:00 · → in Work');
  });

  it('makes no step of the calendar the draft is in already', () => {
    const started = startThread([dinner], 'dinner', {
      extras: { ...inPersonal, calendarKey: 'acc:work' },
      id: ids(),
    });
    const same = refineThread(
      started,
      'put it in my work calendar',
      [{ container: work, id: 'd1', item: dinner }],
      ids(),
    );
    expect(same.steps).toBe(started.steps);
    expect(same.noChange.map((turn) => turn.utterance)).toEqual(['put it in my work calendar']);
  });

  it('keeps a move said to a draft the form never held', () => {
    // "both" reaches the second draft, which has no pick of its own to compare.
    const started = startThread([dinner, planning], 'dinner Friday, planning Saturday', {
      id: ids(),
    });
    const moved = refineThread(
      started,
      'both in work',
      [
        { container: work, id: 'd1', item: dinner },
        { container: work, id: 'd2', item: planning },
      ],
      ids(),
    );
    expect(moved.drafts.map((draft) => draft.extras?.calendarKey)).toEqual([
      'acc:work',
      'acc:work',
    ]);
    expect(moved.steps).toHaveLength(2);
  });

  it('lands a move on the form as it is now, edits made meanwhile kept', () => {
    const started = startThread([dinner], 'dinner', { extras: inPersonal, id: ids() });
    const typed = { ...inPersonal, description: 'Bring wine' };
    const landed = landRefinement(started, {
      changes: [{ container: work, id: 'd1', item: dinner }],
      fresh: { extras: typed, item: dinner },
      submitted: { extras: inPersonal, item: dinner },
      targetId: 'd1',
      utterance: 'move it to work',
    });
    expect(landed.drafts[0]?.extras).toEqual({ ...typed, calendarKey: 'acc:work' });
  });

  it('moves a to-do to the list a later turn named', () => {
    const started = startThread([milk], 'buy milk', {
      extras: { attendees: [], description: '', listKey: 'acc:inbox', reminders: undefined },
      id: ids(),
    });
    const moved = refineThread(
      started,
      'put it on shopping',
      [{ container: shopping, id: 'd1', item: milk }],
      ids(),
    );
    expect(moved.drafts[0]?.extras?.listKey).toBe('acc:shopping');
    expect(phraseSteps(moved).at(-1)?.summary).toBe('→ on Shopping');
  });

  it('offers another reading by the move it would make', () => {
    const started = startThread([dinner], 'dinner', { extras: inPersonal, id: ids() });
    expect(readingDoes(started, { container: work, id: 'd1', item: dinner }, {})?.does).toBe(
      '→ in Work',
    );
  });
});

describe('a turn on a to-do the form holds undated', () => {
  const todo: QuickAddItem = {
    kind: 'task',
    prefill: { date: '2026-08-28', title: 'Call the bank' },
  };
  const extras = { attendees: [], description: '', reminders: undefined, undated: true };
  // A saved to-do without a due day: its thread opens holding that.
  const open = () => openThread({ extras, item: todo }, ids());
  const said = (prefill: Record<string, unknown>) =>
    refineThread(open(), 'x', [
      {
        id: 'd1',
        item: { kind: 'task', prefill: { ...todo.prefill, ...prefill } },
      },
    ]);

  it('dates it when the words gave another day, and undates it again with Undo', () => {
    const landed = said({ date: '2026-08-29' });
    expect(landed.drafts[0]?.item.prefill.date).toBe('2026-08-29');
    expect(landed.drafts[0]?.extras?.undated).toBe(false);
    expect(undoTurn(landed).drafts[0]?.extras?.undated).toBe(true);
  });

  it('dates it when the words said the day it already reads: "today" on today', () => {
    const today = refineThread(open(), 'due today', [{ id: 'd1', item: todo, saidDay: true }]);
    expect(today.drafts[0]?.item).toEqual(todo);
    expect(today.drafts[0]?.extras?.undated).toBe(false);
    // No field of the item moved, and yet the step is this draft's and says what it did.
    expect(phraseSteps(today).at(-1)).toMatchObject({
      drafts: ['d1'],
      summary: '→ due Fri, Aug 28',
    });
    expect(turnsOf(today, 'd1')).toEqual(['due today']);
    expect(undoTurn(today).drafts[0]?.extras?.undated).toBe(true);
    // Through the form's reading too: the flag stays on the change.
    const merged = landRefinement(open(), {
      changes: [{ id: 'd1', item: todo, saidDay: true }],
      fresh: { extras, item: todo },
      submitted: { extras, item: todo },
      targetId: 'd1',
      utterance: 'due today',
    });
    expect(merged.drafts[0]?.extras?.undated).toBe(false);
  });

  it('dates it when the words gave a time: that is due on the day it holds', () => {
    expect(said({ time: '17:00' }).drafts[0]?.extras?.undated).toBe(false);
  });

  it('dates it when the words gave a repeat: a rule starts on a day, and an undated one saves none', () => {
    const daily = said({ recurrence: { freq: 'daily' } });
    expect(daily.drafts[0]?.item.prefill.date).toBe('2026-08-28');
    expect(daily.drafts[0]?.extras?.undated).toBe(false);
    expect(undoTurn(daily).drafts[0]?.extras?.undated).toBe(true);
  });

  it('leaves it undated when the words left the day and the time alone', () => {
    const landed = said({ title: 'Call the bank about the card' });
    expect(landed.drafts[0]?.extras?.undated).toBe(true);
    // The same through the form's reading, as a refinement lands.
    const merged = landRefinement(open(), {
      changes: [
        { id: 'd1', item: { kind: 'task', prefill: { ...todo.prefill, date: '2026-08-30' } } },
      ],
      fresh: { extras, item: todo },
      submitted: { extras, item: todo },
      targetId: 'd1',
      utterance: 'on Sunday',
    });
    expect(merged.drafts[0]?.extras?.undated).toBe(false);
  });
});

describe('a turn for a draft that is gone', () => {
  it('is no step: removed or saved while the model answered, nothing landed', () => {
    const state = startThread([dinner, planning], 'x', { id: ids() });
    const without = removeDraft(state, 0);
    const change = { id: 'd1', item: later };
    expect(refineThread(without, 'an hour later', [change])).toBe(without);
    expect(
      landRefinement(without, {
        changes: [change],
        fresh: { item: planning },
        submitted: { item: dinner },
        targetId: 'd1',
        utterance: 'an hour later',
      }),
    ).toBe(without);
    // A change for a draft still there lands, and only that one is counted.
    const both = refineThread(without, 'both an hour later', [
      change,
      { id: 'd2', item: { kind: 'event', prefill: { ...planning.prefill, startTime: '15:00' } } },
    ]);
    expect(both.steps).toHaveLength(without.steps.length + 1);
    expect(both.steps.at(-1)).toMatchObject({ drafts: ['d2'], kind: 'phrase' });
    expect(phraseSteps(both).at(-1)?.summary).not.toContain('2 drafts');
  });
});

/** An item's repeat rule; a to-do's item has none. */
const ruleOf = (item: QuickAddItem | undefined) =>
  item?.kind === 'event' ? item.prefill.recurrence : undefined;
/** A saved occurrence's thread, opened before its master was read: no rule yet. */
const opened = () => openThread({ item: dinner }, ids());

describe('reseedRule', () => {
  const weekly = { freq: 'weekly' } as const;

  it('gives a thread without steps the rule: "As saved" is the series', () => {
    const seeded = reseedRule(opened(), weekly);
    expect(ruleOf(seeded.drafts[0]?.item)).toEqual(weekly);
    expect(seeded.steps).toHaveLength(0);
  });

  it('gives it to every state that held the opened rule, back and ahead', () => {
    const moved = refineThread(opened(), 'an hour later', [{ id: 'd1', item: later }]);
    const titled = refineThread(moved, 'call it Supper', [
      { id: 'd1', item: { kind: 'event', prefill: { ...later.prefill, title: 'Supper' } } },
    ]);
    // One step back: a state behind, the one on show, one ahead.
    const seeded = reseedRule(stepTo(titled, 1), weekly);
    expect(ruleOf(seeded.history[0]?.drafts[0]?.item)).toEqual(weekly);
    expect(ruleOf(seeded.drafts[0]?.item)).toEqual(weekly);
    expect(ruleOf(seeded.ahead[0]?.after.drafts[0]?.item)).toEqual(weekly);
    // "As saved" kept is the series, rule and all.
    expect(ruleOf(keepShown(stepTo(seeded, 0)).drafts[0]?.item)).toEqual(weekly);
    // Nothing else moved: the steps, and what each state held.
    expect(seeded.steps).toEqual(stepTo(titled, 1).steps);
    expect(seeded.drafts[0]?.item.prefill).toMatchObject({ startTime: '20:00' });
  });

  it('leaves a state a step gave another rule', () => {
    const daily = rule({ freq: 'daily' });
    const ruled = refineThread(opened(), 'every day', [{ id: 'd1', item: daily }]);
    const seeded = reseedRule(ruled, weekly);
    expect(ruleOf(seeded.history[0]?.drafts[0]?.item)).toEqual(weekly);
    expect(ruleOf(seeded.drafts[0]?.item)).toEqual({ freq: 'daily' });
  });

  it('is the same state for the rule it opened with, a to-do or an empty thread', () => {
    const state = openThread({ item: rule({ freq: 'weekly' }) }, ids());
    expect(reseedRule(state, weekly)).toBe(state);
    expect(reseedRule(opened(), undefined)).toEqual(opened());
    const todo = openThread({
      item: { kind: 'task', prefill: { date: '2026-08-28', title: 'x' } },
    });
    expect(reseedRule(todo, weekly)).toBe(todo);
    expect(reseedRule(EMPTY_THREAD, weekly)).toBe(EMPTY_THREAD);
  });
});

describe('a reading of the form while another draft has the focus', () => {
  // The focus moved to the second draft; the form still shows the first.
  const moved = () => focusDraft(startThread([dinner, planning], 'x', { id: ids() }), 1);
  const typed: QuickAddItem = {
    kind: 'event',
    prefill: { ...dinner.prefill, title: 'Dinner with Teo and Mia' },
  };

  it('goes into the draft the form shows, never into the one focused meanwhile', () => {
    const landed = landRefinement(moved(), {
      changes: [{ id: 'd1', item: later }],
      fresh: { item: typed, shown: 'd1' },
      submitted: { item: dinner, shown: 'd1' },
      targetId: 'd1',
      utterance: 'an hour later',
    });
    // The first draft: what was typed meanwhile, and the turn's hours.
    expect(landed.drafts[0]?.item.prefill).toMatchObject({
      startTime: '20:00',
      title: 'Dinner with Teo and Mia',
    });
    // The second, focused by now, is as it was.
    expect(landed.drafts[1]?.item).toEqual(planning);

    const placed = landPlacement(moved(), {
      fresh: { item: typed, shown: 'd1' },
      slots: [{ date: '2026-08-30', endTime: '11:00', startTime: '10:00' }],
      targetId: 'd1',
      utterance: 'find a slot',
    });
    expect(placed.drafts[1]?.item).toEqual(planning);
    expect(placed.drafts[0]?.item.prefill).toMatchObject({ date: '2026-08-30' });
  });

  it('is nobody’s once that draft is gone, and no edit by hand of the focused one', () => {
    const state = moved();
    const gone = landRefinement(removeDraft(state, 0), {
      changes: [{ id: 'd2', item: planning }],
      fresh: { item: typed, shown: 'd1' },
      submitted: { item: planning, shown: 'd2' },
      targetId: 'd2',
      utterance: 'x',
    });
    expect(gone.drafts.map((draft) => draft.item)).toEqual([planning]);
    expect(foldForm(state, { item: typed, shown: 'd1' })).toBe(state);
  });
});

describe('stepRule', () => {
  it('is the rule a step gave the item, where it is another than it opened with', () => {
    const state = opened();
    expect(stepRule(state)).toBeUndefined();
    const daily = refineThread(state, 'every day', [{ id: 'd1', item: rule({ freq: 'daily' }) }]);
    expect(stepRule(daily)).toEqual({ recurrence: { freq: 'daily' } });
    // A rule taken away is a rule given too.
    const series = openThread({ item: rule({ freq: 'weekly' }) }, ids());
    const single = refineThread(series, 'only once', [{ id: 'd1', item: dinner }]);
    expect(stepRule(single)).toEqual({ recurrence: undefined });
    // A step about something else left the rule alone.
    expect(stepRule(refineThread(state, 'later', [{ id: 'd1', item: later }]))).toBeUndefined();
    expect(stepRule(EMPTY_THREAD)).toBeUndefined();
  });
});

describe('turnDraftOf', () => {
  const prefill = {
    date: '2026-11-13',
    endTime: '20:00',
    isAllDay: false,
    startTime: '19:00',
    title: 'Dinner',
  };

  it('gives a reader the guests, the notes and the popup notifications a draft holds', () => {
    const turn = turnDraftOf(
      {
        extras: {
          attendees: [{ email: 'ben@example.com' }],
          description: 'window table',
          reminders: EventReminders.make({
            overrides: [
              ReminderOverride.make({ method: 'popup', minutes: 10 }),
              ReminderOverride.make({ method: 'email', minutes: 60 }),
            ],
            useDefault: false,
          }),
        },
        id: 'd1',
        item: { kind: 'event', prefill },
      },
      prefill,
    );
    expect(turn).toEqual({
      guests: ['ben@example.com'],
      kind: 'event',
      notes: 'window table',
      prefill,
      reminders: [10],
    });
  });

  it('gives no notifications while the draft keeps the calendar’s default, and a to-do’s own notes', () => {
    const turn = turnDraftOf(
      {
        extras: {
          attendees: [],
          description: '',
          reminders: EventReminders.make({ overrides: [], useDefault: true }),
          taskNotes: 'the blue folder',
        },
        id: 'd2',
        item: { kind: 'task', prefill: { date: '2026-11-13', title: 'Pay rent' } },
      },
      prefill,
    );
    expect(turn).toMatchObject({ guests: [], kind: 'task', notes: 'the blue folder' });
    expect(turn.reminders).toBeUndefined();
    expect(turnDraftOf({ id: 'd3', item: { kind: 'event', prefill } }, prefill)).toMatchObject({
      guests: [],
      notes: undefined,
    });
  });

  it('gives the calendar’s default notifications where the draft keeps to them, and only there', () => {
    const own = {
      extras: {
        attendees: [],
        description: '',
        reminders: EventReminders.make({
          overrides: [ReminderOverride.make({ method: 'popup', minutes: 30 })],
          useDefault: false,
        }),
      },
      id: 'd4',
      item: { kind: 'event' as const, prefill },
    };
    expect(turnDraftOf(own, prefill, [10])).not.toHaveProperty('defaultReminders');
    expect(
      turnDraftOf({ id: 'd5', item: { kind: 'event', prefill } }, prefill, [10]),
    ).toMatchObject({ defaultReminders: [10], reminders: undefined });
    expect(turnDraftOf({ id: 'd6', item: { kind: 'event', prefill } }, prefill)).not.toHaveProperty(
      'defaultReminders',
    );
  });
  it('says a to-do has no due day, its day a placeholder; nothing of the kind for one with a day', () => {
    const todo = { kind: 'task' as const, prefill: { date: '2026-11-13', title: 'Pay rent' } };
    const extras = { attendees: [], description: '', reminders: undefined, undated: true };
    expect(turnDraftOf({ extras, id: 'd9', item: todo }, prefill)).toMatchObject({
      kind: 'task',
      undated: true,
    });
    expect(
      turnDraftOf({ extras: { ...extras, undated: false }, id: 'd10', item: todo }, prefill),
    ).not.toHaveProperty('undated');
  });

  it('counts from the entry a copy was made of while the copy still waits on its day', () => {
    const copy = {
      copyOf: { day: '2026-10-30', waits: '2026-11-13' },
      id: 'd7',
      item: { kind: 'event' as const, prefill },
    };
    expect(turnDraftOf(copy, prefill)).toMatchObject({ entryDate: '2026-10-30' });
    // Given a day of its own, the copy is its own entry: a stretch counts from that day.
    const moved = { ...prefill, date: '2026-11-20' };
    expect(
      turnDraftOf({ ...copy, item: { kind: 'event', prefill: moved } }, moved),
    ).not.toHaveProperty('entryDate');
    expect(turnDraftOf({ id: 'd8', item: { kind: 'event', prefill } }, prefill)).not.toHaveProperty(
      'entryDate',
    );
  });
});

describe('a to-do’s alerts', () => {
  const todo: QuickAddItem = {
    kind: 'task',
    prefill: { date: '2026-11-14', time: '09:00', title: 'Call the bank' },
  };
  const prefill = {
    date: '2026-11-14',
    endTime: '10:00',
    isAllDay: false,
    startTime: '09:00',
    title: 'Call the bank',
  };

  it('keeps the alerts a first phrase sets on a to-do, and says so', () => {
    const state = startThread(
      [todo],
      'remind me to call the bank tomorrow at 9, 10 minutes before',
      {
        id: ids(),
        reminders: { add: [10], clear: false, remove: [] },
      },
    );
    expect(state.drafts[0]?.extras?.reminder).toEqual({
      alarms: [-10],
      alarmsOnly: true,
      repeat: seedRepeatFields(undefined),
      url: '',
    });
    expect(phraseSteps(state)[0]?.summary).toBe(
      'Call the bank · Sat, Nov 14 · 09:00 · alerts 10 minutes before',
    );
  });

  it('changes a to-do’s alerts on a later turn, keeping its other Reminders fields', () => {
    const id = ids();
    const fields = {
      alarms: [-10],
      priority: 'high' as const,
      repeat: seedRepeatFields(undefined),
      url: 'https://example.com',
    };
    const started = startThread([todo], 'x', {
      extras: { attendees: [], description: '', reminder: fields, reminders: undefined },
      id,
    });
    const more = refineThread(
      started,
      'and an hour before as well',
      [{ id: 'd1', item: todo, reminders: { add: [60], clear: false, remove: [] } }],
      id,
    );
    expect(more.drafts[0]?.extras?.reminder).toEqual({ ...fields, alarms: [-10, -60] });
    expect(phraseSteps(more).at(-1)?.summary).toContain('alerts 1 hour before');
    const none = refineThread(
      more,
      'no reminder',
      [{ id: 'd1', item: todo, reminders: { add: [], clear: true, remove: [] } }],
      id,
    );
    expect(none.drafts[0]?.extras?.reminder?.alarms).toEqual([]);
    expect(phraseSteps(none).at(-1)?.summary).toContain('no alerts');
  });

  it('lets the repeat typed for a draft go once a turn gives it another rule', () => {
    // Review (Codex): an emptied end day came back with the next weekly rule.
    const id = ids();
    const emptied = { ...seedRepeatFields({ freq: 'weekly' }), ends: 'on' as const };
    const weekly = { freq: 'weekly', interval: 1 } as const;
    const daily = { freq: 'daily', interval: 1 } as const;
    const sport = (recurrence: typeof daily | typeof weekly): QuickAddItem => ({
      kind: 'event',
      prefill: { ...prefill, recurrence },
    });
    const plants = (recurrence: typeof daily | typeof weekly): QuickAddItem => ({
      kind: 'task',
      prefill: { date: '2026-08-28', recurrence, title: 'Plants' },
    });
    const fields = { alarms: [-10], repeat: emptied, url: '' };
    const started = startThread([sport(weekly), plants(weekly)], 'x', { id });
    const held = {
      ...started,
      drafts: started.drafts.map((draft) => ({
        ...draft,
        extras: {
          attendees: [],
          description: '',
          reminder: fields,
          reminders: undefined,
          repeat: emptied,
        },
      })),
    };
    const say = (state: DraftThreadState, rule: typeof daily | typeof weekly) =>
      refineThread(
        state,
        'x',
        [
          { id: 'd1', item: sport(rule) },
          { id: 'd2', item: plants(rule) },
        ],
        id,
      );
    // Words that leave the rule leave what was typed for it.
    const [same] = say(held, weekly).drafts;
    expect(same?.extras?.repeat).toEqual(emptied);
    const [event, todo2] = say(say(held, daily), weekly).drafts;
    expect(event?.extras?.repeat).toBeUndefined();
    expect(todo2?.extras?.reminder).toEqual({ ...fields, repeat: seedRepeatFields(weekly) });
  });

  it('keeps the repeat typed for a draft when a turn only moves its day', () => {
    // Review (Codex): a rule that names Monday read as another one on Tuesday.
    const recurrence = { byDay: [{ weekday: 'MO' }], freq: 'weekly', interval: 1 } as const;
    const plants = (date: string): QuickAddItem => ({
      kind: 'task',
      prefill: { date, recurrence, title: 'Plants' },
    });
    const emptied = { ...seedRepeatFields(recurrence), ends: 'on' as const };
    const fields = { alarms: [-10], repeat: emptied, url: '' };
    const extras = { attendees: [], description: '', reminder: fields, reminders: undefined };
    const said = (from: string) => {
      const id = ids();
      const started = startThread([plants(from)], 'x', { extras, id });
      return refineThread(started, 'x', [{ id: 'd1', item: plants('2026-09-01') }], id).drafts[0];
    };
    expect(said('2026-08-31')?.extras?.reminder?.repeat).toEqual(emptied);
    // The form's day was emptied while the model answered.
    expect(said('')?.extras?.reminder?.repeat).toEqual(emptied);
    expect(said('')?.item.prefill.date).toBe('2026-09-01');
  });

  it('shows a reader a to-do’s own alerts, never a calendar’s default', () => {
    const fields = { alarms: [-10, 30], repeat: seedRepeatFields(undefined), url: '' };
    const turn = turnDraftOf(
      {
        extras: { attendees: [], description: '', reminder: fields, reminders: undefined },
        id: 'd1',
        item: todo,
      },
      prefill,
      [30],
    );
    // The alert after the due time has no "minutes before": not shown.
    expect(turn).toMatchObject({ kind: 'task', reminders: [10] });
    expect(turn).not.toHaveProperty('defaultReminders');
    expect(turnDraftOf({ id: 'd2', item: todo }, prefill, [30])).toMatchObject({
      reminders: undefined,
    });
    expect(turnDraftOf({ id: 'd2', item: todo }, prefill, [30])).not.toHaveProperty(
      'defaultReminders',
    );
  });
});

describe('words that change nothing', () => {
  const slot = { date: '2026-08-28', endTime: '20:00', startTime: '19:00' };
  const other = { date: '2026-08-28', endTime: '21:00', startTime: '20:00' };

  it('make no step: the drafts stay exactly as they were, the words follow the newest step', () => {
    const id = ids();
    const started = startThread([dinner], 'dinner', { id, slots: [slot, other] });
    const idle = refineThread(started, 'make it at seven', [{ id: 'd1', item: dinner }], id);
    // The slots the finder found stay: a turn of no consequence drops nothing.
    expect(idle.drafts).toBe(started.drafts);
    expect(idle.history).toBe(started.history);
    expect(idle.steps).toBe(started.steps);
    expect(idle.version).toBe(started.version);
    expect(idle.noChange).toEqual([
      {
        after: 'd2',
        draft: 'd1',
        id: 'd3',
        note: undefined,
        readings: [],
        utterance: 'make it at seven',
      },
    ]);
    // The next turn that changes something is the next step; the words stay where they were said.
    const moved = refineThread(idle, 'at 8', [{ id: 'd1', item: later }], id);
    expect(moved.steps).toHaveLength(2);
    expect(moved.noChange).toEqual(idle.noChange);
  });

  it('say what they could not do: a notification past the limit', () => {
    const id = ids();
    const five = EventReminders.make({
      overrides: [5, 10, 15, 30, 60].map((minutes) => popup(minutes)),
      useDefault: false,
    });
    const started = startThread([dinner], 'dinner', {
      extras: { attendees: [], description: '', reminders: five },
      id,
    });
    const idle = refineThread(
      started,
      'remind me 2 hours before',
      [{ id: 'd1', item: dinner, reminders: { add: [120], clear: false, remove: [] } }],
      id,
    );
    expect(idle.steps).toBe(started.steps);
    expect(idle.noChange[0]?.note).toBe('At most 5 notifications.');
    // Nothing to say: no note.
    const plain = refineThread(started, 'thanks', [{ id: 'd1', item: dinner }], id);
    expect(plain.noChange.at(-1)?.note).toBeUndefined();
  });

  it('a restated item with nothing new, as the model writes it back, is no change', () => {
    const id = ids();
    const started = startThread([dinner], 'dinner', { id });
    const restated: QuickAddItem = { kind: 'event', prefill: { ...dinner.prefill } };
    const idle = landRefinement(started, {
      changes: [{ id: 'd1', item: restated, saidDay: true }],
      fresh: { item: dinner },
      submitted: { item: dinner },
      targetId: 'd1',
      utterance: 'on Friday',
    });
    expect(idle.steps).toBe(started.steps);
    expect(idle.noChange.map((turn) => turn.utterance)).toEqual(['on Friday']);
  });

  it('is a step still when the words only ask something, or settle what the form asked', () => {
    const id = ids();
    const started = startThread([dinner], 'dinner', { id });
    // "Which Mia?": nothing on the card moved, and yet there is a question to go back over.
    const asked = refineThread(
      started,
      'invite Mia',
      [
        {
          guests: {
            add: [],
            choices: [{ contacts: [], name: 'Mia' }],
            invited: ['Mia'],
            remove: [],
          },
          id: 'd1',
          item: dinner,
        },
      ],
      id,
    );
    expect(asked.steps).toHaveLength(2);
    // The same question asked again is no change.
    const again = refineThread(
      asked,
      'invite Mia',
      [
        {
          guests: {
            add: [],
            choices: [{ contacts: [], name: 'Mia' }],
            invited: ['Mia'],
            remove: [],
          },
          id: 'd1',
          item: dinner,
        },
      ],
      id,
    );
    expect(again.steps).toBe(asked.steps);
    // A time the form only assumed, said: it stops asking for one.
    const assumed: QuickAddItem = {
      kind: 'event',
      prefill: { ...dinner.prefill, assumedTime: true },
    };
    const said = refineThread(
      startThread([assumed], 'dinner', { id: ids() }),
      'at 7',
      [{ id: 'd1', item: dinner }],
      ids(),
    );
    expect(said.steps).toHaveLength(2);
  });

  it('is a step when a finder turn brings slots of its own, though the draft sits where it was', () => {
    const id = ids();
    const started = startThread([dinner], 'dinner', { id });
    const placed = landPlacement(started, {
      slots: [slot, other],
      targetId: 'd1',
      utterance: 'find an hour Friday evening',
    });
    expect(placed.steps).toHaveLength(2);
    // The same slots found again change nothing.
    const again = landPlacement(placed, {
      slots: [slot, other],
      targetId: 'd1',
      utterance: 'find an hour Friday evening',
    });
    expect(again.steps).toBe(placed.steps);
    expect(again.noChange).toHaveLength(1);
  });

  it('is a step when a to-do the form never held gets an alert', () => {
    const todo: QuickAddItem = {
      kind: 'task',
      prefill: { date: '2026-11-14', time: '09:00', title: 'Call the bank' },
    };
    const id = ids();
    const started = startThread([todo], 'call the bank', { id });
    const reminded = refineThread(
      started,
      '10 minutes before',
      [{ id: 'd1', item: todo, reminders: { add: [10], clear: false, remove: [] } }],
      id,
    );
    expect(reminded.steps).toHaveLength(2);
  });

  it('go with the step they followed when it is let go of, and stay while it is only stepped over', () => {
    const id = ids();
    const first = startThread([dinner], 'dinner', { id });
    const moved = refineThread(first, 'at 8', [{ id: 'd1', item: later }], id);
    const idle = refineThread(moved, 'at 8 please', [{ id: 'd1', item: later }], id);
    // Stepped back over: still there, to go forward to.
    const back = stepTo(idle, 1);
    expect(back.noChange).toEqual(idle.noChange);
    expect(stepTo(back, 2).noChange).toEqual(idle.noChange);
    // Version 1 kept: the version they were said to is gone, and so are they.
    expect(keepShown(back).noChange).toEqual([]);
    expect(undoTurn(idle).noChange).toEqual([]);
    // Said to the first step: they stay when a later one goes.
    const early = refineThread(first, 'at 7', [{ id: 'd1', item: dinner }], id);
    const then = refineThread(early, 'at 8', [{ id: 'd1', item: later }], id);
    expect(undoTurn(then).noChange).toEqual(early.noChange);
  });

  it('follow the step before one that leaves the line', () => {
    const id = ids();
    const first = startThread([dinner, planning], 'two things', { id });
    const renamed: QuickAddItem = {
      kind: 'event',
      prefill: { ...planning.prefill, title: 'Planning call' },
    };
    // An edit by hand on the second draft, then words that change nothing.
    const edited = foldForm(focusDraft(first, 1), { item: renamed }, { kind: 'edit' }, id);
    const idle = refineThread(edited, 'thanks', [{ id: 'd2', item: renamed }], id);
    expect(idle.noChange[0]?.after).toBe(edited.steps.at(-1)?.id);
    // The edit undone by hand after the words: a step of its own, not the
    // first edit joined and gone — the words stand between them.
    const back = foldForm(idle, { item: planning }, { kind: 'edit' }, id);
    expect(back.steps).toHaveLength(3);
    expect(back.noChange[0]?.after).toBe(edited.steps.at(-1)?.id);
    // The edited draft written: its edits leave the line, the words stay.
    const written = removeDrafts(idle, ['d2']);
    expect(written.steps).toHaveLength(1);
    expect(written.noChange[0]?.after).toBe(first.steps[0]?.id);
  });

  it('take the readings found for them later, unless they are gone', () => {
    const id = ids();
    const started = startThread([dinner], 'dinner', { id });
    const idle = refineThread(started, 'make it at too', [{ id: 'd1', item: dinner }], id);
    const turnId = idle.noChange[0]!.id;
    const readings = [{ does: '→ 14:00–15:00', text: 'make it at two' }];
    const read = started.drafts[0]!;
    expect(withReadings(idle, turnId, readings, read).noChange[0]?.readings).toEqual(readings);
    expect(withReadings(idle, 'gone', readings, read)).toBe(idle);
    expect(withReadings(idle, turnId, [], read)).toBe(idle);
    // The draft reads otherwise by now (an edit landed while the model read): they were worked out for the old one.
    const edited = updateDraft(idle, 0, later);
    expect(withReadings(edited, turnId, readings, read)).toBe(edited);
  });

  it('say what another reading would do, or nothing where it would change nothing either', () => {
    const started = startThread([dinner], 'dinner', { id: ids() });
    expect(readingDoes(started, { id: 'd1', item: later }, {})?.does).toBe('→ 20:00–21:00');
    expect(readingDoes(started, { id: 'd1', item: dinner }, {})).toBeUndefined();
    expect(readingDoes(started, { id: 'd1', item: dinner }, { invite: ['Tom'] })?.does).toBe(
      '→ invites Tom',
    );
    // Taking off a name that names no guest takes no one off.
    expect(readingDoes(started, { id: 'd1', item: dinner }, { uninvite: ['Ana'] })).toBeUndefined();
    // A name that already names a guest invites no one new.
    const tom = { displayName: 'Tom Brandt', email: 'tom@example.com' };
    const guested = updateDraft(started, 0, dinner, {
      attendees: [tom],
      description: '',
      reminders: undefined,
    });
    expect(readingDoes(guested, { id: 'd1', item: dinner }, { invite: ['Tom'] })).toBeUndefined();
    // A to-do has no guests: words that invite change nothing on it.
    const todo: QuickAddItem = { kind: 'task', prefill: { date: '2026-08-28', title: 'Call Tom' } };
    const call = startThread([todo], 'call Tom', { id: ids() });
    expect(readingDoes(call, { id: 'd1', item: todo }, { invite: ['Tom'] })).toBeUndefined();
    expect(
      readingDoes(
        guested,
        { id: 'd1', item: later },
        { invite: ['Tom', 'Mia'], uninvite: ['Tom', 'Ana'] },
      )?.does,
    ).toBe('→ 20:00–21:00 · → invites Mia · → uninvites Tom');
    // A name still asked about ("which Mia?"): taking it off settles the
    // question, inviting it again asks the same.
    const asking = refineThread(
      started,
      'invite Mia',
      [
        {
          guests: {
            add: [],
            choices: [{ contacts: [], name: 'Mia' }],
            invited: ['Mia'],
            remove: [],
          },
          id: 'd1',
          item: dinner,
        },
      ],
      ids(),
    );
    expect(readingDoes(asking, { id: 'd1', item: dinner }, { uninvite: ['mia'] })?.does).toBe(
      '→ uninvites mia',
    );
    expect(readingDoes(asking, { id: 'd1', item: dinner }, { invite: ['Mia'] })).toBeUndefined();
    // Two readings alike in words but not in what they leave: told apart.
    const note = (text: string) =>
      readingDoes(started, { id: 'd1', item: dinner, notes: { kind: 'add', text } }, {});
    expect(note('meet Tom')?.does).toBe(note('meet Tim')?.does);
    expect(note('meet Tom')?.effect).not.toBe(note('meet Tim')?.effect);
    // A time the form only assumed, said: offered, and said so.
    const assumed = startThread(
      [{ kind: 'event', prefill: { ...dinner.prefill, assumedTime: true } }],
      'dinner',
      { id: ids() },
    );
    expect(readingDoes(assumed, { id: 'd1', item: dinner }, {})?.does).toBe(
      '→ 19:00–20:00, no longer assumed',
    );
  });

  it('stand between an edit by hand and the next one: the next edit is a step of its own', () => {
    const id = ids();
    const started = startThread([dinner], 'dinner', { id });
    const renamed = (title: string): QuickAddItem => ({
      kind: 'event',
      prefill: { ...dinner.prefill, title },
    });
    const edited = foldForm(started, { item: renamed('Dinner w') }, { kind: 'edit' }, id);
    const idle = refineThread(edited, 'thanks', [{ id: 'd1', item: renamed('Dinner w') }], id);
    const more = foldForm(idle, { item: renamed('Dinner with Ana') }, { kind: 'edit' }, id);
    expect(more.steps).toHaveLength(3);
    expect(more.noChange[0]?.after).toBe(edited.steps.at(-1)?.id);
  });
});
