import { hasWords, type Heard, phraseLine, type PhraseRead, type WordsSource } from '@calendar/ai';
import {
  CLICK_AFTER_UP_MS,
  grewSince,
  HOLD_MS,
  landedWords,
  maySay,
  micClick,
  micDown,
  micPress,
  micUp,
  pendingLine,
  phraseWords,
  sendPress,
  tapNeverCame,
  type VoiceState,
  type WordCounts,
  wordCount,
} from './voiceLoop.ts';

/**
 * Dictation into the Assistant's field, and the field itself, as one value
 * and one function from what happens to what it is next
 * (`dictationReducer`). `createDictation` carries out what the reducer
 * asks for and tells it how that ended; `useQuickAddModel` is the hook
 * over both.
 *
 * Where the microphone stands (`Mic`):
 *
 * - `off`: nobody asked it to listen.
 * - `due`: hands-free is on, and the form still takes the last phrase in.
 * - `opening`: the languages are prepared, the microphone is granted. The
 *   iPhone's recognisers can write words before the start has answered.
 * - `open`: it listens, phrase after phrase. Each phrase is being `said`,
 *   then `flying`: sent at its pause, until it landed. What is said
 *   meanwhile joins it.
 * - `reading`: closed by "that's all": everything since the last phrase
 *   that landed is read as one.
 * - `landing`: closed with a phrase on its way, which still lands.
 *
 * Hands-free is on in `due`, `opening` and `open`, and in no other. The
 * finger on the microphone (`Press`) is a value of its own: it can be held
 * down in any of these. A phrase on its way when its listening was lost
 * lands too, whatever the microphone does by then (`strays`). The thread
 * reads one phrase at a time, in the order they were said (`sendNext`).
 */
export interface DictationState {
  /**
   * How many answers the thread gave: a phrase that waited for one goes
   * after the render that shows it (`useQuickAddModel`). Counted, since
   * a phrase refused at once is sent and answered within one render.
   */
  readonly answers: number;
  /** Dictation is offered at all. */
  readonly available: boolean;
  /** A release that waits for its click (`micUp` → `wait`), until the next press. */
  readonly click: AwaitedClick | null;
  /** The form's count of edits by hand, as last told: hands-free ends when it moves. */
  readonly editKey: number | undefined;
  readonly error: string | null;
  /** What the editor itself put in the field (a lesson's phrase, an example): not words of the person's. */
  readonly given: string;
  /** When the microphone was last let go of: the click that follows a press is not another. */
  readonly liftedAt: number;
  readonly mic: Mic;
  /** The number the next listening or phrase gets: an answer names the one it is for. */
  readonly nextId: number;
  /** The field holds words typed and not sent: a spoken phrase on its way leaves them there. */
  readonly own: boolean;
  /** What the field holds. */
  readonly phrase: string;
  readonly press: Press;
  /** The words the thread is reading, while it is. */
  readonly sending: string | null;
  readonly strays: ReadonlyArray<Flight>;
}

export type Mic =
  | { readonly kind: 'due' }
  | { readonly flight: Flight; readonly kind: 'landing' }
  | { readonly kind: 'off' }
  | { readonly kind: 'open'; readonly listening: Listening }
  | {
      readonly kind: 'opening';
      readonly listening: Listening;
      /** The languages had to be prepared first, which can take minutes (a download): said so. */
      readonly preparing: boolean;
    }
  | {
      readonly kind: 'reading';
      /** The words heard, on show until the phrase is read. */
      readonly live: string;
      /** Nothing was heard, so nothing coming back needs no message. */
      readonly quiet: boolean;
    };

/** The microphone from the moment it is asked for until it closes. */
interface Listening {
  readonly id: number;
  /** The words of the phrases that landed: the next phrase's words begin after them. */
  readonly landed: WordCounts;
  /** The words of the phrase being spoken, as one line. They stay while it is read. */
  readonly live: string;
  readonly phrase: Phrase;
  /** Its levels have been silence for long enough (`noSoundArrives`). */
  readonly silent: boolean;
  /** The recognisers that listen, as the start answered. */
  readonly sources: ReadonlyArray<WordsSource>;
  /** Each recogniser's words since the listening began (it writes all of them, every phrase). */
  readonly texts: Words;
}

type Words = Readonly<Record<WordsSource, string>>;

type Phrase =
  | { readonly flight: Flight; readonly kind: 'flying' }
  | {
      readonly id: number;
      readonly kind: 'said';
      /** Each recogniser's words for this phrase alone; empty until its first. */
      readonly words: Words;
    };

/**
 * A phrase sent at its pause and not landed yet. One that grew, or that a
 * held microphone took back, is let go of: it is in no state any more, so
 * whatever is still said of it goes unheard.
 */
export interface Flight {
  /** Each recogniser's words when its pause ended: more is the phrase going on (`grewSince`). */
  readonly atPause: WordCounts;
  /**
   * Cut by the 60 s cap: words after it are the next phrase
   * (`landedWords`), unless the microphone is stopped first (`act`).
   */
  readonly forced: boolean;
  readonly id: number;
  readonly stage: Stage;
}

