import { describe, expect, it } from 'vite-plus/test';
import {
  levelOf,
  levelsOf,
  meterOf,
  noSoundArrives,
  type SoundWatch,
  soundArrives,
  watchSound,
} from './level.ts';

describe('levelOf', () => {
  it('reads a full-scale square wave as 0 dBFS', () => {
    expect(levelOf([1, -1, 1, -1])).toBeCloseTo(0);
  });

  it('reads a tenth of full scale as -20 dBFS', () => {
    expect(levelOf(new Float32Array(160).fill(0.1))).toBeCloseTo(-20, 3);
  });

  it('reads digital silence and an empty block as -Infinity', () => {
    expect(levelOf(new Float32Array(128))).toBe(Number.NEGATIVE_INFINITY);
    expect(levelOf([])).toBe(Number.NEGATIVE_INFINITY);
  });
});

describe('levelsOf', () => {
  it('answers one level per `size` samples, over all the blocks that made them up', () => {
    const levels: Array<number> = [];
    const hear = levelsOf(512, (db) => levels.push(db));
    // A worklet's blocks: three of silence, then one at a tenth of full scale.
    for (let block = 0; block < 3; block += 1) {
      hear(new Float32Array(128));
    }
    expect(levels).toEqual([]);
    hear(new Float32Array(128).fill(0.1));
    // A quarter of the samples at -20 dBFS: 6 dB less over the four blocks.
    expect(levels).toHaveLength(1);
    expect(levels[0]).toBeCloseTo(-26.02, 1);
  });

  it('starts over after each level', () => {
    const levels: Array<number> = [];
    const hear = levelsOf(128, (db) => levels.push(db));
    hear(new Float32Array(128).fill(0.1));
    hear(new Float32Array(128));
    expect(levels[0]).toBeCloseTo(-20, 3);
    expect(levels[1]).toBe(Number.NEGATIVE_INFINITY);
  });
});

describe('meterOf', () => {
  it('rests for a quiet room, digital silence and no number at all', () => {
    expect(meterOf(-60)).toBe(0);
    expect(meterOf(-55)).toBe(0);
    expect(meterOf(Number.NEGATIVE_INFINITY)).toBe(0);
    expect(meterOf(Number.NaN)).toBe(0);
  });

  it('is full for a loud voice and anything above', () => {
    expect(meterOf(-15)).toBe(1);
    expect(meterOf(0)).toBe(1);
  });

  it('moves in even steps of loudness between', () => {
    expect(meterOf(-35)).toBeCloseTo(0.5);
    expect(meterOf(-45)).toBeCloseTo(0.25);
  });
});

/** Levels every 100 ms from `from`, each `db`, for `ms`. */
const hear = (watch: SoundWatch | undefined, db: number, from: number, ms: number) => {
  let next = watch;
  for (let at = from; at <= from + ms; at += 100) {
    next = watchSound(next, db, at);
  }
  return next;
};

describe('the watch for a microphone that picks nothing up', () => {
  it('counts a quiet room as sound, and digital silence as none', () => {
    expect(soundArrives(-60)).toBe(true);
    expect(soundArrives(-75)).toBe(true);
    // A quiet room after noise suppression: still a microphone that works.
    expect(soundArrives(-105)).toBe(true);
    expect(soundArrives(-120)).toBe(false);
    expect(soundArrives(-160)).toBe(false);
    expect(soundArrives(Number.NEGATIVE_INFINITY)).toBe(false);
  });

  it('says nothing before a level arrived', () => {
    expect(noSoundArrives(undefined)).toBe(false);
  });

  it('says so once three seconds of levels were all silence', () => {
    expect(noSoundArrives(hear(undefined, -160, 0, 2900))).toBe(false);
    expect(noSoundArrives(hear(undefined, -160, 0, 3000))).toBe(true);
  });

  it('never says so in a quiet room', () => {
    expect(noSoundArrives(hear(undefined, -62, 0, 30_000))).toBe(false);
  });

  it('takes it back with the first sound', () => {
    const silent = hear(undefined, Number.NEGATIVE_INFINITY, 0, 5000);
    expect(noSoundArrives(silent)).toBe(true);
    expect(noSoundArrives(watchSound(silent, -40, 5100))).toBe(false);
  });

  it('counts silence from the last sound, not from the start', () => {
    const spoke = hear(undefined, -30, 0, 10_000);
    expect(noSoundArrives(hear(spoke, -160, 10_100, 2000))).toBe(false);
    expect(noSoundArrives(hear(spoke, -160, 10_100, 3000))).toBe(true);
  });

  it('does not take a gap without levels for silence', () => {
    // A second of silence, then the microphone closed for five while a phrase was read.
    const before = hear(undefined, -160, 0, 1000);
    const after = watchSound(before, -160, 6000);
    expect(noSoundArrives(after)).toBe(false);
    // Silence on from there is counted on top of what came before the gap.
    expect(noSoundArrives(hear(after, -160, 6100, 1300))).toBe(false);
    expect(noSoundArrives(hear(after, -160, 6100, 1400))).toBe(true);
  });
});
