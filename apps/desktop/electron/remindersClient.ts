import { readFileSync } from 'node:fs';
import {
  makeFakeRemindersClient,
  ReminderJson,
  ReminderListJson,
  RemindersClient,
  remindersClientFrom,
  type RemindersClientShape,
} from '@calendar/reminders';
import { Layer, Schema } from 'effect';
import { afterHold } from './eventKitHold.ts';
import { helperTransport } from './helperProcess.ts';

const RemindersFixture = Schema.Struct({
  lists: Schema.optionalKey(Schema.Array(ReminderListJson)),
  reminders: Schema.optionalKey(Schema.Array(ReminderJson)),
});

const fixtureClient = (): RemindersClientShape | undefined => {
  const path = process.env['CALENDAR_REMINDERS_FIXTURE'];
  if (process.env['CALENDAR_REMINDERS'] !== 'fixture' || !path) {
    return undefined;
  }
  const fixture: unknown = JSON.parse(readFileSync(path, 'utf8'));
  // A file of another shape stops the launch, as one that is no JSON does.
  Schema.asserts(RemindersFixture, fixture);
  const client = makeFakeRemindersClient({ ...fixture, authorization: 'fullAccess' }).client;
  // Its writes wait while a spec holds them (eventKitHold.ts).
  return {
    ...client,
    create: (params) => afterHold(client.create(params)),
    delete: (params) => afterHold(client.delete(params)),
    setCompleted: (params) => afterHold(client.setCompleted(params)),
    update: (params) => afterHold(client.update(params)),
  };
};

/**
 * RemindersClient over the Swift helper: every `reminders.*` method is one
 * stdio request. Without a helper binary (a dev checkout that never ran
 * build:helper) the client reports 'unavailable' instead of failing
 * spawn on every sync tick; see helperTransport for the kill switch.
 */
export const desktopRemindersClient: RemindersClientShape =
  fixtureClient() ?? remindersClientFrom(helperTransport('CALENDAR_REMINDERS'));

export const desktopRemindersLayer: Layer.Layer<RemindersClient> = Layer.succeed(
  RemindersClient,
  desktopRemindersClient,
);
