// A window with tabs: the tab bar (tabs.html) on top and one page of the app per tab below it.
import { BaseWindow, clipboard, dialog, Menu, WebContentsView } from 'electron';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const mac = process.platform === 'darwin';
const bar = 40;
export const tabsPage = pathToFileURL(join(here, 'tabs.html')).href;
// Electron writes `show: false` into the object a WebContentsView gets, so each view and window needs its own:
// a window made from a shared one stays hidden.
export const webPreferences = () => ({
  contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true, preload: join(here, 'preload.cjs'),
});

/** The right-click menu of a page: spelling, links, editing and copying. */
function contextMenu(contents, params, { origin, open, link }) {
  const items = [];
  const separate = () => items.length && items.at(-1).type !== 'separator' && items.push({ type: 'separator' });
  if (params.misspelledWord) {
    for (const word of params.dictionarySuggestions.slice(0, 5)) items.push({ label: word, click: () => contents.replaceMisspelling(word) });
    if (!params.dictionarySuggestions.length) items.push({ label: 'No Guesses Found', enabled: false });
    items.push({ label: 'Add to Dictionary', click: () => contents.session.addWordToSpellCheckerDictionary(params.misspelledWord) });
    separate();
  }
  if (params.linkURL) {
    const url = new URL(params.linkURL);
    if (url.origin === origin) {
      const path = url.pathname + url.search + url.hash;
      items.push({ label: 'Open Link in New Tab', click: () => open(path, 'background-tab') },
        { label: 'Open Link in New Window', click: () => open(path, 'new-window') },
        { label: 'Copy Link', click: () => clipboard.writeText(link(path)) });
    } else if (/^(https?|mailto):$/.test(url.protocol)) {
      items.push({ label: 'Open Link in Browser', click: () => open(params.linkURL) },
        { label: 'Copy Link', click: () => clipboard.writeText(params.linkURL) });
    }
    separate();
  }
  if (params.mediaType === 'image' && params.srcURL) {
    items.push({ label: 'Copy Image', click: () => contents.copyImageAt(params.x, params.y) });
    separate();
  }
  if (params.isEditable) {
    const flags = params.editFlags;
    items.push({ role: 'cut', enabled: flags.canCut }, { role: 'copy', enabled: flags.canCopy },
      { role: 'paste', enabled: flags.canPaste }, { role: 'selectAll', enabled: flags.canSelectAll });
  } else if (params.selectionText.trim()) {
    items.push({ role: 'copy' });
  }
  if (!items.length) {
    const history = contents.navigationHistory;
    items.push({ label: 'Back', enabled: history.canGoBack(), click: () => history.goBack() },
      { label: 'Forward', enabled: history.canGoForward(), click: () => history.goForward() },
      { label: 'Reload', click: () => contents.reload() });
  }
  if (items.at(-1).type === 'separator') items.pop();
  return Menu.buildFromTemplate(items);
}

export class TabWindow {
  tabs = [];
  active = null;
  closed = [];
  /** The tab bar has loaded and can take its state. */
  ready = false;
  /** The window's state when it started closing its tabs, which may still ask to stay. */
  closing = null;

