import { describe, expect, it } from 'vite-plus/test';
import {
  captureNotes,
  MAX_CAPTURE_NOTES_CHARS,
  prepareCaptureText as prepareAt,
  resolveUnstatedYear,
} from './capture.ts';

/** The cap the tests read with: the model's (`TUNED_CAPTURE_TEXT_CHARS`), the one the app uses. */
const MAX_TEXT = 4000;
const prepareCaptureText = (raw: string) => prepareAt(raw, MAX_TEXT);
const at = (referenceDate: string, sourceText = '') => ({ referenceDate, sourceText });

describe('prepareCaptureText', () => {
  it('normalises newlines and blank runs', () => {
    const { text, truncated } = prepareCaptureText(
      'Hi\r\n\r\n\r\n\r\nTeam   meeting\ttomorrow \r\n',
    );
    expect(text).toBe('Hi\n\nTeam meeting tomorrow');
    expect(truncated).toBe(false);
  });

  it('cuts a quoted reply but keeps a thread that starts quoted', () => {
    const mail = ['Moved to Friday 10:00.', '', 'On Mon, Sep 14, Anna wrote:', '> Thursday 09:00?'];
    expect(prepareCaptureText(mail.join('\n')).text).toBe('Moved to Friday 10:00.');
    // A forward: the first content line is already the marker, so nothing
    // precedes it and the quoted mail is the whole message.
    const forward = ['> Dinner Saturday 19:00', '> at Figlmüller'].join('\n');
    expect(prepareCaptureText(forward).text).toBe(forward);
  });

  it('recognises Outlook and German reply separators', () => {
    expect(prepareCaptureText('New time.\n-----Original Message-----\nOld').text).toBe('New time.');
    expect(prepareCaptureText('Neu.\nAm 14.09.2026 schrieb Anna:\nAlt').text).toBe('Neu.');
    expect(prepareCaptureText('Top.\n________________________________\nOld').text).toBe('Top.');
  });

  it('clips URLs and encoded junk, never prose written without spaces', () => {
    const url = `https://example.com/${'x'.repeat(200)}`;
    const { text } = prepareCaptureText(`Tickets: ${url} see you`);
    expect(text.length).toBeLessThan(90);
    expect(text.endsWith('… see you')).toBe(true);
    expect(prepareCaptureText(`id ${'QUJD'.repeat(40)} end`).text).toMatch(
      /^id Q{1}[A-Z]{59}… end$/,
    );
    // A Japanese invitation is one whitespace-delimited "token".
    const invitation = `${'来週の金曜日、十月十日の午後三時に会議室四で打ち合わせを行います。'.repeat(3)}場所は本社です。`;
    expect(prepareCaptureText(invitation).text).toBe(invitation);
  });

  it('caps at a line boundary and says so', () => {
    const line = `${'word '.repeat(19)}end`;
    const raw = Array.from({ length: 100 }, () => line).join('\n');
    const { text, truncated } = prepareCaptureText(raw);
    expect(truncated).toBe(true);
    expect(text.length).toBeLessThanOrEqual(MAX_TEXT);
    expect(text.endsWith('end')).toBe(true);
  });
});

/** A mail with a rule of underscores under its first line, a link below the rule. */
const ruledMail = (rule: string) =>
  ['Planning, Thursday 10:00.', rule, 'Join: https://example.com/meet/abc', 'ID 123'].join('\n');

