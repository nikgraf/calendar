import { EventReminders, GeoLocation, ReminderOverride, Temporal } from '@calendar/core';
import { describe, expect, it } from 'vite-plus/test';
import { eventFormReducer, openEventForm } from './eventForm.ts';
import { seedRepeatFields } from './repeatState.ts';
import {
  accounts,
  at,
  calendars,
  event,
  eventEditor,
  guest,
  occurrence,
  phrase,
  TIME_ZONE,
  UNREAD,
  weekly,
} from './testing/eventEditor.ts';

const popup = (minutes: number) => ReminderOverride.make({ method: 'popup', minutes });
const email = (minutes: number) => ReminderOverride.make({ method: 'email', minutes });
const reminders = (...overrides: ReadonlyArray<ReminderOverride>) =>
  EventReminders.make({ overrides, useDefault: false });
const place = (source: string, lat = 48.2) => GeoLocation.make({ lat, lng: 16.37, source });

const adding = (minutes: number) => ({ kind: 'reminder-added', minutes }) as const;

/** Whether a form opened so counts its times as chosen. */
const chosen = (seed: Parameters<typeof eventEditor>[0]) =>
  eventEditor(seed).read().values.timeChosen;

/** An invitation in an account's calendar, as the form reads the user's own row in it. */
const invited = (accountId: string, ...emails: ReadonlyArray<string>) =>
  eventEditor({
    event: event({
      accountId,
      attendees: emails.map((address) => guest(address, { responseStatus: 'tentative' })),
      calendarId: accountId === 'work' ? 'team' : 'home',
    }),
  }).read();

/** A stored event with the user's own reply. */
const answered = (responseStatus: 'accepted' | 'declined' | 'needsAction') =>
  event({ attendees: [guest('ada@example.com', { responseStatus })] });

describe('the calendar a new event opens in', () => {
  it('is the one Settings names, unless the seed names one', () => {
    const settings = {
      calendar: { calendarId: 'team', email: 'ada.work@example.com', kind: 'google' },
    } as const;
    const world = { lastUsedKey: 'ada:side', settings };
    expect(eventEditor({}, world).read().calendarKey).toBe('work:team');
    expect(eventEditor({ calendarKey: 'mac:local' }, world).read().calendarKey).toBe('mac:local');
  });

  it('is the last one used, then the first that takes events', () => {
    expect(eventEditor({}, { lastUsedKey: 'ada:side' }).read().calendarKey).toBe('ada:side');
    expect(eventEditor({}, { lastUsedKey: 'work:shared' }).read().calendarKey).toBe('ada:home');
  });

  it('is a stored event’s own, whatever else was used', () => {
    const editor = eventEditor({ event: event() }, { lastUsedKey: 'ada:side' });
    expect(editor.read().calendarKey).toBe('ada:home');
  });
});

describe('whether the times were chosen', () => {
  it('is no for a day or an hour clicked: the editor filled the rest in', () => {
    expect(chosen({})).toBe(false);
    expect(chosen({ initialHour: 14 })).toBe(false);
    expect(chosen({ initialAllDay: { endDate: '2027-03-11' } })).toBe(false);
  });

  it('is yes for a stored event, a slot drawn and a phrase', () => {
    expect(chosen({ event: event() })).toBe(true);
    expect(chosen({ initialTimes: { endTime: '11:30', startTime: '10:15' } })).toBe(true);
    expect(chosen({ prefill: phrase() })).toBe(true);
  });

  it('is yes once the times are set, and stays no for a new title or day', () => {
    const editor = eventEditor();
    editor.edit({ kind: 'title', title: 'Tea' }, { date: '2027-03-12', kind: 'date' });
    expect(editor.read().values.timeChosen).toBe(false);
    for (const edit of [
      { kind: 'start-time', time: '10:00' },
      { kind: 'end-time', time: '12:00' },
      { isAllDay: true, kind: 'all-day' },
      { kind: 'shifted', shift: { days: 0, kind: 'move', minutes: 30 } },
    ] as const) {
      const one = eventEditor();
      one.edit(edit);
      expect(one.read().values.timeChosen).toBe(true);
    }
  });

  it('is told apart from a time a phrase only implied, until one is set', () => {
    const editor = eventEditor({ prefill: phrase({ assumedTime: true }) });
    expect(editor.read()).toMatchObject({ assumedTime: true, prefill: { assumedTime: true } });
    expect(editor.read().values.timeChosen).toBe(true);
    editor.edit({ kind: 'start-time', time: '12:30' });
    expect(editor.read().assumedTime).toBe(false);
    expect(editor.read().prefill).not.toHaveProperty('assumedTime');
    editor.edit({ kind: 'phrase', prefill: phrase({ assumedTime: true }) });
    expect(editor.read().assumedTime).toBe(true);
  });
});

