import { describe, expect, it } from 'vite-plus/test';
import { finderRequests, moveFinderContext } from './finderRequests.ts';
import { beginSearch, endSearch, nextRequest } from './threadRequests.ts';

// An answer lands, and ends the wait, only while its number is `latest`.
const instance = { contextKey: 'instance', timeZone: 'Europe/Vienna' };
const series = { ...instance, contextKey: 'series' };
const inTokyo = { ...instance, timeZone: 'Asia/Tokyo' };

describe('the finder when what its slots depend on changes', () => {
  it('still lands a phrase being read, whether the scope or the zone moved', () => {
    for (const moved of [series, inTokyo]) {
      const requests = finderRequests(instance);
      const reading = nextRequest(requests);
      expect(moveFinderContext(requests, moved)).toBe('slots');
      expect(requests.latest).toBe(reading);
    }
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
    nextRequest(requests);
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
    const reading = nextRequest(requests);
    expect(moveFinderContext(requests, inTokyo)).toBe('slots');
    expect(requests.latest).toBe(reading);
  });

  it('drops nothing while the scope and the zone stay the same', () => {
    const requests = finderRequests(instance);
    const search = beginSearch(requests);
    expect(moveFinderContext(requests, { ...instance })).toBe('nothing');
    expect(requests.latest).toBe(search);
  });
});
