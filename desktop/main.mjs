// The Oner desktop app: the local server (panel/server.mjs) runs in this process and the interface
// opens in windows with tabs. Data stays where the CLI keeps it, in ~/.oner, so both see the same projects.
// The app's own settings and its open windows are kept in its user data folder.
import { app, BaseWindow, BrowserWindow, dialog, ipcMain, Menu, net, screen, shell, clipboard } from 'electron';
import { accessSync, constants, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import * as updates from './updates.mjs';
import { contextMenu, tabsPage, TabWindow, webPreferences } from './window.mjs';

const primary = app.requestSingleInstanceLock();
if (!primary) app.quit();

const mac = process.platform === 'darwin';
const repository = 'https://github.com/nk-o/oner';
const windows = new Set();
let origin;
let focusedWindow;
let settingsWindow;
let quitting = false;
let lastClosed;
const pendingLinks = [];

// Settings and the session: small JSON files in the user data folder.
const stored = name => join(app.getPath('userData'), name);
function read(name, fallback) {
  try { return { ...fallback, ...JSON.parse(readFileSync(stored(name), 'utf8')) }; } catch { return fallback; }
}
function write(name, value) {
  const file = stored(name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file + '.tmp', JSON.stringify(value, null, 2));
  renameSync(file + '.tmp', file);
}
const settings = read('settings.json', { checkForUpdates: true, restoreSession: true });

let saveTimer;
function saveSession() {
  clearTimeout(saveTimer);
  const list = [...windows].map(window => window.state());
  write('session.json', { windows: list.length ? list : lastClosed ? [lastClosed] : [] });
}
const changed = () => {
  if (quitting) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveSession, 400);
};

// A saved window opens where a display still is, with the app's own pages only.
function restorable(state) {
  const paths = (Array.isArray(state?.paths) ? state.paths : []).filter(path => typeof path === 'string' && /^\/(?!\/)/.test(path)).slice(0, 50);
  if (!paths.length) return null;
  const bounds = state.bounds ?? {};
  const visible = screen.getAllDisplays().some(({ workArea: area }) => bounds.x < area.x + area.width && bounds.x + bounds.width > area.x &&
    bounds.y < area.y + area.height && bounds.y + bounds.height > area.y);
  const size = bounds.width >= 420 && bounds.height >= 480 ? { width: bounds.width, height: bounds.height } : {};
  return { paths, active: Number.isInteger(state.active) ? state.active : 0, maximized: !!state.maximized,
    bounds: visible ? { ...size, x: bounds.x, y: bounds.y } : size };
}

const isSettings = url => url.pathname === '/' && url.searchParams.get('view') === 'settings';
const link = path => 'oner://open' + path;
function linkPath(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'oner:' && url.host === 'open') return (url.pathname || '/') + url.search + url.hash;
  } catch {}
}

const hooks = {
  get origin() { return origin; },
  settings: isSettings,
  route, link, changed,
  openWindow: state => newWindow(state),
  focused: window => { focusedWindow = window; },
  stayed: () => { quitting = restart = false; },
  closing(window) {
    windows.delete(window);
    if (focusedWindow === window) focusedWindow = [...windows].at(-1);
    // A window that waited for its tabs cancelled the quit, so quitting goes on from here.
    if (quitting) return void setImmediate(() => app.quit());
    if (!windows.size) lastClosed = window.state();
    saveSession();
  },
};

function newWindow(state) {
  const window = new TabWindow(hooks, state ?? undefined);
  windows.add(window);
  focusedWindow = window;
  return window;
}

const tabWindow = base => base && [...windows].find(window => window.base.id === base.id);
const settingsFocused = () => !!settingsWindow && BaseWindow.getFocusedWindow()?.id === settingsWindow.id;
const currentWindow = () => tabWindow(BaseWindow.getFocusedWindow()) ?? focusedWindow ?? [...windows].at(-1);
const currentContents = () => settingsFocused() ? settingsWindow.webContents : currentWindow()?.contents;

function reveal(base) {
  if (base.isMinimized()) base.restore();
  base.focus();
}

