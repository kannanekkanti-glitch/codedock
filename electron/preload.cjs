const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('codedock', {
  isDesktop: true,
  platform: process.platform,
});
