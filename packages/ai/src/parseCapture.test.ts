import { describe, expect, it } from 'vite-plus/test';
import {
  MAX_ANSWER_EVENTS,
  MAX_CAPTURE_CHARS,
  MAX_CAPTURE_EVENTS,
  MAX_CAPTURE_NOTES_CHARS,
} from './capture.ts';
import { PIECE_GAP } from './capturePieces.ts';
import { fixtureTextRecognizer, makeFixtureLanguageModel } from './fixtureModel.ts';
import type { LanguageModel, ModelStatus } from './model.ts';
import { ModelUnavailableError } from './model.ts';
import {
  type CaptureInput,
  type CapturePhase,
  type CaptureSource,
  tunedCapture,
} from './parseCapture.ts';
import { buildTunedCapturePrompt, TUNED_CAPTURE_TEXT_CHARS } from './tunedCapture.ts';
import type { TextRecognizer } from './textRecognition.ts';

const CONTEXT = { referenceDate: '2026-09-20', timeZone: 'Europe/Vienna' };

/** The model's answer as the capture job writes it: `{"events":[…]}`. */
type CaptureAnswer = { readonly events: ReadonlyArray<Readonly<Record<string, string>>> };

const fakeModel = (
  parse: CaptureAnswer | (() => never),
  { status = 'ready' }: { status?: ModelStatus } = {},
): LanguageModel & { prompts: Array<string> } => {
  const prompts: Array<string> = [];
  return {
    generateJson: async ({ prompt }) => {
      prompts.push(prompt);
      return typeof parse === 'function' ? parse() : parse;
    },
    prompts,
    status: async () => status,
  };
};

const recognizing = (text: string | (() => never)): TextRecognizer => ({
  recognizeText: async () => (typeof text === 'function' ? text() : text),
});

/** One capture on the Assistant's model, as the app's capture asks it. */
const parseCapture = (
  { model, recognizer }: { model: LanguageModel; recognizer: TextRecognizer },
  source: CaptureSource,
  input: Omit<CaptureInput, 'recognizer'>,
) => tunedCapture(model)(source, { ...input, recognizer });

const toBase64 = (text: string) => btoa(String.fromCharCode(...new TextEncoder().encode(text)));

/** A model that throws on the calls `fails` picks and answers `answer` to the others. */
const answering = (fails: (call: number) => boolean, answer: CaptureAnswer) => {
  let calls = 0;
  const model: LanguageModel & { calls: () => number } = {
    calls: () => calls,
    generateJson: async () => {
      calls += 1;
      if (fails(calls)) {
        throw new Error('The app left the screen.');
      }
      return answer;
    },
    status: async () => 'ready',
  };
  return model;
};

/** A model answering `count` sessions on one day, three an hour. */
const listing = (count: number) =>
  fakeModel({
    events: Array.from({ length: count }, (_, index) => ({
      date: '2026-10-01',
      startTime: `${String(8 + Math.floor(index / 3)).padStart(2, '0')}:00`,
      title: `Session ${String(index)}`,
    })),
  });

