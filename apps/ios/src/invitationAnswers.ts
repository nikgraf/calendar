import { readInvitationAnswer } from '@calendar/sync';
import { loadInvitationAnswersModule } from '../modules/solunivo-invitation-answers/index.ts';
import { runInvitationAnswers } from './backend.ts';
import { subscribeNotificationButtons } from './notifications.ts';

/**
 * Answers given with an invitation notification's buttons (Accept, Maybe,
 * Decline). They answer without opening the app, so the native side keeps
 * each one (`modules/solunivo-invitation-answers`) and this sends what it
 * kept: queued like an answer given in the event sheet, then synced
 * within the time iOS grants (`answerInvitations`). Taken whenever the
 * JavaScript gets the chance: as the bundle starts (a launch for the
 * button runs no screen), when expo-notifications reports a button's
 * response, and on every return to the foreground.
 */
const native = loadInvitationAnswersModule();

const parseTarget = (json: string): unknown => {
  try {
    return JSON.parse(json);
  } catch {
    return undefined;
  }
};

let queue: Promise<void> = Promise.resolve();
/** Runs asked for and not finished: the background time ends with the last. */
let running = 0;

/** Sends the answers kept since the last call, one run after another. */
export const sendInvitationAnswers = (): Promise<void> => {
  const module = native;
  if (!module) {
    return Promise.resolve();
  }
  running += 1;
  queue = queue.then(async () => {
    const kept = module.take();
    const answers = kept.flatMap((one) => {
      const answer = readInvitationAnswer(one.action, parseTarget(one.target));
      return answer ? [answer] : [];
    });
    try {
      if (answers.length > 0) {
        await runInvitationAnswers(answers);
      }
    } catch {
      // The backend did not start (`answerInvitations` itself never
      // fails): nothing was queued, so the native side keeps the answers
      // for the next run. Queuing one twice answers it the same way.
      module.restore(kept);
    } finally {
      running -= 1;
      // The answers went out or wait in the queue: iOS may suspend again,
      // unless another button's run is waiting behind this one.
      if (running === 0) {
        await module.finish().catch(() => undefined);
      }
    }
  });
  return queue.catch(() => undefined);
};

// As the bundle starts: a launch for a button connects no scene, and
// nothing else runs then. Then for every button pressed while it runs.
void sendInvitationAnswers();
subscribeNotificationButtons(() => void sendInvitationAnswers());
