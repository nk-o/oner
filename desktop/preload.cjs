// What the app's pages and its tab bar may ask of the desktop app. The web interface checks for
// window.onerDesktop, so in a browser or on Oner Cloud the desktop settings stay hidden.
const { contextBridge, ipcRenderer } = require('electron');

const listen = channel => callback => {
  const handler = (_, value) => callback(value);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.off(channel, handler);
};

contextBridge.exposeInMainWorld('onerDesktop', {
  platform: process.platform,
  settings: () => ipcRenderer.invoke('settings'),
  setSetting: (key, value) => ipcRenderer.invoke('setting', key, value),
  checkForUpdates: () => ipcRenderer.invoke('update:check'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  onUpdate: listen('update'),
  onTabs: listen('tabs'),
  tab: (action, ...args) => ipcRenderer.send('tab', action, ...args),
});
