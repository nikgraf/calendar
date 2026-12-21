/**
 * Claude Code's Effect language server for a session that starts above the
 * calendar checkouts (T3 starts one in the workspace folder holding
 * `calendar/` and its worktrees), where the repo's own plugin
 * (`.claude/skills/effect-language-service/`) never loads.
 * `scripts/install-agent-tooling.ts` copies this file into the user-level
 * plugin, so it imports nothing from the repo.
 *
 * It starts the relay (`scripts/effect-language-server.ts`) of a checkout
 * that has it and its dependencies: the session's folder, its `calendar/`,
 * or else the sibling checkout that changed the relay last. The server
 * reads each file's own tsconfig, so one server serves every checkout.
 */
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { hasScript } from './checkout.ts';

const RELAY = 'scripts/effect-language-server.ts';
const TSGO = 'node_modules/@effect/tsgo/dist/effect-tsgo.cjs';
const base = process.env['CLAUDE_PROJECT_DIR'] ?? process.cwd();

const usable = (folder: string) => hasScript(folder, RELAY) && existsSync(join(folder, TSGO));

const newestSibling = (): string | undefined => {
  try {
    return readdirSync(base)
      .map((name) => join(base, name))
      .filter(usable)
      .toSorted((a, b) => statSync(join(b, RELAY)).mtimeMs - statSync(join(a, RELAY)).mtimeMs)[0];
  } catch {
    return undefined;
  }
};

const checkout = [base, join(base, 'calendar')].find(usable) ?? newestSibling();
if (checkout === undefined) {
  process.stderr.write(
    `effect-language-service: no calendar checkout with ${RELAY} under ${base}\n`,
  );
  process.exit(1);
}
const server = spawn(process.execPath, [join(checkout, RELAY)], { stdio: 'inherit' });
server.on('exit', (code) => process.exit(code ?? 1));
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => server.kill(signal));
}
