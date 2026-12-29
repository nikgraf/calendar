import { isRecord } from '@calendar/core';
import {
  type AssistantDevice,
  flowPromise,
  type NetworkReading,
  sizeLabel,
} from './assistantModel.ts';

/**
 * The speech model, as both apps fetch and describe it: one of two
 * recognisers in FluidAudio's Core ML ports, each with the CTC model that
 * lets it listen for names (`FluidInference/parakeet-ctc-110m-coreml`),
 * from Hugging Face at the commits ParakeetBridge.swift pins. Cohere
 * Transcribe 2.0 Nano (`FluidInference/cohere-transcribe-2.0-nano-coreml`)
 * is the one offered; Parakeet, NVIDIA's recogniser in moondream's
 * post-trained Ultra (`FluidInference/parakeet-ultra-coreml`), is offered
 * where it knows the language dictation listens in and Cohere does not
 * (`recogniserFor`), and can be chosen in Settings › Dictation. Each is its
 * own download. What is named after Parakeet in code means the one chosen:
 * Parakeet was the only one at first.
 *
 * Dictation reads each finished phrase with it once it is here and
 * Settings › Dictation › Read With Cohere (or Parakeet) is on (it is from
 * the start); until then, or off, Apple's recogniser alone writes the
 * phrase. Nothing is fetched before the person asks (the Create lesson,
 * Settings › Dictation, Settings › Assistant on iOS and › AI Model on the
 * Mac). Measured on Nik's recordings: Parakeet's English sentences 16 % of
 * words wrong against Apple's 30 % (#378); Cohere 64 of the bench's 104
 * phrases against Parakeet's 57 (#594).
 */

/** Parakeet with the model for names, as the download is offered (613 MB + 99 MB). */
const PARAKEET_BYTES = 712_000_000;

/** Cohere with the model for names (510 MB + 99 MB; the second is Parakeet's too). */
const COHERE_BYTES = 609_000_000;

/** The recogniser that reads a finished phrase whole. */
export type PhraseRecogniser = 'cohere' | 'parakeet';

/** The recogniser as its switch names it: "Read With Cohere". */
export const speechModelName = (recogniser: PhraseRecogniser | undefined): string =>
  recogniser === 'cohere' ? 'Cohere' : 'Parakeet';

/**
 * The languages each recogniser was trained on, by their model cards. The
 * engine holds the same lists (`PhraseRecogniser.languages`,
 * ParakeetBridge.swift): a phrase listened to in another language is
 * Apple's alone.
 */
export const SPEECH_MODEL_LANGUAGES: Record<PhraseRecogniser, ReadonlyArray<string>> = {
  cohere: ['ar', 'de', 'el', 'en', 'es', 'fr', 'it', 'ja', 'ko', 'nl', 'pl', 'pt', 'vi', 'zh'],
  parakeet: [
    'bg',
    'cs',
    'da',
    'de',
    'el',
    'en',
    'es',
    'et',
    'fi',
    'fr',
    'hr',
    'hu',
    'it',
    'lt',
    'lv',
    'mt',
    'nl',
    'pl',
    'pt',
    'ro',
    'ru',
    'sk',
    'sl',
    'sv',
    'uk',
  ],
};

/** A locale's language: "de" of "de-AT". */
const languageOf = (locale: string): string => locale.split(/[-_]/, 1).join('').toLowerCase();

/** Whether a recogniser was trained on a locale's language. */
export const speechModelKnows = (recogniser: PhraseRecogniser, locale: string): boolean =>
  SPEECH_MODEL_LANGUAGES[recogniser].includes(languageOf(locale));

/** A recogniser's languages as Settings › Dictation lists them: by name, in the alphabet's order. */
export const speechModelLanguages = (
  recogniser: PhraseRecogniser,
  name: (language: string) => string,
): string =>
  SPEECH_MODEL_LANGUAGES[recogniser]
    .map(name)
    // `map` made the copy: Hermes has no `toSorted`.
    .sort((a, b) => a.localeCompare(b))
    .join(', ');

/** The two, in the order the settings offer them. */
export const SPEECH_MODELS: ReadonlyArray<PhraseRecogniser> = ['cohere', 'parakeet'];

