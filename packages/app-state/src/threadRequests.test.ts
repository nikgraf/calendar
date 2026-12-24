import { describe, expect, it } from 'vite-plus/test';
import {
  beginSearch,
  endSearch,
  letGoBy,
  nextRequest,
  noRequests,
  questionOpens,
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

describe('a question before a write', () => {
  it('lets go of the phrase being read, and names it', () => {
    const requests = noRequests();
    const phrase = nextRequest(requests);
    questionOpens(requests);
    expect(requests.latest).not.toBe(phrase);
    expect(letGoBy(requests, phrase)).toBe('question');
  });

  it('is not why an older phrase went: something else overtook that one', () => {
    const requests = noRequests();
    const older = nextRequest(requests);
    const newer = nextRequest(requests);
    questionOpens(requests);
    expect(letGoBy(requests, older)).toBeUndefined();
    expect(letGoBy(requests, newer)).toBe('question');
  });

  it('is still why a slow phrase went once another question has opened', () => {
    const requests = noRequests();
    const phrase = nextRequest(requests);
    questionOpens(requests);
    questionOpens(requests);
    expect(letGoBy(requests, phrase)).toBe('question');
  });

  it('is told from a change of scope', () => {
    const requests = noRequests();
    const search = beginSearch(requests);
    unscopeSearch(requests);
    questionOpens(requests);
    expect(letGoBy(requests, search)).toBe('scope');
  });

  it('leaves the next phrase alone', () => {
    const requests = noRequests();
    questionOpens(requests);
    const next = nextRequest(requests);
    expect(requests.latest).toBe(next);
    expect(letGoBy(requests, next)).toBeUndefined();
  });
});
