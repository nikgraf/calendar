import { describe, expect, it } from 'vite-plus/test';
import {
  capturePieces,
  isDayLine,
  isSlotLine,
  PIECE_CHARS,
  PIECE_GAP,
  PIECE_SLOTS,
} from './capturePieces.ts';

const ROWS = [
  'Coffee and badges',
  'Opening keynote · Mara Lindqvist',
  'Typed errors in practice · Jonas Weber',
  'Coffee break',
  'Streams without tears · Priya Raman',
  'Lunch',
  'Testing with clocks · Ana Sousa',
  'Panel: tools we wish we had',
  'Coffee break',
  'Lightning talks',
  'Closing remarks',
  'Dinner by the harbour',
];

const time = (index: number): string =>
  `${String(8 + Math.floor(index / 2)).padStart(2, '0')}:${index % 2 === 0 ? '30' : '55'}`;

/** A two-day schedule as a page reader writes it: one line a row. */
const schedule = [
  'Schedule – Harbour Conf 2027',
  'Harbour Conf · Trieste, 14–15 May 2027',
  'All times are local.',
  '',
  'Day 1 · Friday, 14 May 2027',
  ...ROWS.map((row, index) => `${time(index)} · ${row}`),
  '',
  'Day 2 · Saturday, 15 May 2027',
  ...ROWS.map((row, index) => `${time(index)} · ${row} (day 2)`),
].join('\n');

/** The rows of a piece: what follows its head and day, or the whole of the first. */
const rowsOf = (piece: string): ReadonlyArray<string> =>
  (piece.split(`\n${PIECE_GAP}\n`).at(-1) ?? '').split('\n');

/** Fourteen half-hourly talks of one day, marked with the day. */
const talks = (day: string) =>
  Array.from(
    { length: 14 },
    (_, index) =>
      `${String(9 + Math.floor(index / 2)).padStart(2, '0')}:${index % 2 === 0 ? '00' : '30'} Talk ${String(index + 1)} (${day})`,
  );

describe('isSlotLine', () => {
  it('takes a clock time at the start of a line, or a dated row', () => {
    for (const line of [
      '09:30 Keynote',
      '9.30 – 10.15 Talk',
      '7 pm doors',
      '18 Uhr Messe',
      '18h',
      'Sa 14.08. 17:00 Uhr SV Lindenau – FC Hollerbach',
      '9–10 Uhr Frühstück',
      '8–9:30pm Yoga',
      '10-11h Workshop',
      '9-11am Hike',
    ]) {
      expect(isSlotLine(line), line).toBe(true);
    }
  });

  it('leaves dates, counts and years alone', () => {
    for (const line of [
      '14.06. Heimspiel',
      '2027-05-14',
      '3 Tage Kurs',
      '1. Advent',
      'Room 12',
      '14–15 May 2027',
      '3–4 Personen',
    ]) {
      expect(isSlotLine(line), line).toBe(false);
    }
  });
});

describe('isDayLine', () => {
  it('takes a short line that heads a day', () => {
    for (const line of [
      'Friday, 14 May 2027',
      'Donnerstag, 10. Dezember',
      'Wed 9',
      'Sa 14.06.',
      'Dec 10',
      'Day 2 (Saturday)',
      'Day 1',
      'Tag 2',
      '2. Tag',
    ]) {
      expect(isDayLine(line), line).toBe(true);
    }
  });

  it('leaves rows, plain lines and long sentences alone', () => {
    expect(isDayLine('09:30 · Friday keynote')).toBe(false);
    expect(isDayLine('Sa 14.08. 17:00 Uhr Heimspiel')).toBe(false);
    expect(isDayLine('Coffee break')).toBe(false);
    expect(isDayLine(`We meet on Friday, ${'and talk about many other things '.repeat(3)}`)).toBe(
      false,
    );
  });
});

