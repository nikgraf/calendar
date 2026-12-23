import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { makeAppleCalendarClient } from '@calendar/apple-calendar';
import { APPLE_CALENDAR_ACCOUNT_ID } from '@calendar/core';
import { Effect } from 'effect';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vite-plus/test';
import { type App, launchApp, readAccounts, readCalendars } from './harness.ts';

// The real thing: no seed, the helper talks to EventKit, and the machine's
// Calendars grant is already answered (CI seeds it — see e2e/ci/). Apple
// events are never stored, so every block asserted here was read live
// through the Swift bridge. Skipped unless asked for: on a developer's Mac
// it creates events in their default calendar (it deletes them again,
// but the default e2e run must stay side-effect free).
const REAL = process.env['CALENDAR_E2E_APPLE_CALENDAR'] === 'real';

const HELPER = join(
  import.meta.dirname,
  '..',
  'helper',
  '.build',
  'release',
  'solunivo-model-helper',
);

/** One stdio request to a fresh helper — another process, like Calendar.app. */
const callHelper = (method: string, params: Record<string, unknown>): Promise<unknown> =>
  new Promise((resolve, reject) => {
    const child = spawn(HELPER, [], { stdio: ['pipe', 'pipe', 'ignore'] });
    const lines = createInterface({ input: child.stdout });
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`helper ${method}: no answer`));
    }, 15_000);
    lines.on('line', (line) => {
      const message = JSON.parse(line) as { error?: string; id?: number; result?: unknown };
      if (message.id !== 1) {
        return;
      }
      clearTimeout(timer);
      child.kill();
      if (message.error) {
        reject(new Error(`helper ${method}: ${message.error}`));
      } else {
        resolve(message.result);
      }
    });
    child.stdin.write(`${JSON.stringify({ id: 1, method, params })}\n`);
  });

const at = (hour: number): number => {
  const date = new Date();
  date.setHours(hour, 0, 0, 0);
  return date.getTime();
};

