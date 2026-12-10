#!/usr/bin/env node
/**
 * The Effect language server for Claude Code (.claude/skills/
 * effect-language-service/.lsp.json starts it): @effect/tsgo's
 * `tsc --lsp --stdio` behind the relay in scripts/pushDiagnostics.ts, which
 * turns the server's pulled diagnostics into the pushed ones Claude Code
 * shows after an edit.
 *
 *   node scripts/effect-language-server.ts
 */
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { decoder, encode, relay, type Message, type Sends } from './pushDiagnostics.ts';

const root = join(import.meta.dirname, '..');
const server = spawn(
  process.execPath,
  [join(root, 'node_modules/@effect/tsgo/dist/effect-tsgo.cjs'), 'tsc', '--lsp', '--stdio'],
  { cwd: root, stdio: ['pipe', 'pipe', 'inherit'] },
);
const state = relay();

const send = ({ toClient, toServer }: Sends) => {
  for (const message of toServer) {
    server.stdin.write(encode(message));
  }
  for (const message of toClient) {
    process.stdout.write(encode(message));
  }
};

const fromClient = decoder();
process.stdin.on('data', (chunk: Buffer) => {
  for (const message of fromClient(chunk)) {
    server.stdin.write(encode(message));
    send(state.fromClient(message));
  }
});

const fromServer = decoder();
server.stdout.on('data', (chunk: Buffer) => {
  for (const message of fromServer(chunk)) {
    const { forward, ...sends } = state.fromServer(message);
    if (forward) {
      process.stdout.write(encode(message satisfies Message));
    }
    send(sends);
  }
});

process.stdin.on('end', () => server.stdin.end());
server.on('exit', (code) => process.exit(code ?? 1));
