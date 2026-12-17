import { isOwnPage } from './windows.ts';
import { duplexServerProtocol } from '@calendar/sync/rpcDuplex';
import { ipcMain, webContents, type IpcMainEvent } from 'electron';
import type { Layer } from 'effect';
import type { RpcSerialization, RpcServer } from 'effect/rpc';
import { makeClientPages } from './rpcClientPages.ts';

type FrameListener = (clientId: number, data: string | Uint8Array) => void;
type DisconnectListener = (clientId: number) => void;

const frameListeners = new Set<FrameListener>();
const disconnectListeners = new Set<DisconnectListener>();

const pages = makeClientPages((clientId) => {
  for (const listener of disconnectListeners) {
    listener(clientId);
  }
});

// Check the actual sending frame on every message before decoding any calls.
const trusted = ({ sender, senderFrame }: IpcMainEvent) =>
  senderFrame !== null && senderFrame === sender.mainFrame && isOwnPage(senderFrame.url);

// The preload sends this as each document starts, before any rpc frame of
// it: a reload's new document ends the old one's client (rpcClientPages.ts).
ipcMain.on('rpc:document', (event) => {
  if (!trusted(event)) {
    return;
  }
  pages.newDocument(event.sender.id);
});

ipcMain.on('rpc', (event, data: string | Uint8Array) => {
  // The transport supplies the client id. Never accept one from a request payload.
  if (!trusted(event)) {
    return;
  }
  const sender = event.sender;
  const clientId = sender.id;
  pages.seen({
    id: clientId,
    onDestroyed: (listener) => {
      sender.once('destroyed', listener);
    },
  });
  for (const listener of frameListeners) {
    listener(clientId, data);
  }
});

/**
 * The desktop rpc protocol over Electron IPC: each renderer WebContents
 * is a client (id = webContents.id); frames travel on the 'rpc' channel.
 * A page that reloads leaves as a client before its new document joins
 * (rpcClientPages.ts).
 */
export const rpcServerProtocol: Layer.Layer<
  RpcServer.Protocol,
  never,
  RpcSerialization.RpcSerialization
> = duplexServerProtocol({
  onDisconnect: (listener) => {
    disconnectListeners.add(listener);
  },
  onFrame: (listener) => {
    frameListeners.add(listener);
  },
  send: (clientId, data) => {
    const target = webContents.fromId(clientId);
    if (target && !target.isDestroyed()) {
      target.send('rpc', data);
    }
  },
});
