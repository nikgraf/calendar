import { useAccounts, useInviteeField } from '@calendar/app-state';
import {
  emailKey,
  isValidEmail,
  nameWithAddress,
  type Attendee,
  type AttendeeInput,
  type Contact,
} from '@calendar/core';
import { useEffect, useId, useState } from 'react';
import { CONTROL_FACE_CLASS } from '../ui/buttonStyles.ts';
import { SuggestionList } from './SuggestionList.tsx';

const STATUS_DOT: Record<Attendee['responseStatus'], string> = {
  accepted: 'bg-success',
  declined: 'bg-danger',
  needsAction: 'bg-hairline-strong',
  tentative: 'bg-warning',
};

/** A permission that could not be read offers nothing to ask for here, as on iOS; Settings says why. */
const contactsStatus = (): Promise<string> =>
  window.calendarBridge.contactsStatus().catch(() => 'unavailable');

/** The address book a suggestion is saved in; none for Google's "other contacts" and guests met. */
const sourceLabel = (contact: Contact): string =>
  contact.source === 'device'
    ? 'Contacts'
    : contact.source === 'google' && !contact.isOtherContact
      ? 'Google'
      : '';

/**
 * Guest chips + a typeahead over device and Google contacts and the
 * people on a year of events. Hand-rolled (no UI library in the repo):
 * the listbox is absolutely positioned under the input, ArrowUp/Down move
 * the highlight, Enter takes the highlight or the typed address, comma
 * and blur take a typed address, Backspace pressed on an empty input
 * removes the last chip, Escape closes the list without closing the editor. The
 * state machine is useInviteeField, shared with the iOS field.
 */
