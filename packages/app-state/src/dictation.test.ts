import { describe, expect, it } from 'vite-plus/test';
import {
  dictationClocks,
  type DictationCommand,
  type DictationEvent,
  dictationReducer,
  type DictationState,
  dictationView,
  earOf,
  initialDictation,
  type Moment,
} from './dictation.ts';
import { CLICK_AFTER_UP_MS, HOLD_MS } from './voiceLoop.ts';

/**
 * Dictation without React, a microphone or a clock: events go in one after
 * another, and what was asked for comes out. `hold` and `now` are the
 * moment's, moved by the test.
 */
const dictation = (initial: DictationState = initialDictation()) => {
  const moment = { hold: false, now: 10_000 };
  let state = initial;
  return {
    /** Takes the events, and answers what they asked for. */
    dispatch: (...events: ReadonlyArray<DictationEvent>): ReadonlyArray<DictationCommand> =>
      events.flatMap((event) => {
        const next = dictationReducer(state, event, moment satisfies Moment);
        ({ state } = next);
        return next.commands;
      }),
    ear: () => earOf(state),
    moment,
    state: () => state,
    timers: () => dictationClocks(state).map(({ event }) => event),
    view: () => dictationView(state),
  };
};

type Play = ReturnType<typeof dictation>;

/** The listening, and the phrase in it, as their numbers are now. */
const listeningIn = (play: Play): number => {
  const { mic } = play.state();
  return mic.kind === 'open' || mic.kind === 'opening' ? mic.listening.id : -1;
};
const phraseIn = (play: Play): number => {
  const { mic } = play.state();
  if (mic.kind === 'landing') {
    return mic.flight.id;
  }
  if (mic.kind !== 'open' && mic.kind !== 'opening') {
    return -1;
  }
  const { phrase } = mic.listening;
  return phrase.kind === 'said' ? phrase.id : phrase.flight.id;
};

/** A tap: down, up, and the click that follows at once. */
const TAP: ReadonlyArray<DictationEvent> = [
  { kind: 'down' },
  { kind: 'lifted' },
  { kind: 'clicked' },
];
/** Long enough for the next click to be a press of its own. */
const later = (play: Play) => {
  play.moment.now += CLICK_AFTER_UP_MS;
};

const started = (play: Play): DictationEvent => ({
  kind: 'started',
  listening: listeningIn(play),
  sources: ['accurate', 'quick'],
});
const quick = (play: Play, text: string): DictationEvent => ({
  kind: 'words',
  listening: listeningIn(play),
  source: 'quick',
  text,
});
const paused = (play: Play): DictationEvent => ({ kind: 'paused', phrase: phraseIn(play) });
const heardAs = (text: string) => ({ segments: [], text });
const readAs = (play: Play, text: string | undefined, mark = 7): DictationEvent => ({
  flight: phraseIn(play),
  kind: 'read',
  read: { heard: text === undefined ? undefined : heardAs(text), mark },
});
const answered = (flight: number, error: string | null = null): DictationEvent => ({
  error,
  kind: 'answered',
  turn: { flight, kind: 'flight' },
});

/** The form's word: nothing edited, on, and (the moment's `hold`) taking a phrase in or not. */
const FORM: DictationEvent = { editKey: undefined, kind: 'form', off: false };

/** The microphone open, after a tap. */
const listening = (): Play => {
  const play = dictation();
  play.dispatch(...TAP);
  play.dispatch(started(play));
  later(play);
  return play;
};
/** A phrase said and paused: it is being read, the microphone open. */
const flying = (words = 'Lunch tomorrow'): Play => {
  const play = listening();
  play.dispatch(quick(play, words));
  play.dispatch(paused(play));
  return play;
};
/** The phrase as read, and the thread at it. */
const sent = (words = 'Lunch tomorrow'): Play => {
  const play = flying(words);
  play.dispatch(readAs(play, `${words}.`));
  return play;
};

/** A phrase still read as its listening was lost, and the microphone open again. */
const lostAndOpen = () => {
  const play = flying('Lunch');
  const flight = phraseIn(play);
  const read = readAs(play, 'Lunch.');
  play.dispatch({ kind: 'lost', listening: listeningIn(play) });
  expect(play.dispatch(...TAP)).toMatchObject([{ kind: 'start' }]);
  play.dispatch(started(play));
  later(play);
  return { flight, play, read };
};

