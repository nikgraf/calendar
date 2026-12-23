import { SqliteClient } from '@effect/sql-sqlite-node';
import { expect, it } from '@effect/vitest';
import { Effect, Layer, Schema } from 'effect';
import { SqlClient } from 'effect/sql/SqlClient';
import { describe } from 'vite-plus/test';
import { rowsOf } from '@calendar/db';
import {
  authenticate,
  createAgent,
  listAgents,
  removeAgent,
  rotateAgentToken,
  updateAgent,
} from './manage.ts';
import { type AgentPolicy, EMPTY_POLICY } from './policy.ts';
import { withCalendarLevel } from './policyEdit.ts';
import { AgentSignals } from './signals.ts';
import { AgentRepo, AgentRequestRepo, type AgentRequestRecord, agentStoreLayer } from './store.ts';
import { hashToken, isTokenShaped } from './tokens.ts';

const layer = Layer.mergeAll(agentStoreLayer, AgentSignals.layer).pipe(
  Layer.provideMerge(SqliteClient.layer({ filename: ':memory:' })),
);

const request = (
  overrides: Partial<AgentRequestRecord & { dedupeKey: string }>,
): AgentRequestRecord & { readonly dedupeKey: string } => ({
  agentId: 'agent-1',
  agentName: 'Hermes',
  createdAt: 100,
  dedupeKey: 'create_event:{}',
  id: 'req-1',
  input: { title: 'Dentist' },
  status: 'pending',
  summary: { lines: ['Calendar: Work'], title: 'Create event “Dentist”' },
  tool: 'create_event',
  ...overrides,
});

