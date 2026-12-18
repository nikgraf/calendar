/**
 * The Effect language server (TypeScript 7's, under @effect/tsgo) reports a
 * source file's diagnostics only when the client asks for them
 * (`textDocument/diagnostic`, LSP's pull model), and pushes only a
 * tsconfig's. Claude Code never asks: it shows what a server pushes
 * (`textDocument/publishDiagnostics`) after an edit. This relay sits
 * between the two and passes every message through unchanged; when a
 * document opens or changes, it asks the server for the diagnostics of
 * every open document and pushes each answer to the client.
 *
 * The CLI is `scripts/effect-language-server.ts`; this module is pure so
 * the gate tests it.
 */

/** A JSON-RPC message as LSP frames it. */
export interface Message {
  readonly id?: number | string;
  readonly method?: string;
  readonly params?: unknown;
  readonly result?: unknown;
}

/**
 * A parsed message is one when its id and method have their types; its
 * other fields (`jsonrpc`, `error`, …) pass through untouched.
 */
const isMessage = (value: unknown): value is Message =>
  typeof value === 'object' &&
  value !== null &&
  (!('id' in value) || typeof value.id === 'string' || typeof value.id === 'number') &&
  (!('method' in value) || typeof value.method === 'string');

const HEADER_END = '\r\n\r\n';
const CONTENT_LENGTH = /content-length:\s*(\d+)/i;

/** One message with its `Content-Length` header. */
export const encode = (message: Message): Buffer => {
  const body = Buffer.from(JSON.stringify(message), 'utf8');
  return Buffer.concat([Buffer.from(`Content-Length: ${body.length}${HEADER_END}`, 'ascii'), body]);
};

/** Splits a byte stream into messages, however the chunks fall. */
export const decoder = (): ((chunk: Buffer) => ReadonlyArray<Message>) => {
  let pending = Buffer.alloc(0);
  return (chunk) => {
    pending = Buffer.concat([pending, chunk]);
    const messages: Array<Message> = [];
    for (;;) {
      const headerEnd = pending.indexOf(HEADER_END);
      if (headerEnd === -1) {
        return messages;
      }
      const length = CONTENT_LENGTH.exec(pending.subarray(0, headerEnd).toString('ascii'))?.[1];
      if (length === undefined) {
        throw new Error('an LSP message without a Content-Length header');
      }
      const start = headerEnd + HEADER_END.length;
      const end = start + Number(length);
      if (pending.length < end) {
        return messages;
      }
      const message: unknown = JSON.parse(pending.subarray(start, end).toString('utf8'));
      pending = pending.subarray(end);
      if (!isMessage(message)) {
        throw new Error('an LSP message that is not a JSON-RPC object');
      }
      messages.push(message);
    }
  };
};

/** Where the relay sends what it adds. */
export interface Sends {
  readonly toClient: ReadonlyArray<Message>;
  readonly toServer: ReadonlyArray<Message>;
}

const NOTHING: Sends = { toClient: [], toServer: [] };

/** The relay's own request ids, a string no client numbers its requests with. */
const PULL = 'push-diagnostics:';

const uriOf = (params: unknown): string | undefined => {
  if (typeof params !== 'object' || params === null || !('textDocument' in params)) {
    return;
  }
  const document = params.textDocument;
  if (typeof document !== 'object' || document === null || !('uri' in document)) {
    return;
  }
  return typeof document.uri === 'string' ? document.uri : undefined;
};

const itemsOf = (result: unknown): ReadonlyArray<unknown> | undefined => {
  if (typeof result !== 'object' || result === null) {
    return;
  }
  if (!('kind' in result) || result.kind !== 'full' || !('items' in result)) {
    return;
  }
  return Array.isArray(result.items) ? result.items : undefined;
};

/**
 * The relay's state: the open documents, and the pull each of its
 * requests stands for. `fromClient` and `fromServer` say what to send
 * besides the message itself; `fromServer` also says whether that message
 * goes on to the client (an answer to the relay's own pull does not).
 */
export const relay = () => {
  const open = new Set<string>();
  const pulls = new Map<string, string>();
  // The server answers pulls concurrently, so an older answer can arrive
  // after a newer one: only the newest pull of a document may publish.
  const newest = new Map<string, string>();
  let next = 0;

  const pullAll = (): Sends => ({
    toClient: [],
    toServer: [...open].map((uri) => {
      next += 1;
      const id = `${PULL}${next}`;
      pulls.set(id, uri);
      newest.set(uri, id);
      return { id, method: 'textDocument/diagnostic', params: { textDocument: { uri } } };
    }),
  });

  const fromClient = (message: Message): Sends => {
    const uri = uriOf(message.params);
    if (uri === undefined) {
      return NOTHING;
    }
    switch (message.method ?? '') {
      case 'textDocument/didOpen':
        open.add(uri);
        return pullAll();
      case 'textDocument/didChange':
      case 'textDocument/didSave':
        return pullAll();
      case 'textDocument/didClose':
        open.delete(uri);
        newest.delete(uri);
        return {
          toClient: [
            { method: 'textDocument/publishDiagnostics', params: { diagnostics: [], uri } },
          ],
          toServer: [],
        };
      default:
        return NOTHING;
    }
  };

  const fromServer = (message: Message): Sends & { readonly forward: boolean } => {
    const { id } = message;
    const uri = typeof id === 'string' ? pulls.get(id) : undefined;
    if (typeof id !== 'string' || uri === undefined || message.method !== undefined) {
      return { ...NOTHING, forward: true };
    }
    pulls.delete(id);
    const diagnostics = itemsOf(message.result);
    if (diagnostics === undefined || !open.has(uri) || newest.get(uri) !== id) {
      return { ...NOTHING, forward: false };
    }
    return {
      forward: false,
      toClient: [{ method: 'textDocument/publishDiagnostics', params: { diagnostics, uri } }],
      toServer: [],
    };
  };

  return { fromClient, fromServer };
};
