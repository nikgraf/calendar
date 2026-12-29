import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vite-plus/test';

type Click = (click: { readonly detail: number }) => void;

const state = vi.hoisted(() => ({
  buttons: new Map<string | undefined, Click>(),
  save: vi.fn(() => Promise.resolve()),
}));
vi.mock('@calendar/app-state', () => ({
  useBackendMutations: () => ({}),
  useDeviceZone: () => 'UTC',
  useLessonTried: () => () => {},
  useSettingsEditor: () => [
    { primary: 'device', zones: ['device', 'Asia/Kolkata', 'Asia/Tokyo'] },
    state.save,
  ],
  useTimeZoneSettings: () => null,
}));
vi.mock('./ui/Button.tsx', () => ({
  Button: (props: { readonly 'aria-label'?: string; readonly onClick: Click }) => {
    state.buttons.set(props['aria-label'], props.onClick);
    return null;
  },
}));

const { TimeZonesSection } = await import('./TimeZonesSection.tsx');

it('removes no zone on the second click of a double click: the first one moved it up', () => {
  renderToStaticMarkup(<TimeZonesSection />);
  const remove = state.buttons.get('Remove Tokyo')!;
  remove({ detail: 2 });
  expect(state.save).not.toHaveBeenCalled();
  remove({ detail: 1 });
  expect(state.save).toHaveBeenCalledExactlyOnceWith({
    primary: 'device',
    zones: ['device', 'Asia/Kolkata'],
  });
});
