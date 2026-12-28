// What the app's pages and its tab bar may ask of the desktop app. The web interface checks for
// window.onerDesktop, so in a browser or on Oner Cloud the desktop settings stay hidden.
const { contextBridge, ipcRenderer } = require('electron');

const listen = channel => callback => {
  const handler = (_, value) => callback(value);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.off(channel, handler);
};

ipcRenderer.on('chats:sound', (_, url) => new Audio(url).play().catch(() => {}));

contextBridge.exposeInMainWorld('onerDesktop', {
  platform: process.platform,
  settings: () => ipcRenderer.invoke('settings'),
  setSetting: (key, value) => ipcRenderer.invoke('setting', key, value),
  readingChat: (team, room, thread, visible) => ipcRenderer.send('chats:reading', team, room, thread, visible),
  refreshChats: () => ipcRenderer.send('chats:refresh'),
  notificationSettings: () => ipcRenderer.invoke('chats:settings'),
  onOpenChat: listen('chats:open'),
  onChatsChanged: listen('chats:changed'),
  checkForUpdates: () => ipcRenderer.invoke('update:check'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  onUpdate: listen('update'),
  onTabs: listen('tabs'),
  tab: (action, ...args) => ipcRenderer.send('tab', action, ...args),
});
