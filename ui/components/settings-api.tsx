import { useEffect, useState } from 'react';
import { read } from './server';
import { post } from './store';

const meta = (name: string) => document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)?.content;
const profile = meta('draft-profile');
const pid = Number(meta('panel-pid'));

export async function request<T>(path: string, body?: object): Promise<T> {
  if (body) return post('/api/' + path, body);
  const response = await read('/api/' + path), data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

export function PanelUpdate() {
  const [notice, setNotice] = useState('');
  useEffect(() => {
    let checking = false;
    let active = true;
    async function check() {
      if (checking || document.hidden) return;
      checking = true;
      try {
        const panel = await request<{ app: string; pid: number; panelId: string; outdated: boolean }>('panel');
        if (!active || panel.app !== 'oner-panel') return;
        if (panel.outdated !== false) setNotice('Run oner in a terminal to start the updated panel.');
        else if (panel.panelId !== profile) setNotice('Another checkout is using this address. Reopen the original panel before saving.');
        else if (panel.pid === pid) setNotice('');
        else if (sessionStorage.getItem('panelReload') === String(panel.pid)) setNotice('Panel updated. Reload this tab to continue.');
        else {
          sessionStorage.setItem('panelReload', String(panel.pid));
          location.reload();
        }
      } catch {
        // The port can be unavailable briefly while the panel restarts.
      } finally {
        checking = false;
      }
    }
    window.addEventListener('focus', check);
    const timer = setInterval(check, 15000);
    check();
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener('focus', check);
    };
  }, []);
  return notice ? <p id="panel-update" role="alert">{notice}</p> : null;
}
