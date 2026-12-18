import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeFixtureLanguageModel, type QuickAddPrefill } from '@calendar/ai';
import { describe, expect, it } from 'vite-plus/test';
import {
  captureAsks,
  type CaptureCase,
  type CaptureCaseReport,
  captureDrafts,
  type CaptureReport,
  caseRight,
  checkCapture,
  formatCaptureReport,
  loadCaptureCases,
  rescoreCapture,
  scoreCapture,
  selectCaptureCases,
} from './capture.ts';

const ZONE = 'Europe/Vienna';

const draft = (overrides: Partial<QuickAddPrefill> = {}): QuickAddPrefill => ({
  date: '2026-12-11',
  endTime: '20:30',
  isAllDay: false,
  location: 'Lindengasse 14, 3rd floor',
  startTime: '19:30',
  title: 'Dinner at Lea’s',
  ...overrides,
});

const dinner = {
  date: '2026-12-11',
  place: ['Lindengasse 14'],
  start: '19:30',
  title: ["Dinner at Lea's", 'Dinner'],
} as const;

const writeCase = (dir: string, name: string, body: unknown) => {
  writeFileSync(join(dir, `${name}.json`), JSON.stringify(body));
};

const caseBody = (events: unknown) => ({
  events,
  lang: 'en',
  tags: [],
  text: 'Dinner',
  today: '2026-12-07',
});

describe('loadCaptureCases', () => {
  it('reads the open and the blind cases, the blind ones marked', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bench-capture-'));
    mkdirSync(join(dir, 'blind'));
    writeCase(dir, 'open-one', caseBody([dinner]));
    writeCase(join(dir, 'blind'), 'hidden-one', caseBody([]));
    expect(loadCaptureCases(dir).map((each) => [each.id, each.blind])).toEqual([
      ['open-one', false],
      ['hidden-one', true],
    ]);
  });

  it('refuses a case no answer could be scored against', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bench-capture-'));
    writeCase(dir, 'backwards', caseBody([{ ...dinner, endDate: '2026-12-10', start: null }]));
    expect(() => loadCaptureCases(dir)).toThrow(
      'capture: "backwards": the last day 2026-12-10 is not after 2026-12-11',
    );
    const twice = mkdtempSync(join(tmpdir(), 'bench-capture-'));
    mkdirSync(join(twice, 'blind'));
    writeCase(twice, 'same', caseBody([]));
    writeCase(join(twice, 'blind'), 'same', caseBody([]));
    expect(() => loadCaptureCases(twice)).toThrow('capture: the case "same" is there twice');
  });
});

describe('selectCaptureCases', () => {
  const each = (id: string, lang: 'de' | 'en', tags: ReadonlyArray<string>, blind = false) => ({
    blind,
    events: [],
    id,
    lang,
    tags,
    text: '',
    today: '2026-12-07',
  });
  const cases = [
    each('en-poster', 'en', ['poster']),
    each('de-mail', 'de', ['mail']),
    each('en-hidden', 'en', ['poster'], true),
  ];

  it('is every case, the blind ones too, when MODEL_BENCH_CASES names none', () => {
    expect(selectCaptureCases(cases, undefined, { showBlind: false })).toEqual(cases);
  });

  it('names cases by language, tag or a part of the id, and open ones only', () => {
    const ids = (value: string, showBlind = false) =>
      selectCaptureCases(cases, value, { showBlind }).map((one) => one.id);
    expect(ids('en')).toEqual(['en-poster']);
    expect(ids('#poster')).toEqual(['en-poster']);
    expect(ids('mail, hidden')).toEqual(['de-mail']);
    expect(ids('#poster', true)).toEqual(['en-poster', 'en-hidden']);
  });
});

describe('the capture cases', () => {
  it('load: both languages, texts with no event, events over several days', () => {
    const cases = loadCaptureCases(join(import.meta.dirname, 'capture'));
    expect(cases.length).toBeGreaterThanOrEqual(50);
    expect(new Set(cases.map((each) => each.lang))).toEqual(new Set(['de', 'en']));
    expect(cases.some((each) => each.events.length === 0)).toBe(true);
    expect(cases.some((each) => each.events.some((event) => event.endDate !== undefined))).toBe(
      true,
    );
  });
});

