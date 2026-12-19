import { useEffect, useRef, useState } from 'react';
import { Picker } from './controls';
import { PanelUpdate, request } from './settings-api';
import { Profile } from './images';
import { Cloud, Workspace } from './settings-workspace';
import { desktop, DesktopSettings } from './settings-desktop';

const categories = [
  ['general', 'General', 'M3 7h4m4 0h10M3 17h10m4 0h4M7 4v6h4V4zM13 14v6h4v-6z'],
  ['cloud', 'Oner Cloud', 'M2 20v-2q0-5 7-5t7 5v2M5 7a4 4 0 1 0 8 0 4 4 0 1 0-8 0M16 4q6 3 0 6m2 4q4 1 4 6'],
  ...desktop ? [['app', 'App', 'M3 5h18v12H3zM8 21h8M12 17v4']] : [],
];
const labels = Object.fromEntries(categories.map(([key, label]) => [key, label]));
const category = () => {
  const key = new URLSearchParams(location.search).get('section') ?? '';
  return Object.hasOwn(labels, key) ? key : 'general';
};

function Storage() {
  const [path, setPath] = useState<string>();
  useEffect(() => { request<{ path: string }>('workspace').then(data => setPath(data.path), () => setPath('')); }, []);
  return path ? <>
    <h2>Personal data</h2>
    <p id="settings-location">Personal projects stay on this computer in <code>{path}</code>. Oner works without an account or a connection.</p>
  </> : null;
}

function Preferences() {
  const [current, setCurrent] = useState(category);
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    function back() {
      setCurrent(category());
      scroller.current?.scrollTo(0, 0);
    }
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, []);
  function navigate(key: string) {
    const url = new URL(location.href);
    url.searchParams.set('section', key);
    history.pushState(null, '', url);
    setCurrent(key);
    scroller.current?.scrollTo(0, 0);
  }
  return <main className="settings-page" id="view-settings">
    <PanelUpdate editing={false}/>
    <div className="settings-scroll" ref={scroller}>
      <div id="settings">
        <div className="settings-side">
          <h1>Settings</h1>
          <nav id="settings-nav" aria-label="Settings">{categories.map(([key, label, path]) =>
            <a key={key} href={`/?view=settings&section=${key}`} data-section={key} aria-current={current === key ? 'page' : undefined}
              onClick={e => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return;
                e.preventDefault();
                navigate(key);
              }}>
              <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={path}/></svg>{label}
            </a>)}</nav>
          <Picker id="category" label="Settings category" value={current} options={labels} onChange={navigate}/>
        </div>
        <div className="settings-content">
          {current === 'general' && <section data-category="general"><Profile/><Storage/></section>}
          {current === 'cloud' && <section data-category="cloud"><Cloud/></section>}
          {current === 'app' && <section data-category="app"><DesktopSettings/></section>}
        </div>
      </div>
    </div>
  </main>;
}

export function Settings() {
  const view = new URLSearchParams(location.search).get('view');
  useEffect(() => {
    document.title = (view === 'workspace' ? 'Workspace' : 'Settings') + ' · Oner';
  }, [view]);
  return view === 'workspace' ? <Workspace/> : <Preferences/>;
}
