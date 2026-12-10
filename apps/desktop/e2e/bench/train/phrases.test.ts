import { fileURLToPath } from 'node:url';
import { Temporal } from '@calendar/core';
import { describe, expect, it } from 'vite-plus/test';
import { loadAskCases } from '../ask.ts';
import { loadCases, loadContacts } from '../cases.ts';
import { fold } from '../check.ts';
import { loadFinderCases } from '../finder.ts';
import {
  ASK_BRIEFS,
  askBriefExamples,
  bookOf,
  briefExamples,
  BRIEFS,
  buildAskGeneratorPrompt,
  buildFinderGeneratorPrompt,
  buildContainersPrompt,
  buildGeneratorPrompt,
  containersOf,
  containerThreadsOf,
  drawnContainers,
  FINDER_BRIEFS,
  finderBriefExamples,
  FIRST_ROUND_BRIEFS,
  type Names,
  namesOf,
  nearBench,
  ownsContainers,
  referenceDateOf,
  repeatsExample,
  sentencesOf,
  startsCopied,
  startsSaved,
  threadsOf,
  V1_BRIEFS,
  V2_BRIEFS,
  V3_BRIEFS,
  V5_BRIEFS,
  V6_BRIEFS,
  V6_FINDER_BRIEFS,
  V4_ASK_BRIEFS,
  V4_FINDER_BRIEFS,
  wordsKey,
} from './phrases.ts';

// Names as the generator would write them; the tests only need a few.
const NAMES: Names = {
  people: [
    ['Ada', 'Lindgren'],
    ['Bram', 'Okonkwo'],
    ['Cleo', 'Hartl'],
    ['Dario', 'Ferreira'],
    ['Esme', 'Wójcik'],
    ['Fenna', 'Brugger'],
    ['Goran', 'Ilić'],
    ['Hira', 'Qureshi'],
    ['Ines', 'Navarro'],
  ],
  places: [
    'Café Roth',
    'room 3.02',
    'Stadtpark',
    'the Lantern Bar',
    'Praxis Dr. Weiss',
    'Graz',
    'Pier 12',
  ],
};

const benchPhrases = [
  ...loadCases(fileURLToPath(new URL('../cases', import.meta.url))).flatMap((benchCase) =>
    benchCase.turns.map((turn) => ('text' in turn.input ? turn.input.text : turn.input.transcript)),
  ),
  ...loadFinderCases(fileURLToPath(new URL('../finder.json', import.meta.url))).map(
    (finderCase) => finderCase.text,
  ),
  ...loadAskCases(fileURLToPath(new URL('../ask.json', import.meta.url))).flatMap((askCase) => [
    askCase.text,
    ...(askCase.before === undefined ? [] : [askCase.before.question]),
  ]),
];

