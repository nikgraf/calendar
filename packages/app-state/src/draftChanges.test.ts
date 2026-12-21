import { EventReminders, GeoLocation, ReminderOverride } from '@calendar/core';
import { describe, expect, it } from 'vite-plus/test';
import {
  cardLines,
  changedFields,
  describeDraft,
  draftChanges,
  summarizeChange,
} from './draftChanges.ts';
import type { Draft, DraftExtras } from './draftThread.ts';
import type { QuickAddItem } from './quickAddItem.ts';
import { seedRepeatFields } from './repeatState.ts';

const lunch: QuickAddItem = {
  kind: 'event',
  prefill: {
    date: '2026-08-28',
    endTime: '14:00',
    isAllDay: false,
    startTime: '13:00',
    title: 'Lunch with Sarah',
  },
};
const earlier: QuickAddItem = {
  kind: 'event',
  prefill: { ...lunch.prefill, endTime: '13:30', startTime: '12:30' },
};
const call: QuickAddItem = {
  kind: 'task',
  prefill: { date: '2026-08-25', time: '09:30', title: 'Call the bank' },
};

const BLANK: DraftExtras = { attendees: [], description: '', reminders: undefined };
const draft = (item: QuickAddItem, extras?: Partial<DraftExtras>): Draft => ({
  ...(extras ? { extras: { ...BLANK, ...extras } } : {}),
  id: 'd1',
  item,
});
const sarah = { displayName: 'Sarah Keller', email: 'sarah@example.com' };
const tom = { displayName: 'Tom Brandt', email: 'tom.brandt@example.com' };
const popups = (...minutes: ReadonlyArray<number>) =>
  EventReminders.make({
    overrides: minutes.map((offset) => ReminderOverride.make({ method: 'popup', minutes: offset })),
    useDefault: false,
  });

/** A point for the text "Figlmüller": one of the two branches, by latitude. */
const pin = (lat: number) =>
  GeoLocation.make({ lat, lng: 16.375, name: 'Figlmüller', source: 'Figlmüller' });

