/**
 * The microphone's halo: two rings behind the disc that swell with what
 * the microphone picks up, so that speaking shows it is heard. They move
 * only with sound, never by themselves; in a quiet room they are a thin
 * still rim. The near ring follows the level as a meter's needle does,
 * up at once and down slower; the far one follows the near one a moment
 * later, which reads as the sound leaving the disc.
 *
 * Worklets: the iPhone runs them on the UI thread, a frame at a time; the
 * Mac calls them from its own frames. Inert as worklets everywhere else.
 */

/** Where the two rings stand: 0 at rest, 1 for a loud voice. */
export interface HaloState {
  readonly far: number;
  readonly near: number;
}

export const HALO_REST: HaloState = { far: 0, near: 0 };

/** Up at once: a syllable's start shows as it is said. */
const ATTACK_MS = 45;
/** Down slower: the rings do not flicker between syllables. */
const RELEASE_MS = 135;
/** How far the far ring trails the near one. */
const FAR_LAG_MS = 70;

/**
 * The rings `dtMs` later, the meter at `level` (`meterOf`). Each closes
 * the same share of what is left per unit of time, so a late frame lands
 * where on-time ones would have.
 */
export const haloStep = (state: HaloState, level: number, dtMs: number): HaloState => {
  'worklet';
  const dt = Math.max(0, dtMs);
  const pull = level > state.near ? ATTACK_MS : RELEASE_MS;
  const near = level + (state.near - level) * Math.exp(-dt / pull);
  const far = near + (state.far - near) * Math.exp(-dt / FAR_LAG_MS);
  return { far, near };
};

/** Which disc the halo is behind: the iPhone's thumb-sized one, or the Mac's small button. */
export type HaloDisc = 'button' | 'thumb';

/** A ring as drawn: how much larger than the disc, and how strong. */
export interface HaloLook {
  readonly opacity: number;
  readonly scale: number;
}

/**
 * How a ring is drawn at `level` (its own, from `haloStep`). The small
 * button's rings reach further for their size: a few points of swell on
 * 40 would not be seen. Not past 1.66 of it, though: the Ask panel's
 * 36 px button sits 12 px from the window's edge, which would cut a
 * wider ring. `still`: Reduce Motion, where a ring keeps one size and
 * grows stronger instead.
 */
export const haloLook = (
  ring: keyof HaloState,
  disc: HaloDisc,
  level: number,
  still: boolean,
): HaloLook => {
  'worklet';
  const near = ring === 'near';
  const rest = disc === 'thumb' ? (near ? 1.1 : 1.12) : near ? 1.14 : 1.16;
  const reach = disc === 'thumb' ? (near ? 0.32 : 0.5) : near ? 0.36 : 0.5;
  if (still) {
    return {
      opacity: near ? 0.1 + level * 0.3 : 0.04 + level * 0.16,
      scale: rest + reach / 2,
    };
  }
  return { opacity: near ? 0.22 : 0.1, scale: rest + level * reach };
};

/**
 * No sound arrives though the microphone is open: the near ring, alone,
 * dashed and still. A ring that will not move says the meter has nothing
 * to show.
 */
export const HALO_NO_SOUND: HaloLook = { opacity: 0.55, scale: 1.24 };
