// The real useDraftThread, its React import bound to the capture's own React instance.
import { build } from 'esbuild';
import { dirname, resolve } from 'node:path';
const [src, out, fixed] = process.argv.slice(2);
import { readFileSync } from 'node:fs';
await build({ stdin: { contents: `export { useDraftThread } from ${JSON.stringify(resolve(src))}; export { Effect } from 'effect';`, resolveDir: dirname(resolve(src)) }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'error',
  plugins: [{ name: 'react', setup(b) {
    b.onResolve({ filter: /^react$/ }, () => ({ path: 'react', namespace: 'r' }));
    b.onLoad({ filter: /.*/, namespace: 'r' }, () => ({ contents:
      ['useState','useEffect','useLayoutEffect','useRef','useReducer','useCallback','useMemo','useEffectEvent','useContext','createContext','useSyncExternalStore','createElement']
        .map((n) => `export const ${n} = (...a) => globalThis.__R.${n}(...a);`).join('\n') + '\nexport default new Proxy({}, { get: (_, k) => globalThis.__R[k] });' }));
    if (fixed) b.onLoad({ filter: /draftThread\.ts$/ }, ({ path }) => {
      const text = readFileSync(path, 'utf8');
      const next = text.replace('if (searching.current !== undefined) {', 'if (searching.current === request.current) {');
      if (next === text) throw new Error('fix did not apply');
      return { contents: next, loader: 'ts' };
    });
  } }] });
