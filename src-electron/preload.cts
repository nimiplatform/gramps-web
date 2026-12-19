import { installNimiElectronRuntimeBridge } from '@nimiplatform/kit/shell/electron/preload-cjs';
import { contextBridge, ipcRenderer } from 'electron';

installNimiElectronRuntimeBridge({ contextBridge, ipcRenderer });

contextBridge.exposeInMainWorld('grampsNimiHost', {
  clearAuthSession: () => ipcRenderer.invoke('gramps:clear-auth-session'),
  connect: (serverUrl: string) => ipcRenderer.invoke('gramps:connect', { serverUrl }),
  disconnect: () => ipcRenderer.invoke('gramps:disconnect'),
  getConnection: () => ipcRenderer.invoke('gramps:get-connection'),
  syncAuthSession: (tokens: { accessToken?: string | null; refreshToken?: string | null }) =>
    ipcRenderer.invoke('gramps:sync-auth-session', tokens),
  testConnection: (serverUrl: string) =>
    ipcRenderer.invoke('gramps:test-connection', { serverUrl }),
});
