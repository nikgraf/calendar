import { describe, expect, it } from 'vite-plus/test';
import {
  lessonOffer,
  parakeetCopy,
  readParakeetChoice,
  recogniserFor,
  SPEECH_MODEL_LANGUAGES,
  speechModelGap,
  speechModelKnows,
  speechModelLanguages,
} from './parakeetModel.ts';

const ASSISTANT_BYTES = 833_592_288;
const absent = { files: { kind: 'absent' }, on: true } as const;
const offered = {
  action: { kind: 'download', label: 'Download (834 MB)' },
  text: 'Maytide reads what you say with an Assistant of its own.',
} as const;

describe('lessonOffer', () => {
  it('offers both models in one button while Parakeet is on and not here, and the phrases model alone', () => {
    expect(
      lessonOffer(offered, absent, { assistantBytes: ASSISTANT_BYTES, device: 'iPhone' }),
    ).toEqual({
      action: { kind: 'both', label: 'Download Models' },
      decline: 'Download Only Phrases Model',
      explain: true,
      text: 'The Assistant reads what you say only with models on this iPhone, never with an AI in the cloud. They are a one-time download of 1.5 GB, over Wi-Fi. Until then, try the demo below.',
    });
    expect(
      lessonOffer(offered, absent, { assistantBytes: ASSISTANT_BYTES, device: 'Mac' })?.text,
    ).toBe(
      'The Assistant reads what you say only with models on this Mac, never with an AI in the cloud. They are a one-time download of 1.5 GB. Until then, try the demo below.',
    );
  });

  it('offers Parakeet alone once the Assistant’s model is here or under way', () => {
    // The lesson's hint stays in place: the offer goes after it.
    const alone = lessonOffer(undefined, absent, {
      assistantBytes: ASSISTANT_BYTES,
      device: 'Mac',
    });
    expect(alone).toEqual({
      action: { kind: 'parakeet', label: 'Download Speech Model (712 MB)' },
      decline: 'Skip Speech Model',
      explain: true,
      more: 'The speech model spells the names and places you say better. It runs on this Mac too: 712 MB.',
    });
    const downloading = { progress: 40, text: 'Downloading the phrases model · 40 %.' };
    expect(
      lessonOffer(downloading, absent, { assistantBytes: ASSISTANT_BYTES, device: 'Mac' }),
    ).toMatchObject({ action: { kind: 'parakeet' }, decline: 'Skip Speech Model', progress: 40 });
  });

  it('is the Assistant’s offer alone once Parakeet is off, here, or not in this build', () => {
    // Still a download: the banner explains how the Assistant works.
    for (const parakeet of [
      { files: { kind: 'absent' }, on: false },
      { files: { bytes: 712_000_000, kind: 'ready' }, on: true },
      { files: { kind: 'unsupported', reason: 'off' }, on: false },
    ] as const) {
      expect(
        lessonOffer(offered, parakeet, { assistantBytes: ASSISTANT_BYTES, device: 'iPhone' }),
      ).toEqual({ ...offered, explain: true });
      expect(
        lessonOffer(undefined, parakeet, { assistantBytes: ASSISTANT_BYTES, device: 'iPhone' }),
      ).toBeUndefined();
    }
  });

  it('keeps Parakeet’s wait and failure in the lesson once the Assistant’s model is here', () => {
    const options = {
      assistantBytes: ASSISTANT_BYTES,
      device: 'iPhone',
      network: { constrained: false, expensive: true, satisfied: true },
    } as const;
    expect(
      lessonOffer(
        undefined,
        { files: { for: 'wifi', kind: 'waiting', progress: 0 }, on: true },
        options,
      ),
    ).toEqual({
      action: { kind: 'parakeet-mobile', label: 'Use Mobile Data (712 MB)' },
      more: 'The speech model downloads when this iPhone is on Wi-Fi.',
    });
    expect(
      lessonOffer(undefined, { files: { kind: 'failed', message: 'Offline.' }, on: true }, options),
    ).toEqual({
      action: { kind: 'parakeet-retry', label: 'Try Again' },
      more: 'The download did not finish: Offline.',
    });
  });

  it('says how far Parakeet is while it downloads', () => {
    const ready = { text: 'The Assistant is ready, on this iPhone.' };
    expect(
      lessonOffer(
        ready,
        { files: { kind: 'downloading', progress: 0.42 }, on: true },
        {
          assistantBytes: ASSISTANT_BYTES,
          device: 'iPhone',
        },
      ),
    ).toEqual({
      progress: 42,
      text: 'The Assistant is ready, on this iPhone. Speech model: 42 %.',
    });
  });
});