/** Opens one of the app's pages, or another site in the browser. */
function route(href, disposition = 'foreground-tab', from) {
  const url = new URL(href);
  if (url.origin !== origin) {
    if (/^(https?|mailto):$/.test(url.protocol)) void shell.openExternal(url.href);
    return;
  }
  if (isSettings(url)) return openSettings(url.search);
  const path = url.pathname + url.search + url.hash;
  const target = from ?? currentWindow();
  if (disposition === 'new-window' || !target) return newWindow({ paths: [path] });
  target.add(path, { activate: disposition !== 'background-tab', next: !!from });
  if (!from) reveal(target.base);
}

function openLink(value) {
  const path = linkPath(value);
  if (!path) return;
  if (!origin) return pendingLinks.push(value);
  route(origin + path);
}

function openSettings(search = '?view=settings') {
  if (settingsWindow) {
    if (new URLSearchParams(search).has('section')) void settingsWindow.loadURL(origin + '/' + search);
    return reveal(settingsWindow);
  }
  settingsWindow = new BrowserWindow({
    width: 980, height: 720, minWidth: 420, minHeight: 480, title: 'Settings', backgroundColor: '#ffffff', show: false,
    ...(mac ? {} : { icon: join(import.meta.dirname, 'icon.png') }), webPreferences,
  });
  settingsWindow.setMenuBarVisibility(false);
  const contents = settingsWindow.webContents;
  contents.setWindowOpenHandler(({ url, disposition }) => {
    route(url, disposition);
    return { action: 'deny' };
  });
  // The settings window keeps to settings; the rest of the app opens in a tab.
  contents.on('will-navigate', event => {
    const url = new URL(event.url);
    if (url.origin === origin && url.pathname === '/' && ['settings', 'workspace'].includes(url.searchParams.get('view'))) return;
    event.preventDefault();
    route(event.url);
  });
  contents.on('context-menu', (_, params) => contextMenu(contents, params, {
    origin, link, open: (target, disposition) => route(new URL(target, origin).href, disposition),
  }).popup({ window: settingsWindow }));
  settingsWindow.once('ready-to-show', () => settingsWindow.show());
  settingsWindow.on('closed', () => { settingsWindow = null; });
  void settingsWindow.loadURL(origin + '/' + search);
}

// Updates.
let update = { state: 'idle' };
let found;
let prepared;
let installTarget;
let lastCheck = 0;
let restart = false;

function setUpdate(next) {
  const moved = next.state !== update.state;
  update = next;
  if (moved) buildMenu();
  for (const contents of [...[...windows].map(window => window.strip.webContents), settingsWindow?.webContents]) contents?.send('update', update);
}

// Where this copy of the app can replace itself: a writable app bundle or AppImage, not a disk image or a dev checkout.
function target() {
  if (!app.isPackaged) return null;
  const path = process.platform === 'linux' ? process.env.APPIMAGE : mac ? resolve(process.execPath, '../../..') : null;
  if (!path || (mac && (!path.endsWith('.app') || path.startsWith('/Volumes/') || path.includes('/AppTranslocation/')))) return null;
  try {
    accessSync(dirname(path), constants.W_OK);
    accessSync(path, constants.W_OK);
    return path;
  } catch {
    return null;
  }
}

