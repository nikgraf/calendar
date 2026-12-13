import type { LessonId } from '@calendar/core';
import { Effect, Stream } from 'effect';
import { attempt, changes, type Handlers } from './host.ts';
import { mainWindowContents, showMainWindow } from './windows.ts';

/**
 * `CALENDAR_ONBOARDING=off`: no first run and no Getting started card,
 * whatever the stored state says. The e2e harness sets it off by default
 * — every spec's seeded profile would otherwise open the setup dialog
 * over the calendar — and a spec opts in with `onboarding: 'on'`.
 */
const onboardingEnabled = process.env['CALENDAR_ONBOARDING'] !== 'off';

/** An opening window takes the last lesson requested before it subscribed. */
export const registerOnboardingIpc = () => {
  let pending: LessonId | null = null;
  let deliver: ((id: LessonId) => void) | undefined;
  return {
    onboardingEnabled: () => Effect.succeed(onboardingEnabled),
    onLessonOpen: (_, { client }) =>
      client.id !== mainWindowContents()?.id
        ? Stream.empty
        : changes<LessonId>(
            (emit) => {
              deliver = emit;
              return () => {
                if (deliver === emit) {
                  deliver = undefined;
                }
              };
            },
            () => {
              const lesson = pending;
              pending = null;
              return lesson;
            },
          ),
    openLesson: ({ id }) =>
      attempt(() => {
        showMainWindow();
        if (deliver) {
          deliver(id);
        } else {
          pending = id;
        }
      }),
  } satisfies Handlers;
};