describe('agents', () => {
  it.effect('a token is shown once, stored only as a hash, and authenticates its agent', () =>
    Effect.gen(function* () {
      const { agent, token } = yield* createAgent('  Hermes   Agent ');
      expect(agent.name).toBe('Hermes Agent');
      expect(agent.policy).toEqual(EMPTY_POLICY);
      expect(isTokenShaped(token)).toBe(true);

      const sql = yield* SqlClient;
      // Every column, kept whole: the token must be in none of them.
      const rows = yield* sql`SELECT * FROM agents`.pipe(
        rowsOf(Schema.Record(Schema.String, Schema.Unknown)),
      );
      expect(yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(rows)).not.toContain(
        token,
      );
      expect(rows[0]?.['token_hash']).toBe(yield* hashToken(token));

      expect((yield* authenticate(token))?.id).toBe(agent.id);
      expect(yield* authenticate(`${token.slice(0, -1)}x`)).toBeUndefined();
      expect(yield* authenticate('not-a-token')).toBeUndefined();
      expect(yield* authenticate(undefined)).toBeUndefined();
    }).pipe(Effect.provide(layer)),
  );

  it.effect('rotating replaces the token; removing the agent ends it', () =>
    Effect.gen(function* () {
      const { agent, token } = yield* createAgent('OpenClaw');
      const next = yield* rotateAgentToken(agent.id);
      expect(next).toBeDefined();
      expect(yield* authenticate(token)).toBeUndefined();
      expect((yield* authenticate(next))?.id).toBe(agent.id);

      yield* removeAgent(agent.id);
      expect(yield* authenticate(next)).toBeUndefined();
      expect(yield* listAgents).toEqual([]);
      expect(yield* rotateAgentToken(agent.id)).toBeUndefined();
    }).pipe(Effect.provide(layer)),
  );

  it.effect('a grant change is what the next authenticate returns', () =>
    Effect.gen(function* () {
      const { agent, token } = yield* createAgent('Hermes');
      yield* updateAgent(agent.id, {
        policy: { ...EMPTY_POLICY, calendarDefault: 'read', contacts: true },
      });
      expect((yield* authenticate(token))?.policy).toMatchObject({
        calendarDefault: 'read',
        contacts: true,
      });
    }).pipe(Effect.provide(layer)),
  );

  it.effect('a policy this build cannot read grants nothing', () =>
    Effect.gen(function* () {
      const { agent, token } = yield* createAgent('Hermes');
      const sql = yield* SqlClient;
      yield* sql`UPDATE agents SET policy = '{"calendarDefault":"admin"}' WHERE id = ${agent.id}`;
      expect((yield* authenticate(token))?.policy).toEqual(EMPTY_POLICY);
    }).pipe(Effect.provide(layer)),
  );

  it.effect('a policy change works on the saved policy, in one transaction', () =>
    Effect.gen(function* () {
      const repo = yield* AgentRepo;
      const { agent } = yield* createAgent('Hermes', {
        ...EMPTY_POLICY,
        calendarDefault: 'ask',
        calendars: [
          { accountId: 'acc-1', calendarId: 'work', level: 'read' },
          { accountId: 'acc-1', calendarId: 'new', level: 'none' },
        ],
      });
      const target = { accountId: 'acc-1', calendarId: 'new' };
      const grant = (policy: AgentPolicy) => withCalendarLevel(policy, target, 'write');
      expect(yield* repo.changePolicy(agent.id, grant)).toBe(true);
      expect((yield* repo.get(agent.id))?.policy).toEqual({
        ...EMPTY_POLICY,
        calendarDefault: 'ask',
        calendars: [
          { accountId: 'acc-1', calendarId: 'work', level: 'read' },
          { ...target, level: 'write' },
        ],
      });
      expect(yield* repo.changePolicy('gone', grant)).toBe(false);

      // A policy this build cannot read grants nothing, as Settings shows
      // it; a change starts from that, so Settings can repair it.
      const sql = yield* SqlClient;
      yield* sql`UPDATE agents SET policy = '{"calendarDefault":"admin"}' WHERE id = ${agent.id}`;
      expect((yield* repo.get(agent.id))?.policy).toEqual(EMPTY_POLICY);
      expect(yield* repo.changePolicy(agent.id, grant)).toBe(true);
      expect((yield* repo.get(agent.id))?.policy).toEqual(grant(EMPTY_POLICY));
    }).pipe(Effect.provide(layer)),
  );

  it.effect('an edit in Settings made from an older copy keeps what an approval granted', () =>
    Effect.gen(function* () {
      const repo = yield* AgentRepo;
      const asked = { ...EMPTY_POLICY, calendarDefault: 'ask' as const };
      const { agent } = yield* createAgent('Hermes', asked);
      const trip = { accountId: 'acc-1', calendarId: 'trip' };
      // The approval lands while the editor still holds `asked`.
      yield* repo.changePolicy(agent.id, (policy) => withCalendarLevel(policy, trip, 'write'));
      yield* updateAgent(agent.id, { base: asked, policy: { ...asked, contacts: true } });
      expect((yield* repo.get(agent.id))?.policy).toEqual({
        ...asked,
        calendars: [{ ...trip, level: 'write' }],
        contacts: true,
      });
      // Without the copy it was made from, a policy replaces what is saved.
      yield* updateAgent(agent.id, { policy: asked });
      expect((yield* repo.get(agent.id))?.policy).toEqual(asked);

      // An edit from Settings over a policy this build cannot read is saved,
      // made on the empty grant Settings showed.
      const sql = yield* SqlClient;
      yield* sql`UPDATE agents SET policy = '{"calendarDefault":"admin"}' WHERE id = ${agent.id}`;
      yield* updateAgent(agent.id, { base: EMPTY_POLICY, policy: asked });
      expect((yield* repo.get(agent.id))?.policy).toEqual(asked);
    }).pipe(Effect.provide(layer)),
  );

  it.effect('removing an agent expires what it had waiting', () =>
    Effect.gen(function* () {
      const { agent } = yield* createAgent('Hermes');
      const requests = yield* AgentRequestRepo;
      yield* requests.insert(request({ agentId: agent.id }));
      yield* removeAgent(agent.id);
      expect((yield* requests.get('req-1'))?.status).toBe('expired');
      expect(yield* (yield* AgentRepo).count).toBe(0);
    }).pipe(Effect.provide(layer)),
  );
});