/**
 * The recogniser offered until someone chose one: Cohere, and Parakeet
 * where it knows the language dictation listens in (`locale`: the one
 * picked in Settings › Dictation, else what Automatic is there) and Cohere does
 * not.
 */
export const recogniserFor = (locale: string | undefined): PhraseRecogniser =>
  locale !== undefined &&
  !speechModelKnows('cohere', locale) &&
  speechModelKnows('parakeet', locale)
    ? 'parakeet'
    : 'cohere';

/** The recogniser a device does not read with. */
const otherRecogniser = (recogniser: PhraseRecogniser): PhraseRecogniser =>
  recogniser === 'cohere' ? 'parakeet' : 'cohere';

/**
 * What Settings › Dictation says where the recogniser that reads does not
 * know the language dictation listens in (`name` gives a language's):
 * nothing where it does.
 */
export const speechModelGap = (
  recogniser: PhraseRecogniser | undefined,
  locale: string,
  name: (language: string) => string,
): string | undefined => {
  const chosen = recogniser ?? 'parakeet';
  if (speechModelKnows(chosen, locale)) {
    return undefined;
  }
  const other = otherRecogniser(chosen);
  return `${speechModelName(chosen)} does not know ${name(languageOf(locale))}: Apple’s words go as they are.${
    recogniser !== undefined && speechModelKnows(other, locale)
      ? ` ${speechModelName(other)} knows it.`
      : ''
  }`;
};

/** A recogniser as the settings credit it. */
export const speechModelCredit = (recogniser: PhraseRecogniser | undefined): string =>
  recogniser === 'cohere'
    ? 'Cohere Transcribe 2.0 Nano, Apache 2.0.'
    : 'NVIDIA’s Parakeet, as moondream’s Ultra, CC BY 4.0.';

/** The download of the recogniser a device reads with. */
export const speechModelBytes = (recogniser: PhraseRecogniser | undefined): number =>
  recogniser === 'cohere' ? COHERE_BYTES : PARAKEET_BYTES;

/**
 * Why this build has no Parakeet: switched off (e2e, `CALENDAR_PARAKEET=off`),
 * or a binary without it (an iOS build from before it, a Mac without the helper).
 */
export type ParakeetUnsupported = 'module' | 'off';

/** Where Parakeet's files stand on a device, one state at a time. */
export type ParakeetFilesState =
  /** Not here and not asked for: the download is offered. */
  | { readonly kind: 'absent' }
  /** `progress`: 0 to 1, over both models. */
  | { readonly kind: 'downloading'; readonly progress: number }
  | { readonly kind: 'failed'; readonly message: string }
  | { readonly bytes: number; readonly kind: 'ready' }
  | { readonly kind: 'unsupported'; readonly reason: ParakeetUnsupported }
  | {
      /** What the download waits for: Wi-Fi (on mobile data or in Low Data Mode), or any connection. */
      readonly for: 'network' | 'wifi';
      readonly kind: 'waiting';
      readonly progress: number;
    };

/** Parakeet on a device: the switch, and the files. */
export interface ParakeetState {
  readonly files: ParakeetFilesState;
  /** Settings › Dictation › Read With Cohere (or Parakeet): on from the start. */
  readonly on: boolean;
  /**
   * The recogniser that reads, and whose files these are: the one chosen,
   * or the one offered (`recogniserFor`). Absent where the build has
   * Parakeet alone (an iPhone build from before Cohere).
   */
  readonly recogniser?: PhraseRecogniser;
}

/**
 * What a device keeps about the speech model between launches: the switch,
 * that the download was asked for and how (so a launch picks it up, and a
 * purged cache fetches it again), and the recogniser once someone chose
 * one, in Settings or by downloading the one offered. Until then the one
 * offered follows the language dictation listens in. A download kept
 * without a recogniser is from before there were two: Parakeet's.
 * The download stays asked for only while the switch is on: Off forgets it.
 */
export interface ParakeetChoice {
  readonly download?: 'any' | 'wifi';
  readonly on: boolean;
  readonly recogniser?: PhraseRecogniser;
}

/** Before anyone chose: on, nothing asked for. */
export const PARAKEET_DEFAULT: ParakeetChoice = { on: true };