describe('the generator briefs', () => {
  it('cover every language, way of writing and focus once', () => {
    // v3: the 22 earlier focuses as a recogniser writes them, and its own nine in all six ways
    // of writing, but for a slip of the keys spoken (dictated, recognised).
    expect(V3_BRIEFS).toBe(2 * 5 * 22 + 2 * 22 + 2 * 6 * 9 - 2 * 2);
    // v5: its own three in all six ways of writing, but for a calendar said as a to-do.
    expect(V5_BRIEFS).toBe(V3_BRIEFS + 2 * 6 * 3 - 2);
    expect(V6_BRIEFS).toBe(V5_BRIEFS + 2 * 6 * 5);
    // v7: its own one in all six ways of writing, then ten first focuses as the recognisers write them.
    expect(BRIEFS).toHaveLength(V6_BRIEFS + 2 * 6 + 2 * 10);
    // Find a time gained one focus with v5 and one with v7, in every way of writing; Ask one with v5.
    expect(V6_FINDER_BRIEFS).toBe(2 * 5 * 8 + 2 * 5);
    expect(FINDER_BRIEFS).toHaveLength(V6_FINDER_BRIEFS + 2 * 5);
    expect(new Set(FINDER_BRIEFS.map((brief) => JSON.stringify(brief))).size).toBe(100);
    expect(ASK_BRIEFS).toHaveLength(2 * 4 * 11 + 2 * 4);
    expect(new Set(ASK_BRIEFS.map((brief) => JSON.stringify(brief))).size).toBe(96);
    expect(new Set(BRIEFS.map((brief) => JSON.stringify(brief))).size).toBe(BRIEFS.length);
  });

  it('keep the first round’s briefs where they were, the later focuses after them', () => {
    // A brief's place is its seed and the place of its threads: it must not move.
    expect(FIRST_ROUND_BRIEFS).toBe(140);
    expect(BRIEFS[0]).toEqual({ focus: 'allDay', language: 'en', register: 'command' });
    expect(BRIEFS[139]).toEqual({ focus: 'short', language: 'de', register: 'todo' });
    const later = new Set(BRIEFS.slice(FIRST_ROUND_BRIEFS, V1_BRIEFS).map((brief) => brief.focus));
    expect([...later].sort()).toEqual(['farDays', 'ruledOut']);
    expect(BRIEFS.slice(0, FIRST_ROUND_BRIEFS).filter((brief) => later.has(brief.focus))).toEqual(
      [],
    );
    // v1's 160 briefs stay where they were; v2's come after them.
    expect(V1_BRIEFS).toBe(160);
    expect(BRIEFS[159]).toEqual({ focus: 'ruledOut', language: 'de', register: 'todo' });
    const v2 = new Set(BRIEFS.slice(V1_BRIEFS, V2_BRIEFS).map((brief) => brief.focus));
    expect([...v2].sort()).toEqual([
      'alertEdits',
      'guestEdits',
      'kindSwitch',
      'renames',
      'repeatEdits',
      'shifts',
    ]);
    expect(BRIEFS.slice(0, V1_BRIEFS).filter((brief) => v2.has(brief.focus))).toEqual([]);
  });

  it('keep v2’s briefs where they were, v3’s after them', () => {
    expect(V2_BRIEFS).toBe(220);
    expect(BRIEFS[219]).toEqual({ focus: 'shifts', language: 'de', register: 'todo' });
    const v3 = BRIEFS.slice(V2_BRIEFS, V3_BRIEFS);
    // The earlier rounds have no phrase as a recogniser writes it; v3 has every earlier focus so.
    expect(BRIEFS.slice(0, V2_BRIEFS).filter((brief) => brief.register === 'recognised')).toEqual(
      [],
    );
    expect(v3[0]).toEqual({ focus: 'allDay', language: 'en', register: 'recognised' });
    expect(v3.slice(0, 44).every((brief) => brief.register === 'recognised')).toBe(true);
    const own = new Set(v3.slice(44).map((brief) => brief.focus));
    expect([...own].sort()).toEqual([
      'errands',
      'guestTurns',
      'journeys',
      'laterTurns',
      'narrowing',
      'outings',
      'spans',
      'todoPlaces',
      'typos',
    ]);
    expect(BRIEFS.slice(0, V2_BRIEFS).filter((brief) => own.has(brief.focus))).toEqual([]);
    // Nobody dictates a slip of the keys.
    expect(
      v3.filter(
        (brief) =>
          brief.focus === 'typos' &&
          (brief.register === 'dictated' || brief.register === 'recognised'),
      ),
    ).toEqual([]);
    expect(buildGeneratorPrompt(v3[0]!, V2_BRIEFS, 25, NAMES)).toContain(
      'written down by a speech recogniser',
    );
  });

  it('keep v5’s briefs where they were, v6’s after them in every way of writing', () => {
    expect(BRIEFS[V5_BRIEFS - 1]).toEqual({
      focus: 'lists',
      language: 'de',
      register: 'recognised',
    });
    const v6 = BRIEFS.slice(V5_BRIEFS, V6_BRIEFS);
    expect(v6[0]).toEqual({ focus: 'copyAfter', language: 'en', register: 'command' });
    expect([...new Set(v6.map((brief) => brief.focus))].sort()).toEqual([
      'copyAfter',
      'copyFromToday',
      'copyOnDay',
      'holidays',
      'stretch',
    ]);
    expect(v6).toHaveLength(2 * 6 * 5);
  });

  it('keep v6’s briefs where they were, v7’s after them', () => {
    expect(BRIEFS[V6_BRIEFS - 1]).toEqual({
      focus: 'stretch',
      language: 'de',
      register: 'recognised',
    });
    const v7 = BRIEFS.slice(V6_BRIEFS);
    expect(v7[0]).toEqual({ focus: 'unlisted', language: 'en', register: 'command' });
    expect(v7.filter((brief) => brief.focus === 'unlisted')).toHaveLength(2 * 6);
    // The recognisers' writing only from v7 on, over ten of the first focuses.
    const transcribed = v7.filter((brief) => brief.register === 'transcribed');
    expect(transcribed).toHaveLength(2 * 10);
    expect(BRIEFS.slice(0, V6_BRIEFS).some((brief) => brief.register === 'transcribed')).toBe(
      false,
    );
    // A calendar or a list the person does not have needs the ones they have written beside it.
    const unlisted = BRIEFS.indexOf(v7[0]!);
    expect(buildGeneratorPrompt(v7[0]!, unlisted, 25, NAMES)).toContain(
      'With each thread write the calendars and the to-do lists its person has',
    );
    expect(buildGeneratorPrompt(transcribed[0]!, V6_BRIEFS, 25, NAMES)).toContain(
      "written down by the phone's speech recogniser",
    );
    // Find a time's v7 sentences come after the earlier ones.
    expect(FINDER_BRIEFS.slice(0, V6_FINDER_BRIEFS).some((brief) => brief.focus === 'coming')).toBe(
      false,
    );
    expect(FINDER_BRIEFS.slice(V6_FINDER_BRIEFS).every((brief) => brief.focus === 'coming')).toBe(
      true,
    );
  });

  it('keep v3’s briefs where they were, v5’s after them', () => {
    expect(V3_BRIEFS).toBe(368);
    expect(BRIEFS[367]).toEqual({ focus: 'todoPlaces', language: 'de', register: 'recognised' });
    const v5 = BRIEFS.slice(V3_BRIEFS, V5_BRIEFS);
    expect(v5[0]).toEqual({ focus: 'again', language: 'en', register: 'command' });
    expect([...new Set(v5.map((brief) => brief.focus))].sort()).toEqual([
      'again',
      'calendars',
      'lists',
    ]);
    expect(BRIEFS.slice(0, V3_BRIEFS).filter((brief) => v5.includes(brief))).toEqual([]);
    // A to-do goes on a list: nobody says one into a calendar.
    expect(v5.filter((brief) => brief.focus === 'calendars' && brief.register === 'todo')).toEqual(
      [],
    );
    expect(v5.filter((brief) => brief.focus === 'lists' && brief.register === 'todo')).toHaveLength(
      2,
    );
    // The briefs about naming a calendar or a list have the generator write each person's own.
    expect(v5.filter(ownsContainers).map((brief) => brief.focus)).not.toContain('again');
    const named = BRIEFS.findIndex(ownsContainers);
    expect(buildGeneratorPrompt(BRIEFS[named]!, named, 25, NAMES)).toContain(
      'With each thread write the calendars and the to-do lists its person has',
    );
    expect(buildGeneratorPrompt(BRIEFS[0]!, 0, 25, NAMES)).not.toContain('to-do lists its person');
    // An entry saved before is what the `again` briefs start from, and v6's copies.
    expect(new Set(BRIEFS.filter(startsSaved).map((brief) => brief.focus))).toEqual(
      new Set(['again', 'copyAfter', 'copyFromToday', 'copyOnDay']),
    );
    expect(new Set(BRIEFS.filter(startsCopied).map((brief) => brief.focus))).toEqual(
      new Set(['copyAfter', 'copyFromToday', 'copyOnDay']),
    );
    // Find a time's and Ask's earlier briefs stay where they were too.
    expect(FINDER_BRIEFS.slice(0, V4_FINDER_BRIEFS).some((brief) => brief.focus === 'bare')).toBe(
      false,
    );
    expect(
      FINDER_BRIEFS.slice(V4_FINDER_BRIEFS, V6_FINDER_BRIEFS).every(
        (brief) => brief.focus === 'bare',
      ),
    ).toBe(true);
    expect(ASK_BRIEFS.slice(0, V4_ASK_BRIEFS).some((brief) => brief.focus === 'actions')).toBe(
      false,
    );
    expect(ASK_BRIEFS.slice(V4_ASK_BRIEFS).every((brief) => brief.focus === 'actions')).toBe(true);
  });

  it('ask a sentence without a purpose of every sentence, and name nobody for it', () => {
    const bare = FINDER_BRIEFS.findIndex((brief) => brief.focus === 'bare');
    const prompt = buildFinderGeneratorPrompt(FINDER_BRIEFS[bare]!, bare, 20, NAMES);
    expect(prompt).toContain('What these sentences are: free time said without what it is for');
    expect(prompt).not.toContain('When a sentence needs a person');
    expect(buildFinderGeneratorPrompt(FINDER_BRIEFS[0]!, 0, 20, NAMES)).toContain(
      'When a sentence needs a person',
    );
  });

  it('ask follow-ups of every thread about what is done with an answer', () => {
    const acting = ASK_BRIEFS.findIndex((brief) => brief.focus === 'actions');
    const prompt = buildAskGeneratorPrompt(ASK_BRIEFS[acting]!, acting, 20, NAMES);
    expect(prompt).toContain('A thread is the first question and one or two follow-ups');
    expect(prompt).toContain('What these threads are: what to do with an entry a question found');
    expect(prompt).not.toContain('about a quarter');
    // The briefs before it are asked as they were.
    const earlier = buildAskGeneratorPrompt(ASK_BRIEFS[0]!, 0, 20, NAMES);
    expect(earlier).toContain('for about a quarter of');
    expect(earlier).toContain('What most of these threads should exercise');
  });

  it('show the generator no phrase of the bench', () => {
    const prompts = [
      ...BRIEFS.map((brief, index) => fold(buildGeneratorPrompt(brief, index, 30, NAMES))),
      ...FINDER_BRIEFS.map((brief, index) =>
        fold(buildFinderGeneratorPrompt(brief, index, 20, NAMES)),
      ),
      ...ASK_BRIEFS.map((brief, index) => fold(buildAskGeneratorPrompt(brief, index, 20, NAMES))),
    ];
    // One word is no phrase ("tomorrow"); two and more would be a case given away.
    const phrases = benchPhrases.map(fold).filter((phrase) => phrase.split(' ').length > 1);
    const shown = phrases.filter((phrase) => prompts.some((prompt) => prompt.includes(phrase)));
    expect(shown).toEqual([]);
  });

  it('ask for the count, the language and the same names on every run', () => {
    const german = BRIEFS.findIndex((brief) => brief.language === 'de');
    const prompt = buildGeneratorPrompt(BRIEFS[german]!, german, 12, NAMES);
    expect(prompt).toContain('Write 12 threads.');
    expect(prompt).toContain('Language: German');
    expect(buildGeneratorPrompt(BRIEFS[german]!, german, 12, NAMES)).toBe(prompt);
    expect(buildGeneratorPrompt(BRIEFS[0]!, 0, 12, NAMES)).not.toBe(
      buildGeneratorPrompt(BRIEFS[0]!, 1, 12, NAMES),
    );
    const asking = ASK_BRIEFS.findIndex((brief) => brief.language === 'de');
    const ask = buildAskGeneratorPrompt(ASK_BRIEFS[asking]!, asking, 20, NAMES);
    expect(ask).toContain('Write 20 threads.');
    expect(ask).toContain('Language: German');
    expect(buildAskGeneratorPrompt(ASK_BRIEFS[asking]!, asking, 20, NAMES)).toBe(ask);
  });
});