describe('requests', () => {
  it.effect('a transition only happens from the expected status', () =>
    Effect.gen(function* () {
      const requests = yield* AgentRequestRepo;
      yield* requests.insert(request({}));

      const approved = yield* requests.transition('req-1', 'pending', 'approved', {
        decidedAt: 200,
      });
      expect(approved).toMatchObject({
        decidedAt: 200,
        input: { title: 'Dentist' },
        status: 'approved',
      });
      // The second approval (a double click, another window) finds nothing to move.
      expect(yield* requests.transition('req-1', 'pending', 'approved', {})).toBeUndefined();
      expect(yield* requests.transition('req-1', 'pending', 'denied', {})).toBeUndefined();

      const done = yield* requests.transition('req-1', 'approved', 'done', {
        finishedAt: 300,
        result: { status: 'done' },
      });
      expect(done).toMatchObject({
        decidedAt: 200,
        finishedAt: 300,
        // Kept while the request could still be replayed, dropped once it settled.
        input: null,
        result: { status: 'done' },
        status: 'done',
        summary: { title: 'Create event “Dentist”' },
      });
    }).pipe(Effect.provide(layer)),
  );

  it.effect('joins a waiting duplicate, holds each agent to its limit, and expires old ones', () =>
    Effect.gen(function* () {
      const requests = yield* AgentRequestRepo;
      const ask = (overrides: Parameters<typeof request>[0]) =>
        requests.ask({ ...request(overrides), status: 'pending' }, 2);
      expect(yield* ask({ createdAt: 100, id: 'old' })).toEqual({ kind: 'queued' });
      expect(yield* ask({ createdAt: 900, dedupeKey: 'other', id: 'fresh' })).toEqual({
        kind: 'queued',
      });
      expect(yield* ask({ dedupeKey: 'third', id: 'third' })).toEqual({ kind: 'full' });
      // The same write joins even at the limit; another agent has its own.
      expect(yield* ask({ id: 'again' })).toMatchObject({ kind: 'joined', request: { id: 'old' } });
      expect(yield* ask({ agentId: 'agent-2', createdAt: 900, id: 'theirs' })).toEqual({
        kind: 'queued',
      });

      expect(yield* requests.expireOlderThan(500, 1000)).toEqual(['old']);
      expect((yield* requests.get('old'))?.status).toBe('expired');
      expect((yield* requests.listPending).map((row) => row.id)).toEqual(['fresh', 'theirs']);
      // The expired one frees its place.
      expect(yield* ask({ dedupeKey: 'third', id: 'third' })).toEqual({ kind: 'queued' });
    }).pipe(Effect.provide(layer)),
  );

  it.effect('a request left mid-execution by a quit is failed, never re-run', () =>
    Effect.gen(function* () {
      const requests = yield* AgentRequestRepo;
      yield* requests.insert(request({ status: 'approved' }));
      yield* requests.failInterrupted(400, { code: 'Failed', message: 'interrupted' });
      expect(yield* requests.get('req-1')).toMatchObject({
        error: { code: 'Failed', message: 'interrupted' },
        finishedAt: 400,
        status: 'failed',
      });
    }).pipe(Effect.provide(layer)),
  );

  it.effect('pruning bounds finished writes and refusals apart; waiting ones always stay', () =>
    Effect.gen(function* () {
      const requests = yield* AgentRequestRepo;
      for (let index = 0; index < 4; index += 1) {
        yield* requests.insert(request({ createdAt: index, id: `done-${index}`, status: 'done' }));
      }
      // A burst of refusals, all newer than the real writes.
      for (let index = 0; index < 6; index += 1) {
        yield* requests.insert(
          request({ createdAt: 100 + index, id: `blocked-${index}`, status: 'blocked' }),
        );
      }
      yield* requests.insert(request({ createdAt: -1, id: 'waiting' }));
      yield* requests.insert(request({ createdAt: -2, id: 'running', status: 'approved' }));
      yield* requests.prune(2, 3);
      expect((yield* requests.list(50)).map((row) => row.id)).toEqual([
        'blocked-5',
        'blocked-4',
        'blocked-3',
        // The refusals did not push the writes out.
        'done-3',
        'done-2',
        'waiting',
        'running',
      ]);
    }).pipe(Effect.provide(layer)),
  );
});
