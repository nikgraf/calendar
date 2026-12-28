import { existsSync, rmSync } from 'node:fs';
import { Duration, Effect, Semaphore } from 'effect';

/**
 * CALENDAR_EVENTKIT_HOLD (the e2e harness's marker file): while it exists,
 * a write of the Reminders or Apple Calendar fixture waits, as on a slow
 * EventKit, so a spec can act while a save or delete is under way. Only
 * the fixture clients read it.
 */
const holdPath = process.env['CALENDAR_EVENTKIT_HOLD'];
/** How often a held write checks the marker file. */
const HOLD_POLL = Duration.millis(50);

const whileHeld = (path: string): Effect.Effect<void> =>
  Effect.suspend(() => {
    if (!existsSync(path)) {
      return Effect.void;
    }
    // `<marker>-one` lets one write through, and is used up by it.
    const one = `${path}-one`;
    if (existsSync(one)) {
      rmSync(one);
      return Effect.void;
    }
    return Effect.sleep(HOLD_POLL).pipe(Effect.andThen(whileHeld(path)));
  });

/** One write at a time: those held go in the order they came, not by whose check is due first. */
const turn = Semaphore.makeUnsafe(1);

/** A fixture write, run once a spec lets go of the hold (at once when none is set). */
export const afterHold = <A, E>(write: Effect.Effect<A, E>): Effect.Effect<A, E> =>
  holdPath ? turn.withPermit(whileHeld(holdPath).pipe(Effect.andThen(write))) : write;
