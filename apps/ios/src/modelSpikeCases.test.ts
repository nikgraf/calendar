import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vite-plus/test';
import { spikeCasesOf } from './modelSpikeCases.ts';

const CASES_DIR = join(import.meta.dirname, '..', '..', 'desktop', 'e2e', 'bench', 'cases');

it('takes each open case’s first phrase, with the names its prompt lists', () => {
  const turns = [{ input: { text: 'Lunch at noon' } }, { input: { text: 'make it one' } }];
  expect(
    spikeCasesOf({
      './a-lunch.json': { calendars: ['Work'], lists: ['Home'], turns },
      './b-said.json': { turns: [{ input: { audio: 'b.m4a', transcript: 'Dentist at 9' } }] },
      // The page shows every phrase with its answer: a blind case never reaches it.
      './blind.json': { blind: true, turns },
      // The phone reads a phrase on its own day and clock.
      './broken.json': { turns: [] },
      './clock.json': { clock: '22:00', turns },
      './said-on.json': { saidOn: 3, turns },
    }),
  ).toEqual([
    { calendars: ['Work'], id: 'a-lunch', lists: ['Home'], text: 'Lunch at noon' },
    { id: 'b-said', text: 'Dentist at 9' },
  ]);
});

it('reads every bench case but the blind ones and those with a day or clock of their own', () => {
  const files = Object.fromEntries(
    readdirSync(CASES_DIR)
      .filter((file) => file.endsWith('.json'))
      .map((file) => [
        `./${file}`,
        JSON.parse(readFileSync(join(CASES_DIR, file), 'utf8')) as Record<string, unknown>,
      ]),
  );
  const left = Object.values(files).filter(
    (file) => file['blind'] === true || file['saidOn'] !== undefined || file['clock'] !== undefined,
  );
  const cases = spikeCasesOf(files);
  expect(left.length).toBeGreaterThan(0);
  expect(cases.length).toBeGreaterThan(200);
  expect(cases).toHaveLength(Object.keys(files).length - left.length);
});