describe('captureNotes', () => {
  it('tidies the text as the model reads it and keeps its lines', () => {
    expect(
      captureNotes('  JAZZ   NIGHT \r\nFri 12 June\t8 pm\r\n\r\n\r\n\r\nPorgy & Bess\n\n'),
    ).toBe('JAZZ NIGHT\nFri 12 June 8 pm\n\nPorgy & Bess');
    // A non-breaking and a zero-width space are plain spaces in the notes too.
    expect(captureNotes('Room\u00A04\u200Bupstairs')).toBe('Room 4 upstairs');
  });

  it('leaves the quoted reply out, as the model never read it', () => {
    const mail = ['Moved to Friday 10:00.', '', 'On Mon, Sep 14, Anna wrote:', '> Thursday 09:00?'];
    expect(captureNotes(mail.join('\n'))).toBe('Moved to Friday 10:00.');
  });

  it('ends at the line the model stops reading at, whatever clipping did to it', () => {
    // A rule of underscores is the mail quoted under a reply; one over the
    // clip length is read on by the model (an invite's frame), so the
    // notes read on too and keep the link under it.
    const quoted = ruledMail('_'.repeat(32));
    expect(prepareCaptureText(quoted).text).toBe('Planning, Thursday 10:00.');
    expect(captureNotes(quoted)).toBe('Planning, Thursday 10:00.');
    const framed = ruledMail('_'.repeat(80));
    expect(prepareCaptureText(framed).text.endsWith('ID 123')).toBe(true);
    expect(captureNotes(framed)).toBe(framed);
  });

  it('keeps a link whole where the model reads it clipped', () => {
    const url = `https://example.com/join/${'x'.repeat(200)}`;
    const raw = `Tickets: ${url} see you`;
    expect(prepareCaptureText(raw).text).not.toContain(url);
    expect(captureNotes(raw)).toBe(raw);
  });

  it('drops a link the cap falls in whole, however long the link is', () => {
    // Half a link opens another page, or none.
    const lead = 'word '.repeat((MAX_CAPTURE_NOTES_CHARS - 500) / 5);
    const link = `https://example.com/meet/${'a'.repeat(600)}`;
    expect(captureNotes(`${lead}Join: ${link} and bring the slides`)).toBe(`${lead}Join:\n…`);
    // A text that is one link has nothing before it to end at: cut where the room ends.
    const only = captureNotes(`https://example.com/${'a'.repeat(2 * MAX_CAPTURE_NOTES_CHARS)}`);
    expect(only).toHaveLength(MAX_CAPTURE_NOTES_CHARS);
    expect(only.endsWith('a\n…')).toBe(true);
  });

  it('keeps a text of exactly the cap and marks nothing', () => {
    const exact = `${'word '.repeat(MAX_CAPTURE_NOTES_CHARS / 5 - 1)}words`;
    expect(exact).toHaveLength(MAX_CAPTURE_NOTES_CHARS);
    expect(captureNotes(exact)).toBe(exact);
  });

  it('cuts a longer text at the end of a word and says so with an ellipsis', () => {
    const tidy = Array.from({ length: 400 }, (_, index) => `Line ${String(index)} of the schedule`)
      .join('\n')
      .trim();
    const notes = captureNotes(tidy);
    expect(notes.length).toBeLessThanOrEqual(MAX_CAPTURE_NOTES_CHARS);
    expect(notes.endsWith('\n…')).toBe(true);
    const kept = notes.slice(0, -2);
    // A prefix of the text that ends where a word does: the next character is a gap.
    expect(tidy.startsWith(kept)).toBe(true);
    expect(tidy.charAt(kept.length)).toMatch(/[ \n]/);
    // No further than a word from the room there was.
    expect(kept.length).toBeGreaterThan(MAX_CAPTURE_NOTES_CHARS - 30);
  });

  it('keeps the last word when it ends exactly where the room does', () => {
    // The room is the cap less the mark; "end" fills it to the last character.
    const room = MAX_CAPTURE_NOTES_CHARS - 2;
    const filled = `${'word '.repeat((room - 3) / 5)}end`;
    expect(filled).toHaveLength(room);
    expect(captureNotes(`${filled}${' more'.repeat(10)}`)).toBe(`${filled}\n…`);
  });

  it('cuts prose without spaces where the room ends, never inside a character', () => {
    const japanese = '来週の金曜日、午後三時に会議室四で打ち合わせを行います。'.repeat(300);
    const cut = captureNotes(japanese);
    expect(cut).toHaveLength(MAX_CAPTURE_NOTES_CHARS);
    expect(cut).toBe(`${japanese.slice(0, MAX_CAPTURE_NOTES_CHARS - 2)}\n…`);
    // An early gap is no place to cut: nearly all of the text would go.
    const greeted = `こんにちは ${japanese}`;
    expect(captureNotes(greeted).length).toBeGreaterThan(MAX_CAPTURE_NOTES_CHARS - 5);
    // Each emoji is two code units; the room ends between the halves of one.
    const emoji = `a${'😀'.repeat(4000)}`;
    const whole = captureNotes(emoji);
    expect(whole).toBe(`a${'😀'.repeat((MAX_CAPTURE_NOTES_CHARS - 4) / 2)}\n…`);
  });
});

