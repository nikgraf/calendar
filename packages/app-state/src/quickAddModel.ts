import type { Heard, SpeechToText } from '@calendar/ai';
import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { dictationView, initialDictation } from './dictation.ts';
import { createDictation } from './dictationRunner.ts';

export interface QuickAddModelOptions {
  /**
   * The dictated phrase the thread is reading was let go of (words said
   * before it landed joined it, and the grown phrase is read instead): the
   * thread drops its answer.
   */
  readonly dropPhrase?: (() => void) | undefined;
  /**
   * Moves whenever the form is edited by hand: hands-free dictation ends
   * there, since the user has taken over.
   */
  readonly editKey?: number | undefined;
  /** The form is still taking the last phrase in: hands-free waits before listening again. */
  readonly hold?: boolean | undefined;
  /** What the field holds on open (the Create lesson's phrase); empty otherwise. */
  readonly initialText?: string | undefined;
  /**
   * There is nothing to say a phrase to (the editor shows an older step):
   * hands-free dictation ends as this turns true — a microphone must not
   * stay open behind a control that is off.
   */
  readonly off?: boolean | undefined;
  /**
   * The editor's thread reads the words as a first phrase or a change
   * (`useDraftThread`). Resolves an error message, or nothing when the
   * phrase was taken; the field is cleared then, but for words typed
   * and not sent when a spoken one was. `heard`: the dictated
   * phrase as the recogniser read it, its other readings with it; none
   * for words typed.
   */
  readonly onPhrase: (text: string, heard?: Heard) => Promise<string | undefined>;
  /** The app's one adapter: the same for as long as the field is there. */
  readonly speech: SpeechToText;
}

/**
 * The editors' quick-add field on both platforms: phrase, submit (to the
 * thread) and dictation (find a time is the event form's own tool,
 * `useFindTimeModel`). Dictation is hands-free: one press of the
 * microphone opens it, the words stopping sends what was said as a phrase
 * (`listenForPhrase`), and the microphone stays open — words said before
 * that phrase landed join it, words after it are the next phrase — until
 * the microphone is pressed, the form or the field is edited by hand, or
 * nobody speaks for a while. Held down, the microphone listens through
 * any pause until it is let go of (see `voiceLoop.ts` for the press).
 *
 * What happens next is `dictationReducer`'s to say and `createDictation`'s
 * to do; this ties the two to React. Its effects only tell them what they
 * cannot hear themselves: what the form says, and that the field went.
 * Platform-specific model *availability* (status checks, retry
 * affordances) stays in the components.
 */
export const useQuickAddModel = ({
  dropPhrase,
  editKey,
  hold = false,
  initialText,
  off = false,
  onPhrase,
  speech,
}: QuickAddModelOptions) => {
  const [state, setState] = useState(() => initialDictation({ editKey, initialText }));
  const [dictation] = useState(() =>
    createDictation({
      editor: { dropPhrase, hold, onPhrase },
      initial: state,
      onChange: setState,
      speech,
    }),
  );
  const { dispatch, level } = dictation;
  const answered = state.sending === null;

  useLayoutEffect(() => {
    dictation.follow({ dropPhrase, hold, onPhrase });
  });

  useEffect(() => {
    let cancelled = false;
    void speech.isSupported().then((available) => {
      if (!cancelled) {
        void dispatch({ available, kind: 'support' });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [dispatch, speech]);

  // The form was edited by hand, has taken the last phrase in (`hold`), or
  // has nothing to say a phrase to; or the thread has answered. Not in a
  // layout effect: what waited for either is sent from here, and the
  // thread it goes to is this commit's only once the parents' layout
  // effects have run.
  useEffect(() => {
    void dispatch({ editKey, kind: 'form', off });
  }, [answered, dispatch, editKey, hold, off]);

  useEffect(
    () => () => {
      void dispatch({ kind: 'closed' });
    },
    [dispatch],
  );

  return {
    ...dictationView(state),
    /** The field took the error in (focused or typed into): it shows the words again. */
    dismissError: () => void dispatch({ kind: 'error-dismissed' }),
    /** Hands-free ends (a key typed into the field: the user took over). */
    endVoice: () => void dispatch({ kind: 'taken-over' }),
    /**
     * The editor puts words in the field itself (a demo's phrase): they are
     * not the person's. Stable: the demo puts its next phrase in from an
     * effect keyed on it.
     */
    give: useCallback((text: string) => void dispatch({ kind: 'given', text }), [dispatch]),
    /** The microphone's meter while it is open, for what draws it (`MicLevel`). */
    level,
    /** The microphone pressed down, and let go of: a hold talks until let go, a tap is `toggleVoice`. */
    micDown: () => void dispatch({ kind: 'down' }),
    micUp: () => void dispatch({ kind: 'lifted' }),
    /**
     * Words the person picked (an example the Assistant offers): into the
     * field as given words, so closing does not ask for them. Hands-free
     * and a failed phrase's line end. Not while `canSay` is false: a
     * recording still read would put its own words over them.
     */
    pick: (text: string) => void dispatch({ kind: 'picked', text }),
    /**
     * Words the editor offers to say (another reading of dictated words),
     * sent as typed words are: they show as the phrase on its way, and
     * hands-free ends. The field keeps what it holds. Not while `canSay`
     * is false.
     */
    say: (text: string) => void dispatch({ kind: 'offered', text }),
    setPhrase: (text: string) => void dispatch({ kind: 'typed', text }),
    /**
     * Reads the words (the field's, unless given) and hands them on; ends
     * once they were answered. Hands-free ends. Not while `canSay` is
     * false: the field keeps its words to send after.
     */
    submit: (text?: string) => dispatch({ kind: 'submitted', text }),
    /** The microphone's click: a tap of it, or a press from the keyboard or VoiceOver. */
    toggleVoice: () => void dispatch({ kind: 'clicked' }),
  };
};
