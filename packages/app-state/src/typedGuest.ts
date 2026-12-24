import { emailKey, isValidEmail, type AttendeeInput } from '@calendar/core';

/** The guest the invitee field's text names once it is a whole address, a closing comma aside. */
export const typedGuest = (text: string): AttendeeInput | undefined => {
  const email = text.trim().replace(/,$/, '').trim();
  return isValidEmail(email) ? { email } : undefined;
};

const holds = (attendees: ReadonlyArray<AttendeeInput>, guest: AttendeeInput): boolean =>
  attendees.some((attendee) => emailKey(attendee.email) === emailKey(guest.email));

/**
 * The guests and the field's text once an answer or an Undo changed the
 * draft under someone typing. The thread read a whole address in the
 * field as a guest, but it may be the start of a longer one
 * ("anna@example.co" on the way to ".com"): it stays text and makes no
 * chip. One the list no longer has was undone, so its text goes.
 */
export const keepTyping = ({
  chips,
  restored,
  text,
}: {
  /** The guests the form showed as chips. */
  readonly chips: ReadonlyArray<AttendeeInput>;
  /** The guests the thread gives back. */
  readonly restored: ReadonlyArray<AttendeeInput>;
  readonly text: string;
}): { readonly attendees: ReadonlyArray<AttendeeInput>; readonly text: string } => {
  const typed = typedGuest(text);
  if (typed === undefined) {
    return { attendees: restored, text };
  }
  if (!holds(restored, typed)) {
    return { attendees: restored, text: '' };
  }
  return {
    attendees: holds(chips, typed)
      ? restored
      : restored.filter((attendee) => emailKey(attendee.email) !== emailKey(typed.email)),
    text,
  };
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
  return typed === undefined || holds(attendees, typed) ? attendees : [...attendees, typed];
};
