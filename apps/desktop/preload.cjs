const { contextBridge, ipcRenderer, webFrame } = require('electron');

contextBridge.exposeInMainWorld('amethystDesktop', {
  version: () => ipcRenderer.invoke('desktop:get-version'),
  platform: process.platform,
  checkForUpdates: () => ipcRenderer.invoke('desktop:check-updates'),
  getUpdateState: () => ipcRenderer.invoke('desktop:get-update-state'),
  downloadUpdate: () => ipcRenderer.invoke('desktop:download-update'),
  updateNow: () => ipcRenderer.invoke('desktop:update-now'),
  quitAndInstall: () => ipcRenderer.invoke('desktop:quit-and-install'),
  quit: () => ipcRenderer.invoke('desktop:quit'),
  onUpdateStatus: (callback) => {
    const handler = (_event, state) => callback(state);
    ipcRenderer.on('desktop:update-status', handler);
    return () => ipcRenderer.removeListener('desktop:update-status', handler);
  },
  onUpdateAvailable: (callback) => {
    const handler = (_event, info) => callback(info);
    ipcRenderer.on('desktop:update-available', handler);
    return () => ipcRenderer.removeListener('desktop:update-available', handler);
  },
  onUpdateDownloaded: (callback) => {
    const handler = (_event, info) => callback(info);
    ipcRenderer.on('desktop:update-downloaded', handler);
    return () => ipcRenderer.removeListener('desktop:update-downloaded', handler);
  },
  openExternal: (url) => ipcRenderer.invoke('desktop:open-external', url),
  setTrayEnabled: (enabled) => ipcRenderer.invoke('desktop:set-tray-enabled', enabled),
  openLogs: () => ipcRenderer.invoke('desktop:open-logs'),
  showNotification: (opts) => ipcRenderer.invoke('desktop:notify', opts),
  minimize: () => ipcRenderer.invoke('desktop:window-minimize'),
  maximize: () => ipcRenderer.invoke('desktop:window-maximize'),
  isMaximized: () => ipcRenderer.invoke('desktop:window-is-maximized'),
  close: () => ipcRenderer.invoke('desktop:window-close'),
  onMaximizedChange: (callback) => {
    const handler = (_event, isMax) => callback(isMax);
    ipcRenderer.on('desktop:maximized-change', handler);
    return () => ipcRenderer.removeListener('desktop:maximized-change', handler);
  },
  onPaletteToggle: (callback) => {
    const handler = (_event, forceOpen) => callback(forceOpen);
    ipcRenderer.on('palette:toggle', handler);
    return () => ipcRenderer.removeListener('palette:toggle', handler);
  },
  hideSpotlight: () => ipcRenderer.invoke('desktop:hide-spotlight'),
  toggleSpotlight: () => ipcRenderer.invoke('desktop:toggle-spotlight'),
  openMain: (viewId, prompt) => ipcRenderer.invoke('desktop:open-main', viewId, prompt),
  onNavigate: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('desktop:navigate', handler);
    return () => ipcRenderer.removeListener('desktop:navigate', handler);
  },
  getShortcut: () => ipcRenderer.invoke('desktop:get-shortcut'),
  setShortcut: (chord) => ipcRenderer.invoke('desktop:set-shortcut', chord),
  checkShortcutConflict: (chord) => ipcRenderer.invoke('desktop:check-shortcut-conflict', chord),
  setZoomFactor: (factor) => {
    try {
      if (typeof factor === 'number' && Number.isFinite(factor) && factor > 0) {
        webFrame.setZoomFactor(factor);
      }
    } catch (e) {
      console.warn('Failed to set zoom factor:', e);
    }
  },
  getZoomFactor: () => {
    try {
      return webFrame.getZoomFactor();
    } catch {
      return 1;
    }
  },
});

contextBridge.exposeInMainWorld('electronSplash', {
  close: () => ipcRenderer.invoke('desktop:quit'),
  retry: () => ipcRenderer.invoke('desktop:retry-boot'),
  openLogs: () => ipcRenderer.invoke('desktop:open-logs'),
});