describe('the names', () => {
  const books = loadContacts(fileURLToPath(new URL('../contacts.json', import.meta.url)));
  const benchBook = Object.values(books).flat();

  it('keep no one the bench’s books hold, by name or address, and no one twice', () => {
    const [someone] = benchBook;
    const [first = '', ...rest] = (someone?.displayName ?? 'Tom Baker').split(' ');
    const written = namesOf(
      {
        people: [
          { first: 'Ada', last: 'Lindgren' },
          { first: ' ada ', last: 'LINDGREN' },
          { first, last: rest.join(' ') },
          { first: 'Bram', last: '' },
          'nobody',
        ],
        places: ['Café Roth', 'café roth', ' ', 'Graz'],
      },
      benchBook,
    );
    expect(written).toEqual({ people: [['Ada', 'Lindgren']], places: ['Café Roth', 'Graz'] });
  });

  it('make an address book at made-up addresses', () => {
    const book = bookOf(NAMES.people);
    expect(book.map((contact) => contact.email)).toContain('esme.wjcik@example.com');
    expect(book.every((contact) => contact.email.endsWith('@example.com'))).toBe(true);
    expect(new Set(book.map((contact) => contact.id)).size).toBe(book.length);
  });
});

describe('the briefs’ examples', () => {
  const terse = briefExamples({ focus: 'days', register: 'terse' });

  it('are the quoted phrases of three words or more, of the one brief', () => {
    expect(terse).toContain('haircut wed 4pm');
    expect(terse).not.toContain('all day');
    expect(terse.some((example) => example.includes('…'))).toBe(false);
    // Another brief's examples are not this one's.
    expect(terse).not.toContain('holiday until the 9th');
    expect(briefExamples({ focus: 'spans', register: 'terse' })).toContain('holiday until the 9th');
    expect(
      FINDER_BRIEFS.flatMap((brief) => finderBriefExamples(brief)).every(
        (example) => example.split(' ').length >= 3,
      ),
    ).toBe(true);
  });

  it('mark a phrase that repeats one word for word, and only such a phrase', () => {
    expect(repeatsExample('Haircut Wed 4pm', terse)).toBe(true);
    expect(repeatsExample('haircut wed 4pm at the salon', terse)).toBe(true);
    expect(repeatsExample('haircut thursday 4pm', terse)).toBe(false);
    // A short way of saying something is what a brief asks for, and a long phrase only holds one.
    for (const examples of [
      ...BRIEFS.map((brief) => briefExamples(brief)),
      ...FINDER_BRIEFS.map((brief) => finderBriefExamples(brief)),
      ...ASK_BRIEFS.map((brief) => askBriefExamples(brief)),
    ]) {
      expect(repeatsExample('make it all day', examples)).toBe(false);
      expect(repeatsExample('Verschieb es um anderthalb Stunden nach hinten', examples)).toBe(
        false,
      );
      expect(
        repeatsExample('can we find an hour in the morning sometime next week', examples),
      ).toBe(false);
    }
  });

  it('hold a phrase against its own brief only: another brief’s way of saying a time is not its text', () => {
    // The fourth round's briefs quote everyday ways of saying a time, a span and a later turn.
    const recognised = briefExamples({ focus: 'days', register: 'recognised' });
    const spans = briefExamples({ focus: 'spans', register: 'sentence' });
    const laterTurns = briefExamples({ focus: 'laterTurns', register: 'sentence' });
    // Each as its brief has them written: the recognised way ends a phrase with a full stop.
    const said: ReadonlyArray<readonly [string, ReadonlyArray<string>]> = [
      ['Friseur Dienstag um halb neun.', recognised],
      ['Just the Tuesday.', spans],
      ['two days later', laterTurns],
    ];
    for (const [phrase, own] of said) {
      expect(repeatsExample(phrase, own)).toBe(true);
      // A thread of an earlier round's brief says the same words on its own.
      expect(repeatsExample(phrase, terse)).toBe(false);
      expect(repeatsExample(phrase, briefExamples({ focus: 'clock', register: 'dictated' }))).toBe(
        false,
      );
    }
  });
});

