import { describe, expect, it } from 'vite-plus/test';
import { guideChips, guideNames, guideSections, nameReadingNote } from './assistantGuide.ts';
import { isFinderPhrase } from './slotProposals.ts';

const wordsOf = (names: Parameters<typeof guideNames>[0]): ReadonlyArray<string> =>
  guideChips(guideNames(names)).map((example) => example.words);

describe('guideChips', () => {
  it('leads with an example that names a calendar the Assistant is told of', () => {
    expect(wordsOf({ calendars: ['Personal', 'Family'], lists: [] })).toEqual([
      'Add a dentist appointment on Monday at 3pm to the Family calendar',
      'Dentist tomorrow at 9, remind me 15 minutes before',
      'Standup every weekday at 9:30',
    ]);
  });

  it('takes a list too, its name matched with case and accents folded', () => {
    expect(wordsOf({ calendars: ['Home'], lists: ['Reminders', 'GROCERIES'] })[0]).toBe(
      'eggs and butter on the groceries list',
    );
  });

  it('names no calendar the prompt leaves out, nor one there is no choice of', () => {
    const general = [
      'Dentist tomorrow at 9, remind me 15 minutes before',
      'Standup every weekday at 9:30',
      'remind me to take out the bins tonight at 8',
    ];
    expect(wordsOf({ calendars: ['Work'], lists: [] })).toEqual(general);
    expect(wordsOf({ calendars: ['Home', 'Personal'], lists: ['Errands', 'Shopping'] })).toEqual(
      general,
    );
    const many = Array.from({ length: 12 }, (_, index) => `Calendar ${String(index + 1)}`);
    expect(wordsOf({ calendars: [...many, 'Work'], lists: [] })).toEqual(general);
  });
});

const askNote = (device: 'iPhone' | 'Mac') =>
  guideSections(device).find((section) => section.title === 'Ask your calendar')?.note;

describe('guideSections', () => {
  it('sends a find-a-time example to the finder, and no other first phrase', () => {
    for (const section of guideSections('Mac')) {
      for (const example of section.tryable ? section.examples : []) {
        expect(isFinderPhrase(example.words), example.words).toBe(section.title === 'Find a time');
      }
    }
  });

  it('says where to ask on each device', () => {
    expect(askNote('Mac')).toContain('⌘F');
    expect(askNote('iPhone')).toContain('tap Ask');
  });
});

describe('nameReadingNote', () => {
  it('says nothing under a name that is heard', () => {
    expect(nameReadingNote('heard')).toBeUndefined();
    expect(nameReadingNote('long')).toContain('40');
  });
});
