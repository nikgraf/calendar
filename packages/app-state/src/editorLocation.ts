import {
  type GeoLocation,
  geoMatches,
  isMappableLocation,
  normalizeLocationKey,
} from '@calendar/core';

/**
 * Whether the location reads the text kept "as said" — the user declined
 * the places found for it (`keepLocationText`), so it has no pin and
 * none is looked up for it. Kept with the draft (`DraftExtras.
 * locationAsSaid`): a turn that leaves the text alone re-gives it to the
 * form, and so does coming back to the draft.
 */
export const keptAsSaid = (asSaid: string, location: string): boolean =>
  asSaid !== '' && normalizeLocationKey(asSaid) === normalizeLocationKey(location);

/**
 * The text to look up for the map without a pick: the one the editor
 * was given (opened with, or a phrase set) while the field still reads
 * it and holds no coordinates for it. Never a text typed by hand (the
 * picker geocodes), never one kept as said.
 */
export const locationToLookUp = ({
  asSaid,
  geo,
  given,
  location,
}: {
  readonly asSaid: string;
  readonly geo: GeoLocation | undefined;
  readonly given: string;
  readonly location: string;
}): string =>
  location === given &&
  !geoMatches(geo, location) &&
  isMappableLocation(location) &&
  !keptAsSaid(asSaid, location)
    ? location
    : '';

/**
 * The pin a pick's late answer leaves on the form: none once a later word
 * was said (a chip or "As said" pressed since: the same text, maybe, but
 * no pin), nor when the field reads another text by then that has a pin
 * of its own (another draft's or step's), which the answer would take the
 * place of. Over any other text it is kept: it counts again once the
 * picked text is back.
 */
export const pinOfPick = ({
  geo,
  location,
  resolved,
  stands,
}: {
  /** The pin the form holds now. */
  readonly geo: GeoLocation | undefined;
  /** What the field reads now. */
  readonly location: string;
  readonly resolved: GeoLocation | null;
  /** The pick is still the last word on the place (`EventForm.pick`). */
  readonly stands: boolean;
}): GeoLocation | undefined =>
  resolved !== null && stands && (geoMatches(resolved, location) || !geoMatches(geo, location))
    ? resolved
    : undefined;
