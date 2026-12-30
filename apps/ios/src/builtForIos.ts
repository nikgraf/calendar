/// <reference types="node" />
import { transformFileSync } from '@babel/core';
import { createRequire } from 'node:module';
import vm from 'node:vm';

/** What Expo's Metro transformer says of a release build with `experiments.reactCompiler` on (app.json). */
const METRO = {
  engine: 'hermes',
  isDev: false,
  name: 'metro',
  platform: 'ios',
  supportsReactCompiler: true,
};

/**
 * For tests: a module's exports as Expo builds it for the app, the React
 * Compiler included, over the `imports` given. The compiler can change
 * what a hook does, which the source alone does not show.
 */
export const builtForIos = (file: string, imports: Record<string, unknown>): unknown => {
  const require = createRequire(import.meta.url);
  const expo = createRequire(require.resolve('expo/package.json'));
  const code =
    transformFileSync(file, {
      babelrc: false,
      caller: METRO,
      configFile: false,
      plugins: [require.resolve('@babel/plugin-transform-modules-commonjs')],
      presets: [expo.resolve('babel-preset-expo')],
    })?.code ?? '';
  if (!code.includes('react/compiler-runtime')) {
    throw new Error(`The React Compiler left ${file} as written`);
  }
  const module = { exports: {} };
  vm.runInNewContext(code, {
    exports: module.exports,
    module,
    require: (specifier: string) => imports[specifier] ?? {},
  });
  return module.exports;
};
