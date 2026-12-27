import type { AppleCalendarClient } from '@calendar/apple-calendar';
import { isAppleCalendarAccount } from '@calendar/core';
import { type AccountRepo, CalendarRepo, type DeviceSettingsRepo } from '@calendar/db';
import type { GoogleCalendarClient, TokenStore } from '@calendar/google';
import {
  type CalendarChangeError,
  appleNameFree,
  createCalendar,
  googleAccountForCalendars,
  type NewCalendarTarget,
  type SyncEngine,
} from '@calendar/sync';
import { Effect } from 'effect';
import type { ToolInput } from '../contract.ts';
import { AgentFailedError, AgentNotFoundError } from '../errors.ts';
import { LEVEL_LABEL, withCalendarLevel } from '../policyEdit.ts';
import { encodeRef } from '../refs.ts';
import type { Directory } from '../resolve.ts';
import { AgentRepo, type AgentRecord } from '../store.ts';
import { oneLine, summarize, textLine, titled } from '../summary.ts';
import { checkText, invalid, MAX_TITLE } from './limits.ts';
import type { WritePlan } from './plan.ts';

/**
 * create_calendar: a new calendar in one of the user's accounts, which the
 * asking agent may then write to. It always asks first, whatever the
 * grant — the approval is also what widens the grant — and only in an
 * account where the grant already lets the agent write somewhere: an
 * agent that may only read does not get to put requests to the user.
 */

/** What the agent is told when the calendar cannot be made: what the user has to do, if anything. */
const failedWith = (error: CalendarChangeError) =>
  AgentFailedError.make({
    message: error.message,
    tag: error.reason === 'needsSignIn' ? 'NeedsSignIn' : 'Failed',
  });

/**
 * The account `name` names, as list_calendars shows it (an email, "Apple
 * Calendar"). An account is there for an agent only through a calendar it
 * can see in it, so one it cannot see answers like one that does not
 * exist.
 */
const accountNamed = (directory: Directory, name: string) => {
  const wanted = name.trim().toLowerCase();
  const calendars = directory.calendars.filter(
    (entry) =>
      entry.account !== undefined &&
      directory.accountLabel(entry.calendar.accountId).toLowerCase() === wanted,
  );
  const account = calendars[0]?.account;
  return account === undefined ? undefined : { account, calendars };
};

export const planCreateCalendar = (
  agent: AgentRecord,
  directory: Directory,
  input: ToolInput<'create_calendar'>,
) =>
  Effect.gen(function* () {
    const title = input.title.trim();
    if (title === '') {
      return yield* invalid('title must not be empty.');
    }
    yield* checkText('title', title, MAX_TITLE);
    const found = accountNamed(directory, input.account);
    if (found === undefined) {
      return yield* AgentNotFoundError.make({ what: 'Account' });
    }
    const { account, calendars } = found;
    const writes = calendars.some((entry) => entry.level === 'ask' || entry.level === 'write');
    const target: NewCalendarTarget = isAppleCalendarAccount(account)
      ? { kind: 'apple', title }
      : { accountId: account.id, kind: 'google', title };
    // Asked only when it can work: a Google account that has to sign in
    // again first, or an Apple name in use, would make the user approve a
    // sure failure.
    if (writes && target.kind === 'google') {
      yield* googleAccountForCalendars(account.id).pipe(Effect.mapError(failedWith));
    } else if (writes) {
      yield* appleNameFree(title).pipe(Effect.mapError(failedWith));
    }
    const accountLabel = directory.accountLabel(account.id);
    const plan = {
      decision: writes ? { _tag: 'Ask' } : { _tag: 'Denied', reason: 'level' },
      run: Effect.gen(function* () {
        const calendar = yield* createCalendar(target).pipe(Effect.mapError(failedWith));
        const ref = encodeRef({
          accountId: calendar.accountId,
          calendarId: calendar.calendarId,
          kind: 'calendar',
        });
        const granted = yield* (yield* AgentRepo).changePolicy(agent.id, (policy) =>
          withCalendarLevel(
            policy,
            { accountId: calendar.accountId, calendarId: calendar.calendarId },
            'write',
          ),
        );
        if (!granted) {
          return yield* AgentFailedError.make({
            message: `The calendar “${calendar.title}” was created, but this agent could not be given access to it. The user can grant it in Solunivo → Settings → Agents.`,
            tag: 'GrantFailed',
          });
        }
        // The sync pass that lists it logs a failed pull and carries on: a
        // ref the app has no row for would answer NotFound to the next call.
        const listed = (yield* (yield* CalendarRepo).list(calendar.accountId)).find(
          (entry) => entry.id === calendar.calendarId && entry.isVisible,
        );
        if (listed === undefined) {
          return yield* AgentFailedError.make({
            message: `The calendar “${calendar.title}” was created and this agent may write to it, but Solunivo does not list it yet. Call list_calendars again in a minute for its ref; do not create it again.`,
            tag: 'NotListed',
          });
        }
        return {
          calendar: { access: 'write', account: accountLabel, name: calendar.title, ref },
          status: 'done' as const,
        };
      }),
      summary: summarize(titled('Create', 'calendar', title), [
        textLine('Account', accountLabel),
        `Access for ${oneLine(agent.name)}: ${LEVEL_LABEL.write}`,
      ]),
      what: 'Account',
    } satisfies WritePlan<
      | AccountRepo
      | AgentRepo
      | AppleCalendarClient
      | CalendarRepo
      | DeviceSettingsRepo
      | GoogleCalendarClient
      | SyncEngine
      | TokenStore
    >;
    return plan;
  });
