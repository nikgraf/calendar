import babel from '@rolldown/plugin-babel';
import tailwindcss from '@tailwindcss/vite';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import type { PluginOption } from 'vite';
import { defineConfig } from 'vite-plus';

// @rolldown/plugin-babel types its plugin with the standalone rolldown, and
// vite-plus 1.9 bundles its own copy of the same rolldown (1.3.4): TypeScript
// runs out of stack comparing the two `Plugin` types (TS2321). They are one
// plugin at runtime.
// eslint-disable-next-line typescript/no-unsafe-type-assertion -- the two rolldown `Plugin` types cannot be compared at all (TS2321), so only a cast through unknown types it.
const reactCompiler = babel({ presets: [reactCompilerPreset()] }) as unknown as PluginOption;

export default defineConfig({
  base: './',
  // `vp pack` builds Electron main, the agent relay and the preload.
  // Electron main is ESM ("type": "module" → .js); the preload must be
  // CommonJS because sandboxed preload scripts cannot use ESM.
  //
  // The main bundle inlines all workspace/npm deps so the packaged app needs
  // no node_modules besides `effect` (left external for its self-referencing
  // imports; copied in by the forge packageAfterCopy hook). SQLite is Node's
  // built-in node:sqlite — no native modules since the better-sqlite3
  // retirement (#36).
  pack: [
    {
      deps: { alwaysBundle: [/^(?!electron$)/], neverBundle: ['electron'] },
      entry: { main: 'electron/main.ts' },
      format: 'esm',
      outDir: 'dist-electron',
      platform: 'node',
      shims: true,
    },
    // The agent relay (`solunivo-cli`): node built-ins only, so it starts
    // fast under ELECTRON_RUN_AS_NODE and carries none of the main bundle.
    {
      deps: { alwaysBundle: [/.*/] },
      entry: { cli: 'electron/cli.ts' },
      format: 'esm',
      outDir: 'dist-electron',
      platform: 'node',
    },
    {
      deps: { neverBundle: ['electron'] },
      entry: { preload: 'electron/preload.ts' },
      format: 'cjs',
      outDir: 'dist-electron',
      platform: 'node',
    },
  ],
  plugins: [reactCompiler, tailwindcss(), react()],
});
