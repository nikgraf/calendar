import {
  anchorOffset,
  type EditorView,
  leftAfterTurn,
  type ViewSwitch,
  viewShown,
  viewSwitchAfter,
} from '@calendar/app-state';
import { useEffectEvent, useLayoutEffect, useReducer, useRef } from 'react';

/** How long a switch takes, and under Reduce Motion (a crossfade only). */
const SWITCH_MS = 280;
const FADE_MS = 150;
/** On-screen movement: in and out, strongly (the shared curve for moving UI). */
const MOVE = 'cubic-bezier(0.77, 0, 0.175, 1)';
/** How long past its length a switch may run before it is ended anyway (a window drawing no frames). */
const GRACE_MS = 120;

/** A switch under way: both panes are shown, the one leaving under the other, out of reach. */
export type Flight = Extract<ViewSwitch, { readonly kind: 'flight' }>;

/** The title inside a pane the form rises between (`data-switch-anchor`): its top in the window. */
const topOf = (pane: HTMLElement | null): number | undefined => {
  const rect = pane?.querySelector<HTMLElement>('[data-switch-anchor]')?.getBoundingClientRect();
  return rect === undefined || rect.height === 0 ? undefined : rect.top;
};

/**
 * The switch between the Assistant and the Form in the editor's panel,
 * the iPhone's in Web Animations: the form rises out of the newest card —
 * its title starts on the card's and rides up to its place while the form
 * fades in and the conversation fades out — and folds back into it on the
 * way back. A click on the other tab mid-way turns it round from where it
 * is. Under Reduce Motion it is a short crossfade.
 *
 * Both panes stay mounted, as before; a flight (`viewSwitch.ts`, the
 * iPhone's state too) keeps the one leaving shown (absolute, inert) until
 * the motion ends. The end comes from the animations or, should the
 * window draw no frames (a window at the back), from a timer just past
 * their length. `data-view` changes at the click; `flight` says the
 * motion is still under way (`data-switching`).
 */
export const useViewSwitch = (initial: EditorView) => {
  const [state, dispatch] = useReducer(viewSwitchAfter, { kind: 'rest', view: initial });
  const view = viewShown(state);
  const flight: Flight | null = state.kind === 'flight' ? state : null;
  const assistantPane = useRef<HTMLDivElement>(null);
  const formPane = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  // Measured at the click, while the pane leaving is still laid out.
  const leavingTop = useRef<number | undefined>(undefined);
  const running = useRef<{
    readonly animations: ReadonlyArray<Animation>;
    /** Turned round an odd number of times: running back to where it started. */
    backwards: boolean;
    timer: ReturnType<typeof setTimeout>;
    /** Where it is headed now: where its end settles. */
    to: EditorView;
  } | null>(null);
  // The animations of a switch that ended, let go of once the pane that
  // left is hidden (`fill: 'both'` holds it at its end until then).
  const ended = useRef<ReadonlyArray<Animation>>([]);

  const settle = () => {
    const run = running.current;
    if (run === null) {
      return;
    }
    clearTimeout(run.timer);
    running.current = null;
    ended.current = run.animations;
    dispatch({ type: 'settled', view: run.to });
  };

  const flip = (to: EditorView) => {
    if (to === view) {
      return;
    }
    const run = running.current;
    if (flight !== null && run !== null) {
      // Mid-way: back from where it is, as long as it took to get there
      // (or, turned round twice, on for what it had left). The direction
      // is kept here: `playbackRate` reads the old one until the next frame.
      const first = run.animations[0];
      const current = Number(first?.currentTime ?? 0);
      const duration = Number(first?.effect?.getTiming().duration ?? SWITCH_MS);
      // Not `reverse()`: before the first frame that jumps to the far end.
      run.backwards = !run.backwards;
      for (const animation of run.animations) {
        animation.updatePlaybackRate(run.backwards ? -1 : 1);
      }
      run.to = to;
      const left = leftAfterTurn(current, run.backwards, duration);
      clearTimeout(run.timer);
      run.timer = setTimeout(settle, left + GRACE_MS);
      dispatch({ to, type: 'flip' });
      return;
    }
    leavingTop.current = topOf(view === 'assistant' ? assistantPane.current : formPane.current);
    dispatch({ to, type: 'flip' });
  };

  /** Straight to a view, no motion. */
  const snap = (to: EditorView) => {
    for (const animation of running.current?.animations ?? []) {
      animation.cancel();
    }
    if (running.current) {
      clearTimeout(running.current.timer);
    }
    running.current = null;
    dispatch({ to, type: 'snap' });
  };

  const start = useEffectEvent((started: Flight) => {
    if (running.current !== null) {
      return;
    }
    const form = formPane.current;
    const assistant = assistantPane.current;
    if (form === null || assistant === null) {
      dispatch({ type: 'settled', view: started.to });
      return;
    }
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const toForm = started.to === 'form';
    const arriving = topOf(toForm ? form : assistant);
    const [card, title] = toForm ? [leavingTop.current, arriving] : [arriving, leavingTop.current];
    const rect = frame.current?.getBoundingClientRect();
    const offset = reduced
      ? 0
      : anchorOffset(card, title, rect && { bottom: rect.bottom, top: rect.top });
    const options: KeyframeAnimationOptions = {
      duration: reduced ? FADE_MS : SWITCH_MS,
      easing: reduced ? 'ease-out' : MOVE,
      // Both ends are held: a run turned round ends at its start.
      fill: 'both',
    };
    const formFrames = [
      { opacity: 0, transform: `translateY(${String(offset)}px)` },
      { opacity: 1, transform: 'translateY(0)' },
    ];
    const assistantFrames = [{ opacity: 1 }, { opacity: 0 }];
    const animations = [
      form.animate(toForm ? formFrames : formFrames.toReversed(), options),
      assistant.animate(toForm ? assistantFrames : assistantFrames.toReversed(), options),
    ];
    running.current = {
      animations,
      backwards: false,
      timer: setTimeout(settle, Number(options.duration) + GRACE_MS),
      to: started.to,
    };
    // A reversed run finishes too, back at its start: either end settles.
    void Promise.all(animations.map((animation) => animation.finished)).then(settle, () => {});
  });
  // A flight is handled once, when it starts.
  useLayoutEffect(() => {
    if (flight === null) {
      // The pane that left is hidden now: its held end can go.
      for (const animation of ended.current) {
        animation.cancel();
      }
      ended.current = [];
      return;
    }
    start(flight);
  }, [flight]);

  return { assistantPane, flight, flip, formPane, frame, snap, view };
};