interface EventsResult {
  readonly events: ReadonlyArray<{
    readonly id: string;
    readonly isDetached: boolean;
    readonly location?: string;
    readonly occurrenceStartUtc?: number;
    readonly startUtc: number;
    readonly title: string;
  }>;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/**
 * The client the app uses, over one fresh helper per call. Like the app's
 * transport it hands the bridge's own message on verbatim: the client
 * reads "notFound:" off its start.
 */
const client = makeAppleCalendarClient((method, params) =>
  callHelper(method, params ?? {}).catch((error: unknown) => {
    throw new Error(
      String(error instanceof Error ? error.message : error).replace(`helper ${method}: `, ''),
    );
  }),
);
const todaysEvents = async () =>
  ((await callHelper('calendar.events', { endUtc: at(24), startUtc: at(0) })) as EventsResult)
    .events;

describe.skipIf(!REAL)('Apple Calendar through the real helper', () => {
  let app: App;
  const created: Array<string> = [];
  beforeAll(async () => {
    app = await launchApp(undefined, { appleCalendar: 'real' });
  }, 60_000);
  afterAll(async () => {
    for (const id of created) {
      await callHelper('calendar.delete', { id, span: 'futureEvents' }).catch(() => undefined);
    }
    await app.stop();
  });
  afterEach(async (context) => {
    if (context.task.result?.state === 'fail') {
      // Per attempt: the retry's dump used to replace the first failure's.
      await app.dump(`retry-${String(context.task.result.retryCount ?? 0)}-${context.task.name}`);
      // The retry starts without the failed attempt's editor, which would ask before it goes.
      if (await app.cdp.evaluate(($) => $.has('[data-testid="editor"]'))) {
        await app.cdp.discardEditor();
      }
    }
  });

  it('connects without a prompt and mirrors the calendars', async () => {
    const { cdp } = app;
    await cdp.waitUntil(() => document.body.textContent.includes('No accounts connected'));
    await cdp.clickButtonWithText('Connect Apple Calendar');
    // A cold helper's first EventKit call can take seconds (as in remindersReal).
    await expect
      .poll(async () => (await readAccounts(app.userDataDir)).map((account) => account.id), {
        timeout: 15_000,
      })
      .toContain(APPLE_CALENDAR_ACCOUNT_ID);
    await expect
      .poll(async () => (await readCalendars(app.userDataDir)).length, { timeout: 30_000 })
      .toBeGreaterThan(0);
  });

  // An event of its own per attempt, by title and hour (the series below by
  // title): a failed one leaves its events until `afterAll`, and the retry
  // edited the one left over.
  it('shows an event created outside the app, edits and deletes it in EventKit', async (context) => {
    const { cdp } = app;
    const attempt = context.task.result?.retryCount ?? 0;
    const title = `Solunivo ci event ${String(attempt + 1)}`;
    const edited = `${title} edited`;
    // The grid's block of either title: `<title> · 10:00 AM`.
    const block = (of: string) => `[title^=${JSON.stringify(`${of} ·`)}]`;
    const writable = (await readCalendars(app.userDataDir)).find(
      (calendar) => calendar.accessRole === 'owner',
    );
    expect(writable, 'a writable calendar').toBeDefined();
    const { event } = (await callHelper('calendar.create', {
      calendarId: writable!.id,
      event: {
        availability: 'free',
        endUtc: at(11 + 2 * attempt),
        isAllDay: false,
        startUtc: at(10 + 2 * attempt),
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        title,
      },
    })) as { event: { availability?: string; id: string } };
    created.push(event.id);
    // The mark is kept where the calendar says it can be, and only there.
    const { calendars } = (await callHelper('calendar.listCalendars', {})) as {
      calendars: ReadonlyArray<{ id: string; supportsFree: boolean }>;
    };
    const { supportsFree } = calendars.find((calendar) => calendar.id === writable!.id)!;
    expect(event.availability).toBe(supportsFree ? 'free' : undefined);

    // EKEventStoreChanged reaches the app's helper and repaints the view.
    await cdp.openEditor(block(title));
    await cdp.evaluate(($, next: string) => $.setValue('input[placeholder="Title"]', next), edited);
    await cdp.clickButtonWithText('Save');
    await expect
      .poll(async () => (await todaysEvents()).find((entry) => entry.id === event.id)?.title)
      .toBe(edited);

    await cdp.openEditor(block(edited));
    await cdp.clickButtonWithText('Delete');
    await cdp.confirmDelete();
    await expect
      .poll(async () => (await todaysEvents()).some((entry) => entry.id === event.id))
      .toBe(false);
    await cdp.waitUntil({ timeoutMs: 15_000 }, ($, gone: string) => !$.has(gone), block(edited));
  });

  // No window involved: the identifiers are EventKit's, and this is the
  // one place they are read on a Mac (docs/google-sync-and-testing.md →
  // Apple Calendar; the iOS side was probed on the simulator).
  it('writes an occurrence changed on its own by its series and slot, at any distance', async (context) => {
    const title = `Solunivo ci series ${String((context.task.result?.retryCount ?? 0) + 1)}`;
    const writable = (await readCalendars(app.userDataDir)).find(
      (calendar) => calendar.accessRole === 'owner',
    );
    expect(writable, 'a writable calendar').toBeDefined();
    // Next week, clear of the event above.
    const start = at(9) + 7 * DAY;
    const series = await Effect.runPromise(
      client.create({
        calendarId: writable!.id,
        event: {
          endUtc: start + HOUR,
          isAllDay: false,
          recurrence: [{ count: 4, freq: 'weekly', interval: 1 }],
          startUtc: start,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          title,
        },
      }),
    );
    created.push(series.id);
    const range = { endUtc: start + 120 * DAY, startUtc: start - DAY };
    /** The series' occurrences as the bridge itself answers them, by slot. */
    const raw = async () =>
      ((await callHelper('calendar.events', range)) as EventsResult).events
        .filter((event) => event.title.startsWith(title))
        .sort((a, b) => (a.occurrenceStartUtc ?? 0) - (b.occurrenceStartUtc ?? 0));
    const slots = (await raw()).map((event) => event.occurrenceStartUtc);
    expect(slots).toHaveLength(4);
    const slot = slots[1]!;
    const ref = { id: series.id, originalStartUtc: slot };

    // Forty days on, further than the bridge looks for a slot.
    const moved = await Effect.runPromise(
      client.update({
        changes: { endUtc: slot + 40 * DAY + HOUR, startUtc: slot + 40 * DAY },
        ref,
        span: 'thisEvent',
      }),
    );
    expect(moved).toMatchObject({ id: series.id, isDetached: true, occurrenceStartUtc: slot });
    // EventKit names it by an identifier of its own; the series id with
    // the slot no longer finds it.
    const own = (await raw()).find((event) => event.occurrenceStartUtc === slot)?.id;
    expect(own?.startsWith(`${series.id}/RID=`), `own identifier: ${String(own)}`).toBe(true);
    await expect(
      callHelper('calendar.update', {
        changes: { title: 'x' },
        id: series.id,
        originalStartUtc: slot,
        span: 'thisEvent',
      }),
    ).rejects.toThrow(/notFound/u);

    // By series and slot it is read, edited and deleted where it sits.
    await Effect.runPromise(
      client.update({ changes: { title: `${title} moved` }, ref, span: 'thisEvent' }),
    );
    expect(await Effect.runPromise(client.occurrence(ref))).toMatchObject({
      id: series.id,
      startUtc: slot + 40 * DAY,
      title: `${title} moved`,
    });
    await Effect.runPromise(client.delete({ ref, span: 'thisEvent' }));
    expect(await Effect.runPromise(client.occurrence(ref))).toBeUndefined();
    expect((await raw()).map((event) => event.occurrenceStartUtc)).toEqual(
      slots.filter((entry) => entry !== slot),
    );

    // The series id alone still names the series once its first occurrence
    // was changed on its own, and a write to it reaches every occurrence.
    await Effect.runPromise(
      client.update({
        changes: { endUtc: slots[0]! + 3 * HOUR, startUtc: slots[0]! + 2 * HOUR },
        ref: { id: series.id, originalStartUtc: slots[0]! },
        span: 'thisEvent',
      }),
    );
    expect((await Effect.runPromise(client.series({ id: series.id }))).rules).toHaveLength(1);
    await Effect.runPromise(
      client.update({
        changes: { location: 'Room 1' },
        ref: { id: series.id },
        span: 'futureEvents',
      }),
    );
    const after = await raw();
    expect(after.map((event) => event.location)).toEqual(['Room 1', 'Room 1', 'Room 1']);
    expect(after[0]).toMatchObject({ isDetached: true, startUtc: slots[0]! + 2 * HOUR });
    // … and once that occurrence is deleted on its own (every call here is
    // a new helper process, so nothing answers from a store's memory).
    await Effect.runPromise(
      client.delete({ ref: { id: series.id, originalStartUtc: slots[0]! }, span: 'thisEvent' }),
    );
    expect((await Effect.runPromise(client.series({ id: series.id }))).rules).toHaveLength(1);
    await Effect.runPromise(
      client.update({
        changes: { location: 'Room 2' },
        ref: { id: series.id },
        span: 'futureEvents',
      }),
    );
    expect((await raw()).map((event) => event.location)).toEqual(['Room 2', 'Room 2']);
    await Effect.runPromise(client.delete({ ref: { id: series.id }, span: 'futureEvents' }));
    expect(await raw()).toEqual([]);
  }, 120_000);
});