/** A stored choice, or the default where there is none or it is unreadable. */
export const readParakeetChoice = (value: unknown): ParakeetChoice => {
  if (!isRecord(value)) {
    return PARAKEET_DEFAULT;
  }
  const download = value['download'];
  const recogniser = value['recogniser'];
  return {
    ...(download === 'any' || download === 'wifi' ? { download } : {}),
    on: typeof value['on'] === 'boolean' ? value['on'] : PARAKEET_DEFAULT.on,
    ...(recogniser === 'cohere' || recogniser === 'parakeet' ? { recogniser } : {}),
  };
};

/** Whether dictation reads with Parakeet now: on, and here. */
export const readsWithParakeet = (state: ParakeetState): boolean =>
  state.on && state.files.kind === 'ready';

const percent = (progress: number): number => Math.min(100, Math.floor(progress * 100));

/** The one action a state offers, as a row or a button says it. */
export type ParakeetAction =
  | { readonly kind: 'download'; readonly label: string }
  | { readonly kind: 'mobile'; readonly label: string }
  | { readonly kind: 'retry'; readonly label: string };

/**
 * What Settings › Dictation says about Parakeet's files: one line, the
 * progress while it downloads, and the one action the state offers.
 */
export const parakeetCopy = (
  files: ParakeetFilesState,
  {
    device,
    network,
    recogniser,
  }: {
    readonly device: AssistantDevice;
    readonly network: NetworkReading | undefined;
    /** The recogniser whose download is offered: Parakeet without it. */
    readonly recogniser?: PhraseRecogniser | undefined;
  },
): {
  readonly action?: ParakeetAction;
  readonly line: string;
  readonly progress?: number;
} => {
  const size = sizeLabel(speechModelBytes(recogniser));
  switch (files.kind) {
    case 'absent':
      return {
        action: { kind: 'download', label: `Download Speech Model (${size})` },
        line: `Not on this ${device} yet. It is a one-time download${device === 'iPhone' ? ', over Wi-Fi' : ''}.`,
      };
    case 'downloading':
      return {
        line: `Downloading the speech model · ${String(percent(files.progress))} %`,
        progress: percent(files.progress),
      };
    case 'waiting':
      if (files.for === 'network') {
        return { line: 'Waiting for a connection to download the speech model.' };
      }
      return network?.expensive === true || network?.constrained !== true
        ? {
            action: { kind: 'mobile', label: `Use Mobile Data (${size})` },
            line: `The speech model downloads when this ${device} is on Wi-Fi.`,
          }
        : {
            action: { kind: 'mobile', label: `Download Now (${size})` },
            line: 'The speech model waits while Low Data Mode is on.',
          };
    case 'failed':
      return {
        action: { kind: 'retry', label: 'Try Again' },
        line: `The download did not finish: ${files.message}`,
      };
    case 'ready':
      return { line: `On this ${device} · ${sizeLabel(files.bytes)}` };
    case 'unsupported':
      return {
        line:
          files.reason === 'off'
            ? 'The speech model is switched off in this build.'
            : `This build cannot run the speech model; dictation uses Apple’s recogniser.`,
      };
  }
};

/** The Create lesson's banner offer, as `lessonModelCopy` words the Assistant's alone. */
export interface LessonOffer {
  /** `both`: the Assistant's model and Parakeet; `parakeet`: Parakeet alone; else the Assistant's own. */
  readonly action?: {
    /** `parakeet-mobile` / `parakeet-retry`: Parakeet's own wait or failure, once the Assistant's model is here. */
    readonly kind:
      | 'both'
      | 'download'
      | 'mobile'
      | 'parakeet'
      | 'parakeet-mobile'
      | 'parakeet-retry'
      | 'retry';
    readonly label: string;
  };
  /**
   * Parakeet is offered: the quieter way without it ("Download Only Phrases
   * Model", "Skip Speech Model"), which switches it off (Settings ›
   * Dictation can switch it on again).
   */
  readonly decline?: string;
  /** A download is offered: the banner's "How it works" shows the steps (`assistantFlow.ts`). */
  readonly explain?: true;
  /** After the lesson's own hint, when the note leaves it in place (`text` absent). */
  readonly more?: string;
  readonly progress?: number;
  /** In place of the lesson's hint: that the Assistant runs on this device, and what it downloads. */
  readonly text?: string;
}