describe('threadsOf', () => {
  it('takes one to three phrases a thread, trimmed, and drops what is none', () => {
    expect(
      threadsOf({
        threads: [
          { turns: ['  haircut   wed 4pm ', 'at 5 instead'] },
          { turns: [] },
          { turns: ['a', '', 'b', 'c', 'd'] },
          { turns: 'no list' },
          'no thread',
          { turns: [7, 'swim'] },
        ],
      }),
    ).toEqual([['haircut wed 4pm', 'at 5 instead'], ['a', 'b', 'c'], ['swim']]);
  });

  it('is empty for an answer that is no list of threads', () => {
    expect(threadsOf(undefined)).toEqual([]);
    expect(threadsOf({ threads: 'none' })).toEqual([]);
  });
});

describe('the calendars and lists', () => {
  const pool = {
    calendars: ['Job', 'Family', 'Football club', 'Kids', 'Band', 'Flat', 'Travel'],
    lists: ['Shopping', 'Household', 'Packing', 'Garden', 'Books'],
  };

  it('keeps the generator’s names a prompt can list: trimmed, none twice, none too long', () => {
    expect(
      containersOf({
        calendars: [' Job ', 'job', 'JOB', '', 7, 'Kids', 'x'.repeat(41)],
        lists: ['Packing', 'packing', 'Garden'],
      }),
    ).toEqual({ calendars: ['Job', 'Kids'], lists: ['Packing', 'Garden'] });
    expect(containersOf('none')).toEqual({ calendars: [], lists: [] });
    expect(buildContainersPrompt('de', 40)).toContain('Invent 40 names of calendars');
    expect(buildContainersPrompt('de', 40)).toContain('Language: German');
  });

  it('reads a thread with the names written beside it, in the threads’ own order', () => {
    expect(
      containerThreadsOf({
        threads: [
          {
            calendars: ['Job', ' Kids ', 'job'],
            lists: ['Packing'],
            turns: [' swim  fri ', 'in kids'],
          },
          { calendars: ['Band'], lists: [], turns: [] },
          { turns: ['dentist mon'] },
        ],
      }),
    ).toEqual([
      { calendars: ['Job', 'Kids'], lists: ['Packing'], turns: ['swim fri', 'in kids'] },
      { calendars: [], lists: [], turns: ['dentist mon'] },
    ]);
    expect(containerThreadsOf(undefined)).toEqual([]);
  });

  it('draws the same names for a thread on every run, and none that its words hold', () => {
    const said = ['Family dinner Sunday at 6', 'at 7 instead'];
    const draws = Array.from({ length: 400 }, (_, seed) => drawnContainers(pool, seed, said));
    expect(drawnContainers(pool, 12, said)).toEqual(draws[12]);
    // "family dinner" beside a calendar called Family would be a question nobody labelled.
    expect(draws.flatMap((draw) => draw.calendars ?? [])).not.toContain('Family');
    for (const draw of draws) {
      expect((draw.calendars ?? ['a', 'b']).length).toBeGreaterThanOrEqual(2);
      expect((draw.calendars ?? []).length).toBeLessThanOrEqual(5);
      expect((draw.lists ?? ['a', 'b']).length).toBeGreaterThanOrEqual(2);
      expect((draw.lists ?? []).length).toBeLessThanOrEqual(4);
    }
    // About a quarter are shown nothing, a quarter the calendars alone, the rest lists or both.
    const share = (kind: (draw: (typeof draws)[number]) => boolean) =>
      draws.filter(kind).length / draws.length;
    const none = share((draw) => draw.calendars === undefined && draw.lists === undefined);
    const calendarsOnly = share((draw) => draw.calendars !== undefined && draw.lists === undefined);
    const listsOnly = share((draw) => draw.calendars === undefined && draw.lists !== undefined);
    expect(none).toBeGreaterThan(0.18);
    expect(none).toBeLessThan(0.32);
    expect(calendarsOnly).toBeGreaterThan(0.18);
    expect(calendarsOnly).toBeLessThan(0.32);
    expect(listsOnly).toBeGreaterThan(0.09);
    expect(listsOnly).toBeLessThan(0.21);
  });
});

