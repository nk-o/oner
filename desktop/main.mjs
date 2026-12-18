// The Oner desktop app: the local server (panel/server.mjs) runs in this process and the interface
// opens in a window. Data stays where the CLI keeps it, in ~/.oner, so both see the same projects.
import { app, BrowserWindow, dialog, Menu, shell } from 'electron';

const primary = app.requestSingleInstanceLock();
if (!primary) app.quit();

let origin;
const windows = new Set();

function open(path = '/') {
  const window = new BrowserWindow({
    width: 1280, height: 860, minWidth: 360, minHeight: 480, title: 'Oner', backgroundColor: '#ffffff', show: false,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true },
  });
  windows.add(window);
  window.on('closed', () => windows.delete(window));
  window.once('ready-to-show', () => window.show());
  // Links to other sites open in the browser; the app's own pages stay in its windows.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (new URL(url).origin === origin) open(new URL(url).pathname + new URL(url).search);
    else if (/^https?:/.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, url) => {
    if (new URL(url).origin === origin) return;
    event.preventDefault();
    if (/^https?:/.test(url)) void shell.openExternal(url);
  });
  void window.loadURL(origin + path);
  return window;
}

const focused = () => BrowserWindow.getFocusedWindow() ?? [...windows][0];
const go = path => () => {
  const window = focused();
  if (window) void window.loadURL(origin + path);
  else open(path);
};

function menu() {
  const mac = process.platform === 'darwin';
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(mac ? [{ role: 'appMenu' }] : []),
    { label: 'File', submenu: [
      { label: 'New Window', accelerator: 'CmdOrCtrl+N', click: () => open() },
      { label: 'Settings', accelerator: 'CmdOrCtrl+,', click: go('/?view=settings') },
      { type: 'separator' }, mac ? { role: 'close' } : { role: 'quit' },
    ] },
    { role: 'editMenu' },
    { label: 'Go', submenu: [
      { label: 'Home', accelerator: 'CmdOrCtrl+1', click: go('/') },
      { label: 'Projects', accelerator: 'CmdOrCtrl+2', click: go('/projects?view=projects') },
      { label: 'People', accelerator: 'CmdOrCtrl+3', click: go('/projects?view=people') },
      { type: 'separator' },
      { label: 'Back', accelerator: 'CmdOrCtrl+[', click: () => focused()?.webContents.navigationHistory.goBack() },
      { label: 'Forward', accelerator: 'CmdOrCtrl+]', click: () => focused()?.webContents.navigationHistory.goForward() },
    ] },
    { role: 'viewMenu' },
    { role: 'windowMenu' },
  ]));
}

app.on('second-instance', () => {
  const window = focused() ?? open();
  if (window.isMinimized()) window.restore();
  window.focus();
});
app.on('activate', () => { if (origin && !windows.size) open(); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

// A top-level await on whenReady would hold the module, and Electron fires ready after it loads.
if (primary) app.whenReady().then(async () => {
  try {
    const { serve } = await import('../panel/server.mjs');
    const { port } = await serve(4739, 40);
    origin = `http://127.0.0.1:${port}`;
  } catch (error) {
    dialog.showErrorBox('Oner could not start', String(error?.message ?? error));
    app.exit(1);
    return;
  }
  menu();
  open();
});
