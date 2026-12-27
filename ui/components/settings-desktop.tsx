import { useEffect, useState } from 'react';
import { Switch } from '@base-ui/react/switch';
import { useSend } from './controls';

type Update = { state: 'idle' | 'checking' | 'none' | 'available' | 'downloading' | 'ready' | 'error'; version?: string; progress?: number; error?: string };
type Preferences = { version: string; checkForUpdates: boolean; restoreSession: boolean; openAtLogin?: boolean; messageSound: boolean; update: Update };
type Desktop = {
  settings(): Promise<Preferences>;
  setSetting(key: string, value: boolean): Promise<Preferences>;
  readingChat(team: string, room: string, thread: number | undefined, visible: boolean): void;
  refreshChats(): void;
  notificationSettings(): Promise<void>;
  onOpenChat(callback: (path: string) => void): () => void;
  onChatsChanged(callback: () => void): () => void;
  checkForUpdates(): Promise<void>;
  installUpdate(): Promise<void>;
  onUpdate(callback: (update: Update) => void): () => void;
};

/** The desktop app's bridge (desktop/preload.cjs); missing in a browser and on Oner Cloud. */
export const desktop = (window as unknown as { onerDesktop?: Desktop }).onerDesktop;

function status(update: Update, version: string) {
  switch (update.state) {
    case 'checking': return 'Checking for updates…';
    case 'none': return `Oner ${version} is up to date.`;
    case 'available': return `Oner ${update.version} is available. This copy of Oner cannot replace itself, so download it from GitHub.`;
    case 'downloading': return `Downloading Oner ${update.version}… ${Math.round((update.progress ?? 0) * 100)}%`;
    case 'ready': return `Oner ${update.version} is ready. Restart to finish updating, or it installs when you quit.`;
    case 'error': return update.error ?? 'Could not check for updates.';
    default: return `You have Oner ${version}.`;
  }
}

function Toggle({ id, label, note, checked, onChange }: { id: string; label: string; note?: string; checked: boolean; onChange: (value: boolean) => void }) {
  return <div className="setting-row">
    <label htmlFor={id}>{label}{note && <small>{note}</small>}</label>
    <Switch.Root id={id} className="setting-switch" checked={checked} onCheckedChange={onChange}><Switch.Thumb/></Switch.Root>
  </div>;
}

export function DesktopSettings() {
  const [prefs, setPrefs] = useState<Preferences>();
  const { error, send } = useSend();
  useEffect(() => {
    void send(() => desktop!.settings().then(setPrefs));
    return desktop!.onUpdate(update => setPrefs(prefs => prefs && { ...prefs, update }));
  }, []);
  const refused = error && <p role="alert">{error}</p>;
  if (!prefs) return refused || null;
  const set = (key: string) => (value: boolean) => void send(() => desktop!.setSetting(key, value).then(setPrefs));
  const { update } = prefs;
  const busy = update.state === 'checking' || update.state === 'downloading';
  const action = update.state === 'ready' ? 'Restart to update' : update.state === 'available' ? `Download Oner ${update.version}` : 'Check for updates';
  return <>
    {refused}
    <h2>Updates</h2>
    <div className="setting-row">
      <p id="update-status" role="status">{status(update, prefs.version)}</p>
      <button id="update-action" className={update.state === 'ready' || update.state === 'available' ? 'primary' : undefined} disabled={busy}
        onClick={() => void send(() => update.state === 'ready' || update.state === 'available' ? desktop!.installUpdate() : desktop!.checkForUpdates())}>{action}</button>
    </div>
    <Toggle id="check-updates" label="Check for updates automatically" note="Oner checks GitHub every six hours and downloads new versions in the background."
      checked={prefs.checkForUpdates} onChange={set('checkForUpdates')}/>
    <h2>Chat notifications</h2>
    <Toggle id="message-sound" label="Play a sound for new messages" checked={prefs.messageSound} onChange={set('messageSound')}/>
    {prefs.openAtLogin !== undefined && <div className="setting-row">
      <p>Manage banners and the Dock badge in macOS.</p>
      <button type="button" onClick={() => void send(() => desktop!.notificationSettings())}>System Settings</button>
    </div>}
    <h2>Windows</h2>
    <Toggle id="restore-session" label="Reopen windows and tabs from last time" checked={prefs.restoreSession} onChange={set('restoreSession')}/>
    {prefs.openAtLogin !== undefined &&
      <Toggle id="open-at-login" label="Open Oner when you log in" checked={prefs.openAtLogin} onChange={set('openAtLogin')}/>}
  </>;
}
