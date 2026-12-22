import { installNimiElectronRuntimeBridge } from '@nimiplatform/kit/shell/electron/preload-cjs';
import { contextBridge, ipcRenderer } from 'electron';

installNimiElectronRuntimeBridge({ contextBridge, ipcRenderer });

contextBridge.exposeInMainWorld('grampsNimiHost', {
  clearAuthSession: (connectionId?: string) =>
    ipcRenderer.invoke('gramps:clear-auth-session', connectionId ? { connectionId } : undefined),
  connect: (serverUrl: string) => ipcRenderer.invoke('gramps:connect', { serverUrl }),
  disconnect: () => ipcRenderer.invoke('gramps:disconnect'),
  getConnection: () => ipcRenderer.invoke('gramps:get-connection'),
  getReconnectHint: () => ipcRenderer.invoke('gramps:get-reconnect-hint'),
  testConnection: (serverUrl: string) =>
    ipcRenderer.invoke('gramps:test-connection', { serverUrl }),
});
