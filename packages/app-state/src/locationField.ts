import { isMappableLocation, type PlaceSuggestion } from '@calendar/core';
import { useEffect, useState } from 'react';
import { usePlacesSearch } from './hooks.ts';
import { movedHighlight, shownHighlight } from './suggestionHighlight.ts';

/** Keystroke → query debounce; one MapKit round trip per pause, not per character. */
const DEBOUNCE_MS = 150;
/** Fewer characters narrow nothing down; the backend enforces the same floor. */
const MIN_QUERY_LENGTH = 3;

export interface LocationFieldOptions {
  readonly location: string;
  /** Resolves and applies a picked row (the editor model's pickPlace). */
  readonly onPick: (suggestion: PlaceSuggestion) => void;
  /**
   * Suggests places for the text it starts with, not only once typed
   * into: the iOS location screen, opened to choose a place. The desktop
   * combobox sits in the form, where its text alone asks for nothing.
   */
  readonly searchesAtOnce?: boolean;
  readonly setLocation: (location: string) => void;
}

/**
 * The location typeahead's state machine, shared by the desktop combobox
 * and the iOS location screen. The input edits the location text directly — free
 * text is always a valid location; a suggestion only adds coordinates.
 * Suggestions appear once the user types (never for the text the editor
 * opened with, unless `searchesAtOnce`), debounced, and not for URLs or meeting links; "stale"
 * rows belong to an earlier query and can be seen but not picked.
 */
export const useLocationField = ({
  location,
  onPick,
  searchesAtOnce = false,
  setLocation,
}: LocationFieldOptions) => {
  const [typing, setTyping] = useState(searchesAtOnce);
  const [query, setQuery] = useState('');
  const [pointed, setPointed] = useState(0);

  const wanted =
    typing && isMappableLocation(location) && location.trim().length >= MIN_QUERY_LENGTH
      ? location
      : '';
  useEffect(() => {
    const timer = setTimeout(() => setQuery(wanted), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [wanted]);

  const search = usePlacesSearch(wanted === '' ? '' : query);
  const suggestions = wanted === '' ? [] : search.places;
  const stale = search.stale || query.trim() !== wanted.trim();
  const highlight = shownHighlight({ count: suggestions.length, pointed, stale });
  const highlighted = suggestions[highlight];

  const setText = (next: string) => {
    setLocation(next);
    setTyping(true);
    setPointed(0);
  };

  const choose = (suggestion: PlaceSuggestion) => {
    setTyping(false);
    setPointed(0);
    onPick(suggestion);
  };

  /** Enter picks the highlighted row; returns whether it consumed the key. */
  const acceptEnter = (): boolean => {
    if (!highlighted) {
      return false;
    }
    choose(highlighted);
    return true;
  };

  const moveHighlight = (delta: 1 | -1) => {
    if (stale || suggestions.length === 0) {
      return;
    }
    setPointed(movedHighlight(highlight, delta, suggestions.length));
  };

  /** The mouse over a row; a dimmed one is not to be picked. */
  const setHighlight = (index: number) => {
    if (!stale) {
      setPointed(index);
    }
  };

  /** Escape / blur: hide the rows and keep the text as typed. */
  const dismiss = () => {
    setTyping(false);
    setPointed(0);
  };

  return {
    acceptEnter,
    choose,
    dismiss,
    highlight,
    highlighted,
    moveHighlight,
    open: suggestions.length > 0,
    setHighlight,
    setText,
    stale,
    suggestions,
  };
};