describe('tunedCapture', () => {
  it('turns a pasted mail into drafts and reports the phases', async () => {
    const model = fakeModel({
      events: [
        { date: '2026-09-22', startTime: '10:00', title: 'Planning' },
        { date: '2026-09-24', title: 'Offsite' },
      ],
    });
    const phases: Array<CapturePhase> = [];
    const result = await parseCapture(
      { model, recognizer: recognizing('') },
      { kind: 'text', text: 'Planning Tue 10:00, offsite Thursday' },
      { ...CONTEXT, onPhase: (phase) => phases.push(phase) },
    );
    expect(result).toMatchObject({ kind: 'parsed', missing: undefined });
    expect(result.kind === 'parsed' && result.drafts.map((draft) => draft.title)).toEqual([
      'Planning',
      'Offsite',
    ]);
    expect(phases).toEqual(['extracting']);
    // The Assistant's model is asked its own capture job.
    expect(model.prompts).toEqual([
      buildTunedCapturePrompt({
        referenceDate: CONTEXT.referenceDate,
        text: 'Planning Tue 10:00, offsite Thursday',
      }),
    ]);
  });

  it('reads an image first, then extracts', async () => {
    const model = fakeModel({ events: [{ date: '2026-10-03', title: 'Concert' }] });
    const phases: Array<CapturePhase> = [];
    const result = await parseCapture(
      { model, recognizer: recognizing('CONCERT\nOct 3') },
      { image: { base64: 'ignored', kind: 'base64' }, kind: 'image' },
      { ...CONTEXT, onPhase: (phase) => phases.push(phase) },
    );
    expect(result.kind).toBe('parsed');
    expect(phases).toEqual(['reading', 'extracting']);
    expect(model.prompts[0]).toContain('CONCERT\nOct 3');
  });

  it('hands back the text it read as the notes of the drafts', async () => {
    const model = fakeModel({ events: [{ date: '2026-09-25', title: 'Review' }] });
    const link = `https://example.com/join/${'x'.repeat(120)}`;
    const pasted = await parseCapture(
      { model, recognizer: recognizing('') },
      {
        kind: 'text',
        text: `  Review moved to Friday.\r\n\r\n\r\n\r\nJoin: ${link}  \r\nOn Mon, Sep 14, Anna wrote:\r\n> Thursday?`,
      },
      CONTEXT,
    );
    // Tidied, the quoted mail left out, the link whole (the model's copy is clipped).
    expect(pasted).toMatchObject({
      kind: 'parsed',
      notes: `Review moved to Friday.\n\nJoin: ${link}`,
    });
    expect(model.prompts[0]).not.toContain(link);

    // A photo: what text recognition read.
    const photo = await parseCapture(
      { model, recognizer: recognizing('REVIEW \nSep 25\n') },
      { image: { base64: 'ignored', kind: 'base64' }, kind: 'image' },
      CONTEXT,
    );
    expect(photo).toMatchObject({ kind: 'parsed', notes: 'REVIEW\nSep 25' });
  });

  it('rejects an unreadable or empty image without calling the model', async () => {
    const model = fakeModel({ events: [] });
    const image = { image: { kind: 'uri', uri: 'file:///x.png' }, kind: 'image' } as const;
    const failing = recognizing(() => {
      throw new Error('vision');
    });
    await expect(parseCapture({ model, recognizer: failing }, image, CONTEXT)).resolves.toEqual({
      kind: 'rejected',
      reason: "That image couldn't be read.",
    });
    await expect(
      parseCapture({ model, recognizer: recognizing('  \n') }, image, CONTEXT),
    ).resolves.toEqual({ kind: 'rejected', reason: 'No text was found in the image.' });
    expect(model.prompts).toEqual([]);
  });

  it('rejects blank text, a throwing model and a nonsense answer', async () => {
    const recognizer = recognizing('');
    await expect(
      parseCapture(
        { model: fakeModel({ events: [] }), recognizer },
        { kind: 'text', text: ' \n ' },
        CONTEXT,
      ),
    ).resolves.toMatchObject({ kind: 'rejected' });
    const thrower = fakeModel(() => {
      throw new Error('timeout');
    });
    await expect(
      parseCapture({ model: thrower, recognizer }, { kind: 'text', text: 'Lunch' }, CONTEXT),
    ).resolves.toMatchObject({ kind: 'rejected' });
    await expect(
      parseCapture(
        { model: fakeModel('nope' as never), recognizer },
        { kind: 'text', text: 'Lunch' },
        CONTEXT,
      ),
    ).resolves.toMatchObject({ kind: 'rejected' });
  });

  it('rejects when nothing dated survives normalization', async () => {
    const result = await parseCapture(
      { model: fakeModel({ events: [{ title: 'Someday' }] }), recognizer: recognizing('') },
      { kind: 'text', text: 'Let us meet someday' },
      CONTEXT,
    );
    expect(result).toEqual({ kind: 'rejected', reason: 'No dated events were found.' });
  });

  it('throws when the model is unavailable, before any OCR', async () => {
    const recognizer = recognizing(() => {
      throw new Error('must not be called');
    });
    await expect(
      parseCapture(
        { model: fakeModel({ events: [] }, { status: 'unavailable' }), recognizer },
        { image: { base64: 'x', kind: 'base64' }, kind: 'image' },
        CONTEXT,
      ),
    ).rejects.toBeInstanceOf(ModelUnavailableError);
  });

  it('reads a long text in pieces and flags what it cut', async () => {
    const model = fakeModel({ events: [{ date: '2026-09-22', title: 'Planning' }] });
    const result = await parseCapture(
      { model, recognizer: recognizing('') },
      {
        kind: 'text',
        text: `Team notes\n${'Planning on Tuesday with the whole team\n'.repeat(700)}`,
      },
      CONTEXT,
    );
    expect(result).toMatchObject({ kind: 'parsed', missing: 'cut' });
    // A piece at a time, each no longer than a training row's text, the
    // later ones after the text's first lines; together no more than a
    // capture reads, cut at the end of a line.
    const read = model.prompts.map((prompt) => prompt.split('\nText:\n')[1] ?? '');
    expect(read.length).toBeGreaterThan(1);
    expect(read.every((piece) => piece.length <= TUNED_CAPTURE_TEXT_CHARS)).toBe(true);
    expect(read[1]?.split('\n').includes(PIECE_GAP)).toBe(true);
    const rows = read.map((piece) => piece.split(`\n${PIECE_GAP}\n`).at(-1) ?? '');
    const total = rows.join('\n').length;
    expect(total).toBeLessThanOrEqual(MAX_CAPTURE_CHARS);
    expect(total).toBeGreaterThan(MAX_CAPTURE_CHARS - 41);
    expect(read.at(-1)?.endsWith('Planning on Tuesday with the whole team')).toBe(true);
    // The notes have their own cap, and end in the mark of a cut.
    const notes = result.kind === 'parsed' ? result.notes : '';
    expect(notes.length).toBeLessThanOrEqual(MAX_CAPTURE_NOTES_CHARS);
    expect(notes.startsWith('Team notes\nPlanning on Tuesday with the whole team\n')).toBe(true);
    expect(notes.endsWith('\n…')).toBe(true);
  });

  it('says a piece the model failed on may have held events, and never takes it for none', async () => {
    // Three pieces of ten rows; the model fails on the second, or on all but the first.
    const schedule = Array.from(
      { length: 30 },
      (_, index) =>
        `${String(8 + Math.floor(index / 4))}:${String((index % 4) * 15).padStart(2, '0')} Talk ${String(index + 1)}`,
    ).join('\n');
    const talk = { events: [{ date: '2026-09-22', startTime: '09:00', title: 'Talk' }] };
    const one = await parseCapture(
      { model: answering((call) => call === 2, talk), recognizer: recognizing('') },
      { kind: 'text', text: schedule },
      CONTEXT,
    );
    expect(one).toMatchObject({ kind: 'parsed', missing: 'unread' });
    // One draft left, but the result says more may be missing: it is no single event.
    expect(one.kind === 'parsed' && one.drafts).toHaveLength(1);
    const none = await parseCapture(
      { model: answering((call) => call > 1, { events: [] }), recognizer: recognizing('') },
      { kind: 'text', text: schedule },
      CONTEXT,
    );
    expect(none).toEqual({
      kind: 'rejected',
      reason: "That couldn't be read — try again or paste the text instead.",
    });
  });

  it('says when it kept only as many events as a capture makes', async () => {
    const model = fakeModel({
      events: Array.from({ length: MAX_CAPTURE_EVENTS + 5 }, (_, index) => ({
        date: `2026-10-${String((index % 28) + 1).padStart(2, '0')}`,
        startTime: `${String(8 + Math.floor(index / 28)).padStart(2, '0')}:00`,
        title: `Talk ${String(index)}`,
      })),
    });
    const result = await parseCapture(
      { model, recognizer: recognizing('') },
      { kind: 'text', text: 'The autumn programme' },
      CONTEXT,
    );
    expect(result).toMatchObject({ kind: 'parsed', missing: 'capped' });
    expect(result.kind === 'parsed' && result.drafts).toHaveLength(MAX_CAPTURE_EVENTS);
  });

  it('says when an answer lists as many events as one gets: its piece may hold more', async () => {
    // A day plan with three rooms a row: ten rows, thirty events, one piece.
    const text = 'Thursday: rooms A, B and C, every hour from 8 to 18';
    const full = await parseCapture(
      { model: listing(MAX_ANSWER_EVENTS), recognizer: recognizing('') },
      { kind: 'text', text },
      CONTEXT,
    );
    expect(full).toMatchObject({ kind: 'parsed', missing: 'capped' });
    const fewer = await parseCapture(
      { model: listing(MAX_ANSWER_EVENTS - 1), recognizer: recognizing('') },
      { kind: 'text', text },
      CONTEXT,
    );
    expect(fewer).toMatchObject({ kind: 'parsed', missing: undefined });
  });

  it('asks nothing more once its run is stopped', async () => {
    const controller = new AbortController();
    const prompts: Array<string> = [];
    // The run is stopped while its first piece is read: say, the user closed the capture.
    const model: LanguageModel = {
      generateJson: async ({ prompt }) => {
        prompts.push(prompt);
        controller.abort();
        return { events: [{ date: '2026-09-22', title: 'Talk' }] };
      },
      status: async () => 'ready',
    };
    const result = await parseCapture(
      { model, recognizer: recognizing('') },
      { kind: 'text', text: 'Planning Tuesday\n'.repeat(400) },
      { ...CONTEXT, signal: controller.signal },
    );
    expect(prompts).toHaveLength(1);
    expect(result).toMatchObject({ kind: 'rejected' });
  });

  it('runs end to end on the fixture model and recognizer', async () => {
    const lines = ['Standup | +1 | 09:00-09:15 | Room 4', 'Offsite | 2026-10-02', 'ignored'];
    const result = await parseCapture(
      { model: makeFixtureLanguageModel(), recognizer: fixtureTextRecognizer },
      { image: { base64: toBase64(lines.join('\n')), kind: 'base64' }, kind: 'image' },
      CONTEXT,
    );
    expect(result.kind === 'parsed' && result.drafts).toEqual([
      {
        date: '2026-09-21',
        endTime: '09:15',
        isAllDay: false,
        location: 'Room 4',
        startTime: '09:00',
        title: 'Standup',
      },
      {
        date: '2026-10-02',
        endTime: '01:00',
        isAllDay: true,
        startTime: '00:00',
        title: 'Offsite',
      },
    ]);
  });
});