describe('parakeetCopy', () => {
  it('offers the download, mobile data while it waits for Wi-Fi, and says the room it takes', () => {
    expect(
      parakeetCopy({ kind: 'absent' }, { device: 'iPhone', network: undefined }).action,
    ).toEqual({
      kind: 'download',
      label: 'Download Speech Model (712 MB)',
    });
    expect(
      parakeetCopy(
        { for: 'wifi', kind: 'waiting', progress: 0 },
        { device: 'iPhone', network: { constrained: false, expensive: true, satisfied: true } },
      ),
    ).toEqual({
      action: { kind: 'mobile', label: 'Use Mobile Data (712 MB)' },
      line: 'The speech model downloads when this iPhone is on Wi-Fi.',
    });
    expect(
      parakeetCopy({ bytes: 711_400_000, kind: 'ready' }, { device: 'Mac', network: undefined }),
    ).toEqual({
      line: 'On this Mac · 711 MB',
    });
  });

  it('offers Cohere’s own download where it is the one that reads', () => {
    expect(
      parakeetCopy(
        { kind: 'absent' },
        { device: 'iPhone', network: undefined, recogniser: 'cohere' },
      ).action,
    ).toEqual({ kind: 'download', label: 'Download Speech Model (609 MB)' });
    expect(
      lessonOffer(
        undefined,
        { files: { kind: 'absent' }, on: true, recogniser: 'cohere' },
        { assistantBytes: ASSISTANT_BYTES, device: 'iPhone' },
      )?.action,
    ).toEqual({ kind: 'parakeet', label: 'Download Speech Model (609 MB)' });
  });
});

describe('readParakeetChoice', () => {
  it('is on with nothing asked for unless a choice says otherwise', () => {
    expect(readParakeetChoice(undefined)).toEqual({ on: true });
    expect(readParakeetChoice({ download: 'wifi', on: false })).toEqual({
      download: 'wifi',
      on: false,
    });
    expect(readParakeetChoice({ download: 'anything', on: 'yes' })).toEqual({ on: true });
    expect(readParakeetChoice({ on: true, recogniser: 'cohere' })).toEqual({
      on: true,
      recogniser: 'cohere',
    });
    expect(readParakeetChoice({ on: false, recogniser: 'parakeet' })).toEqual({
      on: false,
      recogniser: 'parakeet',
    });
    expect(readParakeetChoice({ on: true, recogniser: 'another' })).toEqual({ on: true });
  });
});

describe('the recognisers’ languages', () => {
  const names: Record<string, string> = {
    de: 'German',
    en: 'English',
    sv: 'Swedish',
    tr: 'Turkish',
  };
  const name = (language: string) => names[language] ?? language;

  it('lists 14 for Cohere and 25 for Parakeet, eight of them shared', () => {
    expect(SPEECH_MODEL_LANGUAGES.cohere).toHaveLength(14);
    expect(SPEECH_MODEL_LANGUAGES.parakeet).toHaveLength(25);
    const shared = SPEECH_MODEL_LANGUAGES.cohere.filter((language) =>
      SPEECH_MODEL_LANGUAGES.parakeet.includes(language),
    );
    expect(shared).toEqual(['de', 'el', 'en', 'es', 'fr', 'it', 'nl', 'pl', 'pt']);
  });

  it('knows a language by its locale, whatever the region or the case', () => {
    expect(speechModelKnows('cohere', 'de-AT')).toBe(true);
    expect(speechModelKnows('cohere', 'zh_Hans_CN')).toBe(true);
    expect(speechModelKnows('parakeet', 'SV-se')).toBe(true);
    expect(speechModelKnows('cohere', 'sv-SE')).toBe(false);
    expect(speechModelKnows('parakeet', 'ja-JP')).toBe(false);
  });

  it('offers Parakeet only where it knows the language and Cohere does not', () => {
    expect(recogniserFor(undefined)).toBe('cohere');
    expect(recogniserFor('en-GB')).toBe('cohere');
    expect(recogniserFor('ko-KR')).toBe('cohere');
    expect(recogniserFor('tr-TR')).toBe('cohere');
    for (const language of SPEECH_MODEL_LANGUAGES.parakeet) {
      expect(recogniserFor(language), language).toBe(
        SPEECH_MODEL_LANGUAGES.cohere.includes(language) ? 'cohere' : 'parakeet',
      );
    }
  });

  it('names them in the alphabet’s order', () => {
    expect(speechModelLanguages('cohere', (language) => names[language] ?? 'Zulu')).toMatch(
      /^English, German, Zulu, /,
    );
  });

  it('says so where the one that reads does not know the language listened in', () => {
    expect(speechModelGap('cohere', 'de-AT', name)).toBeUndefined();
    expect(speechModelGap('cohere', 'sv-SE', name)).toBe(
      'Cohere does not know Swedish: Apple’s words go as they are. Parakeet knows it.',
    );
    expect(speechModelGap('parakeet', 'tr-TR', name)).toBe(
      'Parakeet does not know Turkish: Apple’s words go as they are.',
    );
    // A build with Parakeet alone has no other to name.
    expect(speechModelGap(undefined, 'ja-JP', (language) => language)).toBe(
      'Parakeet does not know ja: Apple’s words go as they are.',
    );
  });
});