describe('a press of the microphone', () => {
  it('listens from the moment it goes down, and a tap leaves it listening', () => {
    const play = dictation();
    expect(play.dispatch({ kind: 'down' })).toEqual([{ kind: 'start', listening: 1 }]);
    expect(play.view().handsFree).toBe(true);
    expect(play.dispatch({ kind: 'lifted' }, { kind: 'clicked' })).toEqual([]);
    play.dispatch(started(play));
    expect(play.view()).toMatchObject({ handsFree: true, holding: false, voice: 'recording' });
    expect(play.timers()).toEqual(['nobody-spoke']);
  });

  it('twice before a render opens one microphone, and the second one closes it', () => {
    const play = dictation();
    // Two clicks from the keyboard in one frame: the second sees the first.
    expect(play.dispatch({ kind: 'clicked' }, { kind: 'clicked' })).toEqual([
      { kind: 'start', listening: 1 },
      { kind: 'cancel' },
    ]);
    expect(play.view()).toMatchObject({ handsFree: false, voice: 'idle' });
  });

  it('a press down twice without a release between them starts once', () => {
    const play = dictation();
    expect(play.dispatch({ kind: 'down' }, { kind: 'down' })).toEqual([
      { kind: 'start', listening: 1 },
    ]);
  });

  it('stopped while starting: the start is given up, and its answer opens nothing', () => {
    const play = dictation();
    play.dispatch(...TAP);
    const given = started(play);
    play.dispatch({ kind: 'preparing', listening: 1 });
    expect(play.view().voice).toBe('preparing');
    later(play);
    expect(play.dispatch(...TAP)).toEqual([{ kind: 'cancel' }]);
    const off = play.state();
    expect(play.dispatch(given)).toEqual([]);
    expect(play.dispatch({ kind: 'start-failed', listening: 1, why: 'denied' })).toEqual([]);
    expect(play.state()).toBe(off);
    expect(play.view()).toMatchObject({ error: null, handsFree: false, voice: 'idle' });
  });

  it('started again while the first start is still being given up: only the second one counts', () => {
    const play = dictation();
    play.dispatch(...TAP);
    const first = started(play);
    later(play);
    play.dispatch(...TAP);
    later(play);
    expect(play.dispatch(...TAP)).toMatchObject([{ kind: 'start' }]);
    play.dispatch(first);
    expect(play.view().voice).toBe('idle');
    play.dispatch(started(play));
    expect(play.view().voice).toBe('recording');
  });

  it('its click, when the press was handled already, is not another', () => {
    const play = dictation();
    // iOS: a short tap clicks before it lifts.
    play.dispatch({ kind: 'down' }, { kind: 'clicked' }, { kind: 'lifted' });
    play.moment.now += CLICK_AFTER_UP_MS - 1;
    expect(play.dispatch({ kind: 'clicked' })).toEqual([]);
    expect(play.view().handsFree).toBe(true);
  });

  it('let go of without a click (a finger that slid off) was none: what it started ends', () => {
    const play = dictation();
    play.dispatch({ kind: 'down' }, { kind: 'lifted' });
    expect(play.timers()).toEqual(['click-missed']);
    expect(play.dispatch({ kind: 'click-missed' })).toEqual([{ kind: 'cancel' }]);
    expect(play.view().handsFree).toBe(false);
  });

  it('while listening, slid off, ends nothing', () => {
    const play = listening();
    play.dispatch({ kind: 'down' }, { kind: 'lifted' });
    expect(play.dispatch({ kind: 'click-missed' })).toEqual([]);
    expect(play.view().voice).toBe('recording');
  });

  it('pressed again before the slipped one ran out: one timer, the newest, and a tap settles both', () => {
    const play = dictation();
    play.dispatch({ kind: 'down' }, { kind: 'lifted' });
    play.moment.now += 100;
    play.dispatch({ kind: 'down' }, { kind: 'lifted' });
    expect(dictationClocks(play.state())).toEqual([
      { event: 'click-missed', key: 10_100, ms: CLICK_AFTER_UP_MS },
    ]);
    // The second was a tap on a microphone that listens: it stops it.
    expect(play.dispatch({ kind: 'clicked' })).toEqual([{ kind: 'cancel' }]);
    expect(play.timers()).toEqual([]);
  });

  it('pressed again after a slip, and slipped again: the listening it started still ends', () => {
    const play = dictation();
    play.dispatch({ kind: 'down' }, { kind: 'lifted' });
    play.moment.now += 100;
    play.dispatch({ kind: 'down' }, { kind: 'lifted' });
    expect(play.dispatch({ kind: 'click-missed' })).toEqual([{ kind: 'cancel' }]);
  });

  it('settled as a start never opens a second microphone', () => {
    const open = listening();
    const play = dictation({ ...open.state(), click: { at: 0, listened: false, tap: 'listen' } });
    expect(play.dispatch({ kind: 'clicked' })).toEqual([]);
    expect(play.view().voice).toBe('recording');
  });

  it('that meets a listening lost since it was let go of does nothing', () => {
    const play = listening();
    play.dispatch({ kind: 'down' }, { kind: 'lifted' });
    play.dispatch({ kind: 'lost', listening: listeningIn(play) });
    expect(play.dispatch({ kind: 'clicked' })).toEqual([]);
    expect(play.view()).toMatchObject({
      error: 'Dictation stopped — try again.',
      handsFree: false,
    });
  });

  it('waits for the form to take the last phrase in, then listens', () => {
    const play = dictation();
    play.moment.hold = true;
    expect(play.dispatch(...TAP)).toEqual([]);
    expect(play.view()).toMatchObject({ handsFree: true, voice: 'idle' });
    play.moment.hold = false;
    expect(play.dispatch({ editKey: undefined, kind: 'form', off: false })).toEqual([
      { kind: 'start', listening: 1 },
    ]);
  });

  it('while it waits for the form, ends it without a microphone to close', () => {
    const play = dictation();
    play.moment.hold = true;
    play.dispatch(...TAP);
    later(play);
    expect(play.dispatch(...TAP)).toEqual([]);
    play.moment.hold = false;
    expect(play.dispatch({ editKey: undefined, kind: 'form', off: false })).toEqual([]);
    expect(play.view().handsFree).toBe(false);
  });
});