describe('the user’s own row among the guests', () => {
  it('is the one with the email of the event’s own account', () => {
    expect(invited('work', 'bea@example.com', 'ada.work@example.com')).toMatchObject({
      canRsvp: true,
      ownAttendee: { email: 'ada.work@example.com' },
      rsvp: 'tentative',
    });
  });

  it('is not the one with the email of another account of theirs', () => {
    expect(invited('work', 'ada@example.com')).toMatchObject({ canRsvp: false, rsvp: undefined });
    expect(invited('ada', 'ada.work@example.com').ownAttendee).toBeUndefined();
  });

  it('is the one marked as them, whatever its email', () => {
    const attendees = [guest('alias@example.com', { isSelf: true, responseStatus: 'accepted' })];
    expect(eventEditor({ event: event({ attendees }) }).read()).toMatchObject({
      canRsvp: true,
      rsvp: 'accepted',
    });
  });
});

describe('the days of the form', () => {
  it('move together, the end by as much as the start', () => {
    const editor = eventEditor({
      event: event({ endUtc: at('2027-03-12T09:00'), startUtc: at('2027-03-10T10:00') }),
    });
    editor.edit({ date: '2027-04-30', kind: 'date' });
    expect(editor.read()).toMatchObject({ date: '2027-04-30', endDate: '2027-05-02' });
  });

  it('keep their length over a start field emptied on the way', () => {
    const editor = eventEditor();
    editor.edit({ date: '2027-03-13', kind: 'end-date' }, { date: '', kind: 'date' });
    expect(editor.read()).toMatchObject({ date: '', endDate: '2027-03-13' });
    editor.edit({ date: '2027-04-01', kind: 'date' });
    expect(editor.read()).toMatchObject({ date: '2027-04-01', endDate: '2027-04-04' });
  });

  it('keep their length over an end field emptied on the way', () => {
    const editor = eventEditor();
    editor.edit(
      { date: '2027-03-13', kind: 'end-date' },
      { date: '', kind: 'end-date' },
      { date: '2027-04-01', kind: 'date' },
    );
    expect(editor.read().endDate).toBe('2027-04-04');
  });

  it('are one day again after a slot or a task’s, which the next move keeps', () => {
    const slot = { date: '2027-03-20', endTime: '09:30', startTime: '09:00' };
    const editor = eventEditor({ initialAllDay: { endDate: '2027-03-12' } });
    editor.edit({ kind: 'error', message: 'Refused.' }, { kind: 'slot', slot });
    expect(editor.read()).toMatchObject({
      ...slot,
      endDate: '2027-03-20',
      error: null,
      isAllDay: false,
    });
    editor.edit({ date: '', kind: 'date' }, { date: '2027-03-22', kind: 'date' });
    expect(editor.read().endDate).toBe('2027-03-22');
  });

  it('follow a drag, its times too', () => {
    const editor = eventEditor({ initialTimes: { endTime: '23:30', startTime: '22:00' } });
    editor.edit(
      { kind: 'error', message: 'Refused.' },
      { kind: 'shifted', shift: { days: 1, kind: 'move', minutes: 60 } },
    );
    expect(editor.read()).toMatchObject({
      date: '2027-03-11',
      endDate: '2027-03-12',
      endTime: '00:30',
      error: null,
      startTime: '23:00',
    });
  });

  it('dragged in the all-day lane choose no time', () => {
    const editor = eventEditor({ initialAllDay: { endDate: '2027-03-11' } });
    editor.edit({ kind: 'shifted', shift: { days: 2, kind: 'move', minutes: 0 } });
    expect(editor.read()).toMatchObject({ date: '2027-03-12', endDate: '2027-03-13' });
    expect(editor.read().values.timeChosen).toBe(false);
  });

  it('stay when a drag starts from a field that names no day', () => {
    const editor = eventEditor();
    editor.edit(
      { date: '', kind: 'date' },
      { kind: 'error', message: 'Refused.' },
      { kind: 'shifted', shift: { days: 1, kind: 'move', minutes: 0 } },
    );
    expect(editor.read()).toMatchObject({ date: '', error: 'Refused.' });
  });

  it('measure an hour for all-day, else the span', () => {
    expect(eventEditor({ initialAllDay: { endDate: '2027-03-12' } }).read().durationMinutes).toBe(
      60,
    );
    expect(
      eventEditor({ initialTimes: { endTime: '11:30', startTime: '10:15' } }).read()
        .durationMinutes,
    ).toBe(75);
  });
});