type Stage =
  | { readonly kind: 'reading' }
  /** The thread is reading it. `mark`: where its audio ended, to cut there once it landed. */
  | { readonly kind: 'sent'; readonly mark: number }
  /** Read before the form took the last phrase in, or before that one landed: sent after it. */
  | { readonly heard: Heard; readonly kind: 'waiting'; readonly mark: number };

/** The finger (or mouse button) on the microphone. */
type Press =
  | {
      readonly at: number;
      /** Its click came while it was down: a tap. */
      readonly clicked: boolean;
      readonly kind: 'down';
      /** Putting it down started the listening (`micDown`). */
      readonly listened: boolean;
      /**
       * A press just before it started the listening, and its click had not
       * come: whether that was a tap is this press's to say.
       */
      readonly slipped: boolean;
    }
  /** Hold to talk: no pause ends the phrase; lifting it sends. */
  | { readonly kind: 'held' }
  | { readonly kind: 'up' };

interface AwaitedClick {
  readonly at: number;
  readonly listened: boolean;
  /** What the press does if the click makes it a tap, settled as it was let go of. */
  readonly tap: ReturnType<typeof micUp>;
}

/** Whose answer the thread gives: a dictated phrase, the recording read at a stop, or words typed. */
export type Turn =
  | { readonly flight: number; readonly kind: 'flight' }
  | { readonly kind: 'reading' }
  /** `field`: the words are the field's, which a turn taken leaves empty. */
  | { readonly field: boolean; readonly kind: 'typed' };

/** Why a start came to nothing, and at which of its two steps. */
export type StartFailure = 'denied' | 'not-prepared' | 'not-started' | 'unsupported';

export type DictationEvent =
  /** The thread took the words (`error` null), or says why not. */
  | { readonly error: string | null; readonly kind: 'answered'; readonly turn: Turn }
  | { readonly available: boolean; readonly kind: 'support' }
  /** The phrase never paused: `MAX_RECORDING_MS` since its first word. */
  | { readonly kind: 'capped' }
  | { readonly kind: 'click-missed' }
  /** The microphone's click: after its press, or alone (the keyboard, VoiceOver). */
  | { readonly kind: 'clicked' }
  /** The editor is gone. */
  | { readonly kind: 'closed' }
  | { readonly kind: 'down' }
  | { readonly kind: 'error-dismissed' }
  | { readonly kind: 'finish-failed' }
  | { readonly heard: Heard | undefined; readonly kind: 'finished' }
  /**
   * What the form says of itself, at each change and once a phrase was
   * answered. `off`: there is nothing to say a phrase to.
   */
  | { readonly editKey: number | undefined; readonly kind: 'form'; readonly off: boolean }
  /** The editor puts words in the field itself. */
  | { readonly kind: 'given'; readonly text: string }
  /** Down for `HOLD_MS`. */
  | { readonly kind: 'held' }
  | { readonly kind: 'lifted' }
  | { readonly kind: 'lost'; readonly listening: number }
  /** Nobody spoke for `IDLE_LISTENING_MS`. */
  | { readonly kind: 'nobody-spoke' }
  /** Words the editor offers to say (another reading), sent as typed ones are. */
  | { readonly kind: 'offered'; readonly text: string }
  /** The phrase's words stopped. */
  | { readonly kind: 'paused'; readonly phrase: number }
  /** An example picked: into the field. */
  | { readonly kind: 'picked'; readonly text: string }
  | { readonly kind: 'preparing'; readonly listening: number }
  | { readonly flight: number; readonly kind: 'read'; readonly read: PhraseRead | undefined }
  | { readonly flight: number; readonly kind: 'read-failed' }
  | { readonly kind: 'silent'; readonly listening: number; readonly silent: boolean }
  | { readonly kind: 'start-failed'; readonly listening: number; readonly why: StartFailure }
  | {
      readonly kind: 'started';
      readonly listening: number;
      readonly sources: ReadonlyArray<WordsSource>;
    }
  /** Enter or Apply; the words are the field's unless given. */
  | { readonly kind: 'submitted'; readonly text?: string | undefined }
  /** The person took over: a key typed into the field. */
  | { readonly kind: 'taken-over' }
  | { readonly kind: 'typed'; readonly text: string }
  | {
      readonly kind: 'words';
      readonly listening: number;
      readonly source: WordsSource;
      readonly text: string;
    };

/** What is to be done now, once. What runs for as long as a state lasts is `dictationClocks`' and `earOf`'s. */
export type DictationCommand =
  /** Gives up the start under way, or closes the microphone, keeping nothing of it. */
  | { readonly kind: 'cancel' }
  /** The audio up to `mark` goes: its phrase landed. */
  | { readonly kind: 'cut'; readonly mark: number }
  /** The thread drops the answer to the phrase it is reading. */
  | { readonly kind: 'drop' }
  /** Closes the microphone and reads what was said. */
  | { readonly kind: 'finish' }
  /** Reads the phrase, the microphone left open. */
  | { readonly flight: number; readonly kind: 'read' }
  | {
      readonly heard: Heard | undefined;
      readonly kind: 'send';
      readonly text: string;
      readonly turn: Turn;
    }
  /** Opens the microphone. */
  | { readonly kind: 'start'; readonly listening: number };

