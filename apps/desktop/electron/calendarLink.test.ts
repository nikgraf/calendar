import { describe, expect, it } from 'vite-plus/test';
import { calendarOpenArgs } from './calendarLink.ts';

const link = (id: string) => [`ical://ekevent/${id}?method=show&options=more`];
const bare = ['-b', 'com.apple.iCal'];

describe('calendarOpenArgs', () => {
  it('opens the event for every identifier shape EventKit gives', () => {
    // A local event (the probed shape).
    const local = '6C01F667-CD8B-45B5-82F0-A21CB9C429A4:7851B982-D332-47FE-B54F-50A0C7779C97';
    expect(calendarOpenArgs(local)).toEqual(link(local));
    // An invitation's own UID, from Google or a booking service.
    const google = 'E1A2:7k3abc9xyz_20261211T100000Z@google.com';
    expect(calendarOpenArgs(google)).toEqual(link(google));
    // An occurrence changed on its own.
    expect(calendarOpenArgs(`${local}/RID=819547200`)).toEqual(link(`${local}/RID=819547200`));
    // A long Exchange id.
    const exchange = `B2C4:${'040000008200E00074C5B7101A82E008'.repeat(6)}`;
    expect(calendarOpenArgs(exchange)).toEqual(link(exchange));
  });

  it('opens Calendar alone for anything that would change the URL, or no identifier', () => {
    for (const id of ['a?b', 'a#b', 'a%20b', 'a b', '', 'x'.repeat(513), 'a\nb']) {
      expect(calendarOpenArgs(id)).toEqual(bare);
    }
    expect(calendarOpenArgs(undefined)).toEqual(bare);
    expect(calendarOpenArgs(42)).toEqual(bare);
  });
});
