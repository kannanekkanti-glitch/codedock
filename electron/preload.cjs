const { contextBridge, ipcRenderer } = require('electron');

// Minimal, capability-scoped preload bridge for the isolated renderer.
contextBridge.exposeInMainWorld('codedock', {
  isDesktop: true,
  platform: process.platform,
  getVersion: () => ipcRenderer.invoke('codedock:getVersion'),
  selectProjectFolder: () => ipcRenderer.invoke('codedock:selectProjectFolder'),
  openExternal: (url) => ipcRenderer.invoke('codedock:openExternal', url),
});
