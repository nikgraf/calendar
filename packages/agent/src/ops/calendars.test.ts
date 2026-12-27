import { APPLE_CALENDAR_ACCOUNT_ID } from '@calendar/core';
import { CalendarRepo, DeviceSettingsRepo, PendingOpRepo } from '@calendar/db';
import { SyncEngine } from '@calendar/sync';
import { expect, it } from '@effect/vitest';
import { Effect, Fiber } from 'effect';
import { describe } from 'vite-plus/test';
import type { CalendarDto } from '../dto.ts';
import { callTool, decideRequest } from '../gateway.ts';
import { createAgent, dropCalendarGrants, updateAgent } from '../manage.ts';
import { type AgentPolicy, EMPTY_POLICY } from '../policy.ts';
import { AgentSignals } from '../signals.ts';
import { AgentRepo, type AgentRecord } from '../store.ts';
import { activity, failureOf, untilAsked, watchApprovals } from '../testing/calls.ts';
import { base, googleTokens, grantCalendar, HOUR, iso, makeWorld } from '../testing/harness.ts';

/** A stored agent — approvals look the agent up again when they execute. */
const storedAgent = (policy: Partial<AgentPolicy>) =>
  Effect.map(
    createAgent('Hermes', { ...EMPTY_POLICY, ...policy }),
    ({ agent }): AgentRecord => agent,
  );

const effectDays = { account: 'me@example.com', title: 'Effect Days' };

const calendarsOf = (result: unknown): ReadonlyArray<CalendarDto> =>
  (result as { calendars: ReadonlyArray<CalendarDto> }).calendars;

const createdRef = (result: unknown): string =>
  (result as { calendar: { ref: string } }).calendar.ref;

