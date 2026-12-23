import { GeoLocation } from '@calendar/core';
import { describe, expect, it } from 'vite-plus/test';
import { keptAsSaid, latestWord, locationToLookUp, pinOfPick } from './editorLocation.ts';

const figl = GeoLocation.make({ lat: 48.2, lng: 16.37, source: 'Figlmüller' });

describe('locationToLookUp', () => {
  it('looks up the text given, not one typed, pinned, or kept as said', () => {
    const given = { asSaid: '', geo: undefined, given: 'Figlmüller', location: 'Figlmüller' };
    expect(locationToLookUp(given)).toBe('Figlmüller');
    expect(locationToLookUp({ ...given, location: 'Figlmüller Lugeck' })).toBe('');
    expect(locationToLookUp({ ...given, geo: figl })).toBe('');
    const link = 'https://meet.example.com/abc';
    expect(locationToLookUp({ ...given, given: link, location: link })).toBe('');
    // Review: "As said" held only until the next turn gave the text again.
    expect(locationToLookUp({ ...given, asSaid: 'figlmüller' })).toBe('');
    // Another text given after it is looked up as any.
    expect(
      locationToLookUp({ ...given, asSaid: 'Figlmüller', given: 'Lugeck', location: 'Lugeck' }),
    ).toBe('Lugeck');
    expect(keptAsSaid('', '')).toBe(false);
  });
});

describe('latestWord', () => {
  it('lets a pick stand until a later word, and the later one then', () => {
    // Review: a pick answered after "As said" put the pin back on the same text.
    const word = latestWord();
    const pick = word.speak();
    expect(word.stands(pick)).toBe(true);
    const kept = word.speak();
    expect(word.stands(pick)).toBe(false);
    expect(word.stands(kept)).toBe(true);
  });
});

describe('pinOfPick', () => {
  it('takes no other text of its own pin', () => {
    const answer = { geo: undefined, location: 'Figlmüller', resolved: figl, stands: true };
    const lugeck = GeoLocation.make({ lat: 48.21, lng: 16.38, source: 'Lugeck' });
    expect(pinOfPick(answer)).toBe(figl);
    // The form went on to another draft: the answer took that one's own pin.
    expect(pinOfPick({ ...answer, geo: lugeck, location: 'Lugeck' })).toBeUndefined();
    // Typed on meanwhile: kept, and it counts once the picked text is back.
    expect(pinOfPick({ ...answer, geo: lugeck, location: 'Figlmüller, Room 2' })).toBe(figl);
    // Another place picked under the same name.
    const older = GeoLocation.make({ lat: 47, lng: 15, source: 'Figlmüller' });
    expect(pinOfPick({ ...answer, geo: older })).toBe(figl);
    expect(pinOfPick({ ...answer, stands: false })).toBeUndefined();
    expect(pinOfPick({ ...answer, resolved: null })).toBeUndefined();
  });
});
