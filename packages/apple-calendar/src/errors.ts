import { Schema } from 'effect';
import { CalendarAuthorization } from './protocol.ts';

/** EventKit events access is missing (denied/restricted/not asked yet). */
export class AppleCalendarAccessError extends Schema.TaggedError<
  AppleCalendarAccessError,
  { readonly brand: unique symbol }
>()('AppleCalendarAccessError', {
  authorization: CalendarAuthorization,
}) {}

/** No native calendar bridge on this build/platform (helper missing, module absent, kill switch). */
export class AppleCalendarUnavailableError extends Schema.TaggedError<
  AppleCalendarUnavailableError,
  { readonly brand: unique symbol }
>()('AppleCalendarUnavailableError', {
  message: Schema.String,
}) {}

/** The bridge answered with an error (save failure, unknown id, read-only calendar…). */
export class AppleCalendarRequestError extends Schema.TaggedError<
  AppleCalendarRequestError,
  { readonly brand: unique symbol }
>()('AppleCalendarRequestError', {
  message: Schema.String,
  method: Schema.String,
}) {}

export type AppleCalendarError =
  | AppleCalendarAccessError
  | AppleCalendarRequestError
  | AppleCalendarUnavailableError;

/** The event (or occurrence) is gone — a delete of it has nothing left to do. */
export const isNotFound = (error: AppleCalendarError): boolean =>
  error._tag === 'AppleCalendarRequestError' && error.message.startsWith('notFound:');