describe('a held microphone', () => {
  it('listens through any pause, and sends when let go of', () => {
    const play = dictation();
    play.dispatch({ kind: 'down' });
    expect(dictationClocks(play.state())).toEqual([{ event: 'held', key: 10_000, ms: HOLD_MS }]);
    play.dispatch(started(play), { kind: 'held' });
    play.dispatch(quick(play, 'Lunch'));
    expect(play.view()).toMatchObject({ holding: true, pending: 'Lunch' });
    // No ear hears its pause, and one already heard ends nothing.
    expect(play.ear()).toBeUndefined();
    expect(play.dispatch(paused(play))).toEqual([]);
    expect(play.dispatch({ kind: 'lifted' })).toEqual([{ kind: 'finish' }]);
    expect(play.view()).toMatchObject({
      handsFree: false,
      holding: false,
      pending: 'Lunch',
      voice: 'transcribing',
    });
    // The click after a long press on the Mac.
    expect(play.dispatch({ kind: 'clicked' })).toEqual([]);
  });

  it('let go of before the microphone opened: nothing was recorded, and nothing opens', () => {
    const play = dictation();
    play.dispatch({ kind: 'down' }, { kind: 'held' });
    const given = started(play);
    expect(play.dispatch({ kind: 'lifted' })).toEqual([{ kind: 'cancel' }]);
    expect(play.dispatch(given)).toEqual([]);
    expect(play.view()).toMatchObject({ handsFree: false, holding: false, voice: 'idle' });
  });

  it('stays held when it goes down again without having been let go of', () => {
    const play = listening();
    play.dispatch({ kind: 'down' }, { kind: 'held' }, { kind: 'down' });
    expect(play.view().holding).toBe(true);
    expect(play.dispatch({ kind: 'lifted' })).toEqual([{ kind: 'finish' }]);
  });

  it('takes back the phrase on its way: the thread drops it, and both are read as one', () => {
    const play = sent();
    const flight = phraseIn(play);
    play.dispatch({ kind: 'down' });
    expect(play.dispatch({ kind: 'held' })).toEqual([{ kind: 'drop' }]);
    expect(play.view()).toMatchObject({ busy: false, pending: 'Lunch tomorrow' });
    // The answer to the dropped one lands nowhere.
    expect(play.dispatch(answered(flight))).toEqual([]);
    expect(play.view().pending).toBe('Lunch tomorrow');
    expect(play.dispatch({ kind: 'lifted' })).toEqual([{ kind: 'finish' }]);
  });

  it('right after a press that slid off listens until it is let go of', () => {
    const play = dictation();
    play.dispatch({ kind: 'down' }, { kind: 'lifted' });
    expect(play.timers()).toEqual(['click-missed']);
    play.moment.now += 150;
    // The wait for the slip's click ends with the next press: running out under it, it closed the microphone.
    play.dispatch({ kind: 'down' });
    expect(play.timers()).toEqual(['held']);
    play.dispatch({ kind: 'held' }, started(play), quick(play, 'Lunch'));
    expect(play.timers()).toEqual(['capped']);
    expect(play.dispatch({ kind: 'lifted' })).toEqual([{ kind: 'finish' }]);
    expect(play.timers()).toEqual([]);
  });

  it('is over with its listening: letting go starts nothing', () => {
    const play = dictation();
    play.dispatch({ kind: 'down' }, { kind: 'held' });
    play.dispatch({ kind: 'start-failed', listening: 1, why: 'denied' });
    expect(play.view()).toMatchObject({
      error: 'Microphone access is off — you can still type.',
      holding: false,
    });
    expect(play.dispatch({ kind: 'lifted' }, { kind: 'clicked' })).toEqual([]);
    expect(play.view().handsFree).toBe(false);
  });

  it('at the cap is sent, as if let go of', () => {
    const play = listening();
    play.dispatch({ kind: 'down' }, { kind: 'held' }, quick(play, 'Lunch'));
    expect(play.timers()).toEqual(['capped']);
    expect(play.dispatch({ kind: 'capped' })).toEqual([{ kind: 'finish' }]);
    expect(play.view()).toMatchObject({ handsFree: false, holding: false, voice: 'transcribing' });
  });
});