describe('draftChanges', () => {
  it('finds nothing between a draft and itself', () => {
    expect(draftChanges(draft(lunch), draft(lunch))).toEqual([]);
    expect(draftChanges(draft(call), draft(call))).toEqual([]);
  });

  it('says what a field read and what it reads', () => {
    expect(draftChanges(draft(lunch), draft(earlier))).toEqual([
      { field: 'time', from: '13:00–14:00', to: '12:30–13:30' },
    ]);
    expect(
      draftChanges(
        draft(lunch),
        draft({
          kind: 'event',
          prefill: { ...lunch.prefill, date: '2026-08-27', title: 'Team lunch' },
        }),
      ),
    ).toEqual([
      { field: 'title', from: 'Lunch with Sarah', to: 'Team lunch' },
      { field: 'date', from: 'Fri, Aug 28', to: 'Thu, Aug 27' },
    ]);
  });

  it('lists every field of a draft a step made', () => {
    const made = draftChanges(
      undefined,
      draft(
        { kind: 'event', prefill: { ...lunch.prefill, location: 'Figlmüller' } },
        { attendees: [sarah] },
      ),
    );
    expect(made).toEqual([
      { field: 'title', from: undefined, to: 'Lunch with Sarah' },
      { field: 'date', from: undefined, to: 'Fri, Aug 28' },
      { field: 'time', from: undefined, to: '13:00–14:00' },
      { field: 'location', from: undefined, to: 'Figlmüller' },
      {
        added: ['Sarah Keller (sarah@example.com)'],
        field: 'guests',
        from: undefined,
        removed: [],
        to: 'Sarah Keller (sarah@example.com)',
      },
    ]);
    expect([...changedFields(made)]).toEqual(['title', 'date', 'time', 'location', 'guests']);
  });

  it('reads a place set and a place cleared', () => {
    const placed: QuickAddItem = {
      kind: 'event',
      prefill: { ...lunch.prefill, location: 'Figlmüller' },
    };
    expect(draftChanges(draft(lunch), draft(placed))).toEqual([
      { field: 'location', from: undefined, to: 'Figlmüller' },
    ]);
    expect(draftChanges(draft(placed), draft(lunch))).toEqual([
      { field: 'location', from: 'Figlmüller', to: undefined },
    ]);
  });

  it('compares a repeat rule by its values, not by how it was written', () => {
    const weekly = (recurrence: Record<string, unknown>): QuickAddItem =>
      ({ kind: 'event', prefill: { ...lunch.prefill, recurrence } }) as QuickAddItem;
    expect(
      draftChanges(
        draft(weekly({ freq: 'weekly', interval: 1 })),
        draft(weekly({ byDay: [], freq: 'weekly' })),
      ),
    ).toEqual([]);
    expect(draftChanges(draft(lunch), draft(weekly({ freq: 'weekly' })))).toEqual([
      { field: 'repeat', from: undefined, to: 'repeats weekly' },
    ]);
  });

  it('names the guests that joined and left, by address', () => {
    expect(
      draftChanges(draft(lunch, { attendees: [sarah] }), draft(lunch, { attendees: [sarah, tom] })),
    ).toEqual([
      {
        added: ['Tom Brandt (tom.brandt@example.com)'],
        field: 'guests',
        from: 'Sarah Keller (sarah@example.com)',
        removed: [],
        to: 'Sarah Keller (sarah@example.com), Tom Brandt (tom.brandt@example.com)',
      },
    ]);
    expect(
      draftChanges(draft(lunch, { attendees: [sarah, tom] }), draft(lunch, { attendees: [tom] })),
    ).toEqual([
      {
        added: [],
        field: 'guests',
        from: 'Sarah Keller (sarah@example.com), Tom Brandt (tom.brandt@example.com)',
        removed: ['Sarah Keller (sarah@example.com)'],
        to: 'Tom Brandt (tom.brandt@example.com)',
      },
    ]);
  });

  it('tells two guests of one name apart by address, and marks only the one that joined', () => {
    const tomToo = { displayName: 'Tom Brandt', email: 'tom@example.org' };
    const before = draft(lunch, { attendees: [tom] });
    const after = draft(lunch, { attendees: [tom, tomToo] });
    expect(cardLines(after, draftChanges(before, after)).at(-1)).toEqual({
      added: ['Tom Brandt (tom@example.org)'],
      changed: true,
      field: 'guests',
      names: ['Tom Brandt (tom.brandt@example.com)', 'Tom Brandt (tom@example.org)'],
      text: 'Tom Brandt (tom.brandt@example.com), Tom Brandt (tom@example.org)',
      was: 'Tom Brandt (tom.brandt@example.com)',
    });
  });

  it('takes the same guests in another order, or another case, as no change', () => {
    expect(
      draftChanges(
        draft(lunch, { attendees: [sarah, tom] }),
        draft(lunch, { attendees: [{ email: 'TOM.Brandt@example.com ' }, sarah] }),
      ),
    ).toEqual([]);
  });

  it('reads the notes of the kind the draft is, and not their surrounding space', () => {
    expect(
      draftChanges(
        draft(lunch, { description: 'Bring the menu' }),
        draft(lunch, { description: 'Bring the menu\n' }),
      ),
    ).toEqual([]);
    expect(draftChanges(draft(lunch), draft(lunch, { description: 'Bring the menu' }))).toEqual([
      { field: 'notes', from: undefined, to: 'Bring the menu' },
    ]);
    expect(
      draftChanges(draft(call, { taskNotes: 'IBAN' }), draft(call, { taskNotes: '' })),
    ).toEqual([{ field: 'notes', from: 'IBAN', to: undefined }]);
  });

  it('takes untouched notifications and the calendar default as the same', () => {
    expect(
      draftChanges(
        draft(lunch),
        draft(lunch, { reminders: EventReminders.make({ overrides: [], useDefault: true }) }),
      ),
    ).toEqual([]);
  });

  it('reads notifications in their stored form', () => {
    expect(
      draftChanges(
        draft(lunch, { reminders: popups(30, 10) }),
        draft(lunch, { reminders: popups(10, 30, 30) }),
      ),
    ).toEqual([]);
    expect(draftChanges(draft(lunch), draft(lunch, { reminders: popups(60) }))).toEqual([
      { field: 'reminders', from: 'Calendar default', to: '1 hour before' },
    ]);
    expect(
      draftChanges(draft(lunch, { reminders: popups(60) }), draft(lunch, { reminders: popups() })),
    ).toEqual([{ field: 'reminders', from: '1 hour before', to: 'None' }]);
  });

  it('names a picked calendar or list, and takes a draft the form never held as no pick', () => {
    const names = { calendar: (key: string) => (key === 'a:work' ? 'Work' : 'Personal') };
    expect(
      draftChanges(
        draft(lunch, { calendarKey: 'a:personal' }),
        draft(lunch, { calendarKey: 'a:work' }),
        names,
      ),
    ).toEqual([{ field: 'calendar', from: 'Personal', to: 'Work' }]);
    expect(draftChanges(draft(lunch), draft(lunch, { calendarKey: 'a:work' }), names)).toEqual([]);
    expect(
      draftChanges(draft(call, { listKey: 'a:errands' }), draft(call, { listKey: 'a:home' })),
    ).toEqual([{ field: 'list', from: 'a:errands', to: 'a:home' }]);
  });

  it('counts a pin as part of a place: another point under the same text, or none', () => {
    const there: QuickAddItem = {
      kind: 'event',
      prefill: { ...lunch.prefill, location: 'Figlmüller' },
    };
    const wollzeile = draft(there, { geo: pin(48.209) });
    // The text reads the same, so there is no old reading to show beside it.
    expect(draftChanges(wollzeile, draft(there, { geo: pin(48.212) }))).toEqual([
      { field: 'location', from: undefined, to: 'Figlmüller' },
    ]);
    expect(draftChanges(wollzeile, draft(there, {}))).toEqual([
      { field: 'location', from: undefined, to: 'Figlmüller' },
    ]);
    expect(draftChanges(wollzeile, draft(there, { geo: pin(48.209) }))).toEqual([]);
    // Coordinates that no longer match the text are no pin of it.
    const stale = GeoLocation.make({ lat: 1, lng: 2, source: 'Somewhere else' });
    expect(draftChanges(draft(there, {}), draft(there, { geo: stale }))).toEqual([]);
  });

  it('says a to-do lost its day, and what a reminder holds beyond one', () => {
    expect(draftChanges(draft(call), draft(call, { undated: true }))).toEqual([
      { field: 'date', from: 'Tue, Aug 25', to: 'No due date' },
    ]);
    // A row that only names the draft says the same: its day is a placeholder.
    expect(describeDraft(draft(call, { undated: true }))).toBe('No due date');
    expect(describeDraft(draft(call))).toContain('Tue, Aug 25');
    const fields = { alarms: [], repeat: seedRepeatFields(undefined), url: '' };
    expect(
      draftChanges(
        draft(call, { reminder: fields }),
        draft(call, {
          reminder: { ...fields, alarms: [-15], priority: 'high', url: 'https://example.com' },
        }),
      ),
    ).toEqual([
      { field: 'priority', from: 'None', to: 'High' },
      { field: 'alert', from: 'None', to: '15 minutes before' },
      { field: 'url', from: undefined, to: 'https://example.com' },
    ]);
  });

  it('says a draft became the other kind', () => {
    expect(draftChanges(draft(lunch), draft(call))[0]).toEqual({
      field: 'kind',
      from: 'Event',
      to: 'To-do',
    });
  });

  it('reads a day the form holds half typed as typed, without throwing', () => {
    const halfTyped: QuickAddItem = { kind: 'event', prefill: { ...lunch.prefill, date: '' } };
    expect(draftChanges(draft(lunch), draft(halfTyped))).toEqual([
      { field: 'date', from: 'Fri, Aug 28', to: '' },
    ]);
    expect(draftChanges(draft(halfTyped), draft(halfTyped))).toEqual([]);
  });
});