export interface DictationStep {
  readonly commands: ReadonlyArray<DictationCommand>;
  readonly state: DictationState;
}

/** What the reducer asks of the moment an event comes. */
export interface Moment {
  /** The form is still taking the last phrase in: nothing is sent to it, and the microphone waits. */
  readonly hold: boolean;
  readonly now: number;
}

/** A phrase that never pauses is sent this long after its first word rather than recorded until the app dies. */
const MAX_RECORDING_MS = 60_000;
/** Hands-free with nobody speaking turns the microphone off: it is never left listening to a room. */
const IDLE_LISTENING_MS = 30_000;

const OFF: Mic = { kind: 'off' };
const UP: Press = { kind: 'up' };
const NO_WORDS: Words = { accurate: '', quick: '' };
const COULD_NOT_READ = 'Could not transcribe that.';

const START_FAILURES: Readonly<Record<StartFailure, string>> = {
  denied: 'Microphone access is off — you can still type.',
  // Installing the locale's models needs the network, so this is often
  // transient: the microphone stays, to try again.
  'not-prepared': "Couldn't set up dictation — try again.",
  'not-started': 'Could not start recording.',
  unsupported: 'Dictation is unavailable on this device.',
};

export const initialDictation = ({
  editKey,
  initialText = '',
}: {
  readonly editKey?: number | undefined;
  readonly initialText?: string | undefined;
} = {}): DictationState => ({
  answers: 0,
  available: false,
  click: null,
  editKey,
  error: null,
  given: initialText,
  liftedAt: Number.NEGATIVE_INFINITY,
  mic: OFF,
  nextId: 1,
  own: false,
  phrase: initialText,
  press: UP,
  sending: null,
  strays: [],
});

const step = (
  state: DictationState,
  ...commands: ReadonlyArray<DictationCommand>
): DictationStep => ({ commands, state });

/** The step after `first`, with what both ask for. */
const andThen = (
  first: DictationStep,
  next: (state: DictationState) => DictationStep,
): DictationStep => {
  const second = next(first.state);
  return { commands: [...first.commands, ...second.commands], state: second.state };
};

/** The microphone while it is asked for or open. */
const listeningOf = (mic: Mic): Listening | undefined =>
  mic.kind === 'open' || mic.kind === 'opening' ? mic.listening : undefined;

/** A first word of the phrase being said was heard. */
const wasHeard = (phrase: Phrase): boolean =>
  phrase.kind === 'said' && (phrase.words.accurate !== '' || phrase.words.quick !== '');

const handsFreeIn = (mic: Mic): boolean => mic.kind === 'due' || listeningOf(mic) !== undefined;

const voiceIn = (mic: Mic): VoiceState => {
  switch (mic.kind) {
    case 'landing':
    case 'reading':
      return 'transcribing';
    case 'open':
      return 'recording';
    case 'opening':
      return mic.preparing ? 'preparing' : 'idle';
    case 'due':
    case 'off':
      return 'idle';
  }
};

const liveIn = (mic: Mic): string => {
  if (mic.kind === 'landing') {
    const { stage } = mic.flight;
    return stage.kind === 'waiting' ? stage.heard.text : '';
  }
  return mic.kind === 'reading' ? mic.live : (listeningOf(mic)?.live ?? '');
};

/** Whether words of the field or the editor may be sent now: none are being said or on their way (`maySay`). */
const mayOffer = ({ mic, sending, strays }: DictationState): boolean =>
  strays.length === 0 && maySay({ busy: sending !== null, live: liveIn(mic), voice: voiceIn(mic) });

const withListening = (state: DictationState, change: Partial<Listening>): DictationState => {
  const { mic } = state;
  return mic.kind === 'open' || mic.kind === 'opening'
    ? { ...state, mic: { ...mic, listening: { ...mic.listening, ...change } } }
    : state;
};

const countsOf = (texts: Words): WordCounts => ({
  accurate: wordCount(texts.accurate),
  quick: wordCount(texts.quick),
});

/**
 * The next phrase is listened for. `primed`: the words already written
 * for it are its start (a phrase that grew, or what was said after a cut).
 */
const sayNext = (
  state: DictationState,
  { texts }: Listening,
  landed: WordCounts,
  { primed }: { readonly primed: boolean },
): DictationState => {
  const since = (source: WordsSource) => {
    const words = phraseWords(texts[source], landed[source]);
    return hasWords(words) ? words : '';
  };
  const words: Words = primed ? { accurate: since('accurate'), quick: since('quick') } : NO_WORDS;
  return withListening(
    { ...state, nextId: state.nextId + 1 },
    {
      landed,
      phrase: { id: state.nextId, kind: 'said', words },
      ...(primed ? { live: phraseLine(words) } : {}),
    },
  );
};

/**
 * Hands-free starts: the microphone opens, or waits for the form to take
 * the last phrase in. The line of a phrase that failed goes.
 */
const listen = (state: DictationState, { hold }: Moment): DictationStep => {
  if (state.mic.kind !== 'off') {
    return step(state);
  }
  const asked: DictationState = { ...state, error: null, mic: { kind: 'due' } };
  return hold ? step(asked) : open(asked);
};