describe('a phrase', () => {
  it('is read at its pause and sent, and the next one is listened for once it landed', () => {
    const play = listening();
    play.dispatch(quick(play, 'Lunch tomorrow'));
    expect(play.view()).toMatchObject({ heard: true, held: true, pending: 'Lunch tomorrow' });
    const flight = phraseIn(play);
    expect(play.ear()).toMatchObject({
      phrase: flight,
      words: { accurate: '', quick: 'Lunch tomorrow' },
    });
    expect(play.dispatch(paused(play))).toEqual([{ flight, kind: 'read' }]);
    // Its words stay until it is read, then give way to it.
    expect(play.view()).toMatchObject({ heard: false, pending: 'Lunch tomorrow' });
    expect(play.ear()).toBeUndefined();
    expect(play.dispatch(readAs(play, 'Lunch tomorrow.'))).toEqual([
      {
        heard: heardAs('Lunch tomorrow.'),
        kind: 'send',
        text: 'Lunch tomorrow.',
        turn: { flight, kind: 'flight' },
      },
    ]);
    expect(play.view()).toMatchObject({ busy: true, canSay: false, pending: 'Lunch tomorrow.' });
    expect(play.dispatch(answered(flight))).toEqual([{ kind: 'cut', mark: 7 }]);
    expect(play.view()).toMatchObject({
      busy: false,
      handsFree: true,
      pending: undefined,
      phrase: '',
      voice: 'recording',
    });
    // The recognisers write everything since the listening began: only what is new is the next phrase.
    play.dispatch(quick(play, 'Lunch tomorrow make it two'));
    expect(play.view().pending).toBe('make it two');
  });

  it('refused stays in the field with why, until the next one is spoken', () => {
    const play = sent();
    play.dispatch(answered(phraseIn(play), 'No time in it.'));
    expect(play.view()).toMatchObject({ error: 'No time in it.', phrase: 'Lunch tomorrow.' });
    play.dispatch(quick(play, 'Lunch tomorrow at one'));
    expect(play.view().error).toBeNull();
  });

  it('that grew before it landed is taken back and read again, whole', () => {
    const play = sent();
    const flight = phraseIn(play);
    expect(play.dispatch(quick(play, 'Lunch tomorrow at one'))).toEqual([{ kind: 'drop' }]);
    expect(play.view()).toMatchObject({
      busy: false,
      heard: true,
      pending: 'Lunch tomorrow at one',
    });
    expect(phraseIn(play)).not.toBe(flight);
    expect(play.dispatch(answered(flight), { flight, kind: 'read-failed' })).toEqual([]);
    expect(play.view()).toMatchObject({ error: null, voice: 'recording' });
  });

  it('that grew while it was read has no answer to drop', () => {
    const play = flying();
    const late = readAs(play, 'Lunch tomorrow.');
    expect(play.dispatch(quick(play, 'Lunch tomorrow at one'))).toEqual([]);
    expect(play.dispatch(late)).toEqual([]);
    expect(play.view().pending).toBe('Lunch tomorrow at one');
  });

  it('ends at its own pause, not at one heard for the phrase before', () => {
    const play = flying();
    const before = paused(play);
    play.dispatch(quick(play, 'Lunch tomorrow at one'));
    expect(play.dispatch(before)).toEqual([]);
    expect(play.dispatch(paused(play))).toMatchObject([{ kind: 'read' }]);
  });

  it('heard as noise is cut away, and it listens on without a word', () => {
    const play = flying('Mm');
    expect(play.dispatch(readAs(play, undefined, 3))).toEqual([{ kind: 'cut', mark: 3 }]);
    expect(play.view()).toMatchObject({ error: null, pending: undefined, voice: 'recording' });
  });

  it('waits for the form to take the last one in, then is sent', () => {
    const play = flying();
    play.moment.hold = true;
    expect(play.dispatch(readAs(play, 'Lunch tomorrow.'))).toEqual([]);
    expect(play.view()).toMatchObject({ busy: false, pending: 'Lunch tomorrow' });
    // Told of something else while it still takes it in: not yet.
    expect(play.dispatch({ editKey: undefined, kind: 'form', off: false })).toEqual([]);
    play.moment.hold = false;
    expect(play.dispatch({ editKey: undefined, kind: 'form', off: false })).toMatchObject([
      { kind: 'send', text: 'Lunch tomorrow.' },
    ]);
  });

  it('that cannot be read ends the listening with a message', () => {
    const play = flying();
    expect(play.dispatch({ flight: phraseIn(play), kind: 'read-failed' })).toEqual([
      { kind: 'cancel' },
    ]);
    expect(play.view()).toMatchObject({
      error: 'Could not transcribe that.',
      handsFree: false,
      voice: 'idle',
    });
    expect(play.state().strays).toEqual([]);
  });

  it('without a pause is cut at the cap: what is said after it is the next one', () => {
    const play = listening();
    play.dispatch(quick(play, 'Lunch'));
    expect(play.timers()).toEqual(['capped']);
    const flight = phraseIn(play);
    expect(play.dispatch({ kind: 'capped' })).toEqual([{ flight, kind: 'read' }]);
    // It would never end if these joined it.
    expect(play.dispatch(quick(play, 'Lunch then dinner'))).toEqual([]);
    expect(phraseIn(play)).toBe(flight);
    play.dispatch(readAs(play, 'Lunch.'));
    play.dispatch(answered(flight));
    expect(play.view()).toMatchObject({ heard: true, pending: 'then dinner' });
    // A cap of its own.
    expect(dictationClocks(play.state())).toMatchObject([{ event: 'capped', key: phraseIn(play) }]);
    expect(phraseIn(play)).not.toBe(flight);
  });

  it('said before the start answered counts: the iPhone hears from the moment the microphone opens', () => {
    const play = dictation();
    play.dispatch(...TAP);
    play.dispatch(quick(play, 'Lunch'));
    play.dispatch(started(play));
    expect(play.view()).toMatchObject({ heard: true, pending: 'Lunch', voice: 'recording' });
    expect(play.ear()?.words.quick).toBe('Lunch');
  });

  it('is no phrase while only punctuation was written', () => {
    const play = listening();
    play.dispatch(quick(play, ' . '));
    expect(play.view()).toMatchObject({ heard: false, held: false });
    expect(play.ear()).toBeUndefined();
  });
});