describe('nearBench', () => {
  it('finds a phrase of the bench, however it is cased or spaced', () => {
    expect(nearBench('dentist  THURSDAY at 10', ['Dentist Thursday at 10'])).toBe(true);
  });

  it('finds one that shares four fifths of its words', () => {
    expect(
      nearBench('Lunch with Tom tomorrow at 1 note: bring the contract please', [
        'Lunch with Tom tomorrow at 1, note: bring the contract',
      ]),
    ).toBe(true);
  });

  it('finds a bench phrase of three words said whole inside a longer one', () => {
    expect(nearBench('actually make it 8', ['make it 8'])).toBe(true);
    expect(nearBench('so the dentist is thursday at 10 I think', ['Dentist Thursday at 10'])).toBe(
      true,
    );
    // Two words are too few to give a case away.
    expect(nearBench('swimming every week with Carla', ['every week'])).toBe(false);
  });

  it('lets a phrase of its own through, a short follow-up of the same kind too', () => {
    expect(nearBench('Haircut Wednesday at 4', ['Dentist Thursday at 10'])).toBe(false);
    expect(nearBench('make it 9', ['make it 8'])).toBe(false);
  });

  it('counts words that are nothing as a phrase to leave out', () => {
    expect(nearBench(' … ', [])).toBe(true);
  });

  it('reads a phrase with a full stop as the same words: a recogniser ends every phrase with one', () => {
    expect(nearBench('Make it 8.', ['make it 8'])).toBe(true);
    expect(nearBench('Dentist Thursday at 10.', ['Dentist Thursday at 10'])).toBe(true);
    // A recorded case's transcript has the full stop; a typed practice phrase has none.
    expect(nearBench('konzert am karlsplatz um acht', ['Konzert am Karlsplatz, um acht.'])).toBe(
      true,
    );
    expect(nearBench('Actually, make it 8.', ['make it 8.'])).toBe(true);
    // A stop inside a word is part of it: a room number and an address stay whole.
    expect(nearBench('room 3.02 at 4', ['room 3 02 at 4'])).toBe(false);
    expect(nearBench('invite ada.lindgren@example.com', ['invite ada lindgren example com'])).toBe(
      false,
    );
  });
});