describe('the scope of an occurrence’s edit', () => {
  it('puts the calendar back unless all events are edited: a series moves whole', () => {
    const editor = eventEditor({ event: occurrence(), initialScope: 'series' });
    editor.edit({ calendarKey: 'work:team', kind: 'calendar' });
    expect(editor.read()).toMatchObject({ calendarKey: 'work:team', canMoveCalendar: true });
    editor.edit({ kind: 'scope', scope: 'following' });
    expect(editor.read()).toMatchObject({ calendarKey: 'ada:home', canMoveCalendar: false });
    editor.edit({ calendarKey: 'work:team', kind: 'calendar' }, { kind: 'scope', scope: 'series' });
    expect(editor.read().calendarKey).toBe('work:team');
  });

  it('leaves a new event’s calendar alone', () => {
    const editor = eventEditor();
    editor.edit(
      { calendarKey: 'work:team', kind: 'calendar' },
      { kind: 'scope', scope: 'instance' },
    );
    expect(editor.read().calendarKey).toBe('work:team');
  });
});

describe('the guests', () => {
  it('leave rooms out, and are added once each', () => {
    const attendees = [
      guest('bea@example.com', { displayName: 'Bea' }),
      guest('room@example.com', { isResource: true }),
    ];
    const editor = eventEditor({ event: event({ attendees }) });
    expect(editor.read().attendees).toEqual([{ displayName: 'Bea', email: 'bea@example.com' }]);
    editor.edit(
      { attendee: { email: ' BEA@example.com ' }, kind: 'guest-added' },
      { attendee: { email: '  ' }, kind: 'guest-added' },
      { attendee: { email: ' cy@example.com ' }, kind: 'guest-added' },
    );
    expect(editor.read().attendees.map((one) => one.email)).toEqual([
      'bea@example.com',
      'cy@example.com',
    ]);
    editor.edit({ email: 'Bea@Example.com', kind: 'guest-removed' });
    expect(editor.read().attendees.map((one) => one.email)).toEqual(['cy@example.com']);
  });

  it('count a whole address still in the field for whatever reads the form', () => {
    const editor = eventEditor();
    editor.edit({ kind: 'guest-text', text: 'cy@example.com,' });
    const { attendees, extras, values } = editor.read();
    expect(attendees).toEqual([]);
    expect(extras.attendees).toEqual([{ email: 'cy@example.com' }]);
    expect(values.attendees).toEqual([{ email: 'cy@example.com' }]);
  });
});