describe('checkCapture', () => {
  it('scores a draft right in every part: the title and place by their words, the end an hour on', () => {
    const check = checkCapture([dinner], [draft()]);
    expect(check).toEqual({
      events: [
        {
          failed: [],
          got: 'Dinner at Lea’s | 2026-12-11 | 19:30-20:30 | Lindengasse 14, 3rd floor',
        },
      ],
      madeUp: [],
      unread: false,
    });
    expect(caseRight(check)).toBe(true);
  });

  it('takes a title holding an accepted one’s words in order, with at most five more beside them', () => {
    // The teacher's run: "Termin bei Dr. Leitner" against "Termin Dr. Leitner", "OS 211 Vienna (VIE) → Berlin (BER)" against "OS 211".
    const titled = (title: string) => checkCapture([dinner], [draft({ title })]).events[0]?.failed;
    expect(titled('Dinner bei Lea')).toEqual([]);
    expect(titled('Friday: dinner at Lea’s with the Hubers')).toEqual([]);
    expect(titled('Lunch at Lea’s')).toEqual(['title']);
    expect(titled('Dinner at Lea’s, Lindengasse 14, third floor, at half past seven')).toEqual([
      'title',
    ]);
  });

  it('ends a late start with no end where the app does: the day’s last minute', () => {
    // Review: an hour after 23:15 would be the next day; the app's draft ends at 23:59.
    const check = checkCapture(
      [{ ...dinner, start: '23:15' }],
      [draft({ endTime: '23:59', startTime: '23:15' })],
    );
    expect(check.events[0]?.failed).toEqual([]);
  });

  it('matches two events on one day and start by their titles, whatever order the drafts come in', () => {
    // Codex round 1: the drafts come sorted by title, and were matched by their place in the list.
    const deadline = (title: string) => ({
      date: '2026-12-11',
      place: null,
      start: null,
      title: [title],
    });
    const allDay = (title: string) =>
      draft({ endTime: '01:00', isAllDay: true, location: undefined, startTime: '00:00', title });
    const check = checkCapture(
      [deadline('Rent deadline'), deadline('Insurance deadline')],
      [allDay('Insurance deadline'), allDay('Rent deadline')],
    );
    expect(check.events.map((event) => event.failed)).toEqual([[], []]);
  });

  it('names each part a draft got wrong', () => {
    const check = checkCapture(
      [{ ...dinner, end: '22:00' }],
      [draft({ location: 'Figlmüller', title: 'Lunch' })],
    );
    expect(check.events[0]?.failed).toEqual(['title', 'times', 'place']);
  });

  it('matches a draft on another day by its title: found, the day wrong', () => {
    const check = checkCapture([dinner], [draft({ date: '2026-12-12' })]);
    expect(check.events[0]?.failed).toEqual(['day']);
    expect(check.madeUp).toEqual([]);
  });

  it('counts an event no draft stands for as missed and a draft no event wants as made up', () => {
    const check = checkCapture(
      [dinner],
      [draft({ date: '2026-12-20', startTime: '09:00', title: 'Brunch' })],
    );
    expect(check.events[0]).toEqual({
      failed: ['found', 'title', 'day', 'lastDay', 'times', 'place'],
      got: '-',
    });
    expect(check.madeUp).toEqual(['Brunch | 2026-12-20 | 09:00-20:30 | Lindengasse 14, 3rd floor']);
  });

  it('pairs each event with the draft on its day and start, whatever the order', () => {
    const lunch = { ...dinner, start: '12:00', title: ['Lunch'] };
    const check = checkCapture(
      [dinner, lunch],
      [draft({ endTime: '13:00', startTime: '12:00', title: 'Lunch' }), draft()],
    );
    expect(check.events.map((event) => event.failed)).toEqual([[], []]);
  });

  it('holds an all-day event and its last day', () => {
    const stay = {
      date: '2027-01-22',
      endDate: '2027-01-24',
      place: null,
      start: null,
      title: ['Stay'],
    };
    const allDay = draft({
      date: '2027-01-22',
      endDate: '2027-01-24',
      endTime: '01:00',
      isAllDay: true,
      location: undefined,
      startTime: '00:00',
      title: 'Stay',
    });
    expect(checkCapture([stay], [allDay]).events[0]?.failed).toEqual([]);
    const { endDate: _last, ...oneDay } = allDay;
    expect(checkCapture([stay], [oneDay]).events[0]?.failed).toEqual(['lastDay']);
  });

  it('wants nothing from a text with no event, and nothing of an answer that is no reading', () => {
    expect(caseRight(checkCapture([], []))).toBe(true);
    expect(caseRight(checkCapture([], [draft()]))).toBe(false);
    expect(caseRight(checkCapture([], undefined))).toBe(false);
  });
});