describe('create_calendar', () => {
  it.effect('always asks; once approved the agent writes to the new calendar unasked', () => {
    const world = makeWorld({ googleTokens: googleTokens() });
    return Effect.gen(function* () {
      // Every write of this agent asks first, and still: the new calendar is its own.
      const agent = yield* storedAgent({ calendarDefault: 'ask' });
      const asked = yield* watchApprovals;
      const call = yield* Effect.forkChild(callTool(agent, 'create_calendar', effectDays));
      const request = yield* untilAsked(asked);
      expect(request.summary).toEqual({
        lines: ['Account: me@example.com', 'Access for Hermes: Read and write'],
        title: 'Create calendar “Effect Days”',
      });
      // Nothing is made while the user has not answered.
      expect(world.googleCalendars).toEqual([]);

      expect(yield* decideRequest(request.id, 'approve')).toMatchObject({ status: 'done' });
      const result = yield* Fiber.join(call);
      expect(result).toMatchObject({
        calendar: { access: 'write', account: 'me@example.com', name: 'Effect Days' },
        status: 'done',
      });
      expect(world.googleCalendars.map((calendar) => calendar.summary)).toEqual(['Effect Days']);
      const created = world.googleCalendars[0]!.id;
      // The app looks the agent up on every call, so its next call has the grant.
      const granted = (yield* (yield* AgentRepo).get(agent.id))!;
      expect(granted.policy.calendars).toEqual([grantCalendar(created, 'write')]);

      const listed = calendarsOf(yield* callTool(granted, 'list_calendars', {})).find(
        (calendar) => calendar.name === 'Effect Days',
      );
      expect(listed).toMatchObject({ access: 'write', ref: createdRef(result), writable: true });

      // The sessions go in without asking again.
      yield* callTool(granted, 'create_event', {
        calendar: createdRef(result),
        end: iso(base + 10 * HOUR),
        start: iso(base + 9 * HOUR + HOUR / 2),
        timeZone: 'Europe/Rome',
        title: 'Your Next Million Users Will Ask Their Agent First',
      });
      expect(asked).toHaveLength(1);
      expect((yield* (yield* PendingOpRepo).listAll).map((op) => op.calendarId)).toEqual([created]);
    }).pipe(Effect.provide(world.layer));
  });

  it.effect('makes an Apple calendar in the default account', () => {
    const world = makeWorld();
    return Effect.gen(function* () {
      const agent = yield* storedAgent({
        calendars: [grantCalendar('ek-home', 'write', APPLE_CALENDAR_ACCOUNT_ID)],
      });
      const asked = yield* watchApprovals;
      const call = yield* Effect.forkChild(
        callTool(agent, 'create_calendar', { account: 'Apple Calendar', title: 'Trip' }),
      );
      const request = yield* untilAsked(asked);
      expect(request.summary.lines[0]).toBe('Account: Apple Calendar');
      yield* decideRequest(request.id, 'approve');
      expect(yield* Fiber.join(call)).toMatchObject({
        calendar: { account: 'Apple Calendar', name: 'Trip' },
        status: 'done',
      });
      const trip = (yield* world.apple.client.listCalendars).find(
        (calendar) => calendar.title === 'Trip',
      );
      expect((yield* (yield* AgentRepo).get(agent.id))?.policy.calendars).toContainEqual(
        grantCalendar(trip!.id, 'write', APPLE_CALENDAR_ACCOUNT_ID),
      );
      expect(
        (yield* (yield* CalendarRepo).list(APPLE_CALENDAR_ACCOUNT_ID)).some(
          (calendar) => calendar.id === trip!.id,
        ),
      ).toBe(true);
    }).pipe(Effect.provide(world.layer));
  });

  it.effect('an agent that may only read in the account is refused, and nobody is asked', () => {
    const world = makeWorld({ googleTokens: googleTokens() });
    return Effect.gen(function* () {
      const agent = yield* storedAgent({
        calendarDefault: 'read',
        calendars: [grantCalendar('ek-home', 'write', APPLE_CALENDAR_ACCOUNT_ID)],
      });
      const asked = yield* watchApprovals;
      expect(yield* failureOf(callTool(agent, 'create_calendar', effectDays))).toMatchObject({
        _tag: 'PermissionDenied',
        reason: 'level',
      });
      expect(asked).toEqual([]);
      expect(world.googleCalendars).toEqual([]);
      expect(yield* activity).toMatchObject([
        { status: 'blocked', summary: { title: 'Create calendar “Effect Days”' } },
      ]);
    }).pipe(Effect.provide(world.layer));
  });

  it.effect('an account the agent cannot see is not found, like one that is not there', () => {
    const world = makeWorld({ googleTokens: googleTokens() });
    return Effect.gen(function* () {
      const agent = yield* storedAgent({
        calendars: [grantCalendar('ek-home', 'write', APPLE_CALENDAR_ACCOUNT_ID)],
      });
      for (const account of ['me@example.com', 'nobody@example.com']) {
        expect(
          yield* failureOf(callTool(agent, 'create_calendar', { ...effectDays, account })),
        ).toMatchObject({ _tag: 'NotFound', what: 'Account' });
      }
      expect(world.googleCalendars).toEqual([]);
    }).pipe(Effect.provide(world.layer));
  });

  it.effect('names the account as list_calendars does, in any case', () => {
    const world = makeWorld({ googleTokens: googleTokens() });
    return Effect.gen(function* () {
      const agent = yield* storedAgent({ calendarDefault: 'write' });
      const asked = yield* watchApprovals;
      yield* Effect.forkChild(
        callTool(agent, 'create_calendar', { account: ' ME@Example.com ', title: 'Effect Days' }),
      );
      expect((yield* untilAsked(asked)).summary.lines[0]).toBe('Account: me@example.com');
    }).pipe(Effect.provide(world.layer));
  });

  it.effect('a Google account that did not allow creating calendars fails unasked', () => {
    const world = makeWorld({
      googleTokens: googleTokens(['https://www.googleapis.com/auth/calendar.events']),
    });
    return Effect.gen(function* () {
      const agent = yield* storedAgent({ calendarDefault: 'write' });
      const asked = yield* watchApprovals;
      const failure = yield* failureOf(callTool(agent, 'create_calendar', effectDays));
      expect(failure).toMatchObject({ _tag: 'Failed', tag: 'NeedsSignIn' });
      expect(failure.message).toContain('Sign in again');
      expect(asked).toEqual([]);
      expect(world.googleCalendars).toEqual([]);
    }).pipe(Effect.provide(world.layer));
  });

  it.effect('an Apple name the default calendar is found by fails unasked', () => {
    const world = makeWorld();
    return Effect.gen(function* () {
      const agent = yield* storedAgent({
        calendars: [grantCalendar('ek-home', 'write', APPLE_CALENDAR_ACCOUNT_ID)],
      });
      const home = (yield* (yield* CalendarRepo).list(APPLE_CALENDAR_ACCOUNT_ID)).find(
        (calendar) => calendar.id === 'ek-home',
      );
      const title = home?.summary ?? '';
      yield* (yield* DeviceSettingsRepo).set('newEvents', {
        calendar: { kind: 'apple', source: home?.sourceTitle ?? '', title },
      });
      const asked = yield* watchApprovals;
      const failure = yield* failureOf(
        callTool(agent, 'create_calendar', { account: 'Apple Calendar', title }),
      );
      expect(failure.message).toContain(`There is already a calendar “${title}”`);
      expect(asked).toEqual([]);
    }).pipe(Effect.provide(world.layer));
  });

  it.effect('denying makes nothing and grants nothing', () => {
    const world = makeWorld({ googleTokens: googleTokens() });
    return Effect.gen(function* () {
      const agent = yield* storedAgent({ calendarDefault: 'write' });
      const asked = yield* watchApprovals;
      const call = yield* Effect.forkChild(
        failureOf(callTool(agent, 'create_calendar', effectDays)),
      );
      const request = yield* untilAsked(asked);
      yield* decideRequest(request.id, 'deny');
      expect(yield* Fiber.join(call)).toMatchObject({
        _tag: 'PermissionDenied',
        reason: 'userDenied',
      });
      expect(world.googleCalendars).toEqual([]);
      expect((yield* (yield* AgentRepo).get(agent.id))?.policy.calendars).toEqual([]);
    }).pipe(Effect.provide(world.layer));
  });

  it.effect('a calendar the user removed leaves every grant, and only that calendar', () => {
    const world = makeWorld();
    return Effect.gen(function* () {
      const both = yield* storedAgent({
        calendars: [grantCalendar('team', 'write'), grantCalendar('work', 'read')],
      });
      const other = yield* storedAgent({ calendars: [grantCalendar('work', 'ask')] });
      yield* dropCalendarGrants(grantCalendar('team', 'none'));
      const repo = yield* AgentRepo;
      expect((yield* repo.get(both.id))?.policy.calendars).toEqual([grantCalendar('work', 'read')]);
      expect((yield* repo.get(other.id))?.policy.calendars).toEqual([grantCalendar('work', 'ask')]);
    }).pipe(Effect.provide(world.layer));
  });

  it.effect('the grant lands on the policy as the user left it; a narrowed one stops it', () => {
    const world = makeWorld({ googleTokens: googleTokens() });
    return Effect.gen(function* () {
      const agent = yield* storedAgent({ calendarDefault: 'ask' });
      const asked = yield* watchApprovals;
      yield* Effect.forkChild(callTool(agent, 'create_calendar', effectDays));
      const first = yield* untilAsked(asked);
      // While it waits, the user hides one calendar from the agent.
      yield* updateAgent(agent.id, {
        policy: {
          ...EMPTY_POLICY,
          calendarDefault: 'ask',
          calendars: [grantCalendar('team', 'none')],
        },
      });
      yield* decideRequest(first.id, 'approve');
      expect((yield* (yield* AgentRepo).get(agent.id))?.policy.calendars).toEqual([
        grantCalendar('team', 'none'),
        grantCalendar(world.googleCalendars[0]!.id, 'write'),
      ]);

      // Narrowed to reading while the second request waits: approving it fails.
      yield* Effect.forkChild(
        callTool(agent, 'create_calendar', { ...effectDays, title: 'Effect Days 2027' }),
      );
      const second = yield* untilAsked(asked, 2);
      yield* updateAgent(agent.id, { policy: { ...EMPTY_POLICY, calendarDefault: 'read' } });
      expect(yield* decideRequest(second.id, 'approve')).toMatchObject({
        error: { code: 'PermissionDenied' },
        status: 'failed',
      });
      expect(world.googleCalendars).toHaveLength(1);
    }).pipe(Effect.provide(world.layer));
  });

  it.effect('a grant the user saves while the calendar is being made is kept', () => {
    const world = makeWorld({ googleTokens: googleTokens() });
    return Effect.gen(function* () {
      const agent = yield* storedAgent({ calendarDefault: 'ask' });
      const narrowed = {
        ...EMPTY_POLICY,
        calendarDefault: 'ask' as const,
        calendars: [grantCalendar('team', 'none')],
      };
      const context = yield* Effect.context<AgentRepo | AgentSignals>();
      world.during.insertCalendar = updateAgent(agent.id, { policy: narrowed }).pipe(
        Effect.provideContext(context),
      );
      const asked = yield* watchApprovals;
      yield* Effect.forkChild(callTool(agent, 'create_calendar', effectDays));
      yield* decideRequest((yield* untilAsked(asked)).id, 'approve');
      expect((yield* (yield* AgentRepo).get(agent.id))?.policy).toEqual({
        ...narrowed,
        calendars: [
          grantCalendar('team', 'none'),
          grantCalendar(world.googleCalendars[0]!.id, 'write'),
        ],
      });
    }).pipe(Effect.provide(world.layer));
  });

  it.effect('an agent removed while its calendar is being made is told it was made', () => {
    const world = makeWorld({ googleTokens: googleTokens() });
    return Effect.gen(function* () {
      const agent = yield* storedAgent({ calendarDefault: 'ask' });
      world.during.insertCalendar = (yield* AgentRepo).remove(agent.id);
      const asked = yield* watchApprovals;
      yield* Effect.forkChild(callTool(agent, 'create_calendar', effectDays));
      expect(yield* decideRequest((yield* untilAsked(asked)).id, 'approve')).toMatchObject({
        error: { code: 'Failed', message: expect.stringContaining('was created') },
        status: 'failed',
      });
      expect(world.googleCalendars).toHaveLength(1);
    }).pipe(Effect.provide(world.layer));
  });

  it.effect(
    'a calendar made but missed by the pull after it is granted, said and not made twice',
    () => {
      const world = makeWorld({ googleTokens: googleTokens() });
      return Effect.gen(function* () {
        const agent = yield* storedAgent({ calendarDefault: 'ask' });
        world.syncing.lists = false;
        const asked = yield* watchApprovals;
        yield* Effect.forkChild(callTool(agent, 'create_calendar', effectDays));
        expect(yield* decideRequest((yield* untilAsked(asked)).id, 'approve')).toMatchObject({
          error: {
            code: 'Failed',
            message: expect.stringMatching(/was created.*list_calendars.*not create it again/u),
          },
          status: 'failed',
        });
        expect(world.googleCalendars).toHaveLength(1);
        const created = world.googleCalendars[0]!.id;
        expect((yield* (yield* AgentRepo).get(agent.id))?.policy.calendars).toEqual([
          grantCalendar(created, 'write'),
        ]);

        // The next pass lists it, and the agent finds it there with its access.
        world.syncing.lists = true;
        yield* (yield* SyncEngine).syncAll;
        const stored = (yield* (yield* AgentRepo).get(agent.id))!;
        expect(
          calendarsOf(yield* callTool(stored, 'list_calendars', {})).find(
            (calendar) => calendar.name === 'Effect Days',
          )?.access,
        ).toBe('write');
      }).pipe(Effect.provide(world.layer));
    },
  );

  it.effect('refuses an empty or invisible title before asking', () => {
    const world = makeWorld({ googleTokens: googleTokens() });
    return Effect.gen(function* () {
      const agent = yield* storedAgent({ calendarDefault: 'write' });
      for (const title of ['  ', 'Effect​Days']) {
        expect(
          (yield* failureOf(callTool(agent, 'create_calendar', { ...effectDays, title })))._tag,
        ).toBe('InvalidInput');
      }
    }).pipe(Effect.provide(world.layer));
  });
});