describe('the notifications', () => {
  it('are the calendar’s default for a new event, and none on the Mac’s', () => {
    expect(eventEditor().read()).toMatchObject({
      calendarDefaultReminders: [10],
      canUseDefaultReminders: true,
      reminders: { overrides: [], useDefault: true },
    });
    expect(eventEditor({ calendarKey: 'mac:local' }).read()).toMatchObject({
      calendarDefaultReminders: [],
      canUseDefaultReminders: false,
      reminders: { overrides: [], useDefault: false },
    });
  });

  it('show a stored event’s default as its popups on a calendar without one, and edit from there', () => {
    const editor = eventEditor({ event: event() });
    editor.edit({ calendarKey: 'mac:local', kind: 'calendar' });
    expect(editor.read().reminders).toEqual(reminders(popup(10)));
    // Only shown: back on its calendar the event still defers to it.
    editor.edit({ calendarKey: 'ada:home', kind: 'calendar' });
    expect(editor.read().reminders.useDefault).toBe(true);
    editor.edit(
      { calendarKey: 'mac:local', kind: 'calendar' },
      { kind: 'reminder-added', minutes: 30 },
      { calendarKey: 'ada:home', kind: 'calendar' },
    );
    expect(editor.read().reminders).toEqual(reminders(popup(10), popup(30)));
  });

  it('take a popup once, up to Google’s five', () => {
    const editor = eventEditor({ event: event({ reminders: reminders(email(10)) }) });
    editor.edit(adding(10), adding(10), adding(20));
    expect(editor.read().reminders).toEqual(reminders(email(10), popup(10), popup(20)));
    editor.edit(adding(30), adding(40), adding(50));
    expect(editor.read().reminders.overrides).toHaveLength(5);
  });

  it('change and go by their place in the list', () => {
    const editor = eventEditor({ event: event({ reminders: reminders(email(10), popup(20)) }) });
    editor.edit({ index: 0, kind: 'reminder-moved', minutes: 45 });
    expect(editor.read().reminders).toEqual(reminders(email(45), popup(20)));
    editor.edit({ index: 0, kind: 'reminder-removed' });
    expect(editor.read().reminders).toEqual(reminders(popup(20)));
  });

  it('go back to the calendar’s default, and to what they were', () => {
    const own = reminders(popup(20));
    const editor = eventEditor({ event: event({ reminders: own }) });
    editor.edit({ kind: 'reminders-default', useDefault: true });
    expect(editor.read().reminders.useDefault).toBe(true);
    editor.edit({ kind: 'reminders-default', useDefault: false });
    expect(editor.read().reminders).toEqual(own);
  });
});

describe('the place', () => {
  it('is looked up for the text the editor was given, never for one typed', () => {
    const editor = eventEditor({ prefill: phrase({ location: 'Café Example' }) });
    expect(editor.read().lookedUp).toBe('Café Example');
    editor.edit({ kind: 'location', text: 'Café Example 2' });
    expect(editor.read().lookedUp).toBe('');
    editor.edit({ kind: 'location', text: 'Café Example' });
    expect(editor.read().lookedUp).toBe('Café Example');
  });

  it('keeps its pin for when the text is back', () => {
    const geo = place('Café Example');
    const editor = eventEditor({ event: event({ geo, location: 'Café Example' }) });
    expect(editor.read()).toMatchObject({ extras: { geo }, lookedUp: '', mapGeo: geo });
    editor.edit({ kind: 'location', text: 'Elsewhere' });
    expect(editor.read()).toMatchObject({ extras: { geo: undefined }, mapGeo: undefined });
    editor.edit({ kind: 'location', text: 'café example ' });
    expect(editor.read().mapGeo).toBe(geo);
  });

  it('comes with the row picked, once it is found', async () => {
    const editor = eventEditor();
    const found = editor.pick('Café Example');
    expect(editor.read()).toMatchObject({ location: 'Café Example', mapLoading: true });
    await found(place('Café Example'));
    expect(editor.read()).toMatchObject({
      mapGeo: place('Café Example'),
      mapLoading: false,
    });
  });

  it('stays a text where nothing is found', async () => {
    const editor = eventEditor();
    await editor.pick('Café Example')(null);
    expect(editor.read()).toMatchObject({
      location: 'Café Example',
      mapGeo: undefined,
      mapLoading: false,
    });
  });

  it('is the last one picked, whichever answers last', async () => {
    const editor = eventEditor();
    const first = editor.pick('Café Example');
    const second = editor.pick('Café Example');
    await second(place('Café Example', 2));
    await first(place('Café Example', 1));
    expect(editor.read().mapGeo?.lat).toBe(2);
  });

  it('is looked for until the last pick is found, or the text is kept as said', async () => {
    // The first answer took the map away until the second one was there.
    const editor = eventEditor();
    const first = editor.pick('Café Example');
    const second = editor.pick('Old Town Hall');
    await first(place('Café Example'));
    expect(editor.read().mapLoading).toBe(true);
    await second(place('Old Town Hall'));
    expect(editor.read()).toMatchObject({ mapGeo: place('Old Town Hall'), mapLoading: false });

    editor.pick('Café Example');
    editor.edit({ kind: 'as-said', text: 'Café Example' });
    expect(editor.read().mapLoading).toBe(false);
  });

  it('is what a chip or “as said” made it, not what an earlier pick finds', async () => {
    const editor = eventEditor();
    const late = editor.pick('Café Example');
    editor.edit({ kind: 'as-said', text: 'Café Example' });
    await late(place('Café Example'));
    expect(editor.read()).toMatchObject({
      extras: { geo: undefined, locationAsSaid: 'Café Example' },
      lookedUp: '',
      mapGeo: undefined,
    });
    const later = editor.pick('Café Example');
    editor.edit({ kind: 'place', place: place('Café Example', 3) });
    await later(place('Café Example', 1));
    expect(editor.read()).toMatchObject({
      extras: { locationAsSaid: undefined },
      mapGeo: { lat: 3 },
    });
  });

  it('keeps the pin of a text the field reads by the time the pick is found', async () => {
    const editor = eventEditor();
    const late = editor.pick('Café Example');
    editor.edit({
      extras: {
        attendees: [],
        description: '',
        geo: place('Old Town Hall'),
        reminders: undefined,
      },
      kind: 'draft',
      typing: false,
    });
    editor.edit({ kind: 'location', text: 'Old Town Hall' });
    await late(place('Café Example'));
    expect(editor.read().mapGeo).toEqual(place('Old Town Hall'));
  });
});

