import { useEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { Switch } from '@base-ui/react/switch';
import { Picker } from './controls';
import { compactPattern, staged, stages } from './settings-model.mjs';
import { BuildResult, PanelUpdate, request } from './settings-api';
import { Profile } from './images';
import { LocalSkills } from './settings-local';
import { Team, Workspace } from './settings-workspace';

type Named = { name: string; label: string };
type Choice = { model?: string; effort?: string };
type Assignment = Choice & { work: string; executor: string };
type Executor = Named & {
  cliFound: boolean; enabled: boolean; efforts: string[]; defaults: Record<string, Choice>; overrides: Record<string, Choice>;
};
type Target = Named & {
  enabled: boolean; dir: string; cliFound: boolean; dirExists: boolean; installedFrom: string | null; files: number;
};
type Setup = {
  home: string; repo: string; configPath: string; version: { behind: number; commit: string; branch: string; date: string };
  language: string; localRepository: string | null; autoCompact: number | null; parallel: number | 'auto'; oneshotRelease: string;
  attribution: boolean; telemetry: boolean; browser: boolean; guard: boolean;
  targets: Target[]; effort: { stage: string; label: string; agent: string; level: string }[];
  reviewers: (Named & { enabled: boolean; cliFound: boolean; model: string; efforts?: string[]; effort?: string })[];
  reviewBots: (Named & { trigger: string; mode: string; modes: string[] })[];
  executors: Executor[]; assignments: Assignment[]; skills: { name: string; description: string; disabled: boolean }[];
};

function editable(s: Setup) {
  return {
    language: s.language, localRepository: s.localRepository ?? '', parallel: s.parallel === 'auto' ? '' : String(s.parallel),
    autoCompact: String(s.autoCompact ?? ''), oneshotRelease: s.oneshotRelease,
    browser: s.browser, attribution: s.attribution, telemetry: s.telemetry, guard: s.guard,
    targets: Object.fromEntries(s.targets.map(t => [t.name, t.enabled])),
    effort: Object.fromEntries(s.effort.map(e => [e.stage, e.level])),
    reviewBots: Object.fromEntries(s.reviewBots.map(b => [b.name, b.mode])),
    reviewers: Object.fromEntries(s.reviewers.map(r => [r.name, { enabled: r.enabled, model: r.model, effort: r.effort }])),
    executors: Object.fromEntries(s.executors.map(x => [x.name, x.enabled])),
    tiers: Object.fromEntries(s.executors.map(x => [x.name, x.overrides])),
    assign: s.assignments, disabledSkills: s.skills.filter(k => k.disabled).map(k => k.name).sort(),
  };
}

type Draft = ReturnType<typeof editable>;
type Edit = (patch: Partial<Draft>) => void;

function payload(d: Draft) {
  return {
    ...d, language: d.language.trim(), localRepository: d.localRepository.trim() || null,
    assign: d.assign.map(({ work, executor, model, effort }) => ({ work: work.trim(), executor, model, effort })),
  };
}

// A missing preference follows the agent's default. A cleared override must be sent as null.
function changes(base: Record<string, unknown>, draft: Record<string, unknown>) {
  const patch: Record<string, unknown> = {};
  for (const key of new Set([...Object.keys(base), ...Object.keys(draft)])) {
    const value = draft[key];
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const fields = changes(base[key] as Record<string, unknown>, value as Record<string, unknown>);
      if (Object.keys(fields).length) patch[key] = fields;
    } else if (Array.isArray(value) ? JSON.stringify(value) !== JSON.stringify(base[key]) : value !== base[key]) {
      patch[key] = value ?? null;
    }
  }
  return patch;
}

