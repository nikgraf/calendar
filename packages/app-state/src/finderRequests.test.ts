import { describe, expect, it } from 'vite-plus/test';
import {
  beginReading,
  endReading,
  errorAfterMove,
  finderRequests,
  moveFinderContext,
  ZONE_MOVED,
} from './finderRequests.ts';
import { beginSearch, endSearch, nextRequest } from './threadRequests.ts';

// An answer lands, and ends the wait, only while its number is `latest`.
const instance = { contextKey: 'instance', timeZone: 'Europe/Vienna' };
const series = { ...instance, contextKey: 'series' };
const inTokyo = { ...instance, timeZone: 'Asia/Tokyo' };

describe('the finder when what its slots depend on changes', () => {
  it('still lands a phrase being read when the scope moved', () => {
    const requests = finderRequests(instance);
    const reading = beginReading(requests);
    expect(moveFinderContext(requests, series)).toBe('slots');
    expect(requests.latest).toBe(reading);
  });

  it('lets go of a phrase being read when the zone moved, and names it', () => {
    // "Tomorrow", read at 20:00 UTC, is today in Tokyo.
    const requests = finderRequests(instance);
    const reading = beginReading(requests);
    expect(moveFinderContext(requests, inTokyo)).toBe('reading');
    expect(requests.latest).not.toBe(reading);
  });

  it('names no reading that is over, or that something else overtook', () => {
    const over = finderRequests(instance);
    endReading(over, beginReading(over));
    expect(moveFinderContext(over, inTokyo)).toBe('slots');
    const overtaken = finderRequests(instance);
    beginReading(overtaken);
    const next = nextRequest(overtaken);
    expect(moveFinderContext(overtaken, inTokyo)).toBe('slots');
    expect(overtaken.latest).toBe(next);
  });

  it('lets go of a search still out, whether the scope or the zone moved', () => {
    for (const moved of [series, inTokyo]) {
      const requests = finderRequests(instance);
      const search = beginSearch(requests);
      expect(moveFinderContext(requests, moved)).toBe('search');
      expect(requests.latest).not.toBe(search);
    }
  });

  it('drops the slots on show once their search is over', () => {
    for (const moved of [series, inTokyo]) {
      const requests = finderRequests(instance);
      endSearch(requests, beginSearch(requests));
      expect(moveFinderContext(requests, moved)).toBe('slots');
    }
  });

  it('lets go of the search that follows a phrase read through an earlier change', () => {
    const requests = finderRequests(instance);
    beginReading(requests);
    moveFinderContext(requests, series);
    // The phrase landed: its constraints overtake the reading, then Search.
    nextRequest(requests);
    const search = beginSearch(requests);
    expect(moveFinderContext(requests, { ...series, timeZone: 'Asia/Tokyo' })).toBe('search');
    expect(requests.latest).not.toBe(search);
  });

  it('keeps a phrase read after a search was let go of, while that search is still out', () => {
    const requests = finderRequests(instance);
    beginSearch(requests);
    moveFinderContext(requests, series);
    const reading = beginReading(requests);
    expect(moveFinderContext(requests, instance)).toBe('slots');
    expect(requests.latest).toBe(reading);
  });

  it('keeps asking for the phrase again through a second move, and drops any other error', () => {
    const requests = finderRequests(instance);
    beginReading(requests);
    const asked = errorAfterMove(moveFinderContext(requests, inTokyo), null);
    expect(asked).toBe(ZONE_MOVED);
    // Back to the old zone, then another scope, before the phrase is read again.
    const back = errorAfterMove(moveFinderContext(requests, instance), asked);
    expect(back).toBe(ZONE_MOVED);
    expect(errorAfterMove(moveFinderContext(requests, series), back)).toBe(ZONE_MOVED);
    expect(errorAfterMove(moveFinderContext(requests, instance), 'No free slots')).toBeNull();
  });

  it('drops nothing while the scope and the zone stay the same', () => {
    const requests = finderRequests(instance);
    const search = beginSearch(requests);
    expect(moveFinderContext(requests, { ...instance })).toBe('nothing');
    expect(requests.latest).toBe(search);
  });
});