describe('a phrase', () => {
  const said = phrase({
    endDate: '2027-03-13',
    location: 'Café Example',
    recurrence: { byDay: [{ weekday: 'FR' }], freq: 'weekly' },
  });

  it('takes over all a phrase can say, and nothing else', () => {
    const editor = eventEditor({ event: event({ description: 'Bring cake' }) });
    editor.edit(
      { attendee: { email: 'cy@example.com' }, kind: 'guest-added' },
      { kind: 'error', message: 'Refused.' },
      { kind: 'phrase', prefill: said },
    );
    expect(editor.read()).toMatchObject({
      attendees: [{ email: 'cy@example.com' }],
      description: 'Bring cake',
      endDate: '2027-03-13',
      error: null,
      lookedUp: 'Café Example',
      prefill: { ...said, recurrence: { ...said.recurrence, interval: 1 } },
    });
    editor.edit({ kind: 'phrase', prefill: phrase() });
    expect(editor.read()).toMatchObject({ location: '', repeatFields: { repeat: 'none' } });
  });

  it('keeps a repeat typed as the rule it says', () => {
    const editor = eventEditor({ prefill: said });
    editor.edit(
      { edit: { kind: 'set', to: { interval: '1.0' } }, kind: 'repeat' },
      { kind: 'phrase', prefill: said },
    );
    expect(editor.read().repeatFields.interval).toBe('1.0');
    editor.edit({
      kind: 'phrase',
      prefill: { ...said, recurrence: { freq: 'weekly', interval: 2 } },
    });
    expect(editor.read().repeatFields).toEqual(seedRepeatFields({ freq: 'weekly', interval: 2 }));
  });
});

describe('another draft in the form', () => {
  const extras = {
    attendees: [{ email: 'cy@example.com' }],
    calendarKey: 'work:team',
    description: 'Bring cake',
    geo: place('Café Example'),
    locationAsSaid: 'Old Town Hall',
    reminders: reminders(popup(20), popup(20)),
    url: 'https://example.com/menu',
    visibility: 'private' as const,
  };

  it('brings what it held, its calendar while that takes events', () => {
    const editor = eventEditor();
    editor.edit(
      { extras, kind: 'draft', typing: false },
      { kind: 'location', text: 'Old Town Hall' },
    );
    expect(editor.read()).toMatchObject({
      attendees: extras.attendees,
      calendarKey: 'work:team',
      description: 'Bring cake',
      extras: {
        locationAsSaid: 'Old Town Hall',
        url: extras.url,
        visibility: 'private',
      },
      reminders: reminders(popup(20)),
    });
    editor.edit({
      extras: { ...extras, calendarKey: 'work:shared' },
      kind: 'draft',
      typing: false,
    });
    expect(editor.read().calendarKey).toBe('work:team');
  });

  it('starts clean when the form never held it', () => {
    const editor = eventEditor();
    editor.edit(
      { extras, kind: 'draft', typing: false },
      { kind: 'guest-text', text: 'dee@exam' },
      { extras: undefined, kind: 'draft', typing: false },
    );
    expect(editor.read()).toMatchObject({
      attendees: [],
      calendarKey: 'work:team',
      description: '',
      extras: {
        geo: undefined,
        locationAsSaid: undefined,
        reminders: undefined,
        url: undefined,
        visibility: undefined,
      },
      guestText: '',
      reminders: { overrides: [], useDefault: true },
    });
    editor.edit(
      { extras: { ...extras, calendarKey: 'mac:local' }, kind: 'draft', typing: false },
      { extras: undefined, kind: 'draft', typing: false },
    );
    expect(editor.read()).toMatchObject({
      calendarKey: 'mac:local',
      reminders: { overrides: [], useDefault: false },
    });
  });

  it('leaves a stored event what it opened with, not nothing', () => {
    const own = reminders(popup(45));
    const editor = eventEditor({
      event: event({ attendees: [guest('bea@example.com')], reminders: own }),
    });
    editor.edit(
      { extras, kind: 'draft', typing: false },
      { extras: undefined, kind: 'draft', typing: false },
    );
    expect(editor.read()).toMatchObject({
      attendees: [{ email: 'bea@example.com' }],
      reminders: own,
    });
  });

  it('leaves the text of a guest being typed', () => {
    const editor = eventEditor();
    editor.edit(
      { kind: 'guest-text', text: 'cy@example.co' },
      {
        extras: { ...extras, attendees: [{ email: 'cy@example.co' }] },
        kind: 'draft',
        typing: true,
      },
    );
    expect(editor.read()).toMatchObject({ attendees: [], guestText: 'cy@example.co' });
    editor.edit({ extras: { ...extras, attendees: [] }, kind: 'draft', typing: true });
    expect(editor.read()).toMatchObject({ attendees: [], guestText: '' });
  });
});