describe('a press that means "that’s all"', () => {
  it('reads what was said and sends it, the microphone closed', () => {
    const play = listening();
    play.dispatch(quick(play, 'Lunch tomorrow'));
    expect(play.dispatch(...TAP)).toEqual([{ kind: 'finish' }]);
    expect(play.view()).toMatchObject({
      handsFree: false,
      pending: 'Lunch tomorrow',
      voice: 'transcribing',
    });
    const heard = heardAs('Lunch tomorrow.');
    expect(play.dispatch({ heard, kind: 'finished' })).toEqual([
      { heard, kind: 'send', text: 'Lunch tomorrow.', turn: { kind: 'reading' } },
    ]);
    expect(play.view()).toMatchObject({ busy: true, voice: 'transcribing' });
    play.dispatch({ error: null, kind: 'answered', turn: { kind: 'reading' } });
    expect(play.view()).toMatchObject({ busy: false, phrase: '', voice: 'idle' });
  });

  it('reads it under the phrase as read: the words heard are on show no longer', () => {
    const play = listening();
    play.dispatch(quick(play, 'Lunch tomorrow'), ...TAP, {
      heard: heardAs('Lunch tomorrow.'),
      kind: 'finished',
    });
    // A demo's next phrase comes into the field meanwhile: nothing of the person's is left to lose.
    play.dispatch({ kind: 'given', text: 'Make it two' });
    expect(play.view()).toMatchObject({ held: false, pending: 'Lunch tomorrow.' });
  });

  it('lets a phrase on its way land when nothing was said after it', () => {
    const play = sent();
    const flight = phraseIn(play);
    expect(play.dispatch(...TAP)).toEqual([{ kind: 'cancel' }]);
    expect(play.view()).toMatchObject({ busy: true, handsFree: false, voice: 'transcribing' });
    // Landed: no audio of it is left to cut, and nothing is listened for.
    expect(play.dispatch(answered(flight))).toEqual([]);
    expect(play.view()).toMatchObject({ busy: false, phrase: '', voice: 'idle' });
  });

  it('takes words said after the cap’s cut along: both are read as one', () => {
    for (const stage of ['read', 'sent'] as const) {
      const play = listening();
      play.dispatch(quick(play, 'Lunch'), { kind: 'capped' });
      const flight = phraseIn(play);
      if (stage === 'sent') {
        play.dispatch(readAs(play, 'Lunch.'));
      }
      play.dispatch(quick(play, 'Lunch with Sarah'));
      expect(play.dispatch(...TAP)).toEqual([
        ...(stage === 'sent' ? [{ kind: 'drop' }] : []),
        { kind: 'finish' },
      ]);
      expect(play.view()).toMatchObject({
        busy: false,
        pending: 'Lunch with Sarah',
        voice: 'transcribing',
      });
      // The part cut off lands nowhere by itself.
      expect(play.dispatch(answered(flight))).toEqual([]);
      const heard = heardAs('Lunch with Sarah.');
      expect(play.dispatch({ heard, kind: 'finished' })).toMatchObject([
        { kind: 'send', text: 'Lunch with Sarah.' },
      ]);
    }
  });

  it('lets a phrase the cap cut land when nothing was said after it', () => {
    const play = listening();
    play.dispatch(quick(play, 'Lunch'), { kind: 'capped' });
    expect(play.dispatch(...TAP)).toEqual([{ kind: 'cancel' }]);
    expect(play.dispatch(readAs(play, 'Lunch.'))).toMatchObject([{ kind: 'send' }]);
  });

  it('takes no late word of the accurate recogniser for words after the cap’s cut', () => {
    const play = listening();
    const accurate = (text: string): DictationEvent => ({
      kind: 'words',
      listening: listeningIn(play),
      source: 'accurate',
      text,
    });
    play.dispatch(quick(play, 'Lunch with Sarah'), accurate('Lunch'), { kind: 'capped' });
    play.dispatch(readAs(play, 'Lunch with Sarah.'), accurate('Lunch with Sarah'));
    expect(play.dispatch(...TAP)).toEqual([{ kind: 'cancel' }]);
    expect(play.view()).toMatchObject({ busy: true, voice: 'transcribing' });
  });

  it('says so when the words were not caught, and nothing when none were heard', () => {
    const spoken = listening();
    spoken.dispatch(quick(spoken, 'Lunch'), ...TAP, { heard: undefined, kind: 'finished' });
    expect(spoken.view()).toMatchObject({
      error: "Didn't catch that — try again.",
      voice: 'idle',
    });
    const silent = listening();
    silent.dispatch(...TAP, { heard: undefined, kind: 'finished' });
    expect(silent.view()).toMatchObject({ error: null, voice: 'idle' });
  });

  it('that cannot be read says so', () => {
    const play = listening();
    play.dispatch(...TAP, { kind: 'finish-failed' });
    expect(play.view()).toMatchObject({ error: 'Could not transcribe that.', voice: 'idle' });
  });

  it('again while it is read asks for nothing more', () => {
    const play = listening();
    play.dispatch(...TAP);
    later(play);
    expect(play.dispatch(...TAP)).toEqual([]);
    expect(play.view().voice).toBe('transcribing');
  });
});

