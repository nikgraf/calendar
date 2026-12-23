import { describe, expect, it } from 'vite-plus/test';
import {
  beginSearch,
  endSearch,
  nextRequest,
  noRequests,
  unscopeSearch,
} from './threadRequests.ts';

describe('a change of scope', () => {
  it('leaves a change alone that overtook a search still out', () => {
    const requests = noRequests();
    // "find an hour tomorrow", taken back as more was said, then read
    // again as "find an hour tomorrow and call it Planning": a rename.
    const search = beginSearch(requests);
    nextRequest(requests);
    const change = nextRequest(requests);
    expect(unscopeSearch(requests)).toBe(false);
    expect(requests.latest).toBe(change);
    expect(requests.unscoped).not.toBe(search);
  });

  it('lets go of the search the thread waits for, and names it', () => {
    const requests = noRequests();
    const search = beginSearch(requests);
    expect(unscopeSearch(requests)).toBe(true);
    expect(requests.latest).not.toBe(search);
    expect(requests.unscoped).toBe(search);
  });

  it('lets go of a search that overtook an older one, also once the older one ended', () => {
    const requests = noRequests();
    const older = beginSearch(requests);
    nextRequest(requests);
    const newer = beginSearch(requests);
    endSearch(requests, older);
    expect(unscopeSearch(requests)).toBe(true);
    expect(requests.unscoped).toBe(newer);
  });

  it('lets go of nothing before a search, or once it is over', () => {
    const requests = noRequests();
    expect(unscopeSearch(requests)).toBe(false);
    const search = beginSearch(requests);
    endSearch(requests, search);
    expect(unscopeSearch(requests)).toBe(false);
    expect(requests.latest).toBe(search);
  });
});