export function InviteeCombobox({
  attendees,
  attendeeStatus,
  onAdd,
  onRemove,
  setText: setGuestText,
  text: guestText,
}: {
  attendees: ReadonlyArray<AttendeeInput>;
  attendeeStatus: (email: string) => Attendee | undefined;
  onAdd: (input: AttendeeInput) => boolean;
  onRemove: (email: string) => void;
  setText: (text: string) => void;
  text: string;
}) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const accounts = useAccounts();
  const googleContactsEnabled = accounts.some(
    (account) => account.provider === 'google' && account.contactsEnabled,
  );
  const {
    acceptEnter,
    addTyped,
    allow,
    busy,
    choose,
    highlight,
    highlighted,
    loadPermission,
    moveHighlight,
    permission,
    removeLast,
    setHighlight,
    setText,
    stale,
    suggestions,
    text,
  } = useInviteeField({
    attendees,
    contactsStatus,
    isProtected: (email) => attendeeStatus(email)?.isOrganizer === true,
    onAdd,
    onRemove,
    setText: setGuestText,
    text: guestText,
  });

  useEffect(() => {
    if (open && permission === null) {
      void loadPermission();
    }
  }, [open, permission, loadPermission]);

  const showList = open && (text.trim() !== '' || permission === 'notDetermined');
  const footer =
    permission === 'notDetermined' ? (
      <button
        className="w-full px-3 py-2 text-left text-xs font-medium text-primary hover:bg-surface-subtle"
        disabled={busy}
        onClick={() => void allow()}
        onMouseDown={(mouseEvent) => mouseEvent.preventDefault()}
        type="button"
      >
        Allow access to Contacts to suggest people from your address book
      </button>
    ) : permission === 'denied' ? (
      <p className="px-3 py-2 text-xs text-ink-secondary">
        Contacts access is off — System Settings › Privacy &amp; Security › Contacts
      </p>
    ) : !googleContactsEnabled && accounts.some((account) => account.provider === 'google') ? (
      <p className="px-3 py-2 text-xs text-ink-secondary">
        Re-add your Google account to search Google contacts
      </p>
    ) : null;

  return (
    <div className="relative">
      <div className="flex flex-wrap items-center gap-1 rounded-control bg-fill px-2 py-1 has-[input:focus]:focus-ring">
        {attendees.map((attendee) => {
          const status = attendeeStatus(attendee.email);
          return (
            <span
              className={`inline-flex max-w-full items-center gap-1 rounded-md px-2 py-0.5 text-xs ${CONTROL_FACE_CLASS}`}
              data-invitee={attendee.email}
              key={emailKey(attendee.email)}
              title={`${attendee.email}${status ? ` · ${status.responseStatus}` : ''}`}
            >
              <span
                className={`inline-block size-1.5 shrink-0 rounded-full ${STATUS_DOT[status?.responseStatus ?? 'needsAction']}`}
              />
              <span className="min-w-0 truncate select-text">{nameWithAddress(attendee)}</span>
              {status?.isOrganizer ? (
                <span className="text-ink-secondary">organizer</span>
              ) : (
                <button
                  aria-label={`Remove ${attendee.email}`}
                  className="ml-0.5 text-ink-secondary hover:text-ink-secondary"
                  onClick={() => onRemove(attendee.email)}
                  type="button"
                >
                  ×
                </button>
              )}
            </span>
          );
        })}
        <input
          aria-activedescendant={showList && highlighted ? `${listId}-${highlight}` : undefined}
          aria-autocomplete="list"
          aria-controls={listId}
          aria-expanded={showList}
          aria-label="Invitees"
          autoComplete="off"
          className="min-w-32 flex-1 bg-transparent px-1 py-0.5 text-sm outline-none"
          onBlur={() => {
            addTyped();
            setOpen(false);
          }}
          onChange={(changeEvent) => {
            setText(changeEvent.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(keyEvent) => {
            if (keyEvent.nativeEvent.isComposing) {
              // An input method's keys (Japanese, Chinese) are its own: Return
              // takes its word, not the highlighted guest. The app would leave
              // the editor on Escape.
              if (keyEvent.key === 'Escape') {
                keyEvent.stopPropagation();
              }
            } else if (keyEvent.key === 'ArrowDown') {
              keyEvent.preventDefault();
              moveHighlight(1);
            } else if (keyEvent.key === 'ArrowUp') {
              keyEvent.preventDefault();
              moveHighlight(-1);
            } else if (keyEvent.key === 'Enter') {
              keyEvent.preventDefault();
              if (showList) {
                acceptEnter();
              } else {
                addTyped();
              }
            } else if (keyEvent.key === ',') {
              if (addTyped()) {
                keyEvent.preventDefault();
              }
            } else if (keyEvent.key === 'Escape' && showList) {
              keyEvent.stopPropagation();
              setOpen(false);
            } else if (keyEvent.key === 'Backspace' && !keyEvent.repeat) {
              // Held to clear the text, it stops at the guests.
              removeLast();
            }
          }}
          placeholder={attendees.length === 0 ? 'Add guests' : ''}
          role="combobox"
          value={text}
        />
      </div>
      {showList ? (
        <SuggestionList
          highlight={highlight}
          itemKey={(contact) => contact.id}
          items={suggestions}
          listId={listId}
          onChoose={choose}
          renderItem={(contact) => (
            <>
              <span>{contact.displayName ?? contact.email}</span>
              {contact.displayName ? (
                <span className="truncate text-xs text-ink-secondary">{contact.email}</span>
              ) : null}
              <span className="ml-auto text-[10px] text-ink-secondary/70 uppercase">
                {sourceLabel(contact)}
              </span>
            </>
          )}
          setHighlight={setHighlight}
          stale={stale}
        >
          {suggestions.length === 0 && text.trim() !== '' ? (
            <p className="px-3 py-1.5 text-xs text-ink-secondary">
              {isValidEmail(text) ? 'Press Enter to invite this address' : 'No matches'}
            </p>
          ) : null}
          {footer}
        </SuggestionList>
      ) : null}
    </div>
  );
}