describe('what ends hands-free', () => {
  it('an edit by hand, once: the phrase being said goes unheard', () => {
    const play = listening();
    play.dispatch(quick(play, 'Lunch'));
    expect(play.dispatch({ editKey: 1, kind: 'form', off: false })).toEqual([{ kind: 'cancel' }]);
    expect(play.view()).toMatchObject({ handsFree: false, pending: undefined, voice: 'idle' });
    later(play);
    play.dispatch(...TAP);
    // The same edit told again (the form is ready) is not another.
    expect(play.dispatch({ editKey: 1, kind: 'form', off: false })).toEqual([]);
    expect(play.view().handsFree).toBe(true);
  });

  it('an older step on show', () => {
    const play = listening();
    expect(play.dispatch({ editKey: undefined, kind: 'form', off: true })).toEqual([
      { kind: 'cancel' },
    ]);
  });

  it('a phrase on its way still lands, and the microphone waits for it', () => {
    const play = flying();
    const flight = phraseIn(play);
    play.dispatch({ kind: 'taken-over' });
    expect(play.view()).toMatchObject({ handsFree: false, voice: 'transcribing' });
    // Heard as it was read: the answer lands after the microphone was given up.
    expect(play.dispatch(readAs(play, 'Lunch tomorrow.'))).toMatchObject([{ kind: 'send' }]);
    play.dispatch(answered(flight, 'No time in it.'));
    expect(play.view()).toMatchObject({
      error: 'No time in it.',
      phrase: 'Lunch tomorrow.',
      voice: 'idle',
    });
  });

  it('a phrase on its way that comes to nothing ends the wait too', () => {
    for (const ended of ['noise', 'nothing', 'failed'] as const) {
      const play = flying();
      const flight = phraseIn(play);
      play.dispatch({ kind: 'taken-over' });
      play.dispatch(
        ended === 'failed'
          ? { flight, kind: 'read-failed' }
          : ended === 'noise'
            ? readAs(play, undefined)
            : { flight, kind: 'read', read: undefined },
      );
      expect(play.view()).toMatchObject({
        error: ended === 'failed' ? 'Could not transcribe that.' : null,
        voice: 'idle',
      });
    }
  });

  it('nobody speaking for a while, but not while a phrase is read or the microphone is held', () => {
    const play = listening();
    expect(play.timers()).toEqual(['nobody-spoke']);
    play.dispatch(quick(play, 'Lunch'));
    expect(play.timers()).toEqual(['capped']);
    play.dispatch(paused(play), readAs(play, 'Lunch.'));
    expect(play.timers()).toEqual([]);
    play.dispatch(answered(phraseIn(play)));
    expect(play.timers()).toEqual(['nobody-spoke']);
    play.dispatch({ kind: 'down' }, { kind: 'held' });
    expect(play.timers()).toEqual([]);

    const quiet = listening();
    expect(quiet.dispatch({ kind: 'nobody-spoke' })).toEqual([{ kind: 'cancel' }]);
    expect(quiet.view()).toMatchObject({ error: null, handsFree: false, voice: 'idle' });
  });

  it('the recognisers lost with a phrase on its way: it lands under the message, behind a new listening', () => {
    const play = sent();
    const flight = phraseIn(play);
    expect(play.dispatch({ kind: 'lost', listening: listeningIn(play) })).toEqual([
      { kind: 'cancel' },
    ]);
    expect(play.view()).toMatchObject({
      busy: true,
      error: 'Dictation stopped — try again.',
      handsFree: false,
      voice: 'idle',
    });
    play.dispatch(...TAP);
    play.dispatch(started(play));
    expect(play.dispatch(answered(flight))).toEqual([]);
    expect(play.view()).toMatchObject({ busy: false, handsFree: true, voice: 'recording' });
    expect(play.state().strays).toEqual([]);
  });

  it('a phrase said after the recognisers were lost waits for the one before, however that ends', () => {
    const ends: ReadonlyArray<(lost: ReturnType<typeof lostAndOpen>) => DictationEvent> = [
      ({ flight }) => ({ flight, kind: 'read', read: undefined }),
      ({ flight }) => ({ flight, kind: 'read-failed' }),
      ({ flight, play, read }) => {
        expect(play.dispatch(read)).toMatchObject([{ kind: 'send', text: 'Lunch.' }]);
        return answered(flight, 'No.');
      },
    ];
    for (const end of ends) {
      const lost = lostAndOpen();
      const { play } = lost;
      play.dispatch(quick(play, 'Tea'), paused(play));
      expect(play.dispatch(readAs(play, 'Tea.'))).toEqual([]);
      // An answer is on show first: the next goes with the form's word after it.
      expect(play.dispatch(end(lost), FORM)).toMatchObject([{ kind: 'send', text: 'Tea.' }]);
    }
  });

  it('a hold after the recognisers were lost is recorded, and sent once the phrase before landed', () => {
    const { flight, play, read } = lostAndOpen();
    play.dispatch({ kind: 'typed', text: 'Dentist' });
    play.dispatch({ kind: 'down' }, { kind: 'held' }, quick(play, 'Tea'));
    expect(play.dispatch({ kind: 'lifted' })).toEqual([{ kind: 'finish' }]);
    expect(play.dispatch(read)).toMatchObject([{ kind: 'send', text: 'Lunch.' }]);
    expect(play.dispatch({ heard: heardAs('Tea.'), kind: 'finished' })).toEqual([]);
    expect(play.view()).toMatchObject({ pending: 'Lunch.', voice: 'transcribing' });
    // Refused, it is named with its own words, and the next one goes.
    expect(play.dispatch(answered(flight, 'No.'))).toEqual([]);
    expect(play.dispatch(FORM)).toMatchObject([{ kind: 'send', text: 'Tea.' }]);
    expect(play.view()).toMatchObject({ error: 'No.', phrase: 'Dentist Lunch.' });
    play.dispatch(answered(phraseIn(play)));
    expect(play.view()).toMatchObject({ busy: false, phrase: 'Dentist Lunch.', voice: 'idle' });
  });

  it('words behind another phrase stay on show, and closing would lose them', () => {
    const { play } = lostAndOpen();
    // The lost one's own, still read.
    expect(play.view()).toMatchObject({ held: true });
    play.dispatch(quick(play, 'Tea'), ...TAP, { heard: heardAs('Tea.'), kind: 'finished' });
    expect(play.view()).toMatchObject({ busy: false, held: true, pending: 'Tea.', phrase: '' });
  });

  it('each answer counts, one given before a render too: what waited hears of it', () => {
    const { flight, play, read } = lostAndOpen();
    const before = play.state().answers;
    play.dispatch(read, answered(flight, 'No.'));
    expect(play.state().answers).toBe(before + 1);
  });

  it('a phrase refused with another behind it keeps its words in the field', () => {
    const { flight, play, read } = lostAndOpen();
    play.dispatch(quick(play, 'Tea'), paused(play), readAs(play, 'Tea.'), read);
    play.dispatch(answered(flight, 'No.'), FORM);
    expect(play.view()).toMatchObject({ busy: true, pending: 'Tea.', phrase: 'Lunch.' });
    play.dispatch(answered(phraseIn(play)));
    expect(play.view()).toMatchObject({ held: true, phrase: 'Lunch.' });
  });

  it('phrases that waited for the form go one at a time, the oldest first', () => {
    const { flight, play, read } = lostAndOpen();
    play.moment.hold = true;
    play.dispatch(quick(play, 'Tea'), paused(play));
    expect(play.dispatch(readAs(play, 'Tea.'), read)).toEqual([]);
    play.moment.hold = false;
    expect(play.dispatch(FORM, FORM)).toMatchObject([{ kind: 'send', text: 'Lunch.' }]);
    // The form takes that one in: the next waits for it.
    play.moment.hold = true;
    expect(play.dispatch(answered(flight))).toEqual([]);
    play.moment.hold = false;
    expect(play.dispatch(FORM)).toMatchObject([{ kind: 'send', text: 'Tea.' }]);
  });

  it('a phrase waiting for the form when the recognisers were lost is sent, its message kept', () => {
    const play = flying();
    play.moment.hold = true;
    play.dispatch(readAs(play, 'Lunch tomorrow.'));
    play.dispatch({ kind: 'lost', listening: listeningIn(play) });
    play.moment.hold = false;
    expect(play.dispatch({ editKey: undefined, kind: 'form', off: false })).toMatchObject([
      { kind: 'send', text: 'Lunch tomorrow.' },
    ]);
    expect(play.view()).toMatchObject({ busy: true, error: 'Dictation stopped — try again.' });
  });

  it('the editor gone mid-recording: the microphone closes, and nothing heard or answered matters', () => {
    const play = sent();
    const flight = phraseIn(play);
    const words = quick(play, 'Lunch tomorrow at one');
    expect(play.dispatch({ kind: 'closed' })).toEqual([{ kind: 'cancel' }]);
    expect(play.timers()).toEqual([]);
    expect(play.ear()).toBeUndefined();
    const closed = play.state();
    expect(play.dispatch(words, answered(flight))).toEqual([]);
    expect(play.state()).toBe(closed);
  });

  it('the editor gone while what was said is read: its words are not sent', () => {
    const finished: DictationEvent = { heard: heardAs('Lunch tomorrow.'), kind: 'finished' };
    const read = listening();
    expect(
      read.dispatch(quick(read, 'Lunch tomorrow'), ...TAP, { kind: 'closed' }, finished),
    ).toEqual([{ kind: 'finish' }]);

    // A phrase still on its way as the microphone closed, or was lost.
    const landing = flying();
    landing.dispatch(...TAP);
    const landed = readAs(landing, 'Lunch tomorrow.');
    expect(landing.dispatch({ kind: 'closed' }, landed)).toEqual([]);

    const stray = flying();
    const strayed = readAs(stray, 'Lunch tomorrow.');
    stray.dispatch({ kind: 'lost', listening: listeningIn(stray) });
    expect(stray.dispatch({ kind: 'closed' }, strayed)).toEqual([]);
  });

  it('the editor gone while the microphone is asked for: the start is given up', () => {
    const play = dictation();
    play.dispatch({ kind: 'down' });
    expect(play.dispatch({ kind: 'closed' })).toEqual([{ kind: 'cancel' }]);
    expect(play.timers()).toEqual([]);

    const slipped = dictation();
    slipped.dispatch({ kind: 'down' }, { kind: 'lifted' }, { kind: 'closed' });
    expect(slipped.timers()).toEqual([]);
  });
});