  /** hooks: origin, route(url, disposition, from), openWindow(state), link(path), changed(), focused(window),
   * closing(window), stayed(). */
  constructor(hooks, { bounds, maximized, paths = ['/'], active = 0 } = {}) {
    this.hooks = hooks;
    this.base = new BaseWindow({
      width: 1280, height: 860, ...bounds, minWidth: 420, minHeight: 480, title: 'Oner', backgroundColor: '#ffffff', show: false,
      ...(mac ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 14, y: 13 } } : { icon: join(here, 'icon.png') }),
    });
    this.strip = new WebContentsView({ webPreferences: webPreferences() });
    this.strip.setBackgroundColor('#f3f3f4');
    this.strip.webContents.on('before-input-event', (event, input) => this.shortcut(event, input));
    this.strip.webContents.on('will-navigate', event => event.preventDefault());
    this.base.contentView.addChildView(this.strip);
    void this.strip.webContents.loadURL(tabsPage);
    for (const path of paths) this.add(path, { activate: false });
    this.select(this.tabs[active] ?? this.tabs[0]);
    this.layout();
    this.base.on('resize', () => { this.layout(); hooks.changed(); });
    this.base.on('move', () => hooks.changed());
    this.base.on('focus', () => { hooks.focused(this); this.active?.view.webContents.focus(); });
    this.base.on('enter-full-screen', () => this.send());
    this.base.on('leave-full-screen', () => this.send());
    // A page with an upload or image edit in progress blocks unload, so the tabs close first and may keep the window open.
    this.base.on('close', event => {
      if (!this.tabs.length) return hooks.closing(this);
      event.preventDefault();
      if (this.closing) return;
      this.closing = this.state();
      for (const tab of [...this.tabs]) tab.view.webContents.close({ waitForBeforeUnload: true });
    });
    this.base.on('closed', () => this.strip.webContents.close());
    if (maximized) this.base.maximize();
    this.base.show();
  }

  get contents() { return this.active?.view.webContents; }

  add(path, { activate = true, next = false } = {}) {
    const view = new WebContentsView({ webPreferences: webPreferences() });
    view.setBackgroundColor('#ffffff');
    view.setVisible(false);
    const contents = view.webContents;
    const tab = { id: contents.id, view, title: 'Oner', loading: true, path };
    const index = next && this.active ? this.tabs.indexOf(this.active) + 1 : this.tabs.length;
    this.tabs.splice(index, 0, tab);
    this.base.contentView.addChildView(view);
    this.layout();
    const { hooks } = this;
    contents.setWindowOpenHandler(({ url, disposition }) => {
      hooks.route(url, disposition, this);
      return { action: 'deny' };
    });
    contents.on('will-navigate', event => {
      const url = new URL(event.url);
      if (url.origin === hooks.origin) return;
      event.preventDefault();
      hooks.route(event.url, 'foreground-tab', this);
    });
    contents.on('page-title-updated', (_, title) => {
      tab.title = title.replace(/ · Oner$/, '') || 'Oner';
      if (tab === this.active) this.base.setTitle(title);
      this.send();
    });
    contents.on('did-start-loading', () => { tab.loading = true; this.send(); });
    contents.on('did-stop-loading', () => { tab.loading = false; this.send(); });
    for (const event of ['did-navigate', 'did-navigate-in-page']) contents.on(event, () => {
      const url = new URL(contents.getURL());
      if (url.origin === hooks.origin) tab.path = url.pathname + url.search + url.hash;
      hooks.changed();
    });
    contents.on('before-input-event', (event, input) => this.shortcut(event, input));
    contents.on('destroyed', () => this.remove(tab));
    contents.on('will-prevent-unload', event => {
      const choice = dialog.showMessageBoxSync(this.base, { type: 'warning', message: 'Leave this page?',
        detail: 'You may lose unsaved changes or interrupt an upload.', buttons: ['Leave', 'Stay'], defaultId: 1, cancelId: 1 });
      if (choice === 0) return event.preventDefault();
      tab.moved = false;
      this.closing = null;
      hooks.stayed();
    });
    contents.on('context-menu', (_, params) => contextMenu(contents, params, {
      origin: hooks.origin, link: hooks.link,
      open: (target, disposition) => hooks.route(new URL(target, hooks.origin).href, disposition, this),
    }).popup({ window: this.base }));
    void contents.loadURL(hooks.origin + path);
    if (activate) this.select(tab);
    else this.send();
    hooks.changed();
    return tab;
  }

  find(id) { return this.tabs.find(tab => tab.id === id); }

  select(tab, { focusPage = true } = {}) {
    if (!tab) return;
    this.active = tab;
    for (const other of this.tabs) other.view.setVisible(other === tab);
    this.base.setTitle(tab.view.webContents.getTitle() || 'Oner');
    if (focusPage) tab.view.webContents.focus();
    this.send();
    this.hooks.changed();
  }

  /** Selects the tab `step` places away, wrapping around. */
  cycle(step) {
    const index = this.tabs.indexOf(this.active);
    this.select(this.tabs[(index + step + this.tabs.length) % this.tabs.length]);
  }

  close(tab = this.active) {
    if (!tab) return;
    if (this.tabs.length === 1) return this.base.close();
    tab.view.webContents.close({ waitForBeforeUnload: true });
  }

  /** Forgets a tab whose page is gone. */
  remove(tab) {
    const index = this.tabs.indexOf(tab);
    if (index < 0) return;
    if (tab.moved) this.hooks.openWindow({ paths: [tab.path] });
    else this.closed.push(tab.path);
    this.tabs.splice(index, 1);
    if (this.base.isDestroyed()) return;
    this.base.contentView.removeChildView(tab.view);
    if (!this.tabs.length) return this.base.close();
    if (this.active === tab) this.select(this.tabs[Math.min(index, this.tabs.length - 1)]);
    else {
      if (this.strip.webContents.isFocused()) this.contents.focus();
      this.send();
    }
    this.hooks.changed();
  }

  reopen() {
    const path = this.closed.pop();
    if (path) this.add(path);
  }

  move(tab, index) {
    this.tabs.splice(this.tabs.indexOf(tab), 1);
    this.tabs.splice(Math.max(0, Math.min(index, this.tabs.length)), 0, tab);
    this.send();
    this.hooks.changed();
  }

  menu(tab) {
    const others = this.tabs.filter(other => other !== tab);
    const right = this.tabs.slice(this.tabs.indexOf(tab) + 1);
    Menu.buildFromTemplate([
      { label: 'New Tab', click: () => this.add('/') },
      { label: 'Duplicate Tab', click: () => { this.select(tab); this.add(tab.path, { next: true }); } },
      { label: 'Copy Link', click: () => clipboard.writeText(this.hooks.link(tab.path)) },
      { label: 'Move to New Window', enabled: others.length > 0, click: () => {
        tab.moved = true;
        this.close(tab);
      } },
      { type: 'separator' },
      { label: 'Close Tab', click: () => this.close(tab) },
      { label: 'Close Other Tabs', enabled: others.length > 0, click: () => others.forEach(other => this.close(other)) },
      { label: 'Close Tabs to the Right', enabled: right.length > 0, click: () => right.forEach(other => this.close(other)) },
      { type: 'separator' },
      { label: 'Reopen Closed Tab', enabled: this.closed.length > 0, click: () => this.reopen() },
    ]).popup({ window: this.base });
  }

  // Tab shortcuts that a menu cannot hold: one accelerator per item, and none for nine numbered tabs.
  shortcut(event, input) {
    if (input.type !== 'keyDown') return;
    const command = mac ? input.meta : input.control;
    if (command && !input.alt && !input.shift && /^Digit[1-9]$/.test(input.code)) {
      const n = Number(input.code.at(-1));
      this.select(n === 9 ? this.tabs.at(-1) : this.tabs[n - 1]);
    } else if (input.code === 'F6' && !input.control && !input.meta && !input.alt) {
      if (input.isAutoRepeat) return event.preventDefault();
      if (this.strip.webContents.isFocused()) this.contents.focus();
      else {
        this.strip.webContents.focus();
        this.send({ focusTab: true });
      }
    } else if (input.control && !input.meta && !input.alt && input.code === 'Tab') {
      this.cycle(input.shift ? -1 : 1);
    } else if (mac && input.meta && input.shift && !input.alt && ['BracketLeft', 'BracketRight'].includes(input.code)) {
      this.cycle(input.code === 'BracketLeft' ? -1 : 1);
    } else if (!mac && input.control && !input.shift && !input.alt && ['PageUp', 'PageDown'].includes(input.code)) {
      this.cycle(input.code === 'PageUp' ? -1 : 1);
    } else return;
    event.preventDefault();
  }

  layout() {
    const { width, height } = this.base.getContentBounds();
    this.strip.setBounds({ x: 0, y: 0, width, height: bar });
    for (const tab of this.tabs) tab.view.setBounds({ x: 0, y: bar, width, height: Math.max(0, height - bar) });
  }

  send({ focusTab = false } = {}) {
    if (!this.ready) return;
    this.strip.webContents.send('tabs', {
      tabs: this.tabs.map(({ id, title, loading }) => ({ id, title, loading })),
      active: this.active?.id, fullscreen: this.base.isFullScreen(), focusTab,
    });
  }

  state() {
    if (this.closing) return this.closing;
    return { bounds: this.base.getNormalBounds(), maximized: this.base.isMaximized(),
      paths: this.tabs.map(tab => tab.path), active: Math.max(0, this.tabs.indexOf(this.active)) };
  }
}
