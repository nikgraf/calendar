import { describe, expect, it } from 'vite-plus/test';
import { HALO_REST, haloLook, haloStep, type HaloState } from './micHalo.ts';

/** The rings after `ms` of 60 Hz frames at one level. */
const after = (state: HaloState, level: number, ms: number): HaloState => {
  let next = state;
  for (let at = 0; at < ms; at += 1000 / 60) {
    next = haloStep(next, level, 1000 / 60);
  }
  return next;
};

describe('haloStep', () => {
  it('stays at rest while nothing is heard', () => {
    expect(after(HALO_REST, 0, 2000)).toEqual(HALO_REST);
  });

  it('rises with a voice within a tenth of a second, the far ring behind the near one', () => {
    const rings = after(HALO_REST, 1, 100);
    expect(rings.near).toBeGreaterThan(0.85);
    expect(rings.far).toBeGreaterThan(0.3);
    expect(rings.far).toBeLessThan(rings.near);
  });

  it('falls slower than it rose', () => {
    const up = after(HALO_REST, 1, 100).near;
    const down = after({ far: 1, near: 1 }, 0, 100).near;
    expect(1 - down).toBeLessThan(up);
    expect(down).toBeGreaterThan(0.4);
  });

  it('settles on the level it is given', () => {
    const rings = after(HALO_REST, 0.6, 2000);
    expect(rings.near).toBeCloseTo(0.6, 3);
    expect(rings.far).toBeCloseTo(0.6, 3);
  });

  it('lands in the same place whether the frames came on time or late', () => {
    const onTime = after(HALO_REST, 1, 200).near;
    const late = haloStep(haloStep(HALO_REST, 1, 150), 1, 50).near;
    expect(late).toBeCloseTo(onTime, 1);
  });

  it('holds still for a frame that took no time, or went backwards', () => {
    const rings = { far: 0.2, near: 0.5 };
    expect(haloStep(rings, 1, 0)).toEqual(rings);
    expect(haloStep(rings, 1, -16)).toEqual(rings);
  });
});

describe('haloLook', () => {
  it('draws a thin rim at rest and swells with the level', () => {
    expect(haloLook('near', 'thumb', 0, false)).toEqual({ opacity: 0.22, scale: 1.1 });
    expect(haloLook('near', 'thumb', 1, false).scale).toBeCloseTo(1.42);
    expect(haloLook('far', 'thumb', 1, false).scale).toBeCloseTo(1.62);
  });

  it('keeps the far ring outside the near one at every level', () => {
    for (const disc of ['button', 'thumb'] as const) {
      for (const level of [0, 0.25, 0.5, 1]) {
        expect(haloLook('far', disc, level, false).scale).toBeGreaterThan(
          haloLook('near', disc, level, false).scale,
        );
      }
    }
  });

  it('reaches further around the small button', () => {
    expect(haloLook('far', 'button', 1, false).scale).toBeGreaterThan(
      haloLook('far', 'thumb', 1, false).scale,
    );
  });

  it('stays inside the room the Ask panel leaves around its button', () => {
    // A 36 px button 12 px from the window's edge: a ring may be 60 px across.
    expect(haloLook('far', 'button', 1, false).scale).toBeLessThanOrEqual(60 / 36);
  });

  it('keeps one size under Reduce Motion and grows stronger instead', () => {
    const quiet = haloLook('near', 'thumb', 0, true);
    const loud = haloLook('near', 'thumb', 1, true);
    expect(loud.scale).toBe(quiet.scale);
    expect(loud.opacity).toBeGreaterThan(quiet.opacity);
  });
});