/**
 * The Create lesson's offer: the Assistant's model as `lessonModelCopy`
 * words it (`assistant`, absent once it was here before the lesson), and
 * Parakeet (the speech model) beside it while it is on and not here —
 * optional, but in the same button: Download Models. "Download Only
 * Phrases Model" is the person's no to it and switches it off. Undefined
 * when neither has anything to say.
 */
export const lessonOffer = (
  assistant:
    | {
        readonly action?: {
          readonly kind: 'download' | 'mobile' | 'retry';
          readonly label: string;
        };
        readonly progress?: number;
        readonly text: string;
      }
    | undefined,
  parakeet: ParakeetState,
  {
    assistantBytes,
    device,
    network,
  }: {
    readonly assistantBytes: number;
    readonly device: AssistantDevice;
    /** The iPhone's network, for the wording of a wait for Wi-Fi. */
    readonly network?: NetworkReading | undefined;
  },
): LessonOffer | undefined => {
  const offer = lessonOfferOf(assistant, parakeet, { assistantBytes, device, network });
  const kind = offer?.action?.kind;
  return offer !== undefined && (kind === 'both' || kind === 'download' || kind === 'parakeet')
    ? { ...offer, explain: true }
    : offer;
};

const lessonOfferOf = (
  assistant: Parameters<typeof lessonOffer>[0],
  parakeet: ParakeetState,
  {
    assistantBytes,
    device,
    network,
  }: {
    readonly assistantBytes: number;
    readonly device: AssistantDevice;
    readonly network?: NetworkReading | undefined;
  },
): LessonOffer | undefined => {
  const wanted = parakeet.on && parakeet.files.kind === 'absent';
  const { recogniser } = parakeet;
  const bytes = speechModelBytes(recogniser);
  const line = `The speech model spells the names and places you say better. It runs on this ${device} too: ${sizeLabel(bytes)}.`;
  const speechAction = {
    kind: 'parakeet',
    label: `Download Speech Model (${sizeLabel(bytes)})`,
  } as const;
  const decline = 'Skip Speech Model';
  const pending =
    parakeet.on &&
    (parakeet.files.kind === 'downloading' ||
      parakeet.files.kind === 'waiting' ||
      parakeet.files.kind === 'failed');
  if (assistant === undefined) {
    // The lesson's own hint stays: what to try comes first, the offer after it.
    if (wanted) {
      return { action: speechAction, decline, more: line };
    }
    if (!pending) {
      return undefined;
    }
    // Asked for here: where it stands, and its one action (mobile data, try again).
    const copy = parakeetCopy(parakeet.files, { device, network, recogniser });
    return {
      ...(copy.action === undefined || copy.action.kind === 'download'
        ? {}
        : {
            action: {
              kind: copy.action.kind === 'mobile' ? 'parakeet-mobile' : 'parakeet-retry',
              label: copy.action.label,
            },
          }),
      more: copy.line,
      ...(copy.progress === undefined ? {} : { progress: copy.progress }),
    };
  }
  if (wanted && assistant.action?.kind === 'download') {
    return {
      ...assistant,
      action: { kind: 'both', label: 'Download Models' },
      decline: 'Download Only Phrases Model',
      text: `${flowPromise(device)} They are a one-time download of ${sizeLabel(assistantBytes + bytes)}${device === 'iPhone' ? ', over Wi-Fi' : ''}. Until then, try the demo below.`,
    };
  }
  if (wanted && assistant.action === undefined) {
    return {
      ...assistant,
      action: speechAction,
      decline,
      text: `${assistant.text} ${line}`,
    };
  }
  if (parakeet.on && parakeet.files.kind === 'downloading') {
    const progress = percent(parakeet.files.progress);
    return {
      ...assistant,
      ...(assistant.progress === undefined ? { progress } : {}),
      text: `${assistant.text} Speech model: ${String(progress)} %.`,
    };
  }
  if (pending) {
    // Waiting or failed: said beside the Assistant's offer; Settings › Dictation acts on it.
    return {
      ...assistant,
      text: `${assistant.text} ${parakeetCopy(parakeet.files, { device, network, recogniser }).line}`,
    };
  }
  return assistant;
};
