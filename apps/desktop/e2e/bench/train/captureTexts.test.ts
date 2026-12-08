import { fileURLToPath } from 'node:url';
import { Temporal } from '@calendar/core';
import { describe, expect, it } from 'vite-plus/test';
import { loadCaptureCases } from '../capture.ts';
import { fold } from '../check.ts';
import {
  buildCaptureGeneratorPrompt,
  CAPTURE_BRIEFS,
  captureCount,
  captureDateOf,
  captureTextsOf,
} from './captureTexts.ts';
import type { Names } from './phrases.ts';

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
    ['Jonas', 'Aigner'],
    ['Kaia', 'Moreau'],
  ],
  places: [
    'Kulturhaus Ost',
    'Café Mira',
    'Sporthalle Nord',
    'Gasthaus zur Linde',
    'Pier 4',
    'Atelier 9',
  ],
};

const CAPTURE_CASES = fileURLToPath(new URL('../capture', import.meta.url));

describe('CAPTURE_BRIEFS', () => {
  it('ask for every kind of text in both languages at every length, four times', () => {
    expect(CAPTURE_BRIEFS).toHaveLength(4 * 2 * 3 * 10);
    const kinds = new Set(CAPTURE_BRIEFS.map((brief) => `${brief.language} ${brief.length}`));
    expect(kinds.size).toBe(6);
    expect(new Set(CAPTURE_BRIEFS.map((brief) => brief.source)).size).toBe(10);
    // About 2,300 texts in all.
    expect(CAPTURE_BRIEFS.reduce((sum, brief) => sum + captureCount(brief), 0)).toBe(2320);
  });
});

describe('buildCaptureGeneratorPrompt', () => {
  const english = CAPTURE_BRIEFS.findIndex(
    (brief) => brief.language === 'en' && brief.source === 'booking' && brief.length === 'long',
  );

  it('asks for the count, the language and the texts around the brief’s today, the same on every run', () => {
    const prompt = buildCaptureGeneratorPrompt(CAPTURE_BRIEFS[english]!, english, NAMES);
    const today = captureDateOf(english);
    const weekday = Temporal.PlainDate.from(today).toLocaleString('en-US', { weekday: 'long' });
    expect(prompt).toContain('Write 4 texts: confirmations of a booking');
    expect(prompt).toContain('Language: English.');
    expect(prompt).toContain(`The person reads them on ${weekday}, ${today}.`);
    expect(prompt).toContain('Between them, the texts should cover: ');
    expect(buildCaptureGeneratorPrompt(CAPTURE_BRIEFS[english]!, english, NAMES)).toBe(prompt);
    expect(buildCaptureGeneratorPrompt(CAPTURE_BRIEFS[english]!, english + 240, NAMES)).not.toBe(
      prompt,
    );
  });

  it('asks texts without events for nothing to cover, and German ones never for American dates', () => {
    const none = CAPTURE_BRIEFS.findIndex((brief) => brief.source === 'none');
    expect(buildCaptureGeneratorPrompt(CAPTURE_BRIEFS[none]!, none, NAMES)).not.toContain(
      'should cover',
    );
    const american = CAPTURE_BRIEFS.map((brief, index) =>
      buildCaptureGeneratorPrompt(brief, index, NAMES),
    ).filter((prompt) => prompt.includes('the American way'));
    expect(american.length).toBeGreaterThan(0);
    expect(american.every((prompt) => prompt.includes('Language: English.'))).toBe(true);
  });

  it('shows the generator no line of the capture bench', () => {
    const prompts = CAPTURE_BRIEFS.map((brief, index) =>
      fold(buildCaptureGeneratorPrompt(brief, index, NAMES)),
    );
    // A line of three words or more would be a case given away.
    const lines = loadCaptureCases(CAPTURE_CASES)
      .flatMap((benchCase) => benchCase.text.split('\n'))
      .map((line) => fold(line).trim())
      .filter((line) => line.split(/\s+/u).length >= 3);
    expect(lines.filter((line) => prompts.some((prompt) => prompt.includes(line)))).toEqual([]);
  });
});

describe('captureTextsOf', () => {
  it('keeps each text with its own line breaks, and none that is empty, no text or too long', () => {
    expect(
      captureTextsOf({
        texts: [' Dinner\r\nFriday 7pm \n', '', 42, '   ', 'x'.repeat(6001), 'Kino\n\nSa 20:15'],
      }),
    ).toEqual(['Dinner\nFriday 7pm', 'Kino\n\nSa 20:15']);
    expect(captureTextsOf({ texts: 'Dinner' })).toEqual([]);
    expect(captureTextsOf(undefined)).toEqual([]);
  });
});
