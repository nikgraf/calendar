import { emailKey, isValidEmail, type AttendeeInput } from '@calendar/core';

/** The guest the invitee field's text names once it is a whole address, a closing comma aside. */
export const typedGuest = (text: string): AttendeeInput | undefined => {
  const email = text.trim().replace(/,$/, '').trim();
  return isValidEmail(email) ? { email } : undefined;
};

/**
 * The guest list with a whole address still in the field on it: what
 * Save writes. The field turns the address into a chip on Return, a
 * comma or blur, and the iPhone's Save button takes no focus, so none of
 * them has to come first.
 */
export const withTypedGuest = (
  attendees: ReadonlyArray<AttendeeInput>,
  text: string,
): ReadonlyArray<AttendeeInput> => {
  const typed = typedGuest(text);
  return typed === undefined ||
    attendees.some((attendee) => emailKey(attendee.email) === emailKey(typed.email))
    ? attendees
    : [...attendees, typed];
};
