// Settings on one page. Each section holds one or two things, so a list of sections beside them only added a press and left the window half empty.
import { useEffect, useRef, useState } from 'react';
import { Profile } from './images';
import { settings } from './model';
import { PanelUpdate, request } from './settings-api';
import { desktop, DesktopSettings } from './settings-desktop';
import { Cloud } from './settings-workspace';

function Storage() {
  const [path, setPath] = useState('');
  useEffect(() => { request<{path: string}>('workspace').then(data => setPath(data.path), () => {}); }, []);
  return path ? <section data-category="data"><h2>Personal data</h2>
    <p id="settings-location">Personal projects stay on this computer in <code>{path}</code>. Oner works without an account or a connection.</p></section> : null;
}

export function Settings() {
  const page = useRef<HTMLDivElement>(null);
  // An address that names a section, such as the one behind "Sign in", opens the page there. The section, or what stands above it, may load later, so the page follows it until the person takes over.
  useEffect(() => {
    if (!settings) return;
    const box = page.current!, reach = () => box.querySelector(`[data-category="${CSS.escape(settings!)}"]`)?.scrollIntoView();
    const watch = new MutationObserver(reach), hands = new AbortController(), stop = () => { watch.disconnect(); hands.abort(); };
    reach();
    watch.observe(box, {childList: true, subtree: true});
    for (const name of ['wheel', 'pointerdown', 'keydown']) addEventListener(name, stop, {signal: hands.signal, passive: true});
    return stop;
  }, []);
  return <div className="settings-page o-settings" id="view-settings"><PanelUpdate/>
    <h1>Settings</h1>
    <div className="settings-scroll" ref={page}>
      <section data-category="general"><Profile/></section>
      <section data-category="cloud"><Cloud/></section>
      {desktop && <section data-category="app"><DesktopSettings/></section>}
      <Storage/></div></div>;
}