describe('a task’s fields in the form', () => {
  const values = {
    attendees: [],
    date: '2027-03-15',
    defaultReminderMinutes: [],
    description: 'From the task',
    endTime: '18:00',
    isAllDay: false,
    reminders: reminders(popup(5)),
    startTime: '17:00',
    timeChosen: false,
    title: 'Call the bank',
    url: 'https://example.com/bank',
  };

  it('replace its own, but for guests and location', () => {
    const editor = eventEditor({
      initialAllDay: { endDate: '2027-03-12' },
      prefill: phrase({ assumedTime: true, location: 'Café Example' }),
    });
    editor.edit(
      { attendee: { email: 'cy@example.com' }, kind: 'guest-added' },
      { keepTimes: false, kind: 'adopted', values },
    );
    expect(editor.read()).toMatchObject({
      assumedTime: false,
      attendees: [{ email: 'cy@example.com' }],
      date: '2027-03-15',
      description: 'From the task',
      endDate: '2027-03-15',
      extras: { reminders: reminders(popup(5)), url: 'https://example.com/bank' },
      location: 'Café Example',
      startTime: '17:00',
      title: 'Call the bank',
      values: { timeChosen: false },
    });
  });

  it('leave days and times that came from here', () => {
    const editor = eventEditor({ initialTimes: { endTime: '11:30', startTime: '10:15' } });
    editor.edit({ keepTimes: true, kind: 'adopted', values });
    expect(editor.read()).toMatchObject({
      date: '2027-03-10',
      startTime: '10:15',
      title: 'Call the bank',
      values: { timeChosen: true },
    });
  });

  it('bring the rule as typed, else as its lines read', () => {
    const editor = eventEditor();
    const lines = { ...values, recurrence: ['RRULE:FREQ=DAILY;INTERVAL=3'] };
    editor.edit({ keepTimes: false, kind: 'adopted', values: lines });
    expect(editor.read().prefill.recurrence).toEqual({ freq: 'daily', interval: 3 });
    editor.edit({
      keepTimes: false,
      kind: 'adopted',
      values: { ...lines, repeat: { freq: 'weekly', interval: 2 } },
    });
    expect(editor.read().prefill.recurrence).toEqual({ freq: 'weekly', interval: 2 });
  });
});