async function checkForUpdates({ dialogs = false } = {}) {
  const tell = (message, detail, buttons = ['OK']) => dialogs
    ? dialog.showMessageBox({ type: 'info', message, detail, buttons, defaultId: 0, cancelId: buttons.length - 1 }).then(result => result.response)
    : Promise.resolve(-1);
  if (update.state === 'checking' || update.state === 'downloading') {
    return void tell(update.state === 'checking' ? 'Oner is checking for updates.' : `Oner is downloading version ${update.version}.`);
  }
  if (update.state !== 'ready') {
    lastCheck = Date.now();
    setUpdate({ state: 'checking' });
    try {
      found = await updates.findUpdate({ current: app.getVersion(), platform: process.platform, arch: process.arch, fetch: net.fetch });
    } catch (error) {
      setUpdate({ state: 'error', error: 'Could not check for updates. ' + error.message });
      return void tell('Could not check for updates', error.message);
    }
    if (!found) {
      setUpdate({ state: 'none' });
      return void tell('Oner is up to date', `You have the latest version, ${app.getVersion()}.`);
    }
    installTarget = target();
    if (!installTarget || !found.asset) {
      setUpdate({ state: 'available', version: found.version });
      if (await tell(`Oner ${found.version} is available`, `You have ${app.getVersion()}. Download the new version from GitHub.`, ['Download', 'Later']) === 0) {
        void shell.openExternal(found.page);
      }
      return;
    }
    const { version, asset } = found;
    setUpdate({ state: 'downloading', version, progress: 0 });
    try {
      const file = process.platform === 'linux' ? installTarget + '.download' : join(app.getPath('temp'), asset.name);
      let shown = 0;
      await updates.download({ asset, file, fetch: net.fetch, progress: share => {
        const percent = Math.floor(share * 100);
        if (percent > shown) setUpdate({ state: 'downloading', version, progress: (shown = percent) / 100 });
      } });
      prepared = await updates.prepare(process.platform, file, installTarget);
    } catch (error) {
      setUpdate({ state: 'error', version, error: `Could not download Oner ${version}. ${error.message}` });
      return void tell(`Could not download Oner ${version}`, error.message);
    }
    setUpdate({ state: 'ready', version });
  }
  if (await tell(`Oner ${update.version} is ready`, 'Restart Oner to finish updating. Oner also updates the next time you quit.', ['Restart Now', 'Later']) === 0) {
    installUpdate();
  }
}

function installUpdate() {
  if (update.state === 'available') return void shell.openExternal(found.page);
  if (update.state !== 'ready') return void checkForUpdates({ dialogs: true });
  // The update goes in once every window has closed, since a page may still ask to stay.
  restart = true;
  app.quit();
}

const sixHours = 6 * 60 * 60 * 1000;
function automaticCheck() {
  if (app.isPackaged && settings.checkForUpdates && Date.now() - lastCheck >= sixHours) void checkForUpdates();
}

// What the settings page shows in its App section.
function desktopSettings() {
  return { version: app.getVersion(), checkForUpdates: settings.checkForUpdates, restoreSession: settings.restoreSession,
    openAtLogin: mac ? app.getLoginItemSettings().openAtLogin : undefined, update };
}

const trusted = event => {
  const url = event.senderFrame?.url ?? '';
  return url === tabsPage || (!!origin && url.startsWith(origin + '/'));
};
ipcMain.handle('settings', event => trusted(event) ? desktopSettings() : null);
ipcMain.handle('setting', (event, key, value) => {
  if (!trusted(event) || typeof value !== 'boolean') return null;
  if (key === 'openAtLogin' && mac) app.setLoginItemSettings({ openAtLogin: value });
  else if (key === 'checkForUpdates' || key === 'restoreSession') {
    settings[key] = value;
    write('settings.json', settings);
    if (key === 'checkForUpdates') automaticCheck();
  }
  return desktopSettings();
});
ipcMain.handle('update:check', event => { if (trusted(event)) void checkForUpdates(); });
ipcMain.handle('update:install', event => { if (trusted(event)) installUpdate(); });
ipcMain.on('tab', (event, action, id, index) => {
  const window = [...windows].find(window => window.strip.webContents === event.sender);
  if (!window) return;
  const tab = window.find(id);
  if (action === 'ready') {
    window.ready = true;
    window.send();
    event.sender.send('update', update);
  } else if (action === 'new') window.add('/');
  else if (tab && action === 'select') window.select(tab);
  else if (tab && action === 'close') window.close(tab);
  else if (tab && action === 'menu') window.menu(tab);
  else if (tab && action === 'move' && Number.isInteger(index)) window.move(tab, index);
});

function go(path) {
  const window = currentWindow();
  if (!window) return newWindow({ paths: [path] });
  if (settingsFocused()) return route(origin + path);
  void window.contents.loadURL(origin + path);
}

