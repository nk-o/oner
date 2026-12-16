import { useEffect, useRef, useState } from 'react';
import { Picker } from './controls';
import { PanelUpdate, request, restart } from './settings-api';

type Connection = { name: string; destination?: string; error?: boolean };
type WorkspaceLink = { name: string; version: string; connections: Connection[]; repository: string | null; pending?: number };
type Project = { id: string; name: string; key?: string; repositories: number; conflicts: number };
type Overview = {
  path: string; version: string; connections?: Connection[]; incomplete: boolean;
  team: null | { error: true } | { error?: false; repository: string; pending: number; projects: Project[] };
  runs: { branch: string; repo: string; status: string; updated?: string; project?: string }[];
};
type Details = {
  purpose: string; repos: { repo: string; role: string }[];
  tasks: { goal: string; repo: string; status: string; next?: string }[] | null;
  rules: { mandatory: boolean; roles?: string[]; text: string; when?: string }[];
};
type Access = {
  version: string;
  workspaces: { name: string; projects: { name: string; origins: string[] }[]; waiting: number }[];
  repositories: { origin: string; name?: string; destination?: string; mode: string; choices?: string[] }[];
};

const workspaceName = () => new URLSearchParams(location.search).get('name') ?? 'default';
function remember(name: string) {
  const url = new URL(location.href);
  url.searchParams.set('name', name);
  history.replaceState(null, '', url);
}
const repositories = (n: number) => n + (n === 1 ? ' repository' : ' repositories');
const projectLink = (project: string) => '/projects?' + new URLSearchParams({ project });
const choices = (items: Connection[]) => Object.fromEntries(items.filter(item => !item.error).map(({ name, destination }) =>
  [name, (name === 'default' ? 'Default' : name) + ' · ' + (destination?.split('/').slice(-2).join('/') || 'Not connected')]));

function ProjectDetails({ project, name, version }: { project: Project; name: string; version: string }) {
  const [data, setData] = useState<Details>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    request<Details>('workspace?' + new URLSearchParams({ name, version, project: project.id })).then(setData, () => setFailed(true));
  }, [name, version, project.id]);
  if (failed) return <p role="alert">Could not read this project. Refresh the workspace to try again.</p>;
  if (!data) return <p>Reading project…</p>;
  return <div className="project-info">
    {project.key && <a href={projectLink(project.key)}>Open project</a>}
    {!!project.conflicts && <p role="alert">Conflicting edits need a decision before work can continue.</p>}
    {data.purpose && <p>{data.purpose}</p>}
    <h3>Repositories</h3>
    {data.repos.length ? data.repos.map(r => <p key={r.repo}><code>{r.repo}</code>{r.role && ' · ' + r.role}</p>) : <p>No repositories yet.</p>}
    <h3>Open tasks</h3>
    {!data.tasks ? <p role="alert">Task status is unconfirmed. Refresh after the next team sync.</p> :
      data.tasks.length ? data.tasks.map((t, i) => <p key={i}>{t.goal}<small>{[t.status, t.repo, t.next].filter(Boolean).join(' · ')}</small></p>) : <p>No open tasks.</p>}
    <h3>Rules</h3>
    {data.rules.length ? data.rules.map((r, i) => <p key={i}><small>{[r.mandatory ? 'Required' : 'Advice', r.roles?.join(', ') || 'All roles', r.when].filter(Boolean).join(' · ')}</small>{r.text}</p>) :
      <p>No rules apply to these repositories.</p>}
  </div>;
}

function ProjectRow(props: { project: Project; name: string; version: string }) {
  const [opened, setOpened] = useState(false);
  return <details onToggle={e => { if (e.currentTarget.open) setOpened(true); }}>
    <summary>{props.project.name} <small>{repositories(props.project.repositories)}</small></summary>
    {opened && <ProjectDetails {...props}/>}
  </details>;
}

