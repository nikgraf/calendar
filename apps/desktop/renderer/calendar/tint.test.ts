import { type EventRecord, eventTint } from '@calendar/core';
import { describe, expect, it } from 'vite-plus/test';
import { eventLook, lookColors } from './tint.ts';

const tint = eventTint('#0097a7', 'light');

const invited = (responseStatus: 'accepted' | 'declined') =>
  ({
    attendees: [
      { email: 'guest@example.com', responseStatus: 'declined' },
      { email: 'me@example.com', isSelf: true, responseStatus },
    ],
    status: 'confirmed',
  }) as unknown as EventRecord;

describe('eventLook', () => {
  it('reads a decline from the user’s own entry, not from another guest’s', () => {
    expect(eventLook(invited('declined'), false).declined).toBe(true);
    expect(eventLook(invited('accepted'), false).declined).toBe(false);
  });
});

describe('lookColors', () => {
  const plain = eventLook(invited('accepted'), false);

  it('draws an event the user goes to in its calendar tint', () => {
    expect(lookColors(tint, plain)).toEqual({
      fill: tint.fill,
      line: tint.fill,
      text: tint.text,
    });
  });

  it('draws a declined event paler and in secondary text, as colors of its own', () => {
    const drawn = lookColors(tint, eventLook(invited('declined'), false));
    expect(drawn.fill).toContain(`color-mix(in srgb, ${tint.fill} 45%`);
    expect(drawn.text).toBe('var(--text-secondary)');
  });

  it('draws a declined line in the stronger color: it has no title to strike through', () => {
    const drawn = lookColors(tint, eventLook(invited('declined'), false));
    expect(drawn.line).toContain(`color-mix(in srgb, ${tint.edge} 45%`);
    const awaiting = lookColors(tint, { ...plain, awaiting: true });
    expect(awaiting.line).toBe(awaiting.fill);
  });

  it('gives an invitation awaiting a reply the same fill, its text at full strength', () => {
    const awaiting = lookColors(tint, { ...plain, awaiting: true });
    expect(awaiting.fill).toBe(lookColors(tint, { ...plain, declined: true }).fill);
    expect(awaiting.text).toBe(tint.text);
  });
});
