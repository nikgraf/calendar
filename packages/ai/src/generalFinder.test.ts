import { buildFindTimePrompt } from './findTime.ts';
import { describe, expect, it } from 'vite-plus/test';
import { buildGeneralFinderPrompt, GENERAL_FINDER_SCHEMA } from './generalFinder.ts';

describe('buildGeneralFinderPrompt', () => {
  it('is the app’s finder prompt, a length asked for only where one is said', () => {
    const input = {
      phrase: 'an hour tomorrow',
      referenceDate: '2026-11-13',
      timeZone: 'Europe/Vienna',
    };
    const app = buildFindTimePrompt(input).split('\n');
    const general = buildGeneralFinderPrompt(input).split('\n');
    expect(general).toHaveLength(app.length);
    const changed = general.filter((line, index) => line !== app[index]);
    expect(changed).toEqual([
      'durationMinutes only when the phrase says how long: "90 min" is 90, "2h" is 120, "half an',
    ]);
    expect(GENERAL_FINDER_SCHEMA.required).toEqual([]);
  });
});
