export const easeOutCubic = (t: number): number => 1 - (1 - t) ** 3;

/**
 * How far an animation started at `startedAt` is, 0 to 1. An animation
 * frame's timestamp is the frame's start, which can come before a
 * `performance.now()` taken in it: held at 0, or an ease-out would first
 * move the wrong way.
 */
export const settleProgress = (nowMs: number, startedAt: number, durationMs: number): number =>
  Math.min(Math.max((nowMs - startedAt) / durationMs, 0), 1);