describe('capturePieces', () => {
  it('keeps a text that fits one prompt whole', () => {
    const mail = ['Hi Lea,', '', 'dinner on Friday at 19:30 at Gasthaus Rose?', '', 'Tom'].join(
      '\n',
    );
    expect(capturePieces(mail)).toEqual([mail]);
  });

  it('cuts a schedule at its rows, every row in one piece', () => {
    const pieces = capturePieces(schedule);
    expect(pieces.length).toBeGreaterThan(2);
    for (const piece of pieces) {
      expect(rowsOf(piece).filter(isSlotLine).length).toBeLessThanOrEqual(PIECE_SLOTS);
      expect(rowsOf(piece).join('\n').length).toBeLessThanOrEqual(PIECE_CHARS);
    }
    const rows = pieces.flatMap(rowsOf).filter(isSlotLine);
    expect(rows).toEqual(schedule.split('\n').filter(isSlotLine));
  });

  it("starts each later piece with the text's head and the day its rows fall on", () => {
    const [first, ...later] = capturePieces(schedule);
    expect(first?.startsWith('Schedule – Harbour Conf 2027\n')).toBe(true);
    for (const piece of later) {
      const lines = piece.split('\n');
      expect(lines.slice(0, 3)).toEqual([
        'Schedule – Harbour Conf 2027',
        'Harbour Conf · Trieste, 14–15 May 2027',
        'All times are local.',
      ]);
      expect(lines[3]).toBe(PIECE_GAP);
      expect(lines[4]).toMatch(/^Day \d · /u);
    }
    // A piece's rows are under the day it names.
    const secondDay = later.filter((piece) => piece.includes('(day 2)'));
    expect(secondDay.every((piece) => piece.includes('Day 2 · Saturday, 15 May 2027'))).toBe(true);
  });

  it('carries the heading of the day a piece is in, a heading with a time or no date too', () => {
    const cases = [
      { first: 'Friday 14 May', second: 'Saturday 15 May · doors 8:30' },
      { first: 'Friday 14 May (9:00–18:00)', second: 'Saturday 15 May (9:00–17:00)' },
      { first: 'Day 1', second: 'Day 2' },
      { first: 'Tag 1', second: 'Tag 2' },
    ];
    for (const { first, second } of cases) {
      const text = [
        'Harbour Conf 2027',
        'Trieste',
        '',
        first,
        ...talks('one'),
        '',
        second,
        ...talks('two'),
      ].join('\n');
      const pieces = capturePieces(text);
      expect(pieces.length, first).toBeGreaterThan(2);
      for (const piece of pieces.slice(1)) {
        const lines = piece.split('\n');
        // The head is the text's title and place, never the first day's heading.
        expect(lines.slice(0, 3), first).toEqual(['Harbour Conf 2027', 'Trieste', PIECE_GAP]);
        // The heading of the day its first row is on.
        const firstRow = lines.find((line) => line.includes(' Talk ')) ?? '';
        expect(lines[3], piece).toBe(firstRow.includes('(two)') ? second : first);
      }
    }
  });

  it('passes over a paragraph in the head, and keeps the line with the place', () => {
    const text = [
      'Summit 2027 | Schedule',
      `Two days of talks and workshops. ${'Everyone is welcome to join us. '.repeat(5)}`,
      'October 9–10 at Union Hall, Oakland',
      '',
      'Saturday, October 9',
      ...ROWS.map((row, index) => `${time(index)} ${row}`),
    ].join('\n');
    const [, second] = capturePieces(text);
    expect(second?.split('\n').slice(0, 4)).toEqual([
      'Summit 2027 | Schedule',
      'October 9–10 at Union Hall, Oakland',
      PIECE_GAP,
      'Saturday, October 9',
    ]);
  });

  it("keeps a row's lines together when its time stands on a line of its own", () => {
    const copied = [
      'Programme',
      ...ROWS.flatMap((row, index) => [time(index), row, 'Main hall']),
      ...ROWS.flatMap((row, index) => [time(index), `${row} again`, 'Small hall']),
    ].join('\n');
    const pieces = capturePieces(copied);
    expect(pieces.length).toBeGreaterThan(1);
    for (const piece of pieces) {
      const rows = rowsOf(piece);
      const at = rows.findIndex(isSlotLine);
      // Every time is followed by its title and its hall.
      for (const [index, line] of rows.entries()) {
        if (index >= at && isSlotLine(line)) {
          expect(rows[index + 2], piece).toMatch(/hall$/u);
        }
      }
    }
  });

  it("keeps a row's lines with its time across blank lines, as a page reader writes them", () => {
    // Titles of several lengths, so the cut falls after a time line in some of them.
    for (let words = 4; words <= 40; words += 3) {
      const programme = [
        'Spring Programme 2027',
        '',
        ...Array.from({ length: 12 }, (_, index) => [
          `${String(9 + index).padStart(2, '0')}:00`,
          '',
          `Session ${String(index + 1)}: ${'talk '.repeat(words).trim()}`,
          '',
          `Room ${String.fromCharCode(65 + (index % 3))} · Speaker ${String(index + 1)}`,
          '',
        ]).flat(),
      ].join('\n');
      const pieces = capturePieces(programme);
      expect(pieces.length, String(words)).toBeGreaterThan(1);
      for (let session = 1; session <= 12; session += 1) {
        const time = `${String(8 + session).padStart(2, '0')}:00`;
        // The piece with a session's time has its title and room too.
        const holding = pieces.filter((piece) => rowsOf(piece).includes(time));
        expect(holding, `${time}, ${String(words)} words`).toHaveLength(1);
        expect(holding[0], time).toContain(`Session ${String(session)}:`);
        expect(holding[0], time).toContain(`Speaker ${String(session)}`);
      }
    }
  });

  it('keeps a title that names a weekday with the time above it, and never carries it as a day', () => {
    const films = [
      'Saturday Night Fever',
      'Never on Sunday',
      'Friday Night Lights',
      'Sunday in the Park',
    ];
    for (let words = 2; words <= 30; words += 2) {
      const programme = [
        'Kino am Markt – Programm',
        'Samstag, 15. Mai 2027',
        '',
        ...Array.from({ length: 12 }, (_, index) => [
          `${String(10 + index).padStart(2, '0')}:00`,
          films[index % films.length] ?? '',
          `Saal ${String(1 + (index % 2))} · ${'Originalfassung '.repeat(words).trim()} ${String(index + 1)}`,
          '',
        ]).flat(),
      ].join('\n');
      const pieces = capturePieces(programme);
      expect(pieces.length, String(words)).toBeGreaterThan(1);
      for (let screening = 0; screening < 12; screening += 1) {
        const time = `${String(10 + screening).padStart(2, '0')}:00`;
        const holding = pieces.filter((piece) => rowsOf(piece).includes(time));
        expect(holding, `${time}, ${String(words)} words`).toHaveLength(1);
        // The film's title is the line right after its time.
        const lines = holding[0]?.split('\n') ?? [];
        expect(lines[lines.indexOf(time) + 1], `${time}, ${String(words)} words`).toBe(
          films[screening % films.length],
        );
      }
      for (const piece of pieces.slice(1)) {
        // The day a later piece carries is the date, never a film.
        expect(piece.split('\n').slice(0, 4), String(words)).toEqual([
          'Kino am Markt – Programm',
          PIECE_GAP,
          'Samstag, 15. Mai 2027',
          expect.stringMatching(/^\d\d:00$/u),
        ]);
      }
    }
  });

  it('carries the lines under a day heading with it: the room that day is in', () => {
    const text = [
      'Harbour Conf 2027',
      'Trieste',
      '',
      'Friday 14 May 2027',
      'Room A',
      ...talks('one'),
      '',
      'Saturday 15 May 2027',
      'Room B',
      ...talks('two'),
    ].join('\n');
    const later = capturePieces(text).filter((piece) => {
      const firstRow = piece.split('\n').find((line) => line.includes(' Talk ')) ?? '';
      return firstRow.includes('(two)') && !piece.includes('(one)');
    });
    expect(later.length).toBeGreaterThan(0);
    for (const piece of later) {
      const lines = piece.split('\n');
      const at = lines.indexOf(PIECE_GAP);
      expect(lines.slice(at + 1, at + 3), piece).toEqual(['Saturday 15 May 2027', 'Room B']);
    }
  });

  it('cuts fixtures whose days head their own match, no time at a line start', () => {
    const fixtures = [
      'FC Lindenau – Fixtures',
      '',
      ...Array.from({ length: 14 }, (_, index) => [
        `Matchday ${String(index + 1)} – Saturday ${String(index + 1)} August 2027`,
        'FC Lindenau vs. SV Eichen',
        'Kick-off: 15:30',
        '',
      ]).flat(),
    ].join('\n');
    expect(fixtures.length).toBeLessThan(1500);
    const pieces = capturePieces(fixtures);
    expect(pieces.length).toBe(2);
    const days = pieces.flatMap(rowsOf).filter(isDayLine);
    expect(days).toHaveLength(14);
    for (const piece of pieces) {
      expect(rowsOf(piece).filter(isDayLine).length).toBeLessThanOrEqual(PIECE_SLOTS);
    }
    expect(pieces[1]?.startsWith(`FC Lindenau – Fixtures\n${PIECE_GAP}\nMatchday 11`)).toBe(true);
  });

  it('carries the dated heading a heading without a date counts from', () => {
    for (const second of ['Day 2', 'Saturday', 'Tag 2']) {
      const text = [
        'Harbour Conf 2027',
        'Friday 14 May 2027',
        ...talks('one'),
        second,
        ...talks('two'),
      ].join('\n');
      for (const piece of capturePieces(text).filter((each) => each.includes('(two)'))) {
        const lines = piece.split('\n');
        const firstRow = lines.find((line) => line.includes(' Talk ')) ?? '';
        if (!firstRow.includes('(two)')) {
          continue;
        }
        // "Day 2" alone says no date: the dated heading before it comes along.
        expect(lines.slice(0, 4), `${second}: ${piece}`).toEqual([
          'Harbour Conf 2027',
          PIECE_GAP,
          'Friday 14 May 2027',
          second,
        ]);
      }
    }
  });

  it('carries no dated row as a day: a row with its own lines after it heads nothing', () => {
    const text = [
      'Harbour Conf 2027',
      'Fr 14.05. 18:00 Welcome dinner at the harbour',
      'Bring your badge.',
      ...talks('one'),
    ].join('\n');
    const [, second] = capturePieces(text);
    expect(second?.split('\n').slice(0, 2)).toEqual(['Harbour Conf 2027', PIECE_GAP]);
    expect(second?.split('\n')[2]).toMatch(/^\d\d:\d\d Talk /u);
  });

  it('carries no head and no gap when the text starts with its first row', () => {
    const rows = Array.from(
      { length: 14 },
      (_, index) =>
        `${String(9 + Math.floor(index / 2))}:${index % 2 === 0 ? '00' : '30'} Talk ${String(index + 1)}`,
    ).join('\n');
    const pieces = capturePieces(rows);
    expect(pieces).toHaveLength(2);
    expect(pieces[1]?.split('\n')).not.toContain(PIECE_GAP);
    expect(pieces[1]?.startsWith('14:00 Talk 11')).toBe(true);
  });

  it('cuts a line longer than a piece into pieces of their own', () => {
    const sentence = 'The committee met again to talk about the season and its plans. ';
    const line = sentence.repeat(Math.ceil(14_000 / sentence.length)).trim();
    for (const text of [line, `Hi all,\n\n${line.slice(0, 6000)}\n\nSee you, Mia`]) {
      const pieces = capturePieces(text);
      expect(pieces.length).toBeGreaterThan(1);
      for (const piece of pieces) {
        expect(rowsOf(piece).join('\n').length).toBeLessThanOrEqual(PIECE_CHARS);
      }
      // Nothing is lost between the pieces: every word of the text is in one of them.
      expect(pieces.flatMap(rowsOf).join(' ').split(/\s+/u).filter(Boolean).length).toBe(
        text.split(/\s+/u).filter(Boolean).length,
      );
    }
  });

  it('cuts a long text without rows at its paragraphs', () => {
    const paragraph = 'A long newsletter paragraph about the season. '.repeat(12).trim();
    const text = Array.from({ length: 10 }, () => paragraph).join('\n\n');
    const pieces = capturePieces(text);
    expect(pieces.length).toBeGreaterThan(2);
    for (const piece of pieces) {
      expect(rowsOf(piece).join('\n').length).toBeLessThanOrEqual(PIECE_CHARS);
    }
  });
});
