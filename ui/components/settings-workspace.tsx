import { useEffect, useState } from 'react';
import { PanelUpdate, request } from './settings-api';

type Project = { id: string; name: string; key: string };
type Overview = {
  path: string; incomplete: boolean; cloud: CloudState['status'];
  team: null | { error?: string; projects?: Project[] };
  runs: { branch: string; repo: string; status: string; updated?: string }[];
};
type Details = {
  purpose: string; repos: { repo: string; role: string }[];
  tasks: { goal: string; repo: string; status: string; next?: string }[];
  rules: { mandatory: boolean; roles?: string[]; text: string; when?: string }[];
};
type CloudState = {
  status: 'signed_in' | 'signed_out' | 'expired'; address: string;
  member: { name: string; email: string } | null; signing?: { url?: string; error?: string };
};

const projectLink = (project: string) => '/projects?' + new URLSearchParams({ project });
const signInLink = '/?view=settings&section=cloud';

function ProjectDetails({ project }: { project: Project }) {
  const [data, setData] = useState<Details>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    request<Details>('workspace?' + new URLSearchParams({ project: project.id })).then(setData, () => setFailed(true));
  }, [project.id]);
  if (failed) return <p role="alert">Could not read this project. Refresh to try again.</p>;
  if (!data) return <p>Reading project…</p>;
  return <div className="project-info">
    <a href={projectLink(project.key)}>Open project</a>
    {data.purpose && <p>{data.purpose}</p>}
    <h3>Repositories</h3>
    {data.repos.length ? data.repos.map(r => <p key={r.repo}><code>{r.repo}</code>{r.role && ' · ' + r.role}</p>) : <p>No repositories yet.</p>}
    <h3>Open tasks</h3>
    {data.tasks.length ? data.tasks.map((t, i) => <p key={i}>{t.goal}<small>{[t.status, t.repo, t.next].filter(Boolean).join(' · ')}</small></p>) : <p>No open tasks.</p>}
    <h3>Rules</h3>
    {data.rules.length ? data.rules.map((r, i) => <p key={i}><small>{[r.mandatory ? 'Required' : 'Advice', r.roles?.join(', ') || 'All roles', r.when].filter(Boolean).join(' · ')}</small>{r.text}</p>) :
      <p>No rules apply to these repositories.</p>}
  </div>;
}

function ProjectRow({ project }: { project: Project }) {
  const [opened, setOpened] = useState(false);
  return <details onToggle={e => { if (e.currentTarget.open) setOpened(true); }}>
    <summary>{project.name}</summary>
    {opened && <ProjectDetails project={project}/>}
  </details>;
}

export function Workspace() {
  const [data, setData] = useState<Overview>();
  const [error, setError] = useState('');
  async function refresh() {
    setData(undefined);
    setError('');
    try {
      setData(await request<Overview>('workspace'));
    } catch {
      setError('Could not read the workspace. Check the local files and refresh.');
    }
  }
  useEffect(() => { refresh(); }, []);
  const team = data?.team;
  return <main className="settings-page" id="view-workspace">
    <PanelUpdate editing={false}/>
    <div className="settings-scroll"><div className="settings-center">
      <div className="settings-head"><h1>Workspace</h1>
        <div className="actions">
          <a href="/projects?view=projects">Projects</a>
          <button id="workspace-refresh" onClick={refresh}>Refresh</button>
        </div>
      </div>
      <div id="workspace" aria-live="polite">
        {error ? <p role="alert" className="notice">{error}</p> : !data ? <p className="loading">Reading workspace…</p> : <>
          <section>
            <h2>Team projects</h2>
            {data.cloud === 'expired' ? <p role="alert">Your Oner Cloud session expired. <a href={signInLink}>Sign in again</a> to see team projects.</p> :
              !team ? <p><a href={signInLink}>Sign in to Oner Cloud</a> to see team projects.</p> :
              team.error ? <p role="alert">Could not read team projects from Oner Cloud. {team.error}</p> :
              team.projects?.length ? team.projects.map(p => <ProjectRow key={p.id} project={p}/>) :
              <p>No team projects yet. Ask your agent to add a project.</p>}
          </section>
          <section>
            <h2>Personal runs</h2>
            <p>Runs stay on this computer in <code>{data.path}</code>.</p>
            {data.incomplete && <p role="alert">Could not read all saved runs. Check the local files and refresh.</p>}
            {data.runs.map((r, i) => <div className="setting-row" key={i}><div>
              {r.branch}
              <small>{[r.status, r.repo, r.updated && 'Saved ' + new Date(r.updated).toLocaleString()].filter(Boolean).join(' · ')}</small>
            </div></div>)}
            {!data.runs.length && !data.incomplete && <p>No open runs on this computer.</p>}
          </section>
        </>}
      </div>
    </div></div>
  </main>;
}

// Signs this computer in to Oner Cloud through the browser, the same sign-in as `oner login`.
export function Cloud() {
  const [state, setState] = useState<CloudState>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const waiting = Boolean(state?.signing && !state.signing.error);
  async function act(body?: { action: 'login' | 'logout' }) {
    setBusy(true);
    setFailure('');
    try { setState(await request<CloudState>('cloud', body)); }
    catch (error) { setFailure((error as Error).message); }
    finally { setBusy(false); }
  }
  useEffect(() => { act(); }, []);
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => request<CloudState>('cloud').then(setState, () => {}), 1000);
    return () => clearInterval(timer);
  }, [waiting]);
  return <>
    <h2>Oner Cloud</h2>
    <p id="cloud-status" role={state?.status === 'expired' ? 'alert' : 'status'}>
      {!state ? 'Reading sign-in…' : state.status === 'signed_in' ? <>Signed in as {state.member?.name}<small>{state.member?.email}</small></> :
        state.status === 'expired' ? 'Your session expired. Sign in again to see team projects.' :
        'Not signed in. Projects show what is on this computer.'}
    </p>
    {state && <div className="actions">
      {state.status === 'signed_in' ? <button id="cloud-sign-out" disabled={busy} onClick={() => act({ action: 'logout' })}>Sign out</button> :
        <button className="primary" id="cloud-sign-in" disabled={busy || waiting} onClick={() => act({ action: 'login' })}>
          {waiting ? 'Waiting for the browser…' : 'Sign in'}</button>}
      {waiting && state.signing?.url && <a href={state.signing.url} target="_blank" rel="noopener">Open the sign-in page</a>}
    </div>}
    {(failure || state?.signing?.error) && <p id="cloud-error" role="alert">{failure || 'Sign-in did not finish. ' + state!.signing!.error}</p>}
  </>;
}
