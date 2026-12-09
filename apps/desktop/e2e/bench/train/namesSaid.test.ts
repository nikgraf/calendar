import { describe, expect, it } from 'vite-plus/test';
import { leftOutForItsName, namesUnsaid } from './namesSaid.ts';

describe('namesUnsaid', () => {
  it('keeps a name said whole, in part, in lower case or inside a compound', () => {
    expect(namesUnsaid({ calendar: 'Work' }, ['Add yoga to my work calendar.'])).toBe(false);
    expect(
      namesUnsaid({ calendar: 'Kids Activities' }, ['Add soccer practice to the kids calendar']),
    ).toBe(false);
    expect(
      namesUnsaid({ list: 'Einkauf' }, ['Glühbirnen kaufen, kommt auf die Einkaufsliste']),
    ).toBe(false);
    expect(namesUnsaid({ calendar: 'Fußballverein' }, ['Training im Fußballvereinskalender'])).toBe(
      false,
    );
  });

  it('keeps a stem said as another ending or inside a compound, and a name of short words', () => {
    for (const [name, phrase] of [
      ['Schule', 'Elternabend am Donnerstag in den Schulkalender'],
      ['Kochen', 'Neues Rezept ausprobieren – auf die Kochliste'],
      ['Wettkämpfe', 'Anmeldung für den Halbmarathon auf die Wettkampfliste'],
      ['Packing', 'Sonnencreme einpacken – auf meine Packliste setzen'],
      ['Kirchenchor', 'Chorprobe am Donnerstag in den Chorkalender eintragen'],
      ['Fußballverein', 'Training am Dienstag um 18 Uhr im Vereinskalender'],
      ['Packliste', 'Adapter für England auf Reisepackliste'],
      ['To Do', 'add buy batteries to To Do list'],
      ['To Do', 'Buy a birthday gift, add it to my to-do list'],
      ['To-Do', "Add 'prepare slides' to my work todo list."],
      ['To-Dos', 'Put the tax return on my todos'],
    ] as const) {
      expect(namesUnsaid({ list: name }, [phrase]), `${name}: ${phrase}`).toBe(false);
    }
  });

  it('holds a name the words never say: one the person has, taken for one they do not', () => {
    expect(namesUnsaid({ list: 'Groceries' }, ['Add milk to the shopping list.'])).toBe(true);
    expect(namesUnsaid({ calendar: 'Trips' }, ['Schedule a flight for my travel calendar.'])).toBe(
      true,
    );
    expect(namesUnsaid({ calendar: 'Home' }, ['Add cleaning to household calendar.'])).toBe(true);
    expect(namesUnsaid({ calendar: 'Sport' }, ['Trag das in den Vereinskalender ein.'])).toBe(true);
    expect(namesUnsaid({ list: 'To-do' }, ['Auf die Aufgabenliste: Bericht schreiben.'])).toBe(
      true,
    );
    // A name's short word said alone ("to") names nothing.
    expect(namesUnsaid({ list: 'To Do' }, ['call plumber add to task list'])).toBe(true);
    // A short word said ("in") starts no name.
    expect(namesUnsaid({ calendar: 'Insurance' }, ['Call in the morning'])).toBe(true);
  });

  it('reads every phrase of the thread so far, and passes an answer that names none', () => {
    expect(namesUnsaid({ calendar: 'Work' }, ['Lunch at noon', 'put it in Work'])).toBe(false);
    expect(namesUnsaid({ calendar: null, list: null, title: 'Yoga' }, ['Yoga at 7'])).toBe(false);
    expect(namesUnsaid({ nothingToSchedule: true }, ['hm'])).toBe(false);
    expect(namesUnsaid(undefined, ['hm'])).toBe(false);
  });

  it('leaves a turn out only in a thread about a name the person does not have', () => {
    const translated = { calendar: 'Arbeit' };
    // Said in the person's other language: a word match cannot tell it from a guess, so it stays.
    expect(leftOutForItsName('calendars', translated, ['Lunch Friday in my work calendar'])).toBe(
      false,
    );
    expect(leftOutForItsName('unlisted', translated, ['Lunch Friday in my work calendar'])).toBe(
      true,
    );
    expect(
      leftOutForItsName('unlisted', { calendar: 'Arbeit' }, ['Mittag im Arbeitskalender']),
    ).toBe(false);
  });
});
