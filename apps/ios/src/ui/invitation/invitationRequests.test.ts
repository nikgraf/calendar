/// <reference types="node" />
import path from 'node:path';
import { expect, it } from 'vite-plus/test';
import { builtForIos } from '../../builtForIos.ts';

const FILE = path.resolve(import.meta.dirname, 'invitationRequests.ts');

interface Requests {
  readonly requestInvitation: (request: { readonly answerEventId: string }) => void;
  readonly useInvitationRequests: (
    onRequest: (request: { readonly answerEventId: string }) => void,
  ) => void;
}

/** The module as built, and a calendar that mounts, notes what it is asked to show and can go again. */
const calendars = () => {
  let effect: (() => () => void) | undefined;
  const { requestInvitation, useInvitationRequests: listen } = builtForIos(FILE, {
    react: {
      useEffect: (setup: () => () => void) => {
        effect = setup;
      },
      useEffectEvent: (callback: unknown) => callback,
    },
    'react/compiler-runtime': {
      c: (size: number) =>
        Array.from({ length: size }, () => Symbol.for('react.memo_cache_sentinel')),
    },
  }) as Requests;
  return {
    mount: () => {
      const shown: Array<string> = [];
      listen(({ answerEventId }) => shown.push(answerEventId));
      return { shown, unmount: effect?.() };
    },
    tap: (answerEventId: string) => requestInvitation({ answerEventId }),
  };
};

// Building the module takes a few seconds on a cold, busy machine.
it(
  'shows the invitation whose notification launched the app, once the calendar mounts',
  { timeout: 30_000 },
  () => {
    const { mount, tap } = calendars();
    tap('review');
    tap('standup');
    // One at a time: the later tap replaced the one not yet taken.
    const first = mount();
    expect(first.shown).toEqual(['standup']);
    tap('lunch');
    expect(first.shown).toEqual(['standup', 'lunch']);
    first.unmount?.();
    // Taken: a calendar that mounts later does not go there again.
    expect(mount().shown).toEqual([]);
  },
);
