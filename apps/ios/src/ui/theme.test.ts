import { type EventRecord, eventTint, mixHex, THEMES } from '@calendar/core';
import { describe, expect, it, vi } from 'vite-plus/test';

const reply = vi.hoisted(() => ({ awaiting: false }));
vi.mock('react-native', () => ({ useColorScheme: () => 'light' }));
vi.mock('@calendar/app-state', () => ({ useAwaitingReply: () => () => reply.awaiting }));

// Called as a plain function: with the mocks above there is no render.
const { useEventColors } = await import('./theme.ts');

const HEX = '#0097a7';
const tint = eventTint(HEX, 'light');
const colors = THEMES.light;

const invited = (responseStatus: 'accepted' | 'declined' | 'needsAction') =>
  ({
    accountId: 'a1',
    attendees: [
      { email: 'organizer@example.com', responseStatus: 'accepted' },
      { email: 'me@example.com', isSelf: true, responseStatus },
    ],
    calendarId: 'c1',
    status: 'confirmed',
  }) as unknown as EventRecord;

describe('useEventColors', () => {
  it('draws an event the user goes to in its calendar tint', () => {
    reply.awaiting = false;
    expect(useEventColors(invited('accepted'), HEX)).toEqual({
      ...tint,
      awaiting: false,
      declined: false,
      line: tint.fill,
      struck: null,
    });
  });

  it('draws a declined event paler, in secondary text, and says its title is struck', () => {
    reply.awaiting = false;
    const drawn = useEventColors(invited('declined'), HEX);
    expect(drawn).toEqual({
      ...tint,
      awaiting: false,
      declined: true,
      fill: mixHex(tint.fill, colors.canvas, 0.45),
      // A line has no title to strike through: it takes the stronger color.
      line: mixHex(tint.edge, colors.canvas, 0.45),
      struck: { textDecorationLine: 'line-through' },
      text: colors['text-secondary'],
    });
    // A color of its own, not the calendar's fill seen through an opacity.
    expect(drawn.fill).not.toBe(tint.fill);
    expect(drawn.line).not.toBe(drawn.fill);
  });

  it('keeps the text of an invitation awaiting a reply at full strength', () => {
    reply.awaiting = true;
    expect(useEventColors(invited('needsAction'), HEX)).toEqual({
      ...tint,
      awaiting: true,
      declined: false,
      fill: mixHex(tint.fill, colors.canvas, 0.45),
      line: mixHex(tint.fill, colors.canvas, 0.45),
      struck: null,
    });
  });

  it('leaves an event someone else declined as it is', () => {
    reply.awaiting = false;
    const event = {
      ...invited('accepted'),
      attendees: [
        { email: 'guest@example.com', responseStatus: 'declined' },
        { email: 'me@example.com', isSelf: true, responseStatus: 'accepted' },
      ],
    } as unknown as EventRecord;
    expect(useEventColors(event, HEX).declined).toBe(false);
  });
});
