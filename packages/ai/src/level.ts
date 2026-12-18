const sumOfSquares = (samples: ArrayLike<number>): number => {
  let sum = 0;
  for (let index = 0; index < samples.length; index += 1) {
    const sample = samples[index] ?? 0;
    sum += sample * sample;
  }
  return sum;
};

const decibels = (sum: number, count: number): number =>
  count === 0 ? Number.NEGATIVE_INFINITY : 10 * Math.log10(sum / count);

/** A block of samples' level in dBFS (RMS); -Infinity for digital silence. */
export const levelOf = (samples: ArrayLike<number>): number =>
  decibels(sumOfSquares(samples), samples.length);

/**
 * The levels of a stream that arrives in small blocks (an audio worklet's
 * 128 samples): one level per `size` samples or more, so a meter hears of
 * it some thirty times a second, not with every block.
 */
export const levelsOf = (
  size: number,
  onLevel: (db: number) => void,
): ((samples: ArrayLike<number>) => void) => {
  let sum = 0;
  let count = 0;
  return (samples) => {
    sum += sumOfSquares(samples);
    count += samples.length;
    if (count >= size) {
      onLevel(decibels(sum, count));
      sum = 0;
      count = 0;
    }
  };
};

/**
 * At this level and below a block holds no sound at all: digital silence,
 * which is what a muted or dead input gives. Under any converter's own
 * noise, so a working microphone never reads this low by itself; set
 * this far down because noise suppression takes a quiet room (about
 * -60 dBFS) tens of decibels lower, and that must not read as a dead
 * microphone.
 */
const NO_SOUND_DB = -120;

/** Whether a block's level is a microphone picking something up, however quiet. */
export const soundArrives = (db: number): boolean => db > NO_SOUND_DB;

/** A quiet room: the meter rests here and below. */
const METER_REST_DB = -55;
/** A voice close to the microphone: the meter is full here and above. */
const METER_FULL_DB = -15;

/**
 * A level as the microphone's meter shows it: 0 for a quiet room and
 * anything below, 1 for a loud voice, even steps of loudness between.
 */
export const meterOf = (db: number): number =>
  db > METER_REST_DB ? Math.min(1, (db - METER_REST_DB) / (METER_FULL_DB - METER_REST_DB)) : 0;

/** A microphone open with no sound in it for this long is not picking anything up. */
const NO_SOUND_MS = 3000;
/**
 * Levels arrive ten times a second or more. A longer wait between two is
 * the microphone closed for a moment (a phrase read the long way on the
 * iPhone), not silence: it counts as this much of it at most.
 */
const LEVEL_GAP_MS = 500;

/**
 * What a listening's levels said of its microphone so far: when the last
 * one arrived, and for how long they have all been silence.
 */
export interface SoundWatch {
  readonly levelAt: number;
  readonly silentMs: number;
}

/** The watch after a level that arrived at `now` (`watch` undefined: the listening's first). */
export const watchSound = (watch: SoundWatch | undefined, db: number, now: number): SoundWatch => ({
  levelAt: now,
  silentMs:
    watch === undefined || soundArrives(db)
      ? 0
      : watch.silentMs + Math.min(Math.max(0, now - watch.levelAt), LEVEL_GAP_MS),
});

/**
 * Whether the microphone is open and nothing arrives: every level for
 * `NO_SOUND_MS` was silence. Never said without levels: a listening that
 * reports none (a binary built before the module measured it) is not known
 * to be silent.
 */
export const noSoundArrives = (watch: SoundWatch | undefined): boolean =>
  watch !== undefined && watch.silentMs >= NO_SOUND_MS;