function buildMenu() {
  const check = { label: 'Check for Updates…', enabled: !['checking', 'downloading'].includes(update.state), click: () => checkForUpdates({ dialogs: true }) };
  if (update.state === 'ready') Object.assign(check, { label: `Restart to Update to ${update.version}`, click: installUpdate });
  if (update.state === 'downloading') check.label = `Downloading Oner ${update.version}…`;
  const settingsItem = { label: mac ? 'Settings…' : 'Settings', accelerator: 'CmdOrCtrl+,', click: () => openSettings() };
  const about = { label: 'About Oner', click: () => app.showAboutPanel() };
  const contents = () => currentContents();
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(mac ? [{ label: app.name, submenu: [
      { role: 'about' }, check, { type: 'separator' }, settingsItem, { type: 'separator' },
      { role: 'services' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' },
      { type: 'separator' }, { role: 'quit' },
    ] }] : []),
    { label: 'File', submenu: [
      { label: 'New Tab', accelerator: 'CmdOrCtrl+T', click: () => {
        const window = currentWindow();
        if (!window) return newWindow();
        window.add('/');
        reveal(window.base);
      } },
      { label: 'New Window', accelerator: 'CmdOrCtrl+N', click: () => newWindow() },
      { label: 'Reopen Closed Tab', accelerator: 'Shift+CmdOrCtrl+T', click: () => currentWindow()?.reopen() },
      { type: 'separator' },
      { label: 'Copy Link', accelerator: 'Shift+CmdOrCtrl+C', click: () => {
        const url = contents() && new URL(contents().getURL());
        if (url?.origin === origin) clipboard.writeText(link(url.pathname + url.search + url.hash));
      } },
      { type: 'separator' },
      { label: 'Close Tab', accelerator: 'CmdOrCtrl+W', click: () => {
        if (settingsFocused()) settingsWindow.close();
        else tabWindow(BaseWindow.getFocusedWindow())?.close();
      } },
      { label: 'Close Window', accelerator: 'Shift+CmdOrCtrl+W', click: () => BaseWindow.getFocusedWindow()?.close() },
      ...(mac ? [] : [{ type: 'separator' }, settingsItem, { type: 'separator' }, { role: 'quit' }]),
    ] },
    { role: 'editMenu' },
    { label: 'View', submenu: [
      { label: 'Reload', accelerator: 'CmdOrCtrl+R', click: () => contents()?.reload() },
      { label: 'Force Reload', accelerator: 'Shift+CmdOrCtrl+R', click: () => contents()?.reloadIgnoringCache() },
      { label: 'Developer Tools', accelerator: mac ? 'Alt+Cmd+I' : 'Ctrl+Shift+I', click: () => contents()?.toggleDevTools() },
      { type: 'separator' },
      { label: 'Actual Size', accelerator: 'CmdOrCtrl+0', click: () => contents()?.setZoomLevel(0) },
      { label: 'Zoom In', accelerator: 'CmdOrCtrl+=', click: () => contents()?.setZoomLevel(Math.min(contents().getZoomLevel() + 0.5, 4)) },
      { label: 'Zoom In', accelerator: 'CmdOrCtrl+Plus', visible: false, click: () => contents()?.setZoomLevel(Math.min(contents().getZoomLevel() + 0.5, 4)) },
      { label: 'Zoom Out', accelerator: 'CmdOrCtrl+-', click: () => contents()?.setZoomLevel(Math.max(contents().getZoomLevel() - 0.5, -3)) },
      { type: 'separator' },
      { role: 'togglefullscreen' },
    ] },
    { label: 'Go', submenu: [
      { label: 'Back', accelerator: 'CmdOrCtrl+[', click: () => contents()?.navigationHistory.goBack() },
      { label: 'Forward', accelerator: 'CmdOrCtrl+]', click: () => contents()?.navigationHistory.goForward() },
      { type: 'separator' },
      { label: 'Home', accelerator: 'Shift+CmdOrCtrl+H', click: () => go('/') },
      { label: 'Projects', click: () => go('/projects?view=projects') },
      { label: 'People', click: () => go('/projects?view=people') },
      { type: 'separator' },
      // The page opens its own search on this shortcut, so the item only presses it.
      { label: 'Search…', accelerator: 'CmdOrCtrl+K', registerAccelerator: false, click: () =>
        contents()?.sendInputEvent({ type: 'keyDown', keyCode: 'K', modifiers: [mac ? 'meta' : 'control'] }) },
    ] },
    { label: 'Window', role: 'window', submenu: [
      { role: 'minimize' }, ...(mac ? [{ role: 'zoom' }] : []),
      { type: 'separator' },
      { label: 'Show Next Tab', accelerator: 'Ctrl+Tab', registerAccelerator: false, click: () => currentWindow()?.cycle(1) },
      { label: 'Show Previous Tab', accelerator: 'Ctrl+Shift+Tab', registerAccelerator: false, click: () => currentWindow()?.cycle(-1) },
      ...(mac ? [{ type: 'separator' }, { role: 'front' }] : []),
    ] },
    { label: 'Help', role: 'help', submenu: [
      ...(mac ? [] : [about, check, { type: 'separator' }]),
      { label: 'Release Notes', click: () => shell.openExternal(`${repository}/releases/tag/v${app.getVersion()}`) },
      { label: 'Oner on GitHub', click: () => shell.openExternal(repository) },
      { label: 'Report an Issue', click: () => shell.openExternal(`${repository}/issues/new`) },
    ] },
  ]));
}