const categories = [
  ['general', 'General', 'M3 7h4m4 0h10M3 17h10m4 0h4M7 4v6h4V4zM13 14v6h4v-6z'],
  ['agents', 'Agents', 'M5 6h14a2 2 0 0 1 2 2v10H3V8a2 2 0 0 1 2-2ZM12 3v3M8 11v2m8-2v2'],
  ['delegation', 'Delegation', 'M4 3h6v6H4zM14 15h6v6h-6zM7 9v6q0 3 3 3h4M13 6h5v5m-6 1 6-6'],
  ['reviews', 'Reviews', 'M4 4h16v13H9l-5 4zM8 10l3 3 5-5'],
  ['workflow', 'Workflow', 'M6 9v6m12-6v3q0 6-6 6H9M3 6a3 3 0 1 0 6 0 3 3 0 1 0-6 0M3 18a3 3 0 1 0 6 0 3 3 0 1 0-6 0M15 6a3 3 0 1 0 6 0 3 3 0 1 0-6 0'],
  ['skills', 'Skills', 'M12 2l3 7 7 3-7 3-3 7-3-7-7-3 7-3z'],
  ['personal', 'Personal files', 'M3 5h7l2 3h9v11H3z'],
  ['team', 'Team workspace', 'M2 20v-2q0-5 7-5t7 5v2M5 7a4 4 0 1 0 8 0 4 4 0 1 0-8 0M16 4q6 3 0 6m2 4q4 1 4 6'],
];
const labels = Object.fromEntries(categories.map(([key, label]) => [key, label]));
const category = () => {
  const key = new URLSearchParams(location.search).get('section') ?? '';
  return Object.hasOwn(labels, key) ? key : 'general';
};
const options = (values: string[]) => Object.fromEntries(values.map(x => [x, x]));
const modelPattern = String.raw`\s*[A-Za-z0-9._:\-]*\s*`;
const tierLabels: Record<string, string> = { lead: 'Planning and design', build: 'Implementation', light: 'Read-only' };
const behaviors = [
  ['browser', 'Use your Chrome', 'BrowserSkill opens a background window.'],
  ['attribution', 'Credit the agent in commits and pull requests', 'Claude Code and Cursor'],
  ['telemetry', 'Send usage data to the vendor', 'Claude Code and Codex'],
  ['guard', 'Stop destructive git and rm commands', 'Claude Code and Codex'],
] as const;

function Toggle({ id, label, checked, onChange }: { id: string; label: string; checked: boolean; onChange: (on: boolean) => void }) {
  return <Switch.Root nativeButton render={<button type="button"/>} className="setting-switch" id={id} aria-label={label}
    checked={checked} onCheckedChange={onChange}><Switch.Thumb/></Switch.Root>;
}

function Row({ label, note, children }: { label: ReactNode; note?: ReactNode; children: ReactNode }) {
  return <div className="setting-row"><div>{label}{note && <small>{note}</small>}</div>{children}</div>;
}

