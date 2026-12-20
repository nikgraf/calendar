import { bridgeAnswerText } from '@calendar/core';
import { Schema } from 'effect';
import { CalendarAuthorization } from './protocol.ts';

/** EventKit events access is missing (denied/restricted/not asked yet). */
export class AppleCalendarAccessError extends Schema.TaggedError<
  AppleCalendarAccessError,
  { readonly brand: unique symbol }
>()('AppleCalendarAccessError', {
  authorization: CalendarAuthorization,
}) {
  override readonly message =
    'Solunivo has no access to Apple Calendar. Allow it under Privacy & Security in the system settings.';
}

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
  /** As the bridge gave it, its code in front: `notFound: event ek-1`. */
  answer: Schema.String,
  method: Schema.String,
}) {
  override get message(): string {
    return this.answer.startsWith('notFound: calendar ')
      ? 'This calendar can no longer be found.'
      : this.answer.startsWith('notFound:')
        ? 'This event can no longer be found.'
        : this.answer.startsWith('unsupported: calendar ')
          ? 'This calendar is read-only.'
          : bridgeAnswerText(this.answer);
  }
}

export type AppleCalendarError =
  | AppleCalendarAccessError
  | AppleCalendarRequestError
  | AppleCalendarUnavailableError;

/** The event (or occurrence) is gone — a delete of it has nothing left to do. */
export const isNotFound = (error: AppleCalendarError): boolean =>
  error._tag === 'AppleCalendarRequestError' && error.answer.startsWith('notFound:');