describe('a start that fails', () => {
  it.each([
    ['denied', 'Microphone access is off — you can still type.', true],
    ['not-prepared', "Couldn't set up dictation — try again.", true],
    ['not-started', 'Could not start recording.', true],
    ['unsupported', 'Dictation is unavailable on this device.', false],
  ] as const)('%s says why, and is offered again: %s', (why, error, voiceAvailable) => {
    const play = dictation();
    play.dispatch({ available: true, kind: 'support' }, ...TAP);
    play.dispatch({ kind: 'start-failed', listening: 1, why });
    expect(play.view()).toMatchObject({ error, handsFree: false, voice: 'idle', voiceAvailable });
  });
});

describe('a microphone that picks nothing up', () => {
  it('is said while it is open, and not of the next one', () => {
    const play = listening();
    const silent: DictationEvent = {
      kind: 'silent',
      listening: listeningIn(play),
      silent: true,
    };
    play.dispatch(silent);
    expect(play.view().noSound).toBe(true);
    play.dispatch(...TAP, { heard: undefined, kind: 'finished' });
    expect(play.view().noSound).toBe(false);
    later(play);
    play.dispatch(...TAP);
    play.dispatch(started(play), silent);
    expect(play.view().noSound).toBe(false);
  });
});

describe('the field', () => {
  it('sends what it holds, and is empty once that was taken', () => {
    const play = dictation();
    play.dispatch({ kind: 'typed', text: 'Dinner Friday' });
    expect(play.view().held).toBe(true);
    const turn = { field: true, kind: 'typed' } as const;
    expect(play.dispatch({ kind: 'submitted' })).toEqual([
      { heard: undefined, kind: 'send', text: 'Dinner Friday', turn },
    ]);
    expect(play.view()).toMatchObject({ busy: true, pending: 'Dinner Friday' });
    play.dispatch({ error: null, kind: 'answered', turn });
    expect(play.view()).toMatchObject({ busy: false, held: false, phrase: '' });
  });

  it('keeps words typed and not sent while a phrase is said, sent and taken', () => {
    const play = dictation();
    play.dispatch({ kind: 'typed', text: 'Dentist Friday' }, ...TAP);
    play.dispatch(started(play), quick(play, 'Lunch tomorrow'), paused(play));
    play.dispatch(readAs(play, 'Lunch tomorrow.'));
    expect(play.view()).toMatchObject({
      busy: true,
      pending: 'Lunch tomorrow.',
      phrase: 'Dentist Friday',
    });
    play.dispatch(answered(phraseIn(play)));
    expect(play.view()).toMatchObject({ busy: false, held: true, phrase: 'Dentist Friday' });

    // The recording read at a stop is a phrase like any other.
    play.dispatch(quick(play, 'Lunch tomorrow Dinner'), ...TAP);
    play.dispatch({ heard: heardAs('Dinner.'), kind: 'finished' });
    expect(play.view()).toMatchObject({ pending: 'Dinner.', phrase: 'Dentist Friday' });
    play.dispatch({ error: null, kind: 'answered', turn: { kind: 'reading' } });
    expect(play.view()).toMatchObject({ phrase: 'Dentist Friday', voice: 'idle' });

    // Sent themselves, they go; the next phrase has the field again.
    play.dispatch(
      { kind: 'submitted' },
      { error: null, kind: 'answered', turn: { field: true, kind: 'typed' } },
    );
    later(play);
    play.dispatch(...TAP);
    play.dispatch(started(play), quick(play, 'Tea'), paused(play), readAs(play, 'Tea.'));
    expect(play.view().phrase).toBe('Tea.');
  });

  it('keeps words typed while a phrase is still read', () => {
    const play = flying();
    const read = readAs(play, 'Lunch tomorrow.');
    play.dispatch({ kind: 'taken-over' }, { kind: 'typed', text: 'Dentist' }, read);
    expect(play.view()).toMatchObject({ busy: true, phrase: 'Dentist' });
  });

  it('puts a spoken phrase that was refused after the words typed before it', () => {
    const play = dictation();
    play.dispatch({ kind: 'typed', text: 'Dentist Friday' }, ...TAP);
    play.dispatch(started(play), quick(play, 'Lunch'), paused(play), readAs(play, 'Lunch.'));
    play.dispatch(answered(phraseIn(play), 'No.'));
    expect(play.view()).toMatchObject({ error: 'No.', phrase: 'Dentist Friday Lunch.' });
  });

  it('sends what it holds with the microphone on, which ends hands-free: no second phrase overlaps it', () => {
    const play = listening();
    play.dispatch({ kind: 'given', text: 'Call it Standup' });
    expect(play.dispatch({ kind: 'submitted' })).toMatchObject([
      { kind: 'cancel' },
      { kind: 'send', text: 'Call it Standup' },
    ]);
    expect(play.view()).toMatchObject({ busy: true, handsFree: false, voice: 'idle' });
  });

  it('sends nothing over words being said or on their way, and keeps its own', () => {
    const said = listening();
    said.dispatch(quick(said, 'Lunch'));
    const stopped = listening();
    stopped.dispatch(quick(stopped, 'Lunch'), ...TAP);
    const lost = flying();
    lost.moment.hold = true;
    lost.dispatch(readAs(lost, 'Lunch.'), { kind: 'lost', listening: listeningIn(lost) });
    for (const play of [said, stopped, lost, flying(), sent()]) {
      play.dispatch({ kind: 'typed', text: 'Dentist' });
      const before = play.state();
      expect(play.dispatch({ kind: 'submitted' })).toEqual([]);
      expect(play.state()).toBe(before);
    }
  });

  it('sends nothing when it holds nothing', () => {
    expect(dictation().dispatch({ kind: 'submitted' })).toEqual([]);
    const open = listening();
    expect(open.dispatch({ kind: 'submitted' })).toEqual([]);
    expect(open.view().handsFree).toBe(true);
    expect(dictation().dispatch({ kind: 'submitted', text: '  ' })).toEqual([]);
  });

  it('keeps a phrase the thread did not take, with why', () => {
    const play = dictation();
    play.dispatch({ kind: 'typed', text: 'Hm' }, { kind: 'submitted' });
    play.dispatch({ error: 'No.', kind: 'answered', turn: { field: true, kind: 'typed' } });
    expect(play.view()).toMatchObject({ busy: false, error: 'No.', phrase: 'Hm' });
    play.dispatch({ kind: 'error-dismissed' });
    expect(play.view().error).toBeNull();
  });

  it('holds what the editor put there as no words of the person’s', () => {
    const play = dictation(initialDictation({ initialText: 'Lunch with Sarah' }));
    expect(play.view()).toMatchObject({ held: false, phrase: 'Lunch with Sarah' });
    play.dispatch({ kind: 'typed', text: 'Lunch with Tom' });
    expect(play.view().held).toBe(true);
    play.dispatch({ kind: 'given', text: 'Make it two' });
    expect(play.view()).toMatchObject({ held: false, phrase: 'Make it two' });
  });

  it('is left as it is by words the editor offers, which end hands-free', () => {
    const play = listening();
    play.dispatch({ kind: 'typed', text: 'Draft' });
    expect(play.dispatch({ kind: 'offered', text: 'Invite Tom' })).toEqual([
      { kind: 'cancel' },
      {
        heard: undefined,
        kind: 'send',
        text: 'Invite Tom',
        turn: { field: false, kind: 'typed' },
      },
    ]);
    play.dispatch({ error: null, kind: 'answered', turn: { field: false, kind: 'typed' } });
    expect(play.view()).toMatchObject({ handsFree: false, phrase: 'Draft' });
  });

  it('takes an example picked, which ends hands-free', () => {
    const play = listening();
    expect(play.dispatch({ kind: 'picked', text: 'Lunch with Sarah' })).toEqual([
      { kind: 'cancel' },
    ]);
    expect(play.view()).toMatchObject({
      handsFree: false,
      held: false,
      phrase: 'Lunch with Sarah',
    });
  });

  it('takes neither while a phrase is on its way', () => {
    const play = sent();
    const before = play.state();
    expect(play.dispatch({ kind: 'offered', text: 'A' }, { kind: 'picked', text: 'B' })).toEqual(
      [],
    );
    expect(play.state()).toBe(before);
  });
});