describe('wordsKey', () => {
  it('is the same for a phrase however it is cased, spaced or punctuated', () => {
    expect(wordsKey('Dentist  Thursday at 10.')).toBe(wordsKey('dentist thursday, at 10'));
    expect(wordsKey('Zahnarzt am 14. um halb neun.')).toBe('zahnarzt am 14 um halb neun');
    expect(wordsKey('room 3.02')).toBe('room 3.02');
    expect(wordsKey('Dentist Thursday at 11')).not.toBe(wordsKey('Dentist Thursday at 10'));
  });
});

describe('referenceDateOf', () => {
  it('gives real days, spread over the weekdays', () => {
    const days = Array.from({ length: 70 }, (_, index) => referenceDateOf(index));
    const weekdays = new Set(days.map((day) => Temporal.PlainDate.from(day).dayOfWeek));
    expect(weekdays.size).toBe(7);
    expect(new Set(days).size).toBe(70);
    expect(referenceDateOf(3)).toBe(referenceDateOf(3));
  });
});

describe('sentencesOf', () => {
  it('keeps the sentences of a finder answer, trimmed, none empty', () => {
    expect(sentencesOf({ sentences: [' an hour  tomorrow ', '', 3, 'zwei Stunden'] })).toEqual([
      'an hour tomorrow',
      'zwei Stunden',
    ]);
    expect(sentencesOf({ threads: [] })).toEqual([]);
  });
});