/** A card's notes line, the card being of the step from `before` (of no step without it). */
const notesLine = (after: Draft, before?: Draft) =>
  cardLines(after, before ? draftChanges(before, after) : []).filter(
    (line) => line.field === 'notes',
  );

describe('cardLines', () => {
  it('lists the day and the hours, and beyond them only what there is', () => {
    expect(cardLines(draft(lunch))).toEqual([
      { changed: false, field: 'date', text: 'Fri, Aug 28' },
      { changed: false, field: 'time', text: '13:00–14:00' },
    ]);
    expect(cardLines(draft(call)).map((line) => line.text)).toEqual(['Tue, Aug 25', '09:30']);
    // On a list that keeps a due day only, the time it carries is not
    // shown: it is not saved.
    const dayOnly = { alerts: false, guests: true, repeat: false, time: false };
    expect(cardLines(draft(call), [], dayOnly).map((line) => line.text)).toEqual(['Tue, Aug 25']);
    expect(describeDraft(draft(call), dayOnly)).toBe('Tue, Aug 25');
    expect(cardLines(draft(lunch), [], dayOnly).map((line) => line.field)).toEqual([
      'date',
      'time',
    ]);
    // On a calendar that takes no guest list, the guests a first phrase
    // invited are not listed: they are not written.
    const invited = draft(lunch, { attendees: [sarah] });
    expect(cardLines(invited).map((line) => line.field)).toEqual(['date', 'time', 'guests']);
    expect(
      cardLines(invited, [], { alerts: true, guests: false, repeat: true, time: true }).map(
        (line) => line.field,
      ),
    ).toEqual(['date', 'time']);
    // Nor are a to-do's alerts where only a due day is kept.
    const alerted = draft(call, {
      reminder: { alarms: [-10], repeat: seedRepeatFields(undefined), url: '' },
    });
    expect(cardLines(alerted).map((line) => line.field)).toEqual(['date', 'time', 'alert']);
    expect(cardLines(alerted, [], dayOnly).map((line) => line.field)).toEqual(['date']);
    // Every alert is listed, not only the form's first.
    const twice = draft(call, {
      reminder: { alarms: [-10, -60], repeat: seedRepeatFields(undefined), url: '' },
    });
    expect(cardLines(twice).find((line) => line.field === 'alert')?.text).toBe(
      '10 minutes before, 1 hour before',
    );
    expect(draftChanges(alerted, twice)).toEqual([
      { field: 'alert', from: '10 minutes before', to: '10 minutes before, 1 hour before' },
    ]);
    // A to-do without a time has no line for one.
    expect(
      cardLines(draft({ kind: 'task', prefill: { date: '2026-08-25', title: 'Call' } })).map(
        (line) => line.field,
      ),
    ).toEqual(['date']);
  });

  it('marks what the step changed, with what it read before', () => {
    const before = draft(lunch, { attendees: [sarah] });
    const after = draft(
      { kind: 'event', prefill: { ...earlier.prefill, location: 'Figlmüller' } },
      { attendees: [sarah, tom], description: 'Bring the menu', reminders: popups(60) },
    );
    expect(cardLines(after, draftChanges(before, after))).toEqual([
      { changed: false, field: 'date', text: 'Fri, Aug 28' },
      { changed: true, field: 'time', text: '12:30–13:30', was: '13:00–14:00' },
      { changed: true, field: 'location', text: 'Figlmüller' },
      {
        added: ['Tom Brandt (tom.brandt@example.com)'],
        changed: true,
        field: 'guests',
        names: ['Sarah Keller (sarah@example.com)', 'Tom Brandt (tom.brandt@example.com)'],
        text: 'Sarah Keller (sarah@example.com), Tom Brandt (tom.brandt@example.com)',
        was: 'Sarah Keller (sarah@example.com)',
      },
      { changed: true, field: 'reminders', text: '1 hour before', was: 'Calendar default' },
      { changed: true, field: 'notes', text: 'Bring the menu' },
    ]);
  });

  it('says what a step took away, which an unchanged card leaves out', () => {
    const placed = draft(
      { kind: 'event', prefill: { ...lunch.prefill, location: 'Figlmüller' } },
      { attendees: [sarah] },
    );
    const bare = draft(lunch, { attendees: [] });
    expect(
      cardLines(bare, draftChanges(placed, bare))
        .filter((line) => line.changed)
        .map((line) => [line.field, line.text, line.was]),
    ).toEqual([
      ['location', 'No place', 'Figlmüller'],
      ['guests', 'No guests', 'Sarah Keller (sarah@example.com)'],
    ]);
    expect(cardLines(bare).map((line) => line.field)).toEqual(['date', 'time']);
  });

  it('reads what a step added under notes already there, not the notes from their start', () => {
    // A capture's notes are a whole mail and a card has two lines for
    // them: a note added under the mail would never be seen.
    const mail = 'Hi all,\n\nthe offsite is confirmed.\nSee you there';
    const captured = draft(lunch, { description: mail });
    const noted = draft(lunch, { description: `${mail}\nBring the slides` });
    expect(notesLine(noted, captured)).toEqual([
      { changed: true, field: 'notes', text: '… Bring the slides' },
    ]);
    // A to-do's own notes read the same way.
    expect(
      notesLine(
        draft(call, { taskNotes: `${mail}\nBring the slides` }),
        draft(call, { taskNotes: mail }),
      ),
    ).toEqual([{ changed: true, field: 'notes', text: '… Bring the slides' }]);
    // Notes rewritten read whole, beside what they were; so do notes that only begin alike.
    const rewritten = draft(lunch, { description: 'Bring the slides' });
    expect(notesLine(rewritten, captured)).toEqual([
      { changed: true, field: 'notes', text: 'Bring the slides', was: mail },
    ]);
    const longer = draft(lunch, { description: `${mail}s` });
    expect(notesLine(longer, captured)).toEqual([
      { changed: true, field: 'notes', text: `${mail}s`, was: mail },
    ]);
    // The card of a step that left the notes alone starts where they start.
    expect(notesLine(noted)).toEqual([
      { changed: false, field: 'notes', text: `${mail}\nBring the slides` },
    ]);
  });

  it('lists a reminder’s own fields once it has them', () => {
    const fields = {
      alarms: [-15],
      priority: 'high' as const,
      repeat: seedRepeatFields({ freq: 'weekly' }),
      url: '',
    };
    const weekly: QuickAddItem = {
      kind: 'task',
      prefill: { ...call.prefill, recurrence: { freq: 'weekly' } },
    };
    expect(
      cardLines(draft(weekly, { reminder: fields })).map((line) => [line.field, line.text]),
    ).toEqual([
      ['date', 'Tue, Aug 25'],
      ['time', '09:30'],
      ['repeat', 'Repeats weekly'],
      ['priority', 'High'],
      ['alert', '15 minutes before'],
    ]);
  });

  it('reads a to-do’s repeat from its item, and shows none where its list keeps none', () => {
    const plain = { kind: 'task' as const, prefill: { date: '2026-08-31', title: 'Water' } };
    const weekly: QuickAddItem = {
      kind: 'task',
      prefill: { ...plain.prefill, recurrence: { freq: 'weekly' } },
    };
    // The first phrase gave it, though the form never held the draft.
    expect(cardLines(draft(weekly)).map((line) => line.text)).toEqual([
      'Mon, Aug 31',
      'Repeats weekly',
    ]);
    expect(draftChanges(draft(plain), draft(weekly))).toEqual([
      { field: 'repeat', from: undefined, to: 'repeats weekly' },
    ]);
    expect(summarizeChange(plain, weekly)).toBe('→ repeats weekly');
    // On a list that keeps a due day only it is not saved, so not shown.
    const dayOnly = { alerts: false, guests: true, repeat: false, time: false };
    expect(cardLines(draft(weekly), [], dayOnly).map((line) => line.field)).toEqual(['date']);
  });
});