const open = (state: DictationState): DictationStep => {
  const id = state.nextId;
  return step(
    {
      ...state,
      mic: {
        kind: 'opening',
        listening: {
          id,
          landed: { accurate: 0, quick: 0 },
          live: '',
          phrase: { id: id + 1, kind: 'said', words: NO_WORDS },
          silent: false,
          sources: ['accurate', 'quick'],
          texts: NO_WORDS,
        },
        preparing: false,
      },
      nextId: id + 2,
    },
    { kind: 'start', listening: id },
  );
};

/**
 * Hands-free ends: the microphone closes and what is being said goes
 * unheard; a start still preparing or waiting for the microphone is given
 * up. A phrase on its way still lands, since it was said before the user
 * took over, and the microphone waits for it. A press under way is over
 * with it: letting go, and the click that follows, then do nothing more.
 */
const endHandsFree = (state: DictationState): DictationStep => {
  const { mic } = state;
  if (mic.kind === 'due') {
    return step({ ...state, mic: OFF, press: UP });
  }
  const listening = listeningOf(mic);
  if (!listening) {
    return step(state);
  }
  const { phrase } = listening;
  return step(
    {
      ...state,
      mic: phrase.kind === 'flying' ? { flight: phrase.flight, kind: 'landing' } : OFF,
      press: UP,
    },
    { kind: 'cancel' },
  );
};

/** The listening failed, and says why. A phrase on its way lands by itself. */
const fail = (state: DictationState, error: string): DictationState => {
  const phrase = listeningOf(state.mic)?.phrase;
  return {
    ...state,
    error,
    mic: OFF,
    press: UP,
    strays: phrase?.kind === 'flying' ? [...state.strays, phrase.flight] : state.strays,
  };
};

/** The phrase is read and sent at once, the microphone left open. */
const takeOff = (state: DictationState, listening: Listening, forced: boolean): DictationStep => {
  if (listening.phrase.kind === 'flying') {
    return step(state);
  }
  const flight: Flight = {
    atPause: countsOf(listening.texts),
    forced,
    id: listening.phrase.id,
    stage: { kind: 'reading' },
  };
  return step(withListening(state, { phrase: { flight, kind: 'flying' } }), {
    flight: flight.id,
    kind: 'read',
  });
};

/** The phrase on its way is taken back, with what was said since: it is read again, as one. */
const takeBack = (state: DictationState, listening: Listening, flight: Flight): DictationStep => {
  const grown = sayNext(state, listening, listening.landed, { primed: true });
  return flight.stage.kind === 'sent'
    ? step({ ...grown, sending: null }, { kind: 'drop' })
    : step(grown);
};

/** "That's all": everything since the last phrase that landed is read as one, the microphone closed. */
const finish = (state: DictationState, listening: Listening): DictationStep =>
  step(
    {
      ...state,
      mic: { kind: 'reading', live: listening.live, quiet: !wasHeard(listening.phrase) },
      press: UP,
    },
    { kind: 'finish' },
  );

/** What a press does, once it is known to be one (`micUp`, `micPress`). */
const act = (
  state: DictationState,
  action: ReturnType<typeof micUp>,
  moment: Moment,
): DictationStep => {
  switch (action) {
    case 'end':
      return endHandsFree(state);
    case 'listen':
      return listen(state, moment);
    case 'send': {
      // The listening may have gone between the release and its click.
      if (state.mic.kind !== 'open') {
        return step(state);
      }
      const { listening } = state.mic;
      if (listening.phrase.kind !== 'flying') {
        return finish(state, listening);
      }
      // Words after a phrase the cap cut are not in it: they are read with it, as one.
      const { flight } = listening.phrase;
      const { landed, texts } = listening;
      const saidSince =
        flight.forced && grewSince({ atPause: flight.atPause, landed, now: countsOf(texts) });
      return sendPress({ inFlight: true, saidSince }) === 'land'
        ? endHandsFree(state)
        : andThen(takeBack(state, listening, flight), (next) =>
            finish(next, listeningOf(next.mic) ?? listening),
          );
    }
    case 'keep':
    case 'wait':
      return step(state);
  }
};

const standing = ({ mic }: DictationState) => ({
  handsFree: handsFreeIn(mic),
  voice: voiceIn(mic),
});

const onDown = (state: DictationState, moment: Moment): DictationStep => {
  if (state.press.kind === 'held') {
    return step(state);
  }
  const listened = micDown(standing(state)) === 'listen';
  const slipped = state.click?.listened === true;
  return andThen(listened ? listen(state, moment) : step(state), (next) =>
    step({
      ...next,
      click: null,
      press: { at: moment.now, clicked: false, kind: 'down', listened, slipped },
    }),
  );
};

/**
 * Held long enough: hold to talk. No pause ends the phrase (`earOf`), and
 * one still on its way is part of it.
 */
const onHeld = (state: DictationState): DictationStep => {
  if (state.press.kind !== 'down') {
    return step(state);
  }
  const held: DictationState = { ...state, press: { kind: 'held' } };
  const listening = listeningOf(held.mic);
  return listening?.phrase.kind === 'flying'
    ? takeBack(held, listening, listening.phrase.flight)
    : step(held);
};

