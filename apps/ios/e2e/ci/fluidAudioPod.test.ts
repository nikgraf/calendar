/// <reference types="node" />
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vite-plus/test';

/** The pod plugin's own function, loaded as Expo loads the plugin. */
const pinned = (contents: string): string => {
  const plugin: unknown = createRequire(import.meta.url)('../../plugins/withFluidAudioPod.cjs');
  if (
    typeof plugin !== 'function' ||
    !('pinned' in plugin) ||
    typeof plugin.pinned !== 'function'
  ) {
    throw new Error('the pod plugin exports no `pinned`');
  }
  const next: unknown = plugin.pinned(contents);
  if (typeof next !== 'string') {
    throw new Error('`pinned` returned no Podfile');
  }
  return next;
};

/** The Podfile as Expo's template writes it, cut to the lines the plugin looks for. */
const TEMPLATE = `target 'MaytideDev' do
  use_expo_modules!

  post_install do |installer|
    react_native_post_install(installer)
  end
end
`;

const count = (text: string, part: string) => text.split(part).length - 1;

describe('the FluidAudio pod plugin', () => {
  it('adds the pinned pod and the package name flag to a new Podfile', () => {
    const podfile = pinned(TEMPLATE);
    expect(count(podfile, "pod 'FluidAudio', :git =>")).toBe(1);
    expect(count(podfile, '-package-name FluidAudio')).toBe(1);
    // The flag is set inside post_install, before React Native's own step.
    expect(podfile.indexOf('-package-name FluidAudio')).toBeGreaterThan(
      podfile.indexOf('post_install do |installer|'),
    );
    expect(podfile.indexOf('-package-name FluidAudio')).toBeLessThan(
      podfile.indexOf('react_native_post_install'),
    );
  });

  it('moves a Podfile written at an older pin to this one', () => {
    const now = pinned(TEMPLATE);
    const commit = /:commit => '([0-9a-f]{40})'/.exec(now)?.[1] ?? '';
    expect(commit).toHaveLength(40);
    // As the plugin left it before the pin moved: another commit, no flag.
    const old = TEMPLATE.replace(
      'use_expo_modules!',
      `use_expo_modules!\n  # FluidAudio from git, pinned (plugins/withFluidAudioPod.cjs).\n  pod 'FluidAudio', :git => 'https://github.com/FluidInference/FluidAudio.git', :commit => '${'0'.repeat(40)}'`,
    );
    const moved = pinned(old);
    expect(moved).toBe(now);
  });

  it('changes nothing in a Podfile it already wrote', () => {
    const once = pinned(TEMPLATE);
    expect(pinned(once)).toBe(once);
  });

  it('says which line it misses in a Podfile it cannot change', () => {
    expect(() => pinned("target 'MaytideDev' do\nend\n")).toThrow('use_expo_modules!');
  });
});
