import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import {
  ASK_FIELDS,
  type AskCase,
  type AskCaseReport,
  type AskReport,
  checkAsk,
  compareAskReports,
  formatAskReport,
  loadAskCases,
  readAskAnswer,
  rescoreAsk,
  scoreAsk,
} from './ask.ts';

// A Friday; the days below are relative to it.
const TODAY = '2026-12-04';

const single = (expect: AskCase['expect'], text = 'when did I last have lunch with Sarah?') =>
  ({ expect, id: 'case', lang: 'en', text }) satisfies AskCase;

const plan = (overrides: Partial<Extract<AskCase['expect'], { answer: unknown }>> = {}) => ({
  answer: 'latest' as const,
  calendar: null,
  days: null,
  kind: null,
  words: ['lunch sarah'],
  ...overrides,
});

describe('loadAskCases', () => {
  it('refuses an act without a question before it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bench-ask-'));
    const path = join(dir, 'ask.json');
    writeFileSync(
      path,
      JSON.stringify([{ expect: { act: 'new' }, id: 'bare', lang: 'en', text: 'plan another' }]),
    );
    expect(() => loadAskCases(path)).toThrow(
      'ask.json: "bare" expects an act and has no question before it',
    );
  });
});

describe('ask.json', () => {
  it('loads: ids unique, every day named in words the app reads', () => {
    const cases = loadAskCases(join(import.meta.dirname, 'ask.json'));
    expect(cases.length).toBeGreaterThan(60);
    expect(new Set(cases.map((each) => each.lang))).toEqual(new Set(['de', 'en']));
    expect(cases.some((each) => each.before !== undefined)).toBe(true);
  });
});

describe('readAskAnswer', () => {
  it('reads a plan as the app does and scores every part', () => {
    expect(
      readAskAnswer({ answer: 'latest', words: 'lunch sarah' }, single(plan()), TODAY),
    ).toEqual({
      failed: [],
      got: { answer: 'latest', calendar: '-', days: '-', kind: '-', words: 'lunch sarah' },
    });
  });

  it('compares the words as a set, and refuses a word that was not said', () => {
    const check = readAskAnswer({ answer: 'latest', words: 'sarah lunch' }, single(plan()), TODAY);
    expect(check.failed).toEqual([]);
    expect(check.got.words).toBe('lunch sarah');
    // The app cannot read a plan with a word not said, so every part is wrong.
    expect(
      readAskAnswer({ answer: 'latest', words: 'sarah lunch dinner' }, single(plan()), TODAY)
        .failed,
    ).toEqual(ASK_FIELDS);
  });

  it('works the days out on the day the bench runs, any reading accepted', () => {
    const askCase = single(
      plan({ answer: 'count', days: ['this year'], words: ['gym'] }),
      'how often did I go to the gym this year?',
    );
    expect(
      readAskAnswer({ answer: 'count', when: 'this year', words: 'gym' }, askCase, TODAY),
    ).toEqual({
      failed: [],
      got: {
        answer: 'count',
        calendar: '-',
        days: '2026-01-01..2026-12-31',
        kind: '-',
        words: 'gym',
      },
    });
    // Days the words did not say: the app cannot read the question, so every part is wrong.
    expect(
      readAskAnswer({ answer: 'count', when: 'last year', words: 'gym' }, askCase, TODAY).failed,
    ).toEqual(ASK_FIELDS);
  });

  it('reads a span by its two ends', () => {
    const askCase = single(
      plan({ answer: 'list', days: [{ from: 'January', to: 'March' }], words: ['doctor'] }),
      'show me all doctor visits between January and March',
    );
    expect(
      readAskAnswer(
        { answer: 'list', from: 'January', to: 'March', words: 'doctor' },
        askCase,
        TODAY,
      ),
    ).toMatchObject({ failed: [], got: { days: '2026-01-01..2026-03-31' } });
  });

  it('looks the calendar up by name, and takes any of the kinds a case accepts', () => {
    const askCase = single(
      plan({ answer: 'list', calendar: 'Groceries', kind: [null, 'task'], words: [''] }),
      "what's still on my groceries list?",
    );
    expect(readAskAnswer({ answer: 'list', calendar: 'groceries' }, askCase, TODAY)).toMatchObject({
      failed: [],
      got: { calendar: 'Groceries', kind: '-' },
    });
    expect(
      readAskAnswer({ answer: 'list', calendar: 'groceries', kind: 'task' }, askCase, TODAY).failed,
    ).toEqual([]);
    // A calendar not said: the app cannot read the question, so every part is wrong.
    expect(
      readAskAnswer({ answer: 'list', calendar: 'work', kind: 'task' }, askCase, TODAY).failed,
    ).toEqual(ASK_FIELDS);
  });

  it('keeps a follow-up to its question and the plan before it', () => {
    const askCase: AskCase = {
      before: {
        plan: { answer: 'latest', words: 'lunch sarah' },
        question: 'when did I last have lunch with Sarah?',
      },
      expect: plan({ answer: 'count', days: ['this year'] }),
      id: 'follow',
      lang: 'en',
      text: 'and how often this year?',
    };
    expect(
      readAskAnswer({ answer: 'count', when: 'this year', words: 'lunch sarah' }, askCase, TODAY)
        .failed,
    ).toEqual([]);
  });
});