describe('resolveUnstatedYear', () => {
  it('keeps a date the text dates itself', () => {
    expect(resolveUnstatedYear('2026-03-14', at('2026-09-20', 'Pi day 2026'))).toBe('2026-03-14');
  });

  it('keeps a year written with the date, however the date is written', () => {
    for (const text of [
      'Reunion on Saturday, 14 March 2026',
      'Reunion March 14, 2026, 18:00',
      'Reunion 14.03.2026',
      'Reunion March 14. 2026',
      'Room 2, 14-Mar-2026',
      'Festival 2026: 14–16 March',
      'Festival 14–16-Mar-2026',
      'Reunion 2026-03-14T18:00',
      'Reunion: el 14 de marzo de 2026',
      'Festival 14–16 March 2026',
      'FESTIVAL 2026\nSat 14 March',
      // The sent line names another day of the year, the reunion its own.
      '7 December 2026\nReunion on 14 March 2026',
    ]) {
      expect(resolveUnstatedYear('2026-03-14', at('2026-09-20', text)), text).toBe('2026-03-14');
    }
  });

  it('keeps the first days of a range or a list whose year is written after the last', () => {
    for (const [date, text] of [
      ['2026-02-28', 'Festival 28 February – 2 March 2026'],
      ['2026-03-14', 'Festival 14.03. – 16.03.2026'],
      ['2026-03-12', 'Concerts on 12, 19 and 26 March 2026'],
    ] as const) {
      expect(resolveUnstatedYear(date, at('2026-06-01', text)), text).toBe(date);
    }
  });

  it('keeps a year whose line holds numbers of no date', () => {
    for (const text of [
      '10th Annual Festival 2026\nSat 14 March',
      'FESTIVAL 2026 · 3 DAYS\nSat 14 March',
      'SAT 14 MARCH\n2026 · 8 PM',
      'Season 2026/27\nSat 14 March',
      'SAT 14 MARCH\n2026 8 PM',
      'SA 14. MÄRZ\n2026 19 Uhr',
      'SAT 14 MARCH\n8 PM 2026',
    ]) {
      expect(resolveUnstatedYear('2026-03-14', at('2026-12-07', text)), text).toBe('2026-03-14');
    }
  });

  it('moves a date whose year the text writes only with another day', () => {
    // A mail's sent line dates the mail, not the kickoff it announces.
    for (const sent of [
      '7 December 2026',
      'Sent: Mon, 7 Dec 2026 12:30',
      'Date: 2026-12-07T09:12:00+01:00',
      // The day of the kickoff is the month of the mail.
      'Gesendet: 07.12.2026',
      // Orders that write the year first: its month and day follow it.
      '보낸 날짜: 2026년 12월 7일 오전 9:14',
      'Elküldve: 2026. december 7.',
      // A copyright year dates the text, not an event in it.
      '© 2026 Office Team GmbH',
      '©2026 Office Team GmbH',
      '© Copyright 2026 Office Team GmbH',
      'Copyright 2026 Office Team GmbH',
      '(c) 2026 Office Team GmbH',
      // A date in separate numbers: the 12 is the mail's month, not the kickoff's day.
      'Odesláno: 7. 12. 2026',
      'Sent: 7-Dec-2026',
      '送信日時: 2026年12月7日 9:14',
      'Sent: Mon,07.12.2026',
    ]) {
      const mail = `${sent}\nSave the date: the January kickoff on Tuesday 12 January, 10:00`;
      expect(resolveUnstatedYear('2026-01-12', at('2026-12-07', mail)), sent).toBe('2027-01-12');
    }
    // A date is written on one line: the kickoff's day above lends the sent line none.
    const signed = 'Save the date: the kickoff on Tuesday 12 January\n7 Dec 2026';
    expect(resolveUnstatedYear('2026-01-12', at('2026-12-07', signed))).toBe('2027-01-12');
    // A longer number is no year: a phone number holds the digits by chance.
    expect(resolveUnstatedYear('2026-03-14', at('2026-09-20', 'Call +43 1 20265'))).toBe(
      '2027-03-14',
    );
  });

  it('keeps a recent past date (the mail is a week old)', () => {
    expect(resolveUnstatedYear('2026-09-01', at('2026-09-20'))).toBe('2026-09-01');
  });

  it('moves a date well in the past to the coming year', () => {
    expect(resolveUnstatedYear('2026-03-14', at('2026-09-20'))).toBe('2027-03-14');
  });

  it('constrains Feb 29 when the next year has none', () => {
    expect(resolveUnstatedYear('2028-02-29', at('2028-12-01'))).toBe('2029-02-28');
  });
});
