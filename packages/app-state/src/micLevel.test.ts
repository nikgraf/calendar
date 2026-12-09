import { describe, expect, it } from 'vite-plus/test';
import { createMicLevel } from './micLevel.ts';

describe('createMicLevel', () => {
  it('tells everyone listening, and no one who stopped', () => {
    const level = createMicLevel();
    const halo: Array<number> = [];
    const other: Array<number> = [];
    const stop = level.subscribe((meter) => halo.push(meter));
    level.subscribe((meter) => other.push(meter));
    level.emit(0.4);
    stop();
    level.emit(0.9);
    expect(halo).toEqual([0.4]);
    expect(other).toEqual([0.4, 0.9]);
  });

  it('stops one listener without the other going with it', () => {
    const level = createMicLevel();
    const heard: Array<number> = [];
    const listener = (meter: number) => heard.push(meter);
    const first = level.subscribe(listener);
    first();
    // Stopping twice, as an effect torn down again does, takes nothing else away.
    first();
    level.subscribe(listener);
    level.emit(1);
    expect(heard).toEqual([1]);
  });
});