const onLifted = (state: DictationState, moment: Moment): DictationStep => {
  const { press } = state;
  // Also a press that ended under the finger (sent, or dictation ended): its click is not another.
  const up: DictationState = { ...state, liftedAt: moment.now, press: UP };
  if (press.kind === 'up') {
    return step(up);
  }
  const held = press.kind === 'held';
  const listened = press.kind === 'down' && press.listened;
  const slipped = press.kind === 'down' && press.slipped;
  const release = (clicked: boolean) => micUp({ ...standing(up), clicked, held, listened });
  const action = release(press.kind === 'down' && press.clicked);
  return action === 'wait'
    ? step({
        ...up,
        click: {
          at: moment.now,
          listened: listened || slipped,
          tap: release(true),
        },
      })
    : act(up, action, moment);
};

/** The microphone's click: after a press it handled, nothing more; from the keyboard, a press. */
const onClicked = (state: DictationState, moment: Moment): DictationStep => {
  const { click, press } = state;
  switch (
    micClick({
      pressing: press.kind !== 'up',
      sinceUpMs: moment.now - state.liftedAt,
      waiting: click !== null,
    })
  ) {
    case 'confirm':
      return click === null ? step(state) : act({ ...state, click: null }, click.tap, moment);
    case 'ignore':
      return step(state);
    case 'mark':
      return step(press.kind === 'down' ? { ...state, press: { ...press, clicked: true } } : state);
    case 'press':
      return act(state, micPress(standing(state)), moment);
  }
};

const onClickMissed = (state: DictationState): DictationStep => {
  const { click } = state;
  if (click === null) {
    return step(state);
  }
  const without: DictationState = { ...state, click: null };
  return tapNeverCame(click) === 'end' ? endHandsFree(without) : step(without);
};

/** The phrase's words stopped. Held, a pause ends nothing. */
const onPaused = (state: DictationState, id: number): DictationStep => {
  const listening = listeningOf(state.mic);
  return listening?.phrase.kind === 'said' &&
    listening.phrase.id === id &&
    state.press.kind !== 'held'
    ? takeOff(state, listening, false)
    : step(state);
};

/** A phrase that never pauses: cut here for good, or, held, sent as if let go of. */
const onCapped = (state: DictationState): DictationStep => {
  const { mic } = state;
  if (mic.kind !== 'open' || !wasHeard(mic.listening.phrase)) {
    return step(state);
  }
  return state.press.kind === 'held'
    ? finish(state, mic.listening)
    : takeOff(state, mic.listening, true);
};

/** A recogniser's words: all of them since the listening began. */
const onWords = (
  state: DictationState,
  listening: Listening,
  source: WordsSource,
  text: string,
): DictationStep => {
  const { landed, phrase } = listening;
  const texts: Words = { ...listening.texts, [source]: text };
  const written: Listening = { ...listening, texts };
  const next = withListening(state, { texts });
  if (phrase.kind === 'flying') {
    const { atPause, forced } = phrase.flight;
    return !forced && grewSince({ atPause, landed, now: countsOf(texts) })
      ? takeBack(next, written, phrase.flight)
      : step(next);
  }
  const own = phraseWords(text, landed[source]);
  const words: Words = hasWords(own) ? { ...phrase.words, [source]: own } : phrase.words;
  const spoken = withListening(next, { live: phraseLine(words), phrase: { ...phrase, words } });
  // Speaking again is the answer to the last phrase's message.
  return step(!wasHeard(phrase) && words !== phrase.words ? { ...spoken, error: null } : spoken);
};

/** A phrase on its way: in the open microphone, or by itself (`landing`, a stray). */
interface Found {
  readonly flight: Flight;
  /** The microphone it was said into, still open; none, and nothing is listened for after it. */
  readonly listening: Listening | undefined;
}

const findFlight = (state: DictationState, id: number): Found | undefined => {
  const listening = listeningOf(state.mic);
  if (listening?.phrase.kind === 'flying' && listening.phrase.flight.id === id) {
    return { flight: listening.phrase.flight, listening };
  }
  const flight = [
    ...(state.mic.kind === 'landing' ? [state.mic.flight] : []),
    ...state.strays,
  ].find((own) => own.id === id);
  return flight === undefined ? undefined : { flight, listening: undefined };
};

const withStage = (
  state: DictationState,
  { flight, listening }: Found,
  stage: Stage,
): DictationState => {
  const moved: Flight = { ...flight, stage };
  if (listening) {
    return withListening(state, { phrase: { flight: moved, kind: 'flying' } });
  }
  return state.mic.kind === 'landing' && state.mic.flight.id === flight.id
    ? { ...state, mic: { flight: moved, kind: 'landing' } }
    : { ...state, strays: state.strays.map((own) => (own.id === flight.id ? moved : own)) };
};

/**
 * The phrase landed (taken, refused, or heard as nothing). Its audio goes,
 * its words are behind the next phrase's, and the next one is listened
 * for; what was said since a cut is its start. One whose listening ended
 * only ends the wait for it.
 */
