import { Option, Schema } from 'effect';
import type { EventRecord, TaskRecord } from '../types.ts';

/**
 * What a tap on an event reminder opens: one occurrence of an event. Read
 * back from the OS or across IPC, so it is decoded, never trusted.
 */
export const EventNotificationTarget = Schema.Struct({
  accountId: Schema.String,
  /**
   * Set on an invitation's notification only: the stored event its
   * answers go to (the series' master for an occurrence). Its buttons
   * answer it, and it leaves Notification Center once it is answered.
   */
  answerEventId: Schema.optional(Schema.String),
  calendarId: Schema.String,
  eventId: Schema.String,
  kind: Schema.Literal('event'),
  /**
   * An occurrence of a series: its identity once edited, when its id
   * changes from the drawn `<series>__<start>` to Google's instance id.
   */
  originalStartUtc: Schema.optional(Schema.Finite),
  recurringEventId: Schema.optional(Schema.String),
  /** The occurrence's start: which instance of a series, and the day it is on. */
  startUtc: Schema.Finite,
});
export type EventNotificationTarget = typeof EventNotificationTarget.Type;

/** What a tap on a task reminder opens: the task, by its stored identity. */
export const TaskNotificationTarget = Schema.Struct({
  accountId: Schema.String,
  dueDate: Schema.String,
  /** A reminder's own instant, when it has one: what the rule compares then, since the day moves with the zone. */
  dueUtc: Schema.optional(Schema.Finite),
  kind: Schema.Literal('task'),
  listId: Schema.String,
  taskId: Schema.String,
});
export type TaskNotificationTarget = typeof TaskNotificationTarget.Type;

/** What a tap on a notification opens; `kind` tells which. */
export const NotificationTarget = Schema.Union([EventNotificationTarget, TaskNotificationTarget]);
export type NotificationTarget = typeof NotificationTarget.Type;

/** The target naming this occurrence of `event`: what a tap on its reminder opens. */
export const eventNotificationTarget = (
  event: Pick<
    EventRecord,
    'accountId' | 'calendarId' | 'id' | 'originalStartUtc' | 'recurringEventId' | 'startUtc'
  >,
): EventNotificationTarget => ({
  accountId: event.accountId,
  calendarId: event.calendarId,
  eventId: event.id,
  kind: 'event',
  ...(event.recurringEventId === undefined
    ? {}
    : {
        originalStartUtc: event.originalStartUtc ?? event.startUtc,
        recurringEventId: event.recurringEventId,
      }),
  startUtc: event.startUtc,
});

/**
 * The target naming `task` for the notification about its `dueDate`:
 * what a tap on it opens, and what the dismissal rule reads the task
 * back by — the list first, then the id alone, since a move keeps it.
 * The due day tells a stale notification from the task's current one: a
 * repeating reminder checked off advances in place under the same id.
 */
export const taskNotificationTarget = (
  task: Pick<TaskRecord, 'accountId' | 'dueUtc' | 'id' | 'listId'>,
  dueDate: string,
): TaskNotificationTarget => ({
  accountId: task.accountId,
  dueDate,
  ...(task.dueUtc === undefined ? {} : { dueUtc: task.dueUtc }),
  kind: 'task',
  listId: task.listId,
  taskId: task.id,
});

const decodeTarget = Schema.decodeUnknownOption(NotificationTarget);

/** A target from a notification's payload, or undefined when it is not one. */
export const parseNotificationTarget = (value: unknown): NotificationTarget | undefined =>
  Option.getOrUndefined(decodeTarget(value));

/** One local notification the platform sink delivers or schedules. */
export interface PlannedNotification {
  readonly body: string;
  /**
   * Epoch ms after which a delivered notification is no longer worth
   * keeping in Notification Center: a scheduled sink reads it back from
   * the OS and dismisses (an event reminder once the event is over).
   * Absent, it stays until the user clears it (a birthday). Not
   * `expiresAt`, which bounds showing a missed one.
   */
  readonly dismissAt?: number | undefined;
  /**
   * Epoch ms after which a missed notification is no longer worth showing:
   * an immediate sink catching up after sleep fires only while
   * `fireAt <= now < expiresAt`. Each producer sets its own rule — a
   * birthday stays useful all day, "meeting in 10 minutes" does not.
   */
  readonly expiresAt: number;
  /** Epoch ms of delivery. */
  readonly fireAt: number;
  /**
   * The key earlier versions gave this plan, when it differs (an
   * occurrence edited on its own went by Google's instance id): what an
   * immediate sink fired under it stays fired across the update.
   */
  readonly formerKey?: string | undefined;
  /** Stable across runs and unique per producer, so a sink can dedupe. */
  readonly key: string;
  /**
   * Epoch ms from which the plan's subject is known to have existed, as
   * its row or setting records it. An immediate sink that first meets a
   * plan past its moment shows it when this is before the moment (the
   * pull that brought the row landed after a pass; the Mac opened after
   * its sleep) and stays silent when it is not (a task created after its
   * day's notify time, a setting switched on in the afternoon). Absent,
   * only the pass clock decides.
   */
  readonly since?: number | undefined;
  /** What a tap opens; none just brings the app forward (a birthday). */
  readonly target?: NotificationTarget | undefined;
  readonly title: string;
}