describe('the tuned pipeline on the fixture model', () => {
  it('asks the tuned prompt and reads its answer as the app does', async () => {
    const captureCase: CaptureCase = {
      blind: false,
      events: [
        {
          date: '2026-12-09',
          end: '14:00',
          place: ['Figlmüller'],
          start: '13:00',
          title: ['Lunch'],
        },
        { date: '2026-12-10', endDate: '2026-12-12', place: null, start: null, title: ['Offsite'] },
      ],
      id: 'fixture',
      lang: 'en',
      tags: [],
      text: 'Lunch | +2 | 13:00-14:00 | Figlmüller\nOffsite | +3..+5',
      today: '2026-12-07',
    };
    const [asked, ...more] = captureAsks('tuned', captureCase);
    expect(more).toEqual([]);
    expect(asked?.jsonSchema).toBeUndefined();
    expect(asked?.prompt.startsWith('Events from a text as JSON.\n')).toBe(true);
    const answer = await makeFixtureLanguageModel().generateJson({
      jsonSchema: undefined,
      prompt: asked?.prompt ?? '',
    });
    const check = checkCapture(
      captureCase.events,
      captureDrafts([{ answer, text: asked?.text ?? '' }], {
        referenceDate: '2026-12-07',
        timeZone: ZONE,
      }),
    );
    expect(caseRight(check)).toBe(true);
  });
});

const report = (cases: ReadonlyArray<CaptureCaseReport>): CaptureReport => ({
  cases,
  pipeline: 'tuned',
  provider: 'openai:test',
  score: scoreCapture(cases),
  sha: 'abc',
  timeZone: ZONE,
  when: '2026-12-07T10:00:00.000Z',
});

const caseReport = (
  id: string,
  blind: boolean,
  answer: unknown,
  text = 'Dinner | +4 | 19:30-20:30 | Lindengasse 14',
): CaptureCaseReport => ({
  ...checkCapture([dinner], undefined),
  answer,
  blind,
  id,
  lang: 'en',
  ms: 1000,
  prompt: `Events from a text as JSON.\nDays: …\nText:\n${text}`,
  tags: ['mail'],
  text,
});

describe('formatCaptureReport', () => {
  it('scores the parts over the events, and names no blind case', () => {
    const table = formatCaptureReport(
      report([caseReport('open-miss', false, {}), caseReport('blind-miss', true, {})]),
    );
    expect(table).toContain('cases 0/2 · found 0/2 · title 0/2');
    expect(table).toContain('✗ open-miss  no reading');
    expect(table).not.toContain('blind-miss');
  });
});

describe('rescoreCapture', () => {
  it('reads the answers again by the cases as they are now, from the text the run gave', () => {
    const answer = {
      events: [
        { date: '2026-12-11', location: 'Lindengasse 14', startTime: '19:30', title: 'Dinner' },
      ],
    };
    const before = report([caseReport('dinner', false, answer), caseReport('gone', false, answer)]);
    const now: CaptureCase = {
      blind: false,
      events: [dinner],
      id: 'dinner',
      lang: 'en',
      tags: ['mail'],
      text: 'Dinner | +4 | 19:30-20:30 | Lindengasse 14',
      today: '2026-12-07',
    };
    const { left, report: after } = rescoreCapture(before, [now], { sha: 'def', when: 'now' });
    expect(left).toEqual(['gone']);
    expect(after.score.cases).toBe(1);
    expect(after.rescored).toEqual({
      left: ['gone'],
      sha: 'abc',
      when: '2026-12-07T10:00:00.000Z',
    });
  });

  it('scores a report of the old prompt again from its lines, since nothing makes its drafts any more', () => {
    const stored: CaptureCaseReport = {
      ...caseReport('dinner', false, { title: 'Dinner' }),
      events: [
        { failed: ['title'], got: 'Dinner with Lea | 2026-12-11 | 19:30-20:30 | Lindengasse 14' },
      ],
      madeUp: ['Ski week | 2027-01-09..2027-01-16 | all day'],
      unread: false,
    };
    const before: CaptureReport = { ...report([stored]), pipeline: 'current' };
    const skiWeek = {
      date: '2027-01-09',
      endDate: '2027-01-16',
      place: null,
      start: null,
      title: ['Ski week'],
    };
    const now: CaptureCase = {
      blind: false,
      events: [dinner, skiWeek],
      id: 'dinner',
      lang: 'en',
      tags: ['mail'],
      text: stored.text,
      today: '2026-12-07',
    };
    const { report: after } = rescoreCapture(before, [now], { sha: 'def', when: 'now' });
    expect(after.cases[0]?.events.map((each) => each.failed)).toEqual([[], []]);
    expect(after.cases[0]?.madeUp).toEqual([]);
    expect(after.score.cases).toBe(1);
  });
});