describe('a stored event that changes under the form', () => {
  it('shows a reply given elsewhere, and the one given here until then', () => {
    const editor = eventEditor({ event: answered('needsAction') });
    editor.edit({ kind: 'rsvp', response: 'tentative' });
    // The row is read again, its reply the same as before.
    editor.now({ existing: answered('needsAction') });
    expect(editor.read().rsvp).toBe('tentative');
    editor.now({ existing: answered('declined') });
    expect(editor.read().rsvp).toBe('declined');
  });

  it('seeds the repeat once its series is read, and edits made since stay', () => {
    const editor = eventEditor({ event: occurrence() }, { facts: { master: UNREAD } });
    expect(editor.read()).toMatchObject({
      masterSeries: undefined,
      repeatFields: { repeat: 'none' },
      repeatLoaded: false,
      ruleAnswered: false,
    });
    editor.now({ master: weekly() });
    expect(editor.read()).toMatchObject({
      changedRule: undefined,
      masterSeries: { recurrence: ['RRULE:FREQ=WEEKLY;INTERVAL=1'] },
      repeatDirty: false,
      repeatFields: { repeat: 'weekly' },
      repeatLoaded: true,
      ruleAnswered: true,
    });
    editor.edit({ edit: { kind: 'set', to: { interval: '2' } }, kind: 'repeat' });
    editor.now({ master: weekly() });
    expect(editor.read()).toMatchObject({
      changedRule: { rule: { freq: 'weekly', interval: 2 } },
      repeatDirty: true,
    });
  });

  it('reads a timed series’ end at its own start, from an occurrence made all-day', () => {
    const existing = occurrence({
      endDate: '2027-03-11',
      isAllDay: true,
      startDate: '2027-03-10',
      startUtc: at('2027-03-10T00:00'),
    });
    // 23:30 UTC on the 31st is the 1st in Vienna, after the 10:00 start there.
    const master = weekly({ recurrence: ['RRULE:FREQ=WEEKLY;UNTIL=20270331T220000Z'] });
    const editor = eventEditor({ event: existing }, { facts: { master } });
    expect(editor.read().prefill.recurrence).toMatchObject({ untilDate: '2027-03-31' });
  });

  it('keeps the rule unchanged while only its start time moves', () => {
    const master = weekly({ recurrence: ['RRULE:FREQ=WEEKLY;UNTIL=20270331T090000Z'] });
    const editor = eventEditor({ event: occurrence() }, { facts: { master } });
    editor.edit({ kind: 'start-time', time: '08:00' });
    expect(editor.read().repeatDirty).toBe(false);
  });
});

describe('a series’ occurrence', () => {
  it('names what its times may change to', () => {
    expect(eventEditor({ event: event() }).read().openedOccurrence).toBeUndefined();
    const editor = eventEditor({ event: occurrence() });
    editor.edit({ date: '2027-03-12', kind: 'date' }, { isAllDay: true, kind: 'all-day' });
    expect(editor.read().openedOccurrence).toEqual({
      date: '2027-03-10',
      endDate: '2027-03-10',
      isAllDay: false,
      otherDayInOwnZone: false,
      switchesByOccurrence: false,
    });
  });

  it('knows a series that falls on another day in its own zone, or has days of its own', () => {
    const master = weekly({
      recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=WE', 'RDATE:20270311T090000Z'],
      startTimeZone: 'Pacific/Auckland',
    });
    const late = occurrence({
      endUtc: at('2027-03-10T23:00'),
      originalStartUtc: at('2027-03-10T22:00'),
      startUtc: at('2027-03-10T22:00'),
    });
    expect(
      eventEditor({ event: late }, { facts: { master } }).read().openedOccurrence,
    ).toMatchObject({ otherDayInOwnZone: true, switchesByOccurrence: true });
  });
});

describe('a calendar the user can only read', () => {
  it('opens its events in a viewer', () => {
    const shared = event({ accountId: 'work', calendarId: 'shared' });
    expect(eventEditor({ event: shared }).read()).toMatchObject({
      canMoveCalendar: false,
      readOnly: true,
    });
    expect(
      eventEditor()
        .read()
        .writableCalendars.map((one) => one.id),
    ).toEqual(calendars.filter((one) => one.id !== 'shared').map((one) => one.id));
  });
});

describe('an edit that changes nothing', () => {
  it('is no new form, so React has nothing to render', () => {
    const facts = { accounts, calendars, existing: undefined, master: UNREAD, timeZone: TIME_ZONE };
    const form = openEventForm({ initialDate: Temporal.PlainDate.from('2027-03-10') }, facts, {
      lastUsedKey: null,
      settings: null,
    });
    expect(eventFormReducer(form, { edit: { kind: 'title', title: '' }, facts })).toBe(form);
    expect(eventFormReducer(form, { edit: { kind: 'record' }, facts })).toBe(form);
    expect(eventFormReducer(form, { edit: { kind: 'title', title: 'Tea' }, facts })).toEqual({
      ...form,
      title: 'Tea',
    });
  });
});
