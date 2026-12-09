/**
 * The microphone's meter, outside React: a level moves it many times a
 * second, and only what draws it listens (the halo, a frame at a time).
 */
export interface MicLevel {
  /**
   * Hears the meter whenever it moves: 0 at rest (a quiet room, or not
   * listening), 1 for a loud voice. Answers how to stop hearing it.
   */
  readonly subscribe: (listener: (meter: number) => void) => () => void;
}

/** A meter and the way to move it (`useQuickAddModel` does, from the listening's levels). */
export const createMicLevel = (): MicLevel & { readonly emit: (meter: number) => void } => {
  const listeners = new Set<(meter: number) => void>();
  return {
    emit: (meter) => {
      for (const listener of listeners) {
        listener(meter);
      }
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
};

/** Said while the microphone is open and picks nothing up (`useQuickAddModel`'s `noSound`). */
export const NO_SOUND_LINE = 'No sound is arriving. Check the microphone.';