export function Workspace() {
  const [name, setName] = useState(workspaceName);
  const [data, setData] = useState<Overview>();
  const [connections, setConnections] = useState<Connection[]>([]);
  const [error, setError] = useState('');
  const latest = useRef(0);
  async function refresh(next: string) {
    const id = ++latest.current;
    setName(next);
    setData(undefined);
    setError('');
    try {
      const result = await request<Overview>('workspace?name=' + encodeURIComponent(next));
      if (latest.current !== id) return;
      setConnections(result.connections ?? []);
      setData(result);
    } catch {
      if (latest.current === id) setError('Could not read the workspace. Check the local files and refresh.');
    }
  }
  useEffect(() => { refresh(workspaceName()); }, []);
  const team = data?.team;
  return <main className="settings-page" id="view-workspace">
    <PanelUpdate editing={false}/>
    <div className="settings-scroll"><div className="settings-center">
      <div className="settings-head"><h1>Workspace</h1>
        <div className="actions">
          <a href="/projects?view=projects">Projects</a>
          <a href={'/?view=settings&section=team&name=' + encodeURIComponent(name || 'default')} data-view-link="settings">Manage access</a>
          <button id="workspace-refresh" onClick={() => refresh(name)}>Refresh</button>
        </div>
      </div>
      {!!connections.length && <Picker id="workspace-view" label="Workspace to view" value={name}
        options={{ ...choices(connections), '': 'Personal runs only' }} missing="Workspace unavailable"
        onChange={next => { remember(next); refresh(next); }}/>}
      <div id="workspace" aria-live="polite">
        {error ? <p role="alert" className="notice">{error}</p> : !data ? <p className="loading">Reading workspace…</p> : <>
          {!data.connections && !team?.error && <p role="alert">{restart}</p>}
          {name && <section>
            <h2>Team projects</h2>
            {team?.error ? <p role="alert">Could not read the team workspace. Check the local copy and refresh.</p> :
              !team ? <p>Choose Manage access to connect a private Git repository.</p> : <>
                <p><code>{team.repository}</code> · Local copy · {team.pending ? team.pending + (team.pending === 1 ? ' edit' : ' edits') + ' pending sync' : 'No pending edits'}</p>
                {team.projects.length ? team.projects.map(p => <ProjectRow key={p.id} project={p} name={name} version={data.version}/>) :
                  <p>No team projects yet. Ask your agent to add a project.</p>}
              </>}
          </section>}
          <section>
            <h2>Personal runs</h2>
            <p>Runs stay on this computer in <code>{data.path}</code>.</p>
            {data.incomplete && <p role="alert">Could not read all saved runs. Check the local files and refresh.</p>}
            {data.runs.map((r, i) => <div className="setting-row" key={i}><div>
              {r.project ? <a href={projectLink(r.project)}>{r.branch}</a> : r.branch}
              <small>{[r.status, r.repo, r.updated && 'Saved ' + new Date(r.updated).toLocaleString()].filter(Boolean).join(' · ')}</small>
            </div></div>)}
            {!data.runs.length && !data.incomplete && <p>No open runs on this computer.</p>}
          </section>
        </>}
      </div>
    </div></div>
  </main>;
}

const modes: Record<string, string> = { rules: 'Rules only', team: 'Team', personal: 'Personal' };
const help: Record<string, string> = {
  rules: 'Use project rules without sharing tasks or edits.',
  team: 'Share team tasks and edits, including pending edits for this workspace.',
  personal: 'Keep repositories offline and ignore workspace rules.',
};

