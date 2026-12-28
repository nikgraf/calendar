import type { VoiceState } from '@calendar/app-state';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vite-plus/test';
import { MicButton } from './MicButton.tsx';

const nothing = () => undefined;

/** The button as drawn, by a caller that has no reason of its own to turn it off. */
const drawn = (voice: VoiceState, handsFree = false) =>
  renderToStaticMarkup(
    <MicButton
      disabled={false}
      quick={{
        handsFree,
        heard: false,
        holding: false,
        level: { subscribe: () => nothing },
        micDown: nothing,
        micUp: nothing,
        noSound: false,
        toggleVoice: nothing,
        voice,
      }}
      size="panel"
      testId="mic"
    />,
  );

it('is off while the last recording is read: a hold then would hear nothing', () => {
  expect(drawn('transcribing')).toContain('disabled=""');
});

it('listens at rest, and stops while it listens', () => {
  expect(drawn('idle')).not.toContain('disabled=""');
  expect(drawn('recording', true)).not.toContain('disabled=""');
});
