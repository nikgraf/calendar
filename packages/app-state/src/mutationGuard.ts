import { BackendError, isSignInCancelled } from '@calendar/core';
import { Schema } from 'effect';
import { useMemo } from 'react';
import { errorMessage } from './action.ts';
import { useBackendMutations } from './hooks.ts';

/**
 * Fire-and-forget mutation guard. Optimistic writes make most mutations feel
 * instant, so many call sites intentionally don't await them — but a rejected
 * promise then vanished into an unhandled rejection and the UI silently
 * snapped back (worst case: a drag-reschedule reverting with no explanation).
 * Guarded mutations never reject; failures publish a MutationNotice that the
 * app shells render as a toast.
 */
export interface MutationNotice {
  /** Human-readable description of what failed, e.g. "reschedule the event". */
  readonly action: string;
  /** Truncated failure detail for the toast's second line. */
  readonly detail: string;
}

/**
 * `id` numbers the publish: the same notice published twice (a refused drop
 * tried again) arrives with two ids, and every listener of one publish gets
 * the same id — so a screen with several toasts mounted announces it once.
 */
type NoticeListener = (notice: MutationNotice, id: number) => void;

const listeners = new Set<NoticeListener>();
let published = 0;

/** UI shells subscribe once and render notices as toasts. */
export const subscribeMutationNotices = (listener: NoticeListener): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/**
 * Raises a notice without a failed mutation behind it — for a change the UI
 * refused before asking the backend (a drop the provider cannot hold), so
 * the user learns why nothing moved.
 */
export const publishMutationNotice = (notice: MutationNotice): void => {
  published += 1;
  for (const listener of listeners) {
    listener(notice, published);
  }
};

const MAX_DETAIL = 140;

/**
 * Wrap a promise-returning mutation: the result never rejects; a rejection
 * publishes a MutationNotice instead — except a sign-in the user cancelled,
 * which is not a failure. Exported for tests.
 */
export const guardMutation =
  <Args extends ReadonlyArray<unknown>>(
    action: string,
    run: (...args: Args) => Promise<unknown>,
  ): ((...args: Args) => Promise<void>) =>
  (...args) =>
    run(...args).then(
      () => undefined,
      (error: unknown) => {
        notifyFailure(action, error);
      },
    );

const notifyFailure = (action: string, error: unknown): void => {
  if (isSignInCancelled(error)) {
    return;
  }
  const raw = errorMessage(error);
  publishMutationNotice({
    action,
    detail: raw.length > MAX_DETAIL ? `${raw.slice(0, MAX_DETAIL)}…` : raw,
  });
};

/**
 * `guardMutation` for a change that may lose items for good: their Apple
 * calendar or list was deleted, so a discarded copy, or a removed account's,
 * cannot put them back. The backend then keeps them and asks first
 * (`ConfirmSourceLossError`): that question is what this resolves to, for
 * the caller to put to the user and, on yes, to run again with
 * `confirmSourceLoss`. Any other failure is a notice, as for
 * `guardMutation`; done, it resolves to nothing.
 */
export const askingMutation =
  <Args extends ReadonlyArray<unknown>>(
    action: string,
    run: (...args: Args) => Promise<unknown>,
  ): ((...args: Args) => Promise<string | undefined>) =>
  (...args) =>
    run(...args).then(
      () => undefined,
      (error: unknown) => {
        if (Schema.is(BackendError)(error) && error.tag === 'ConfirmSourceLossError') {
          return error.message;
        }
        notifyFailure(action, error);
        return undefined;
      },
    );

/**
 * `useBackendMutations`, but fire-and-forget-safe: same keys, every function
 * resolves (void) and reports failures through the notice bus. Use this at
 * call sites that don't have their own error UI; editors that show inline
 * errors keep using `useBackendMutations` directly.
 */
export const useGuardedMutations = () => {
  const mutations = useBackendMutations();
  return useMemo(
    () => ({
      addAccount: guardMutation('connect the account', mutations.addAccount),
      completeTask: guardMutation('update the task', mutations.completeTask),
      connectAppleCalendar: guardMutation('connect Apple Calendar', mutations.connectAppleCalendar),
      connectReminders: guardMutation('connect Apple Reminders', mutations.connectReminders),
      createEvent: guardMutation('add the event', mutations.createEvent),
      createTask: guardMutation('add the task', mutations.createTask),
      // These two may ask before losing an item for good (askingMutation).
      discardPendingOp: askingMutation('discard the change', mutations.discardPendingOp),
      dismissRejectedChanges: guardMutation(
        'remove it from the list',
        mutations.dismissRejectedChanges,
      ),
      removeAccount: askingMutation('remove the account', mutations.removeAccount),
      reorderTask: guardMutation('move the task', mutations.reorderTask),
      resolveConflict: guardMutation('resolve the conflict', mutations.resolveConflict),
      setBirthdayReminderOverride: guardMutation(
        'save the reminders for this birthday',
        mutations.setBirthdayReminderOverride,
      ),
      setBirthdayReminderSettings: guardMutation(
        'save the birthday reminders',
        mutations.setBirthdayReminderSettings,
      ),
      setCalendarColor: guardMutation('change the calendar color', mutations.setCalendarColor),
      setCalendarVisible: guardMutation('toggle the calendar', mutations.setCalendarVisible),
      setEventNotificationSettings: guardMutation(
        'save the event notifications',
        mutations.setEventNotificationSettings,
      ),
      setTaskListVisible: guardMutation('toggle the task list', mutations.setTaskListVisible),
      setTaskNotificationSettings: guardMutation(
        'save the task notifications',
        mutations.setTaskNotificationSettings,
      ),
      setTimeZoneSettings: guardMutation('save the time zones', mutations.setTimeZoneSettings),
      setViewPreferences: guardMutation('save the view settings', mutations.setViewPreferences),
      updateEvent: guardMutation('reschedule the event', mutations.updateEvent),
      updateOnboarding: guardMutation('save the Getting started card', mutations.updateOnboarding),
      updateRecurring: guardMutation('reschedule the event', mutations.updateRecurring),
      updateTask: guardMutation('reschedule the reminder', mutations.updateTask),
    }),
    [mutations],
  );
};