const land = (
  state: DictationState,
  { flight, listening }: Found,
  mark: number | undefined,
): DictationStep => {
  if (!listening) {
    return step(
      state.mic.kind === 'landing' && state.mic.flight.id === flight.id
        ? { ...state, mic: OFF }
        : { ...state, strays: state.strays.filter((own) => own.id !== flight.id) },
    );
  }
  const { atPause, forced } = flight;
  const landed = landedWords({ atPause, forced, now: countsOf(listening.texts) });
  return step(
    sayNext(state, listening, landed, { primed: forced }),
    ...(mark === undefined ? [] : [{ kind: 'cut' as const, mark }]),
  );
};

/** The phrase as read goes to the thread; its words give way to it, in one render. */
const send = (state: DictationState, found: Found, heard: Heard, mark: number): DictationStep => {
  const sent = withStage(state, found, { kind: 'sent', mark });
  return step(
    {
      ...withListening(sent, found.listening ? { live: '' } : {}),
      // A listening lost while the phrase waited keeps its message.
      error: found.listening ? null : state.error,
      phrase: state.own ? state.phrase : heard.text,
      sending: heard.text,
    },
    { heard, kind: 'send', text: heard.text, turn: { flight: found.flight.id, kind: 'flight' } },
  );
};

/** The phrases on their way, the oldest first: those of lost listenings were said before. */
const onTheirWay = ({ mic, strays }: DictationState): ReadonlyArray<Flight> => {
  const phrase = listeningOf(mic)?.phrase;
  return [
    ...strays,
    ...(mic.kind === 'landing' ? [mic.flight] : []),
    ...(phrase?.kind === 'flying' ? [phrase.flight] : []),
  ];
};

/** The oldest phrase on its way goes to the thread, if it was read and the thread reads no other. */
const sendNext = (state: DictationState): DictationStep => {
  const [next] = onTheirWay(state);
  const found = next && findFlight(state, next.id);
  return state.sending === null && found?.flight.stage.kind === 'waiting'
    ? send(state, found, found.flight.stage.heard, found.flight.stage.mark)
    : step(state);
};

const onRead = (
  state: DictationState,
  found: Found,
  read: PhraseRead | undefined,
): DictationStep => {
  if (read === undefined) {
    // The listening went (ended, lost): nothing to send, nothing to cut.
    return land(state, found, undefined);
  }
  const { heard, mark } = read;
  if (heard === undefined) {
    // Hands-free hears noise as often as words: it just listens on.
    return land(found.listening ? withListening(state, { live: '' }) : state, found, mark);
  }
  // Sent at once, unless the form or the thread is still at the last one (`settled`).
  return step(withStage(state, found, { heard, kind: 'waiting', mark }));
};

const onReadFailed = (state: DictationState, found: Found): DictationStep =>
  found.listening
    ? step({ ...fail(state, COULD_NOT_READ), strays: state.strays }, { kind: 'cancel' })
    : andThen(land(state, found, undefined), (landed) =>
        step({ ...landed, error: COULD_NOT_READ }),
      );

/** The form has taken the last phrase in, or the thread answered: what waited goes on. */
const onFormReady = (state: DictationState): DictationStep =>
  andThen(state.mic.kind === 'due' ? open(state) : step(state), sendNext);

/** What the form says: edited by hand, the user took over; off, nothing may listen behind a control that is. */
const onForm = (
  state: DictationState,
  { editKey, off }: Extract<DictationEvent, { readonly kind: 'form' }>,
  { hold }: Moment,
): DictationStep => {
  const edited = editKey !== state.editKey;
  const told: DictationState = edited ? { ...state, editKey } : state;
  return andThen(edited || off ? endHandsFree(told) : step(told), (next) =>
    hold ? step(next) : onFormReady(next),
  );
};

/** Words typed, or offered (`field` false): read by the thread, and the line of the last ones goes. */
const submit = (state: DictationState, text: string, field: boolean): DictationStep =>
  text.trim() === ''
    ? step(state)
    : step(
        { ...state, error: null, sending: text },
        { heard: undefined, kind: 'send', text, turn: { field, kind: 'typed' } },
      );

/** Stopping applies the transcript at once: no second tap after the microphone. */
const onFinished = (state: DictationState, heard: Heard | undefined): DictationStep => {
  const { mic } = state;
  if (mic.kind !== 'reading') {
    return step(state);
  }
  if (heard === undefined || heard.text === '') {
    return step({
      ...state,
      error: mic.quiet ? state.error : "Didn't catch that — try again.",
      mic: OFF,
    });
  }
  if (state.strays.length > 0) {
    // A lost listening's phrase was said before it, and lands first.
    const flight: Flight = {
      atPause: countsOf(NO_WORDS),
      forced: false,
      id: state.nextId,
      stage: { heard, kind: 'waiting', mark: 0 },
    };
    return step({ ...state, mic: { flight, kind: 'landing' }, nextId: state.nextId + 1 });
  }
  return step(
    {
      ...state,
      error: null,
      // The words heard give way to the phrase as read.
      mic: { ...mic, live: '' },
      phrase: state.own ? state.phrase : heard.text,
      sending: heard.text,
    },
    { heard, kind: 'send', text: heard.text, turn: { kind: 'reading' } },
  );
};

