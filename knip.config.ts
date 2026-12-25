import type { KnipConfig } from 'knip';

/**
 * `pnpm knip` (part of the gate): files nothing reaches, exports nothing
 * reads, dependencies nothing imports and imports nothing declares.
 *
 * An export its own file uses counts as used (`ignoreExportsUsedInFile`), so
 * every export reported here is dead code. The packages' `"./*"` exports
 * make each of their files an entry, which would hide every unused export
 * in them; `includeEntryExports` reports those too, and an import from
 * another workspace still counts as a use.
 *
 * A configuration hint (an entry knip finds on its own, an ignore that
 * matches nothing) fails the gate too, so a stale line leaves with the
 * change that made it stale. A workspace's options replace those of
 * `packages/*` rather than adding to them: `packages/sync` repeats
 * `includeEntryExports`.
 */
export default {
  ignoreExportsUsedInFile: true,
  treatConfigHintsAsErrors: true,
  workspaces: {
    '.': {
      entry: ['scripts/**/*.{ts,mjs}', 'brand/preview/*.js'],
      // The verify-hook skill's worked example, copied out of the repo to be
      // run: react-tla and esbuild are installed there, never here.
      ignore: ['.agents/skills/verify-hook/example/*.mjs'],
      ignoreBinaries: [
        // The user's Codex CLI, whose app-server install-agent-tooling asks
        // to approve the hook it installs.
        'codex',
        // macOS's own tool, run by brand:build.
        'iconutil',
      ],
      ignoreDependencies: [
        // The tsconfig.base.json plugin's name, which @effect/tsgo's language
        // server answers to: no package of that name is installed.
        '@effect/language-service',
        // Added with the EAS pipeline (#22); nothing here imports it, and
        // EAS's cloud install is not part of the gate.
        'tslib',
        // vite-plus's core under vite's name, for the plugins that peer on it.
        'vite',
      ],
    },
    'apps/desktop': {
      entry: [
        // Under E2E=1 only, which knip does not set.
        'e2e/**/*.e2e.ts',
        // Run by hand with node: an export of Assistant sessions read on the Mac.
        'e2e/bench/sessionsReport.ts',
        // Run by hand with electron (`bench:capture-images`): draws the capture image cases.
        'e2e/bench/renderCaptureImages.mjs',
        // Loaded by the Bombadil binary rather than an application import.
        'e2e/bombadil/editor.ts',
        'e2e/bombadil/recurringEditor.ts',
        'e2e/bombadil/taskEditor.ts',
        'public/*.worklet.js',
      ],
      ignore: [
        // The capture image cases' look, linked only by their HTML pages, which knip does not read.
        'e2e/bench/capture-images/style.css',
      ],
      ignoreBinaries: ['swift'],
      // The JSDoc type of forge.config.cjs, from @electron-forge/cli.
      ignoreDependencies: ['@electron-forge/shared-types'],
    },
    'apps/ios': {
      entry: [
        // Run by hand with node before a push (AGENTS.md).
        'e2e/ci/fingerprint-diff.ts',
        'e2e/live/scripts/*.js',
        'fingerprint.config.cjs',
        'scripts/*.mjs',
      ],
      ignoreDependencies: [
        // The JSDoc type of fingerprint.config.cjs, from expo.
        '@expo/fingerprint',
        // Run by e2e/ci/repack-app.sh.
        '@expo/repack-app',
      ],
    },
    'packages/*': {
      includeEntryExports: true,
    },
    'packages/sync': {
      // Vitest reads globalSetup's default export.
      ignoreIssues: { 'src/live/globalSetup.ts': ['exports'] },
      includeEntryExports: true,
    },
  },
} satisfies KnipConfig;