function Delegation({ providers, d, edit }: { providers: Executor[]; d: Draft; edit: Edit }) {
  const enabled = providers.filter(p => d.executors[p.name]);
  function fields(id: string, task: string, choice: Choice, provider: Executor, change: (choice: Choice) => void,
    defaults?: Choice, list?: string) {
    return <>
      <label>Model<input id={id} value={choice.model ?? ''} aria-label={`Model for ${task}`} pattern={modelPattern}
        list={list} placeholder={defaults?.model ?? 'Model ID'} autoComplete="off" spellCheck={false}
        onChange={e => change({ ...choice, model: e.target.value.trim() || undefined })}/></label>
      <div>Effort<Picker id={id + '-effort'} label={`Effort for ${task}`} disabled={!provider.efforts.length}
        value={choice.effort ?? ''} options={{ '': defaults?.effort ? `Auto (${defaults.effort})` : provider.efforts.length ? 'Default' : 'Unavailable', ...options(provider.efforts) }}
        onChange={effort => change({ ...choice, effort: effort || undefined })}/></div>
      <button id={id + '-reset'} aria-label={`Reset ${task}`} disabled={!choice.model && !choice.effort}
        onClick={() => { change({}); document.getElementById(id)?.focus(); }}>Reset</button>
    </>;
  }
  return <>
    <h2>Delegation</h2>
    <p>Oner prefers the current agent for unassigned work and can switch to another enabled agent when the app reports a low limit.</p>
    <div id="providers">{providers.map(p => {
      const tiers = d.tiers[p.name];
      return <div className="provider" key={p.name}>
        <Row label={p.label} note={p.cliFound ? 'CLI found' : 'CLI not found'}>
          <Toggle id={'delegate-' + p.name} label={'Delegate to ' + p.label} checked={d.executors[p.name]}
            onChange={on => edit({ executors: { ...d.executors, [p.name]: on } })}/>
        </Row>
        <details id={'tiers-' + p.name}><summary>Task defaults</summary>
          {Object.entries(tiers).map(([tier, choice]) => <div className="preference tier" key={tier}>
            <span>{tierLabels[tier]}</span>
            {fields(`tier-${p.name}-${tier}`, p.label + ' ' + tierLabels[tier], choice, p,
              next => edit({ tiers: { ...d.tiers, [p.name]: { ...tiers, [tier]: next } } }), p.defaults[tier])}
          </div>)}
        </details>
      </div>;
    })}</div>
    <h2>Who builds what</h2>
    <p>Preferences override automatic selection. Blank fields use the task defaults above. Changing agents resets both fields.</p>
    <div id="split">{d.assign.map((a, i) => {
      const provider = providers.find(p => p.name === a.executor)!;
      const tiers = Object.entries(d.tiers[a.executor]).map(([tier, choice]) => ({
        label: tierLabels[tier], model: choice.model || provider.defaults[tier]?.model, effort: choice.effort || provider.defaults[tier]?.effort,
      })).filter(t => t.model);
      const set = (next: Assignment) => edit({ assign: d.assign.with(i, next) });
      return <div className="preference assignment" key={i}>
        <label>Kind of work<input id={'work-' + i} value={a.work} placeholder="e.g. Code and API" required
          pattern={String.raw`(?=.*\S)[^\|]+`} aria-label={`Kind of work ${i + 1}`} onChange={e => set({ ...a, work: e.target.value })}/></label>
        <div>Agent<Picker id={'agent-' + i} label={`Agent for kind of work ${i + 1}`} value={a.executor}
          options={Object.fromEntries(enabled.map(x => [x.name, x.label]))} missing={provider.label + ' (off)'}
          disabled={!enabled.length} onChange={executor => set({ work: a.work, executor })}/></div>
        {fields('model-' + i, 'kind of work ' + (i + 1), { model: a.model, effort: a.effort }, provider,
          choice => set({ work: a.work, executor: a.executor, ...choice }), tiers.length ? { model: 'Default' } : undefined, 'models-' + i)}
        <datalist id={'models-' + i}>{[...new Set(tiers.map(t => t.model))].map(model => <option key={model} value={model}/>)}</datalist>
        <button aria-label={`Remove kind of work ${i + 1}`} onClick={() => {
          flushSync(() => edit({ assign: d.assign.filter((_, n) => n !== i) }));
          (document.getElementById('work-' + i) ?? document.getElementById('work-' + (i - 1)) ?? document.getElementById('add-work'))?.focus();
        }}>Remove</button>
        <div className="pref-note">
          {!d.executors[a.executor] ? 'Off for delegated work. Choose an enabled agent to run this task.' :
            !provider.cliFound && 'CLI not found. Check availability in your app.'}
          {tiers.length ? <details><summary>Task defaults</summary>
            {tiers.map(t => <div key={t.label}>{[t.label, t.model, t.effort].filter(Boolean).join(' · ')}</div>)}
          </details> : ' Enter a model ID. This agent has no default model.'}
        </div>
      </div>;
    })}
    <Row label={!enabled.length ? 'Enable an agent above to add a preference.' : !d.assign.length && 'No work preferences set.'}>
      <button id="add-work" disabled={!enabled.length} onClick={() => {
        flushSync(() => edit({ assign: [...d.assign, { work: '', executor: enabled[0].name }] }));
        document.getElementById('work-' + d.assign.length)?.focus();
      }}>Add</button>
    </Row></div>
  </>;
}