export function Team({ active, onDraft }: { active: boolean; onDraft: (dirty: boolean) => void }) {
  const [link, setLink] = useState<WorkspaceLink>();
  const [name, setName] = useState(() => workspaceName() || 'default');
  const [newName, setNewName] = useState('');
  const [url, setUrl] = useState('');
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(true);
  const [access, setAccess] = useState<Access>();
  const [accessError, setAccessError] = useState('');
  const [notice, setNotice] = useState('');
  const [mode, setMode] = useState('rules');
  const [search, setSearch] = useState('');
  const [origin, setOrigin] = useState('');
  const [lookup, setLookup] = useState('');
  const [selected, setSelected] = useState(new Set<string>());
  const dirty = Boolean(busy || selected.size || newName || url || origin);
  useEffect(() => { onDraft(dirty); }, [dirty, onDraft]);

  async function permissions(change: { lookup?: string; origins?: string[]; mode?: string; version?: string; name?: string } = {}) {
    setBusy(true);
    setAccessError('');
    setNotice(change.origins ? 'Saving permissions…' : 'Reading permissions…');
    try {
      const result = await request<Access>('permissions', change);
      setAccess(result);
      setLookup(change.lookup ?? '');
      if (change.lookup) setOrigin('');
      if (!change.origins) setSearch(change.lookup ?? '');
      setSelected(new Set());
      setNotice(change.origins ? 'Updated ' + repositories(change.origins.length) + '.' : '');
    } catch (error) {
      setAccessError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function connect(next: string, change?: { url: string } | { personal: true }) {
    setBusy(true);
    setFailure('');
    setMessage(change ? 'Switching workspace…' : '');
    const target = next || newName.trim();
    const startedAt = location.href;
    try {
      const result = await request<WorkspaceLink>('connection?name=' + encodeURIComponent(target),
        change && { ...change, version: link?.version, name: target, create: !next });
      if (!result.connections?.some(item => item.name === target && !item.error) || result.name !== target) {
        setLink(result);
        setName('');
        setFailure(result.connections ? 'Workspace unavailable. Choose another workspace.' : restart);
        setMessage('');
        return;
      }
      setLink(result);
      setName(result.name);
      if (change && startedAt === location.href && new URLSearchParams(location.search).get('section') === 'team') remember(result.name);
      setOpen(!result.repository);
      setAccess(undefined);
      setSelected(new Set());
      setUrl('');
      setNewName('');
      if (result.repository) await permissions();
      setMessage(change ? 'Workspace updated.' : '');
    } catch (error) {
      if (!change) setLink(undefined);
      setFailure((error as Error).message);
      setMessage('');
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => { connect(workspaceName() || 'default'); }, []);
  const valid = link?.connections?.some(item => item.name === link.name && !item.error);
  const create = valid && !name;
  const connected = valid && name && link?.repository;
  const workspace = access?.workspaces.find(item => item.name === name);
  function choose(next: string) {
    if (busy) return;
    setName(next);
    setUrl('');
    setNewName('');
    setOrigin('');
    setMode('rules');
    setAccess(undefined);
    setSelected(new Set());
    setFailure('');
    setMessage('');
    setOpen(!next);
    if (next) {
      remember(next);
      connect(next);
    }
  }
  const [historyName,setHistoryName] = useState<string>();
  useEffect(() => {
    function restore() {
      const team = new URLSearchParams(location.search).get('section') === 'team';
      setHistoryName(team ? workspaceName() : undefined);
    }
    if (active) restore();
    window.addEventListener('popstate',restore);
    return () => window.removeEventListener('popstate',restore);
  }, [active]);
  useEffect(() => {
    if (!active || busy || historyName === undefined) return;
    setHistoryName(undefined);
    if (historyName === name) return;
    if (dirty) {
      remember(name);
      setMessage('Kept this workspace open because you have unsaved changes.');
    } else choose(historyName);
  }, [active,busy,historyName]);
  const query = search.trim().toLowerCase();
  const rows = new Map(access?.repositories.map(row => [row.origin, row]));
  const known = new Set(workspace?.projects.flatMap(p => p.origins));
  const other = [...rows.values()].filter(r => !known.has(r.origin) &&
    (r.name === name || r.origin === lookup || (query && r.origin.toLowerCase().includes(query)))).map(r => r.origin);
  const groups = [...(workspace?.projects ?? []), { name: 'Outside this workspace’s projects', origins: other }].map(group => ({
    ...group, visible: group.origins.filter(key => group.name.toLowerCase().includes(query) || key.toLowerCase().includes(query)),
  })).filter(group => group.visible.length);
  const visible = new Set(groups.flatMap(g => g.visible));
  function box(keys: string[]) {
    const count = keys.filter(key => selected.has(key)).length;
    return <input type="checkbox" checked={count === keys.length} ref={node => {
      if (node) node.indeterminate = count > 0 && count < keys.length;
    }} onChange={e => {
      const next = new Set(selected);
      for (const key of keys) e.target.checked ? next.add(key) : next.delete(key);
      setSelected(next);
    }}/>;
  }
  return <>
    <h2>Team workspace</h2>
    <form id="connection" onSubmit={e => { e.preventDefault(); if (!busy) connect(name, { url: url.trim() }); }}>
      {!!link?.connections?.length && <Picker id="connection-name" label="Workspace to manage" disabled={busy}
        value={name} missing="Choose a workspace" options={{ ...choices(link.connections), ...(valid && { '': 'Add workspace…' }) }} onChange={choose}/>}
      {create && <input id="workspace-name" aria-label="New workspace name" placeholder="Workspace name, e.g. studio"
        pattern={String.raw`[a-z][a-z0-9\-]{0,39}`} maxLength={40} autoFocus required value={newName} disabled={busy} onChange={e => setNewName(e.target.value)}/>}
      <p id="connection-status" role="status">{busy && !link ? 'Reading connection…' : valid && name && (connected ?
        'Connected to ' + connected + (link?.pending ? ' · Pending edits ' + link.pending : '') : 'Disconnected · Repositories stay local')}</p>
      {!valid && failure && <button type="button" id="retry-connection" disabled={busy} onClick={() => connect(workspaceName() || 'default')}>Retry</button>}
      {valid && <details id="connection-edit" open={open} onToggle={e => setOpen(e.currentTarget.open)}>
        <summary>Connection settings</summary>
        <label className="setting-field">Private Git URL
          <input id="team-url" placeholder="git@example.com:studio/workspace.git" autoComplete="off" spellCheck={false}
            aria-describedby="git-help" disabled={busy} required value={url} onChange={e => setUrl(e.target.value)}/>
        </label>
        <p id="git-help">Use an empty private repository or an existing Oner workspace. Git uses this computer’s sign-in. Leave out passwords and tokens.</p>
        <div className="actions">
          <button className="primary" id="connect" disabled={busy}>{connected ? 'Change repository' : 'Connect'}</button>
          {connected && <button type="button" id="personal" disabled={busy} onClick={() => connect(name, { personal: true })}>Disconnect</button>}
        </div>
      </details>}
      <p id="connection-message" role={failure ? 'alert' : 'status'} className={failure ? 'error' : ''}>{failure || message}</p>
    </form>
    {connected && <div id="permissions">
      <h2>Repository permissions</h2>
      <p>Rules apply automatically when one workspace matches. If several match, choose a workspace above, select the repository and save permissions.</p>
      <p id="permission-message" role={accessError ? 'alert' : 'status'}>{accessError || notice}</p>
      {workspace && access && <fieldset disabled={busy}>
        {!!workspace.waiting && <p id="permission-note">{workspace.waiting} pending edits stay here until team access and sync resume.</p>}
        <input id="permission-search" aria-label="Search projects or repositories" placeholder="Search projects or repositories"
          autoComplete="off" value={search} onChange={e => { setSearch(e.target.value); setSelected(new Set()); }}/>
        <div className="actions">
          <button id="select-visible" disabled={selected.size === visible.size} onClick={() => setSelected(visible)}>Select visible</button>
          <button id="clear-selection" disabled={!selected.size} onClick={() => setSelected(new Set())}>Clear</button>
          <small role="status" id="selection-count">{selected.size} of {visible.size} selected</small>
        </div>
        <div className="actions">
          <Picker id="permission-mode" label="Access for selected repositories" disabled={busy} value={mode} options={modes} onChange={setMode}/>
          <button id="apply-access" className="primary" disabled={!selected.size}
            onClick={() => permissions({ name, origins: [...selected], mode, version: access.version, lookup })}>Save permissions</button>
        </div>
        <p id="access-help">{help[mode]}</p>
        <div id="permission-list">
          {!visible.size && <p>{query ? 'No matching repositories.' : 'No repositories yet. Check an origin below.'}</p>}
          {groups.map((group, i) => {
            const single = group.origins.length === 1;
            return <div key={i}>
              {!single && <label className="project">{box(group.visible)}{group.name}<small>{repositories(group.visible.length)}</small></label>}
              {group.visible.map(key => {
                const row = rows.get(key)!;
                const status = modes[row.mode] || (row.choices ? 'Choose workspace · ' + row.choices.join(', ') : 'Unclassified · Local only');
                return <label className={single ? 'project' : 'repo'} key={key}>{box([key])}
                  <span className="repo-name">{single ? group.name : key}{single && <small>{key}</small>}</span>
                  <small className="mode">{row.name && row.name !== name ? [status, row.name, row.destination].join(' · ') : status}</small>
                </label>;
              })}
            </div>;
          })}
        </div>
        <details><summary>Check another repository</summary>
          <p>Look up an exact origin locally. This won’t register it with the team.</p>
          <div className="actions">
            <input id="lookup-origin" aria-label="Exact origin" placeholder="example.test/studio/shop" spellCheck={false}
              value={origin} onChange={e => setOrigin(e.target.value)}/>
            <button id="lookup" disabled={!origin.trim()} onClick={() => permissions({ lookup: origin.trim() })}>Check origin</button>
          </div>
        </details>
      </fieldset>}
      <button id="reload-access" disabled={busy} onClick={() => permissions()}>Reload permissions</button>
    </div>}
  </>;
}
