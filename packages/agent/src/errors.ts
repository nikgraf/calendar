import { isRecord } from '@calendar/core';
import { Schema } from 'effect';
import { DeniedReason } from './policy.ts';

/**
 * The item does not exist — or lives somewhere the agent has no grant
 * for. The two are deliberately indistinguishable: a denial would confirm
 * that a hidden calendar or event is there.
 */
export class AgentNotFoundError extends Schema.TaggedError<
  AgentNotFoundError,
  { readonly brand: unique symbol }
>()('NotFound', {
  what: Schema.String,
}) {}

export class AgentPermissionDeniedError extends Schema.TaggedError<
  AgentPermissionDeniedError,
  { readonly brand: unique symbol }
>()('PermissionDenied', {
  message: Schema.String,
  /** `userDenied`: the user turned an ask-first request down in the app. */
  reason: Schema.Union([Schema.Literals(['contacts', 'userDenied']), DeniedReason]),
}) {}

export class AgentInvalidInputError extends Schema.TaggedError<
  AgentInvalidInputError,
  { readonly brand: unique symbol }
>()('InvalidInput', {
  message: Schema.String,
}) {}

/** The provider cannot hold a field the agent sent — reported, never dropped. */
export class AgentUnsupportedError extends Schema.TaggedError<
  AgentUnsupportedError,
  { readonly brand: unique symbol }
>()('Unsupported', {
  field: Schema.String,
  provider: Schema.String,
}) {}

/** Too many calls, or too many requests waiting for approval. */
export class AgentLimitError extends Schema.TaggedError<
  AgentLimitError,
  { readonly brand: unique symbol }
>()('RateLimited', {
  message: Schema.String,
}) {}

/** Anything else the backend refused or failed at; `tag` is the backend error's tag. */
export class AgentFailedError extends Schema.TaggedError<
  AgentFailedError,
  { readonly brand: unique symbol }
>()('Failed', {
  message: Schema.String,
  tag: Schema.String,
}) {}

export type AgentError =
  | AgentFailedError
  | AgentInvalidInputError
  | AgentLimitError
  | AgentNotFoundError
  | AgentPermissionDeniedError
  | AgentUnsupportedError;

/**
 * What crosses the socket and is stored with a failed request. `code` is
 * an AgentError tag when this build wrote it; a row a newer build stored
 * may carry one this build does not know.
 */
export interface AgentErrorJson {
  readonly code: string;
  readonly message: string;
}

export const agentErrorJson = (error: AgentError): AgentErrorJson => {
  switch (error._tag) {
    case 'NotFound': {
      return { code: error._tag, message: `${error.what} not found.` };
    }
    case 'Unsupported': {
      return {
        code: error._tag,
        message: `The ${error.provider} provider cannot store "${error.field}". Nothing was written.`,
      };
    }
    case 'Failed':
    case 'InvalidInput':
    case 'PermissionDenied':
    case 'RateLimited': {
      return { code: error._tag, message: error.message };
    }
  }
};

/** A stored failure back as the error the agent's call fails with. */
export const agentErrorFromJson = (json: AgentErrorJson): AgentError => {
  switch (json.code) {
    case 'InvalidInput': {
      return AgentInvalidInputError.make({ message: json.message });
    }
    case 'RateLimited': {
      return AgentLimitError.make({ message: json.message });
    }
    case 'PermissionDenied': {
      return AgentPermissionDeniedError.make({ message: json.message, reason: 'level' });
    }
    case 'Failed':
    case 'NotFound':
    case 'Unsupported':
    default: {
      // NotFound and Unsupported render their own message from fields the
      // stored form no longer has; keep the stored text verbatim instead.
      // `default` takes a code a newer build stored: the store checks only
      // that it is a string.
      return AgentFailedError.make({ message: json.message, tag: json.code });
    }
  }
};

const tagOf = (error: unknown): string =>
  typeof error === 'object' && error !== null && '_tag' in error && typeof error._tag === 'string'
    ? error._tag
    : 'UnknownError';

const AGENT_TAGS: ReadonlySet<string> = new Set([
  'Failed',
  'InvalidInput',
  'NotFound',
  'PermissionDenied',
  'RateLimited',
  'Unsupported',
]);

const isAgentError = (error: unknown): error is AgentError => AGENT_TAGS.has(tagOf(error));

/** A text field of a failure that crossed as a plain object; `unknown` when it is not text. */
const textField = (fields: Readonly<Record<string, unknown>>, key: string): string => {
  const value = fields[key];
  return typeof value === 'string' ? value : 'unknown';
};

/** Used both before approval and when a changed series refuses the approved write. */
export const recurringSplitError = (): AgentInvalidInputError =>
  AgentInvalidInputError.make({
    message:
      'A following edit must start on the repeat rule, not an extra date. Use scope "instance" or "series".',
  });

/**
 * A failure's own message, as an agent may read it: an Error's, a
 * string's, or a plain object's text `message`; empty for anything else.
 * Never the value spelled out: its fields could name what the agent's
 * grant hides.
 */
export const failureMessage = (error: unknown): string =>
  error instanceof Error
    ? error.message
    : typeof error === 'string'
      ? error
      : isRecord(error) && typeof error['message'] === 'string'
        ? error['message']
        : '';

/**
 * Backend failures as an agent sees them. Typed backend errors keep their
 * meaning; the rest carry the backend tag and no internals beyond the
 * error's own message.
 */
export const toAgentError = (error: unknown): AgentError => {
  if (isAgentError(error)) {
    return error;
  }
  const tag = tagOf(error);
  const fields: Readonly<Record<string, unknown>> = isRecord(error) ? error : {};
  switch (tag) {
    case 'UnsupportedForProviderError': {
      return AgentUnsupportedError.make({
        field: textField(fields, 'field'),
        provider: textField(fields, 'provider'),
      });
    }
    case 'EventNotFoundError': {
      return AgentNotFoundError.make({ what: 'Event' });
    }
    case 'TaskNotFoundError': {
      return AgentNotFoundError.make({ what: 'Task' });
    }
    case 'TaskListNotFoundError': {
      return AgentNotFoundError.make({ what: 'Task list' });
    }
    case 'RecurringEditUnsupportedError': {
      return AgentInvalidInputError.make({
        message:
          'This ref names a recurring series; list the events again and use the ref of an occurrence together with `scope`.',
      });
    }
    case 'RecurringSplitUnsupportedError': {
      return recurringSplitError();
    }
    case 'NotAttendeeError': {
      return AgentInvalidInputError.make({
        message: 'The user is not on the guest list of this event, so there is no RSVP to change.',
      });
    }
    default: {
      const message = failureMessage(error);
      return AgentFailedError.make({ message: message === '' ? tag : message, tag });
    }
  }
};