function Skills({ skills, disabled, edit }: { skills: Setup['skills']; disabled: string[]; edit: Edit }) {
  const [filter, setFilter] = useState('');
  const [open, setOpen] = useState<string[]>([]);
  const q = filter.trim().toLowerCase();
  const off = new Set(disabled);
  const byName = new Map(skills.map(k => [k.name, k]));
  const groups: typeof stages = [...stages, ['Other', skills.map(k => k.name).filter(name => !staged.has(name))]];
  function toggle(names: string[], checked: boolean) {
    for (const name of names) checked ? off.delete(name) : off.add(name);
    edit({ disabledSkills: [...off].sort() });
  }
  const rows = groups.map(([stage, names]) => {
    const all = names.map(name => byName.get(name)).filter(k => k !== undefined);
    const shown = all.filter(k => (k.name + ' ' + k.description).toLowerCase().includes(q));
    if (!shown.length) return null;
    const count = all.filter(k => !off.has(k.name)).length;
    const expanded = !!q || open.includes(stage);
    return <div key={stage} className="skill-group">
      <div className="setting-row">
        <button disabled={!!q} className="stage-toggle" aria-expanded={expanded} aria-controls={'stage-' + stage}
          onClick={() => setOpen(expanded ? open.filter(k => k !== stage) : [...open, stage])}>
          <span aria-hidden="true">{expanded ? '−' : '+'}</span>{stage}<small>{count} of {all.length} on</small>
        </button>
        <Toggle id={'g-' + stage} label={`All ${stage} skills`} checked={count === all.length}
          onChange={checked => toggle(all.map(k => k.name), checked)}/>
      </div>
      <div id={'stage-' + stage} hidden={!expanded}>{shown.map(k =>
        <Row key={k.name} label={k.name} note={k.description}>
          <Toggle id={'s-' + k.name} label={'Skill ' + k.name} checked={!off.has(k.name)} onChange={on => toggle([k.name], on)}/>
        </Row>)}</div>
    </div>;
  });
  return <>
    <div className="setting-row"><div><h2>Skills</h2><small id="skills-count">{skills.length - off.size} of {skills.length} on</small></div>
      <input id="filter" placeholder="Filter skills" aria-label="Filter skills" value={filter} onChange={e => setFilter(e.target.value)}/>
    </div>
    <div id="skills">{rows.some(Boolean) ? rows : <p>No skill matches “{filter}”.</p>}</div>
  </>;
}

function targetStatus(t: Target, repo: string) {
  if (!t.enabled) return 'Off';
  const status = t.installedFrom === repo ? `Installed · ${t.files} files` : t.installedFrom ? 'Installed from another copy of Oner' :
    t.cliFound || t.dirExists ? 'Save to build' : 'Not found on this computer';
  return t.cliFound ? status : status + ' · CLI not found';
}