app.setAboutPanelOptions({
  applicationName: 'Oner', applicationVersion: app.getVersion(), version: `Electron ${process.versions.electron}`,
  copyright: 'Copyright © Oner contributors. MIT License.', website: repository, iconPath: join(import.meta.dirname, 'icon.png'),
  credits: 'Projects and tasks for people and their agents, on your computer or shared through Oner Cloud.',
});

app.on('open-url', (event, url) => {
  event.preventDefault();
  openLink(url);
});
app.on('second-instance', (_, argv) => {
  const value = argv.find(arg => arg.startsWith('oner:'));
  if (value) return openLink(value);
  const window = currentWindow();
  if (window) reveal(window.base);
  else if (origin) newWindow();
});
app.on('activate', () => { if (origin && !windows.size) newWindow(); });
app.on('window-all-closed', () => { if (!mac) app.quit(); });
app.on('before-quit', () => {
  if (quitting) return;
  if (origin) saveSession();
  quitting = true;
});
// Every window has closed and the quit can no longer be cancelled. A downloaded update goes in now,
// also when the user quit without restarting for it.
app.on('will-quit', () => {
  let installed = false;
  if (update.state === 'ready') {
    try {
      updates.install(process.platform, prepared, installTarget);
      installed = true;
    } catch (error) {
      if (restart) dialog.showErrorBox('Could not install the update', error.message);
    }
  }
  if (restart) app.relaunch(installed && process.platform === 'linux' ? { execPath: installTarget, args: [] } : undefined);
});

// A top-level await on whenReady would hold the module, and Electron fires ready after it loads.
if (primary) app.whenReady().then(async () => {
  if (app.isPackaged) app.setAsDefaultProtocolClient('oner');
  try {
    const { serve } = await import('../panel/server.mjs');
    const { port } = await serve(4739, 40);
    origin = `http://127.0.0.1:${port}`;
  } catch (error) {
    dialog.showErrorBox('Oner could not start', String(error?.message ?? error));
    app.exit(1);
    return;
  }
  buildMenu();
  const { windows: list } = read('session.json', { windows: [] });
  const saved = settings.restoreSession && Array.isArray(list) ? list.map(restorable).filter(Boolean) : [];
  for (const state of saved.length ? saved : [undefined]) newWindow(state);
  for (const value of [...process.argv.filter(arg => arg.startsWith('oner:')), ...pendingLinks.splice(0)]) openLink(value);
  setTimeout(automaticCheck, 10_000);
  setInterval(automaticCheck, 60 * 60 * 1000);
});
