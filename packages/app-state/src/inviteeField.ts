import { emailKey, type AttendeeInput, type Contact } from '@calendar/core';
import { useEffect, useState } from 'react';
import { useBackendMutations, useContactsSearch } from './hooks.ts';
import { movedHighlight, shownHighlight } from './suggestionHighlight.ts';
import { typedGuest } from './typedGuest.ts';

/** Keystroke → query debounce; one rpc per pause, not per character. */
const DEBOUNCE_MS = 150;
/** Suggestions shown at once. */
const SHOWN = 8;

export interface InviteeFieldOptions {
  readonly attendees: ReadonlyArray<AttendeeInput>;
  /** Reads the platform's Contacts permission (preload IPC / Expo module). */
  readonly contactsStatus: () => Promise<string>;
  /** Never removes this address via Backspace (the organizer chip). */
  readonly isProtected?: ((email: string) => boolean) | undefined;
  readonly onAdd: (input: AttendeeInput) => boolean;
  readonly onRemove: (email: string) => void;
  readonly setText: (text: string) => void;
  /** The field's text, held by the editor model: Save counts a whole address in it (`withTypedGuest`). */
  readonly text: string;
}

/**
 * The invitee typeahead's state machine, shared by the desktop combobox
 * and the iOS field: debounced query, suggestions minus the guests
 * already on the list, "stale" rows (still on screen for an earlier
 * query — visible, never auto-picked), the highlight, typed-address
 * acceptance (Enter, comma, blur), Backspace-removes-last-chip, and the
 * Contacts permission ask. The two UIs implemented this separately and
 * the iOS one had none of the debounce, keyboard or stale handling.
 */
export const useInviteeField = ({
  attendees,
  contactsStatus,
  isProtected,
  onAdd,
  onRemove,
  setText: setFieldText,
  text,
}: InviteeFieldOptions) => {
  const [query, setQuery] = useState('');
  // The row pointed at with the arrows or the mouse; null until one is.
  const [pointed, setPointed] = useState<number | null>(null);
  const [permission, setPermission] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { connectContacts } = useBackendMutations();

  useEffect(() => {
    const timer = setTimeout(() => setQuery(text), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [text]);

  const taken = new Set(attendees.map((attendee) => emailKey(attendee.email)));
  // Asks for a row more per guest on the list: the people met most rank
  // first, and on a meeting's own editor they are its guests, filtered
  // out here.
  const search = useContactsSearch(query, SHOWN + taken.size);
  const suggestions = search.contacts
    .filter((contact) => !taken.has(emailKey(contact.email)))
    .slice(0, SHOWN);
  const stale = search.stale || query.trim() !== text.trim();
  // The row Enter takes, and so the one tinted; -1 for none. A whole typed
  // address wins over the first row, never over a row pointed at.
  const highlight = shownHighlight({
    count: suggestions.length,
    pointed: pointed ?? (typedGuest(text) ? -1 : 0),
    stale,
  });
  const highlighted = suggestions[highlight];

  const reset = () => {
    setFieldText('');
    setQuery('');
    setPointed(null);
  };

  const setText = (next: string) => {
    setFieldText(next);
    setPointed(null);
  };

  const choose = (contact: Contact) => {
    onAdd({ displayName: contact.displayName, email: contact.email });
    reset();
  };

  /**
   * Accepts the typed address when it is one; returns whether it did.
   * `typed`: text just entered that has not rendered yet.
   */
  const addTyped = (typed: string = text): boolean => {
    const guest = typedGuest(typed);
    if (guest === undefined) {
      return false;
    }
    onAdd(guest);
    reset();
    return true;
  };

  /** Enter: the highlighted row, if any; otherwise a fully typed address. */
  const acceptEnter = () => {
    if (highlighted) {
      choose(highlighted);
    } else {
      addTyped();
    }
  };

  const moveHighlight = (delta: 1 | -1) => {
    if (stale || suggestions.length === 0) {
      return;
    }
    setPointed(movedHighlight(highlight, delta, suggestions.length));
  };

  /** The mouse over a row. Rows can appear under a resting mouse, so it never outranks a whole address. */
  const setHighlight = (index: number) => {
    if (!stale && !typedGuest(text)) {
      setPointed(index);
    }
  };

  /** Backspace on an empty input removes the last removable chip. */
  const removeLast = (): boolean => {
    const last = attendees.at(-1);
    if (text !== '' || last === undefined) {
      return false;
    }
    if (isProtected?.(last.email)) {
      return false;
    }
    onRemove(last.email);
    return true;
  };

  const loadPermission = async () => {
    setPermission(await contactsStatus());
  };

  const allow = async () => {
    setBusy(true);
    try {
      const result = await connectContacts(undefined);
      setPermission(result.granted ? 'authorized' : await contactsStatus());
    } catch {
      setPermission(await contactsStatus());
    } finally {
      setBusy(false);
    }
  };

  return {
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
  };
};
