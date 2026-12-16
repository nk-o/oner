import { useEffect, useRef, useState } from 'react';

const meta = (name: string, root = document) => root.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)?.content;
const profile = meta('draft-profile');
const pid = Number(meta('panel-pid'));
let token = meta('token');
export const restart = 'Run oner in a terminal to start the updated panel.';

export async function request<T>(path: string, body?: object): Promise<T> {
  const post = (key: string) => fetch('/api/' + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': key }, body: JSON.stringify(body),
  });
  const key = token;
  let response = body ? await post(key ?? '') : await fetch('/api/' + path);
  // Only a refused token proves the server never started the write.
  if (body && response.status === 403 && profile) {
    const page = await fetch('/?view=settings');
    const root = new DOMParser().parseFromString(await page.text(), 'text/html');
    const fresh = meta('token', root);
    if (page.ok && meta('draft-profile', root) === profile && fresh && fresh !== key) {
      token = fresh;
      response = await post(fresh);
    }
  }
  if (path === 'permissions' && response.status === 404) throw new Error(restart);
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error), data, { status: response.status });
  return data;
}

export function PanelUpdate({ editing }: { editing: boolean }) {
  const [notice, setNotice] = useState('');
  const dirty = useRef(editing);
  dirty.current = editing;
  useEffect(() => {
    let checking = false;
    let active = true;
    function leave(event: BeforeUnloadEvent) {
      if (dirty.current) event.preventDefault();
    }
    async function check() {
      if (checking || document.hidden) return;
      checking = true;
      try {
        const panel = await request<{ app: string; pid: number; panelId: string; outdated: boolean }>('panel');
        if (!active || panel.app !== 'oner-panel') return;
        if (panel.outdated !== false) setNotice(restart);
        else if (panel.panelId !== profile) setNotice('Another checkout is using this address. Reopen the original panel before saving.');
        else if (panel.pid === pid) setNotice('');
        else if (dirty.current) setNotice('Panel updated. Finish your changes, then reload this tab.');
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
    window.addEventListener('beforeunload', leave);
    window.addEventListener('focus', check);
    const timer = setInterval(check, 15000);
    check();
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener('focus', check);
      window.removeEventListener('beforeunload', leave);
    };
  }, []);
  return notice ? <p id="panel-update" role="alert">{notice}</p> : null;
}

export function BuildResult({ message, error, lines, id }: {
  message: string; error?: boolean; lines?: string[]; id?: string;
}) {
  const visible = lines?.filter(line => !/: off \(/.test(line));
  return <div id={id} role={error ? 'alert' : 'status'} className={error ? 'result error' : 'result'}>
    {message}
    {!!visible?.length && <details><summary>Build details</summary><pre>{visible.join('\n')}</pre></details>}
  </div>;
}
