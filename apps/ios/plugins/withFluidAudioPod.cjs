// FluidAudio (Parakeet and Cohere, which read dictation's phrases:
// packages/ai/swift/ParakeetBridge.swift in modules/maytide-speech) is
// pinned here to the commit of its release 0.18.8 (2026-12-20), which the
// measurements ran, as in the Mac helper's Package.swift: its releases on
// CocoaPods trunk stop at 0.7.8, far behind the podspec in its repository,
// so the pod comes from git. Written into the Podfile, so a local build,
// EAS and CI all get the same one.
//
// 0.18.8 marks one function `package`, an access level Swift accepts only
// with a package name. SwiftPM passes one (the Mac helper builds as it
// is); its podspec does not, and the pod fails to compile ("requires a
// package name"). The flag is set on the pod's target here. Drop it once
// the podspec sets it: a second `-package-name` would be harmless, a
// missing one is not.
const { withPodfile } = require('expo/config-plugins');

const LINE =
  "  pod 'FluidAudio', :git => 'https://github.com/FluidInference/FluidAudio.git', :commit => '7e73ea3099706a21cf06e478c4440d1e9cdd0830'";
const ANCHOR = 'use_expo_modules!';
const POST_INSTALL = 'post_install do |installer|';
const PACKAGE_NAME = `    # FluidAudio's \`package\` access needs a package name (plugins/withFluidAudioPod.cjs).
    installer.pods_project.targets.each do |target|
      next unless target.name == 'FluidAudio'
      target.build_configurations.each do |build|
        build.build_settings['OTHER_SWIFT_FLAGS'] = '$(inherited) -package-name FluidAudio'
      end
    end`;

const POD = /^[ \t]*pod 'FluidAudio'.*$/m;
const FLAG = '-package-name FluidAudio';

const need = (contents, anchor) => {
  if (!contents.includes(anchor)) {
    throw new Error(`withFluidAudioPod: no "${anchor}" line in the Podfile`);
  }
};

/**
 * The Podfile with the pod at this pin and the flag on its target. A
 * Podfile that has the pod already (`expo prebuild` without `--clean`
 * keeps the one it wrote before) gets its line moved to this pin: left
 * alone, it would keep building the old release.
 */
const pinned = (contents) => {
  let next = contents;
  if (POD.test(next)) {
    next = next.replace(POD, () => LINE);
  } else {
    need(next, ANCHOR);
    next = next.replace(
      ANCHOR,
      () => `${ANCHOR}\n  # FluidAudio from git, pinned (plugins/withFluidAudioPod.cjs).\n${LINE}`,
    );
  }
  if (!next.includes(FLAG)) {
    need(next, POST_INSTALL);
    next = next.replace(POST_INSTALL, () => `${POST_INSTALL}\n${PACKAGE_NAME}`);
  }
  return next;
};

module.exports = (config) =>
  withPodfile(config, (podfile) => {
    podfile.modResults.contents = pinned(podfile.modResults.contents);
    return podfile;
  });
module.exports.pinned = pinned;
