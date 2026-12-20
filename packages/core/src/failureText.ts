import { format } from 'effect/Formatter';

/**
 * A failure value as one line for a log: an Error as its own string
 * ("Name: message"), a string as it is, anything else as Effect formats
 * it. Never `[object Object]`, which `String()` gives for a plain object
 * (a rejection's or a cause's value is anything at all). What a person
 * reads is `errorMessage`.
 */
export const failureText = (value: unknown): string =>
  value instanceof Error ? String(value) : typeof value === 'string' ? value : format(value);

/**
 * What a failure says to the person it happened to: an Error's message,
 * never its name ("core/BackendError: …"). An Error without a message has
 * only its name, so it reads as "Something went wrong.": one that people
 * can meet gets a message of its own.
 */
export const errorMessage = (value: unknown): string =>
  value instanceof Error ? value.message || 'Something went wrong.' : failureText(value);