/**
 * A phrase taken leaves the field free for the next one; one refused
 * stays in it, with why. Words typed and not sent stay through a spoken
 * phrase, and one refused goes after them.
 */
const onAnswered = (state: DictationState, turn: Turn, error: string | null): DictationStep => {
  const answered = (emptied: boolean): DictationState => ({
    ...state,
    answers: state.answers + 1,
    error: error ?? state.error,
    ...(error === null && emptied ? { own: false, phrase: '' } : {}),
    sending: null,
  });
  const spoken = (): DictationState =>
    state.own && error !== null && state.sending !== null
      ? { ...answered(false), phrase: `${state.phrase} ${state.sending}` }
      : answered(!state.own);
  /** Refused with another phrase behind it: its words stay, as typed ones do, and the next goes after them. */
  const refusedWithNext = (next: DictationState): DictationState =>
    error !== null && onTheirWay(state).length > 1 ? { ...next, own: true } : next;
  switch (turn.kind) {
    case 'flight': {
      const found = findFlight(state, turn.flight);
      return found?.flight.stage.kind === 'sent'
        ? land(refusedWithNext(spoken()), found, found.flight.stage.mark)
        : step(state);
    }
    case 'reading':
      return step({ ...spoken(), mic: state.mic.kind === 'reading' ? OFF : state.mic });
    case 'typed':
      return step(answered(turn.field));
  }
};

/**
 * What a listening says of itself. One that is not the microphone's any
 * more (ended, given up, replaced) is not heard.
 */
const onListening = (
  state: DictationState,
  event: Extract<DictationEvent, { readonly listening: number }>,
): DictationStep => {
  const { mic } = state;
  const listening = listeningOf(mic);
  if (!listening || listening.id !== event.listening) {
    return step(state);
  }
  switch (event.kind) {
    case 'lost':
      return step(fail(state, 'Dictation stopped — try again.'), { kind: 'cancel' });
    case 'preparing':
      return step({ ...state, mic: { kind: 'opening', listening, preparing: true } });
    case 'silent':
      return step(withListening(state, { silent: event.silent }));
    case 'start-failed': {
      const failed = fail(state, START_FAILURES[event.why]);
      return step(event.why === 'unsupported' ? { ...failed, available: false } : failed);
    }
    case 'started':
      return step({
        ...state,
        mic: { kind: 'open', listening: { ...listening, sources: event.sources } },
      });
    case 'words':
      return onWords(state, listening, event.source, event.text);
  }
};

/**
 * The editor is gone: a phrase being said, read or on its way belongs to
 * nobody. What its reading comes back with is not sent, and its answer
 * lands nowhere.
 */
const onClosed = (state: DictationState): DictationStep =>
  step(
    { ...state, click: null, mic: OFF, press: UP, strays: [] },
    ...(listeningOf(state.mic) ? [{ kind: 'cancel' as const }] : []),
  );

/** What happens to the field by hand, or by the editor's. */
const onField = (
  state: DictationState,
  event: Extract<
    DictationEvent,
    { readonly kind: 'given' | 'offered' | 'picked' | 'submitted' | 'typed' }
  >,
): DictationStep => {
  switch (event.kind) {
    case 'given':
      return step({ ...state, given: event.text, own: false, phrase: event.text });
    case 'offered':
      return mayOffer(state)
        ? andThen(endHandsFree(state), (next) => submit(next, event.text, false))
        : step(state);
    case 'picked':
      // The person took over, as a key typed into the field says.
      return mayOffer(state)
        ? andThen(endHandsFree(state), (next) =>
            step({ ...next, error: null, given: event.text, own: false, phrase: event.text }),
          )
        : step(state);
    case 'submitted': {
      const text = event.text ?? state.phrase;
      // Two phrases at once would lose one: the field keeps these until the other landed.
      return text.trim() !== '' && mayOffer(state)
        ? andThen(endHandsFree(state), (next) => submit(next, text, true))
        : step(state);
    }
    case 'typed':
      return step({ ...state, own: event.text.trim() !== '', phrase: event.text });
  }
};

/**
 * What dictation and its field are after an event, and what is to be done
 * about it. Pure: the next step is in the answer (`commands`), never an
 * effect that sees the state change. An event that fits no state it could
 * still be about changes nothing.
 */
