import { contextBridge, ipcRenderer } from 'electron';
import type { ClientFrameTransport } from '@calendar/sync/rpcDuplex';

// A reload ends the previous page's streams before this document sends any frames.
ipcRenderer.send('rpc:document');
contextBridge.exposeInMainWorld('rpcTransport', {
  onFrame: (listener) => {
    ipcRenderer.on('rpc', (_event, data: string | Uint8Array) => listener(data));
  },
  send: (data) => ipcRenderer.send('rpc', data),
} satisfies ClientFrameTransport);
