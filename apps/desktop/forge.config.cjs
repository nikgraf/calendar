// @ts-check
const { cp, mkdir, readFile, writeFile } = require('node:fs/promises');
const { join } = require('node:path');
const VARIANTS = require('./electron/variants.json');

/**
 * Which packaged app this build is (`electron/variantNames.ts`):
 * `production` (Solunivo.app) unless SOLUNIVO_VARIANT says `beta`
 * (Solunivo Beta.app, CI's build of every push to main). The two differ in
 * bundle id, name and icon, and run side by side.
 */
const VARIANT = process.env.SOLUNIVO_VARIANT ?? 'production';
if (VARIANT !== 'production' && VARIANT !== 'beta') {
  throw new Error(`SOLUNIVO_VARIANT must be production or beta, not ${VARIANT}`);
}
const { bundleId, icon, productName } = VARIANTS[VARIANT];

const osxNotarize =
  process.env.APPLE_ID && process.env.APPLE_PASSWORD && process.env.APPLE_TEAM_ID
    ? {
        appleId: process.env.APPLE_ID,
        appleIdPassword: process.env.APPLE_PASSWORD,
        teamId: process.env.APPLE_TEAM_ID,
        tool: 'notarytool',
      }
    : undefined;

// The main bundle inlines everything except these packages; they are copied
// into the packaged app. effect stays external because its self-referencing
// imports defeat the bundler. (better-sqlite3 left this list when
// @effect/sql-sqlite-node moved to node:sqlite in effect 4.0.0-rc.)
const RUNTIME_PACKAGES = ['effect'];