export const dictationReducer = (
  state: DictationState,
  event: DictationEvent,
  moment: Moment,
): DictationStep => {
  /** A phrase was read, or came to nothing: the oldest goes, unless the form still takes one in. */
  const settled = (next: DictationState) => (moment.hold ? step(next) : sendNext(next));
  switch (event.kind) {
    case 'answered':
      // What waited for it goes with the render that shows it: until then the form and the
      // thread are as they were before the answer (`useQuickAddModel`'s `form`).
      return onAnswered(state, event.turn, event.error);
    case 'capped':
      return onCapped(state);
    case 'click-missed':
      return onClickMissed(state);
    case 'clicked':
      return onClicked(state, moment);
    case 'closed':
      return onClosed(state);
    case 'down':
      return onDown(state, moment);
    case 'error-dismissed':
      return step({ ...state, error: null });
    case 'finish-failed':
      return step(
        state.mic.kind === 'reading' ? { ...state, error: COULD_NOT_READ, mic: OFF } : state,
      );
    case 'finished':
      return onFinished(state, event.heard);
    case 'form':
      return onForm(state, event, moment);
    case 'given':
    case 'offered':
    case 'picked':
    case 'submitted':
    case 'typed':
      return onField(state, event);
    case 'held':
      return onHeld(state);
    case 'lifted':
      return onLifted(state, moment);
    case 'nobody-spoke':
    case 'taken-over':
      return endHandsFree(state);
    case 'paused':
      return onPaused(state, event.phrase);
    case 'read': {
      const found = findFlight(state, event.flight);
      return found?.flight.stage.kind === 'reading'
        ? andThen(onRead(state, found, event.read), settled)
        : step(state);
    }
    case 'read-failed': {
      const found = findFlight(state, event.flight);
      return found ? andThen(onReadFailed(state, found), settled) : step(state);
    }
    case 'support':
      return step({ ...state, available: event.available });
    case 'lost':
    case 'preparing':
    case 'silent':
    case 'start-failed':
    case 'started':
    case 'words':
      return onListening(state, event);
  }
};

/** A timer that runs while the state asks for it. */
export interface DictationClock {
  /** What it says when it is up. */
  readonly event: 'capped' | 'click-missed' | 'held' | 'nobody-spoke';
  /** What it times: another one starts it over. */
  readonly key: number;
  readonly ms: number;
}

/**
 * The timers that run in this state, each from when the state began to ask
 * for it until it stops asking: whether a press is a hold, whether a
 * release's click still comes, the cap on a phrase, and the wait for
 * somebody to speak. That one stands still while the thread reads a
 * phrase or the microphone is held.
 */
export const dictationClocks = ({
  click,
  mic,
  press,
  sending,
}: DictationState): ReadonlyArray<DictationClock> => {
  const clocks: Array<DictationClock> = [];
  if (press.kind === 'down') {
    clocks.push({ event: 'held', key: press.at, ms: HOLD_MS });
  }
  if (click !== null) {
    clocks.push({ event: 'click-missed', key: click.at, ms: CLICK_AFTER_UP_MS });
  }
  if (mic.kind === 'open') {
    const { id, phrase } = mic.listening;
    if (phrase.kind === 'said' && wasHeard(phrase)) {
      clocks.push({ event: 'capped', key: phrase.id, ms: MAX_RECORDING_MS });
    } else if (sending === null && press.kind !== 'held') {
      clocks.push({ event: 'nobody-spoke', key: id, ms: IDLE_LISTENING_MS });
    }
  }
  return clocks;
};

/** The phrase whose pause is listened for (`listenForPhrase`). */
export interface DictationEar {
  readonly phrase: number;
  readonly sources: ReadonlyArray<WordsSource>;
  readonly words: Words;
}

/** The phrase being said that a pause ends: from its first word on, and never while the microphone is held. */
export const earOf = ({ mic, press }: DictationState): DictationEar | undefined => {
  const listening = listeningOf(mic);
  return listening?.phrase.kind === 'said' && wasHeard(listening.phrase) && press.kind !== 'held'
    ? {
        phrase: listening.phrase.id,
        sources: listening.sources,
        words: listening.phrase.words,
      }
    : undefined;
};

/** The listening whose microphone's level counts; none while it is closed. */
export const listeningId = ({ mic }: DictationState): number | undefined => listeningOf(mic)?.id;

/** What the editors show of it. */
export const dictationView = (state: DictationState) => {
  const { available, error, given, mic, phrase, press, sending } = state;
  const listening = listeningOf(mic);
  const busy = sending !== null;
  const live = liveIn(mic);
  return {
    /** The thread is reading words, said or typed. */
    busy,
    /** Offered words may be said now: no phrase is on its way (`maySay`). */
    canSay: mayOffer(state),
    error,
    /** Hands-free dictation is on, between phrases included. */
    handsFree: handsFreeIn(mic),
    /** A first word of the phrase being recorded was heard. */
    heard: listening !== undefined && wasHeard(listening.phrase),
    /**
     * Words typed or dictated into the field, or on their way: closing
     * the editor would lose them (`editorUnsaved`).
     */
    held:
      live.trim() !== '' ||
      onTheirWay(state).length > 0 ||
      (phrase.trim() !== '' && phrase !== given),
    /** The microphone is held down: it listens through any pause until let go of. */
    holding: press.kind === 'held',
    /**
     * The microphone is open and no sound arrives: muted, or not the one
     * being spoken into. Never while it merely hears a quiet room.
     */
    noSound: mic.kind === 'open' && mic.listening.silent,
    /**
     * The thread's line for the phrase on its way: its words while it is
     * spoken, then the phrase while it is read.
     */
    pending: pendingLine({ busy, live, phrase: sending ?? phrase }),
    phrase,
    voice: voiceIn(mic),
    voiceAvailable: available,
  };
};