describe('checkAsk', () => {
  it('passes a question that asks nothing only when read as nothing', () => {
    expect(checkAsk({ nothing: true }, { kind: 'nothing' }, TODAY).failed).toEqual([]);
    expect(
      checkAsk({ nothing: true }, { kind: 'failed', reason: 'no' }, TODAY).failed,
    ).toHaveLength(5);
  });

  it('passes words that ask to do something only when read as that act', () => {
    expect(checkAsk({ act: 'new' }, { act: 'new', kind: 'act' }, TODAY).failed).toEqual([]);
    expect(checkAsk({ act: 'new' }, { act: 'change', kind: 'act' }, TODAY)).toMatchObject({
      failed: ASK_FIELDS,
      got: { answer: 'act: change' },
    });
    expect(checkAsk({ act: 'change' }, { kind: 'nothing' }, TODAY).failed).toHaveLength(5);
    // A question read as an act gets every part wrong, and so does nothing read as one.
    expect(checkAsk(plan(), { act: 'new', kind: 'act' }, TODAY)).toMatchObject({
      failed: ASK_FIELDS,
      got: { words: 'act: new' },
    });
    expect(checkAsk({ nothing: true }, { act: 'new', kind: 'act' }, TODAY).failed).toHaveLength(5);
  });

  it('reads an act from the model’s answer, after the question before it', () => {
    const followUp: AskCase = {
      before: { plan: { answer: 'latest', words: 'dentist' }, question: 'last dentist visit?' },
      expect: { act: 'new' },
      id: 'again',
      lang: 'en',
      text: 'plan the next one for March',
    };
    expect(readAskAnswer({ act: 'new' }, followUp, TODAY).failed).toEqual([]);
    expect(readAskAnswer({ answer: 'next', words: 'dentist' }, followUp, TODAY).failed).toEqual(
      ASK_FIELDS,
    );
  });

  it('fails every part of a question read as nothing', () => {
    expect(checkAsk(plan(), { kind: 'nothing' }, TODAY)).toEqual({
      failed: ['answer', 'words', 'days', 'calendar', 'kind'],
      got: {
        answer: 'nothing',
        calendar: 'nothing',
        days: 'nothing',
        kind: 'nothing',
        words: 'nothing',
      },
    });
  });
});

const caseReport = (id: string, failed: AskCaseReport['failed'], blind = false): AskCaseReport => ({
  answer: {},
  blind,
  failed,
  got: { answer: 'list', calendar: '-', days: '-', kind: '-', words: 'x' },
  id,
  lang: 'en',
  ms: 1000,
  prompt: '',
  text: `text of ${id}`,
});

const report = (cases: ReadonlyArray<AskCaseReport>, sha = 'abc'): AskReport => ({
  cases,
  pipeline: 'tuned',
  provider: 'openai:calendar',
  score: scoreAsk(cases),
  sha,
  timeZone: 'Europe/Vienna',
  today: TODAY,
  when: '2026-12-04T10:00:00.000Z',
});

describe('the ask report', () => {
  it('scores whole cases and each part', () => {
    expect(scoreAsk([caseReport('a', []), caseReport('b', ['days', 'words'])])).toEqual({
      cases: 1,
      fields: { answer: 2, calendar: 2, days: 1, kind: 2, words: 1 },
      total: 2,
    });
  });

  it('names an open case it got wrong and only counts a blind one', () => {
    const table = formatAskReport(
      report([caseReport('open-one', ['words']), caseReport('hidden-one', ['days'], true)]),
    );
    expect(table).toContain('✗ open-one');
    expect(table).toContain('words=x');
    expect(table).not.toContain('hidden-one');
    expect(table).toContain('blind ');
  });

  it('compares two runs by the cases that flipped', () => {
    const lines = compareAskReports(
      report([caseReport('a', ['words']), caseReport('b', [])], 'old'),
      report([caseReport('a', []), caseReport('b', [])]),
    );
    expect(lines).toContain('1/2 → 2/2');
    expect(lines).toContain('a');
  });

  it('scores a report again by the cases as they are now', () => {
    const before = report([
      {
        ...caseReport('kept', ['words']),
        answer: { answer: 'latest', words: 'lunch sarah' },
        text: 'when did I last have lunch with Sarah?',
      },
      caseReport('gone', []),
    ]);
    const { left, report: again } = rescoreAsk(before, [{ ...single(plan()), id: 'kept' }], {
      sha: 'new',
      when: '2026-12-05T10:00:00.000Z',
    });
    expect(left).toEqual(['gone']);
    expect(again.score).toMatchObject({ cases: 1, total: 1 });
    expect(again.rescored).toEqual({ left: ['gone'], sha: 'abc', when: before.when });
  });
});