/** @type {import('@electron-forge/shared-types').ForgeConfig} */
module.exports = {
  hooks: {
    packageAfterCopy: async (_config, buildPath) => {
      // Electron names the app, and with it the profile folder in
      // Application Support, after `productName`; the app reads which
      // variant it is from `solunivoVariant` (electron/variant.ts).
      const packageJsonPath = join(buildPath, 'package.json');
      const packageJson = JSON.parse(await readFile(packageJsonPath, 'utf8'));
      await writeFile(
        packageJsonPath,
        `${JSON.stringify({ ...packageJson, productName, solunivoVariant: VARIANT }, null, 2)}\n`,
      );
      const rootModules = join(__dirname, '../../node_modules');
      for (const name of RUNTIME_PACKAGES) {
        await mkdir(join(buildPath, 'node_modules', name), { recursive: true });
        await cp(join(rootModules, name), join(buildPath, 'node_modules', name), {
          dereference: true,
          // Nested .bin dirs hold symlinks into the hoisted store — some
          // dangling (effect's rcs left one for uuid in older installs),
          // and dereference:true dies on those. The packaged app never
          // execs .bin anyway.
          filter: (source) => !source.includes(`${'node_modules'}/.bin`),
          recursive: true,
        });
      }
    },
  },
  makers: [
    {
      name: '@electron-forge/maker-zip',
      platforms: ['darwin'],
    },
  ],
  packagerConfig: {
    appBundleId: bundleId,
    asar: false,
    icon: join(__dirname, icon),
    // The Swift model helper (Foundation Models + SpeechAnalyzer over
    // stdio) rides in Resources; osx-sign signs Mach-O binaries it finds
    // in the bundle, and CI's codesign --verify --deep covers it via the
    // resource seal.
    // llama-server (llama.cpp, built static by scripts/build-llama-server.sh)
    // runs the Assistant's own model for electron/assistantModel/; osx-sign
    // signs it under the hardened runtime with an empty entitlements list
    // (optionsForFile below): it needs neither JIT nor any device.
    // solunivo-cli is the agent relay's wrapper script (a sealed resource,
    // not a Mach-O: nothing to sign). It execs the app's own binary with
    // ELECTRON_RUN_AS_NODE, so the RunAsNode fuse must stay enabled.
    // THIRD_PARTY_NOTICES.md carries the licence texts of what the app ships
    // and downloads (llama.cpp, FluidAudio, the models: the About panel
    // credits them).
    extraResource: [
      'helper/.build/release/solunivo-model-helper',
      'llama/.build/llama-server',
      'resources/solunivo-cli',
      '../../THIRD_PARTY_NOTICES.md',
    ],
    // CFBundleVersion; CI sets the short commit SHA so testers can identify
    // builds. Undefined locally — packager skips it.
    buildVersion: process.env.BUILD_VERSION,
    executableName: 'solunivo',
    extendInfo: {
      // The app needs macOS 27 (the helper is built for it: helper/
      // Package.swift). Finder enforces this key with the system's own
      // "requires macOS 27.0 or later" alert; without it an older Mac would
      // open the app and watch the helper die at start.
      LSMinimumSystemVersion: '27.0',
      // Mandatory under the hardened runtime: without it the first camera
      // access ends the process instead of asking.
      NSCameraUsageDescription:
        'Solunivo reads the setup code your iPhone shows. The image stays on this Mac.',
      NSMicrophoneUsageDescription:
        'Solunivo uses the microphone to turn what you say into an event. ' +
        'Audio is transcribed on your device and never uploaded.',
      // The helper child does the EventKit/Contacts work, but TCC
      // attributes its prompt to the responsible app when launched from
      // the bundle.
      NSCalendarsFullAccessUsageDescription:
        'Solunivo shows the calendars from your Calendar app next to your ' +
        'Google calendars and lets you edit their events here. Nothing ' +
        'leaves your Mac.',
      NSCalendarsUsageDescription:
        'Solunivo shows the calendars from your Calendar app next to your ' +
        'Google calendars and lets you edit their events here. Nothing ' +
        'leaves your Mac.',
      NSContactsUsageDescription:
        'Solunivo suggests people from your Contacts when you invite ' +
        'someone to an event and shows their birthdays in your calendar. ' +
        'Nothing leaves your Mac.',
      NSRemindersFullAccessUsageDescription:
        'Solunivo shows your Reminders next to your calendar and lets you ' +
        'edit them here. Nothing leaves your Mac.',
      NSRemindersUsageDescription:
        'Solunivo shows your Reminders next to your calendar and lets you ' +
        'edit them here. Nothing leaves your Mac.',
    },
    ignore: [
      /^\/electron(?:$|\/)/,
      /^\/renderer(?:$|\/)/,
      /^\/index\.html$/,
      // Copied into dist/ by the build (the dictation worklet).
      /^\/public(?:$|\/)/,
      /^\/forge\.config\.cjs$/,
      /^\/tsconfig\.json$/,
      /^\/vite\.config\./,
      /^\/google-oauth\.local\.json$/,
      /^\/node_modules(?:$|\/)/,
      // Never ship: Swift sources + 68MB of SPM build objects (the built
      // binary already rides in Resources via extraResource), the e2e
      // harness, and e2e-artifacts — local test runs leave calendar
      // SCREENSHOTS there, and a make after that would hand them out.
      /^\/helper(?:$|\/)/,
      /^\/llama(?:$|\/)/,
      /^\/resources(?:$|\/)/,
      /^\/e2e(?:$|\/)/,
      /^\/e2e-artifacts(?:$|\/)/,
      /^\/\.gitignore$/,
    ],
    name: productName,
    ...(osxNotarize ? { osxNotarize } : {}),
    ...(process.env.APPLE_SIGNING_IDENTITY
      ? {
          osxSign: {
            // Packager defaults this to true, demoting per-file codesign
            // failures to warnings that resurface as confusing notarization
            // errors — fail at the signing step instead.
            continueOnError: false,
            hardenedRuntime: true,
            identity: process.env.APPLE_SIGNING_IDENTITY,
            // TCC checks the responsible app as well as the Swift helper.
            // Hardened runtime needs these access entitlements even though
            // this is not a sandboxed Mac App Store build. Leave Electron's
            // renderer/GPU/framework signing defaults intact.
            // llama-server gets none: an empty list, not osx-sign's default
            // plist (JIT, camera, microphone, …), which `{}` would give it.
            optionsForFile: (filePath) =>
              filePath.endsWith(`/${productName}.app`) ||
              filePath.endsWith('/Contents/Resources/solunivo-model-helper')
                ? { entitlements: join(__dirname, 'entitlements.mac.plist') }
                : filePath.endsWith('/Contents/Resources/llama-server')
                  ? { entitlements: [] }
                  : {},
          },
        }
      : {}),
  },
  publishers: [
    {
      config: {
        draft: true,
        repository: { name: 'calendar', owner: 'nikgraf' },
      },
      name: '@electron-forge/publisher-github',
    },
  ],
  rebuildConfig: {},
};
