import { describe, expect, it } from 'vite-plus/test';
import { decoder, encode, relay } from './pushDiagnostics.ts';

const A = 'file:///repo/a.ts';
const B = 'file:///repo/b.ts';

const opened = (uri: string) => ({
  method: 'textDocument/didOpen',
  params: { textDocument: { languageId: 'typescript', text: '', uri, version: 1 } },
});

const pulledUris = (sends: { toServer: ReadonlyArray<{ params?: unknown }> }) =>
  sends.toServer.map(
    ({ params }) => (params as { textDocument: { uri: string } }).textDocument.uri,
  );

/** The id of the one pull the relay sent. */
const pullId = (sends: { toServer: ReadonlyArray<{ id?: number | string }> }) => {
  const [pull, ...more] = sends.toServer;
  if (pull?.id === undefined || more.length > 0) {
    throw new Error('expected exactly one pull');
  }
  return pull.id;
};

describe('LSP framing', () => {
  it('reads back what it writes, however the bytes are split', () => {
    const messages = [
      { id: 1, method: 'initialize', params: { rootUri: 'file:///repo' } },
      { method: 'note', params: { text: 'naïve — ünïcode' } },
    ];
    const bytes = Buffer.concat(messages.map(encode));
    const read = decoder();
    const out = [...bytes].flatMap((byte) => read(Buffer.from([byte])));
    expect(out).toEqual(messages);
  });
});

describe('push diagnostics relay', () => {
  it('pulls every open document when one opens or changes', () => {
    const state = relay();
    expect(pulledUris(state.fromClient(opened(A)))).toEqual([A]);
    expect(pulledUris(state.fromClient(opened(B)))).toEqual([A, B]);
    const change = {
      method: 'textDocument/didChange',
      params: { contentChanges: [], textDocument: { uri: A, version: 2 } },
    };
    expect(pulledUris(state.fromClient(change))).toEqual([A, B]);
  });

  it('pushes the answer to its own pull and keeps it from the client', () => {
    const state = relay();
    const id = pullId(state.fromClient(opened(A)));
    const diagnostic = { message: 'This Effect value is neither yielded nor used', range: {} };
    expect(state.fromServer({ id, result: { items: [diagnostic], kind: 'full' } })).toEqual({
      forward: false,
      toClient: [
        {
          method: 'textDocument/publishDiagnostics',
          params: { diagnostics: [diagnostic], uri: A },
        },
      ],
      toServer: [],
    });
  });

  it('drops an older answer that arrives after a newer one', () => {
    const state = relay();
    const older = pullId(state.fromClient(opened(A)));
    const change = {
      method: 'textDocument/didChange',
      params: { contentChanges: [], textDocument: { uri: A, version: 2 } },
    };
    const newer = pullId(state.fromClient(change));
    const fixed = state.fromServer({ id: newer, result: { items: [], kind: 'full' } });
    expect(fixed.toClient).toEqual([
      { method: 'textDocument/publishDiagnostics', params: { diagnostics: [], uri: A } },
    ]);
    const stale = state.fromServer({ id: older, result: { items: [{}], kind: 'full' } });
    expect(stale).toEqual({ forward: false, toClient: [], toServer: [] });
  });

  it('passes the client’s own answers and the server’s requests through', () => {
    const state = relay();
    state.fromClient(opened(A));
    expect(state.fromServer({ id: 1, result: { items: [], kind: 'full' } }).forward).toBe(true);
    expect(
      state.fromServer({ id: 'push-diagnostics:1', method: 'workspace/configuration' }).forward,
    ).toBe(true);
  });

  it('clears a closed document and drops a late answer for it', () => {
    const state = relay();
    const id = pullId(state.fromClient(opened(A)));
    const close = { method: 'textDocument/didClose', params: { textDocument: { uri: A } } };
    expect(state.fromClient(close).toClient).toEqual([
      { method: 'textDocument/publishDiagnostics', params: { diagnostics: [], uri: A } },
    ]);
    expect(state.fromServer({ id, result: { items: [{}], kind: 'full' } })).toEqual({
      forward: false,
      toClient: [],
      toServer: [],
    });
    expect(pulledUris(state.fromClient(opened(B)))).toEqual([B]);
  });
});