function Preferences() {
  const [setup, setSetup] = useState<Setup>();
  const [draft, setDraft] = useState<Draft>();
  const [failure, setFailure] = useState('');
  const [result, setResult] = useState<{ message: string; error?: boolean; lines?: string[] }>();
  const [saving, setSaving] = useState(false);
  const [current, setCurrent] = useState(category);
  const [teamVisited, setTeamVisited] = useState(current === 'team');
  const [teamDraft, setTeamDraft] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);

  function load(state: Setup) {
    setSetup(state);
    setDraft(editable(state));
  }
  useEffect(() => {
    request<Setup>('state').then(load, err => setFailure(err.message));
    function back() {
      setCurrent(category());
      if (category() === 'team') setTeamVisited(true);
      scroller.current?.scrollTo(0, 0);
    }
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, []);
  function navigate(key: string) {
    const url = new URL(location.href);
    url.searchParams.set('section', key);
    history.pushState(null, '', url);
    if (key === 'team') setTeamVisited(true);
    setCurrent(key);
    scroller.current?.scrollTo(0, 0);
  }
  const d = draft;
  const patch = setup && d ? changes(payload(editable(setup)), payload(d)) : {};
  const dirty = Object.keys(patch).length > 0;
  function edit(update: Partial<Draft>) {
    setDraft(previous => ({ ...previous!, ...update }));
    setResult(undefined);
  }
  async function save() {
    if (!d || saving) return;
    const invalid = document.querySelector<HTMLInputElement>('#settings [data-category]:not([data-category=team]) input:invalid');
    if (invalid) {
      const key = invalid.closest<HTMLElement>('[data-category]')!.dataset.category!;
      if (key !== current) flushSync(() => navigate(key));
      const details = invalid.closest('details');
      if (details) details.open = true;
      invalid.reportValidity();
      return;
    }
    if ('autoCompact' in patch) patch.autoCompact = d.autoCompact.trim() ? Number(d.autoCompact) : null;
    if ('parallel' in patch) patch.parallel = d.parallel ? Number(d.parallel) : 'auto';
    setSaving(true);
    setResult(undefined);
    try {
      const { state, lines } = await request<{ state: Setup; lines: string[] }>('config', patch);
      load(state);
      setResult({ message: 'Saved and rebuilt. New sessions pick the changes up.', lines: lines.map(l => l.replaceAll(state.home, '~')) });
    } catch (error) {
      setResult({ error: true, message: 'Not saved. ' + (error as Error).message });
    } finally {
      setSaving(false);
      requestAnimationFrame(() => document.getElementById('result')?.scrollIntoView({ block: 'center' }));
    }
  }

  function forms(s: Setup, d: Draft) {
    const tilde = (path: string) => path.startsWith(s.home + '/') ? '~' + path.slice(s.home.length) : path;
    const present = (t: Target) => t.enabled || t.cliFound || t.dirExists || t.installedFrom;
    const missing = s.targets.filter(t => !present(t));
    const agent = (t: Target) => <Row key={t.name} label={t.label} note={<>{tilde(t.dir)} · {targetStatus(t, s.repo)}</>}>
      <Toggle id={'t-' + t.name} label={'Build for ' + t.label} checked={d.targets[t.name]}
        onChange={on => edit({ targets: { ...d.targets, [t.name]: on } })}/>
    </Row>;
    return <>
      {!!s.version.behind && <p id="update">{s.version.behind === 1 ? 'An update is' : s.version.behind + ' updates are'} available. Ask your agent to update Oner.</p>}
      <section data-category="general" hidden={current !== 'general'}>
        <Profile/>
        <h2>Language</h2>
        <Row label={<label htmlFor="language">Reply in</label>} note="Code, commit messages and pull requests stay in English.">
          <input id="language" list="languages" value={d.language} autoComplete="off" spellCheck={false}
            onChange={e => edit({ language: e.target.value })}/>
          <datalist id="languages">{['English', 'Russian', 'Ukrainian', 'German', 'French', 'Spanish', 'Portuguese', 'Polish', 'Italian', 'Turkish', 'Chinese', 'Japanese'].map(language => <option key={language} value={language}/>)}</datalist>
        </Row>
        <h2>Agent settings</h2>
        <p>These settings apply in every app that runs the agent. Each app controls its own model, effort and permissions.</p>
        <div id="behavior">
          {behaviors.map(([key, label, note]) => <Row key={key} label={label} note={note}>
            <Toggle id={'o-' + key} label={label} checked={d[key]} onChange={on => edit({ [key]: on })}/>
          </Row>)}
          <Row label={<label htmlFor="compact">Compact the conversation at</label>} note="100,000 to 1,000,000 tokens for Claude Code and Codex">
            <input id="compact" inputMode="numeric" aria-label="Compact the conversation at this many tokens" placeholder="Agent default"
              pattern={compactPattern.source} value={d.autoCompact} onChange={e => edit({ autoCompact: e.target.value })}/>
          </Row>
        </div>
      </section>
      <section data-category="agents" hidden={current !== 'agents'}>
        <h2>Agents</h2>
        <p>Choose where to install rules and skills. Turning an agent off removes only files installed by Oner. Delegation and external review have separate settings.</p>
        <div id="agents">{s.targets.filter(present).map(agent)}
          {!!missing.length && <details><summary>Other supported agents ({missing.length})</summary>{missing.map(agent)}</details>}
        </div>
        <h2>Effort by stage</h2>
        <p>Claude Code and Codex use these levels for delegated stages. The rest of the session keeps its original level.</p>
        <div id="effort">{s.effort.map(e => <Row key={e.stage} label={e.label} note={e.agent}>
          <Picker label={e.label + ' reasoning effort'} value={d.effort[e.stage]} options={options(['low', 'medium', 'high', 'xhigh', 'max'])}
            onChange={level => edit({ effort: { ...d.effort, [e.stage]: level } })}/>
        </Row>)}</div>
      </section>
      <section data-category="delegation" hidden={current !== 'delegation'}>
        <Delegation providers={s.executors} d={d} edit={edit}/>
      </section>
      <section data-category="reviews" hidden={current !== 'reviews'}>
        <h2>External review</h2>
        <p>These models review a change before you see it. Each needs its own CLI and subscription.</p>
        <div id="reviewers">{s.reviewers.map(r => {
          const value = d.reviewers[r.name];
          const update = (patch: Partial<typeof value>) => edit({ reviewers: { ...d.reviewers, [r.name]: { ...value, ...patch } } });
          return <Row key={r.name} label={r.label} note={r.cliFound ? 'CLI found' : 'CLI not installed'}>
            <div className="review-model">
              <input aria-label={r.label + ' model'} value={value.model} spellCheck={false} pattern={modelPattern} required onChange={e => update({ model: e.target.value.trim() })}/>
              {r.efforts && <Picker label={r.label + ' reasoning effort'} options={options(r.efforts)} value={value.effort!} onChange={effort => update({ effort })}/>}
            </div>
            <Toggle id={'r-' + r.name} label={`Use ${r.label} as a reviewer`} checked={value.enabled} onChange={enabled => update({ enabled })}/>
          </Row>;
        })}</div>
        <h2>Review bots</h2>
        <p>Wait holds a pull request until the bot finishes once it appears. Request also asks the bot to review each push. Agents answer comments in every mode.</p>
        <div id="bots">{s.reviewBots.map(b => <Row key={b.name} label={b.label} note={b.trigger}>
          <Picker label={b.label + ' review bot'} options={options(b.modes)} value={d.reviewBots[b.name]}
            onChange={mode => edit({ reviewBots: { ...d.reviewBots, [b.name]: mode } })}/>
        </Row>)}</div>
      </section>
      <section data-category="workflow" hidden={current !== 'workflow'}>
        <h2>Pull requests</h2>
        <Row label="After review" note="Automatic merging lets agents merge their own pull requests after checks and review. This can trigger production deployments.">
          <Picker id="release" label="After review" value={d.oneshotRelease} options={{ pr: 'Stop at pull request', production: 'Merge automatically' }}
            onChange={oneshotRelease => edit({ oneshotRelease })}/>
        </Row>
        <h2>Parallel work</h2>
        <Row label={<label htmlFor="parallel">Concurrent stages</label>} note="Enter a whole number above zero or leave blank for automatic scheduling.">
          <input id="parallel" inputMode="numeric" placeholder="Auto" value={d.parallel} pattern="[1-9][0-9]*"
            ref={field => { field?.setCustomValidity(d.parallel && !Number.isSafeInteger(Number(d.parallel)) ? 'Enter a whole number in range.' : ''); }}
            onChange={e => edit({ parallel: e.target.value })}/>
        </Row>
      </section>
      <section data-category="skills" hidden={current !== 'skills'}>
        <Skills skills={s.skills} disabled={d.disabledSkills} edit={edit}/>
        <a href="/?view=skills">Edit local skills</a>
      </section>
      <section data-category="personal" hidden={current !== 'personal'}>
        <h2>Personal files</h2>
        <p id="local-repository-help">Use a separate Git repository for your own rules and skills. Save and rebuild downloads updates when local files are committed. Commit and push your edits to back them up.</p>
        <label className="setting-field">Repository
          <input id="local-repository" value={d.localRepository} placeholder="git@github.com:you/oner-local.git" autoComplete="off" spellCheck={false}
            aria-describedby="local-repository-help" onChange={e => edit({ localRepository: e.target.value })}/>
        </label>
        <a href="/?view=skills">Edit personal rules and skills</a>
      </section>
      <footer hidden={current === 'team'}>
        <div id="settings-location">Saved on this computer in <code id="config-path">{tilde(s.configPath)}</code></div>
        {s.version.commit && <div id="version">Version {s.version.commit} from {s.version.date}, branch {s.version.branch}.</div>}
      </footer>
    </>;
  }
  return <main className="settings-page" id="view-settings">
    <PanelUpdate editing={saving || dirty || teamDraft}/>
    <div className="settings-scroll" ref={scroller}>
      <div id="settings" inert={saving}>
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
          {failure ? <p id="settings-status" role="alert">Could not read your setup. {failure} Check that Oner is running, then reload.</p> :
            setup && d ? forms(setup, d) : current !== 'team' && <p>Reading settings…</p>}
          {teamVisited && <section data-category="team" hidden={current !== 'team'}><Team active={current === 'team'} onDraft={setTeamDraft}/></section>}
          {result && <BuildResult id="result" {...result}/>}
        </div>
      </div>
    </div>
    <div id="bar" role="region" aria-label="Unsaved changes" hidden={!dirty} inert={!dirty}>
      <span>Unsaved changes</span>
      <button id="discard" disabled={saving} onClick={() => { setDraft(editable(setup!)); setResult(undefined); }}>Discard</button>
      <button className="primary" id="save" disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save and rebuild'}</button>
    </div>
  </main>;
}

export function Settings() {
  const view = new URLSearchParams(location.search).get('view');
  useEffect(() => {
    document.title = (view === 'workspace' ? 'Workspace' : view === 'skills' ? 'Local skills' : 'Settings') + ' · Oner';
  }, [view]);
  if (view === 'workspace') return <Workspace/>;
  if (view === 'skills') return <LocalSkills/>;
  return <Preferences/>;
}
