import { micGlyph, type useQuickAddModel } from '@calendar/app-state';
import { HALO_NO_SOUND, HALO_REST, haloLook, haloStep, type HaloState } from '@calendar/core';
import { type RefObject, useLayoutEffect, useRef, useState } from 'react';
import { MicIcon } from '../../ui/icons.tsx';

type Quick = ReturnType<typeof useQuickAddModel>;

/** The button beside the Assistant's field (40 px), or Ask's smaller one (36 px). */
const SIZES = {
  field: { button: 'size-10', icon: 18, stop: 'size-[13px] rounded-[3.5px]' },
  panel: { button: 'size-9', icon: 16, stop: 'size-3 rounded-[3px]' },
} as const;

/**
 * The halo's two rings, drawn a frame at a time from the microphone's
 * meter: no React render per level. Their motion and looks are core's
 * (`haloStep`, `haloLook`); with no sound arriving the near ring stands
 * still, dashed (`HALO_NO_SOUND`).
 */
const useHalo = ({
  far,
  level,
  near,
  noSound,
  on,
}: {
  readonly far: RefObject<HTMLSpanElement | null>;
  readonly level: Quick['level'];
  readonly near: RefObject<HTMLSpanElement | null>;
  readonly noSound: boolean;
  readonly on: boolean;
}) => {
  useLayoutEffect(() => {
    if (!on) {
      return undefined;
    }
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const draw = (rings: HaloState) => {
      for (const [ring, node] of [
        ['near', near.current],
        ['far', far.current],
      ] as const) {
        if (node) {
          const look =
            noSound && ring === 'near'
              ? HALO_NO_SOUND
              : haloLook(ring, 'button', rings[ring], reduced.matches);
          node.style.opacity = look.opacity.toFixed(3);
          node.style.transform = `scale(${look.scale.toFixed(3)})`;
        }
      }
    };
    let rings = HALO_REST;
    draw(rings);
    if (noSound) {
      return undefined;
    }
    let meter = 0;
    const unsubscribe = level.subscribe((value) => {
      meter = value;
    });
    let last: number | undefined;
    let frame = requestAnimationFrame(function tick(now) {
      rings = haloStep(rings, meter, last === undefined ? 0 : now - last);
      last = now;
      draw(rings);
      frame = requestAnimationFrame(tick);
    });
    return () => {
      unsubscribe();
      cancelAnimationFrame(frame);
    };
  }, [far, level, near, noSound, on]);
};

/**
 * The microphone: a click listens, each pause sends what was said and it
 * listens on, until it is clicked again; held, it talks until let go of
 * (`useQuickAddModel`). Listening, it is the one red control: a stop
 * square where the microphone was, since a click now stops, and a halo
 * behind it that swells with what the microphone picks up — speaking
 * shows it is heard, and a halo that stays a thin rim says nothing
 * arrives. Held, it keeps its microphone: letting go sends.
 */
export function MicButton({
  disabled,
  quick,
  size,
  testId,
}: {
  /**
   * Off while it is not listening; also, whatever is said here, while its
   * last recording is read. On, it always answers: to stop.
   */
  readonly disabled: boolean;
  readonly quick: Pick<
    Quick,
    | 'handsFree'
    | 'heard'
    | 'holding'
    | 'level'
    | 'micDown'
    | 'micUp'
    | 'noSound'
    | 'toggleVoice'
    | 'voice'
  >;
  readonly size: keyof typeof SIZES;
  readonly testId: string;
}) {
  const { handsFree, heard, holding, level, micDown, micUp, noSound, toggleVoice, voice } = quick;
  const on = handsFree || holding;
  const near = useRef<HTMLSpanElement>(null);
  const far = useRef<HTMLSpanElement>(null);
  useHalo({ far, level, near, noSound, on });
  // The press under way opened the microphone (`micGlyph`).
  const [opening, setOpening] = useState(false);
  const lift = () => {
    setOpening(false);
    micUp();
  };
  const { button, icon, stop } = SIZES[size];
  return (
    <span className="relative inline-flex shrink-0">
      {on ? (
        <>
          {noSound ? null : <span aria-hidden className="mic-halo" ref={far} />}
          <span
            aria-hidden
            className="mic-halo"
            data-sound={noSound ? 'none' : undefined}
            data-testid={`${testId}-halo`}
            ref={near}
          />
        </>
      ) : null}
      <button
        aria-label={handsFree ? 'Stop dictating' : 'Dictate'}
        aria-pressed={handsFree}
        className={`relative inline-flex ${button} items-center justify-center rounded-full transition duration-150 disabled:cursor-default disabled:opacity-40 ${
          on ? 'bg-danger text-on-danger' : 'bg-primary text-on-primary hover:bg-primary-hover'
        } ${holding ? 'scale-[0.96]' : ''}`}
        data-holding={holding ? 'true' : undefined}
        data-listening={voice === 'recording' ? (heard ? 'speech' : 'quiet') : undefined}
        data-testid={testId}
        // A hold begun while the last recording is read would look like listening and hear nothing.
        disabled={!handsFree && (disabled || voice === 'transcribing')}
        // A click is a press (the keyboard's too); held, it talks until let go of.
        onClick={toggleVoice}
        onPointerCancel={lift}
        onPointerDown={(pointer) => {
          // A disabled button still hears the pointer go down.
          if (pointer.button !== 0 || pointer.currentTarget.disabled) {
            return;
          }
          // Let go of anywhere, the button hears it.
          pointer.currentTarget.setPointerCapture(pointer.pointerId);
          setOpening(!handsFree);
          micDown();
        }}
        onPointerUp={lift}
        title={handsFree ? 'Stop dictating — hold to talk' : 'Dictate — hold to talk'}
        type="button"
      >
        {micGlyph({ handsFree, holding, opening }) === 'stop' ? (
          // A click now stops: the square says so.
          <span className={`${stop} bg-current`} data-testid={`${testId}-stop`} />
        ) : (
          <MicIcon size={icon} />
        )}
      </button>
    </span>
  );
}
