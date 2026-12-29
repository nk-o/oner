// The person's own agent behind the input: who it is, and a card for each request it works on, asks about or finished.
import { useEffect, useRef, useState } from 'react';
import { Check, CircleAlert, Laptop, Plug, X } from 'lucide-react';
import { reveals } from '../project-model.mjs';
import { Chip, Destination } from './choose';
import { Pop } from './controls';
import { useDesk } from './desk';
import { useFields } from './fields';
import { Spin } from './list';
import { kept, place, recordKey, recordPath, useProjects, type RecordItem } from './model';
import { Agent, Kind, ProjectPicker } from './rows';
import { askAgent } from './store';

export type Ref = Pick<RecordItem, 'uuid' | 'scope'>;
type Option = {label: string; project?: string; record?: Ref};
/** What the agent decided about one request; `panel/agent.mjs` checks every place it names. */
export type Plan = {id: string; do: 'file' | 'add' | 'ask' | 'find'; title: string; description: string; kind: string; priority: string | null; next: boolean; why: string;
  project?: string; parts?: string[]; record?: Ref; records?: Ref[]; question?: string; choices?: Option[];
  /** The person has the exact words before them, or had, when they choose where these go. */
  shown?: boolean};
type Done = {ref: Ref; how: 'new' | 'repeat' | 'match'; plan: Plan};
type Job = {id: string; text: string; running: boolean; asks: Plan[]; done: Done[]; left?: Plan[]; why?: string; failed?: {text: string; plans?: Plan[]}};

export const agentNames = {claude: 'Claude', codex: 'Codex'};
type Name = keyof typeof agentNames;
const words = (plan: Plan) => plan.record ? plan.description || plan.title : [plan.title, plan.description].filter(Boolean).join('\n');
const logos = {claude: 'Claude Code · Claude', codex: 'Codex · GPT'};
export const AgentLogo = ({name}: {name: Name}) => <Agent name={logos[name]} size={21}/>;

// Requests that are not finished survive a reload of this tab, with the accounts they were sent under.
const shelf = 'oner:requests';
function shelved(): {job: Job; accounts: string[]}[] {
  try { return JSON.parse(sessionStorage.getItem(shelf) ?? '[]'); } catch { return []; }
}

export function useAgent() {
  const {agents, items, projects, groups, projectFor, workspaces, cloudUnavailable, project, part, item} = useProjects();
  const {file, addTo, patch, named, unprefixed, home} = useDesk();
  const [picked, pick] = useState(kept('agent') as Name | null);
  const [jobs, setJobs] = useState<Job[]>(() => shelved().map(({job}) => job.running ? {...job, running: false, failed: {text: 'This request was interrupted.', plans: job.left}} : job));
  // The requests still on screen, each with the person's own words and the accounts it was sent under; closing one stops it.
  const live = useRef<Map<string, {stop?: AbortController; text: string; accounts: string[]}>>(null!);
  live.current ??= new Map(shelved().map(({job, accounts}) => [job.id, {text: job.text, accounts}]));
  // While Oner Cloud cannot be reached, only the account itself is known.
  const accounts = useRef<string[]>([]);
  accounts.current = [...Object.values(workspaces).map(w => w.version), ...(cloudUnavailable ? [cloudUnavailable] : [])];
  useEffect(() => {
    const open = jobs.filter(j => j.running || j.asks.length || j.failed);
    try { sessionStorage.setItem(shelf, JSON.stringify(open.map(job => ({job, accounts: live.current.get(job.id)?.accounts ?? []})))); } catch {}
  }, [jobs]);
  // Oner Cloud's own page has no computer to run an agent on, so it sends no list.
  const name = agents && picked && Object.hasOwn(agentNames, picked) ? picked : undefined;
  const choose = (next: Name | '') => { kept('agent', next); pick(next || null); };
  const change = (id: string, next: (job: Job) => Partial<Job>) => setJobs(list => list.map(j => j.id === id ? {...j, ...next(j)} : j));
  const close = (id: string) => { live.current.get(id)?.stop?.abort(); live.current.delete(id); setJobs(list => list.filter(j => j.id !== id)); };

  // An answer can take minutes, so it is checked against the lists of the moment it is saved.
  const lists = useRef({projects, items, groups, workspaces});
  lists.current = {projects, items, groups, workspaces};

  // One plan at a time, so what saved stays saved and the rest can be tried again.
  async function carry(id: string, plans: Plan[]) {
    for (const [at, plan] of plans.entries()) {
      const sent = live.current.get(id), scope = plan.record?.scope ?? projectFor(plan.project ?? '')?.scope;
      const record = plan.record && lists.current.items.find(i => recordKey(i) === recordKey(plan.record!)), target = lists.current.projects.find(p => p.id === (record?.project ?? plan.project));
      if (!sent) return;
      change(id, () => ({left: plans.slice(at)}));
      // Someone who was signed out when they asked may sign in and go on; another account may not.
      if (scope && sent.accounts.length && !sent.accounts.some(version => accounts.current.includes(version))) {
        return change(id, () => ({running: false, failed: {text: 'The account changed, so this was not saved.'}}));
      }
      if ((plan.do === 'file' || plan.do === 'add') && !plan.shown && target && !record?.visibleTo && reveals(words(plan), sent.text, target, lists.current)) {
        change(id, j => ({asks: [...j.asks, {...plan, ...(plan.record && {title: '', description: words(plan)}), do: 'ask', shown: true, question: `Save this to ${record?.title ?? target.name}? It says more than you typed, and others can read it there.`,
          choices: [{label: 'Save', ...(plan.record ? {record: plan.record} : {project: plan.project})}]}]}));
      } else if (plan.do === 'ask') change(id, j => ({asks: [...j.asks, plan]}));
      else if (plan.do === 'find') change(id, j => ({why: plan.why, done: [...j.done, ...plan.records!.map(ref => ({ref, how: 'match' as const, plan}))]}));
      else try {
        const ref = plan.do === 'add' ? await addTo(plan.record!, plan) : await file(plan.project!, plan);
        change(id, j => ({done: [...j.done, {ref, how: plan.do === 'add' ? 'repeat' : 'new', plan}]}));
      } catch (error) { return change(id, () => ({running: false, failed: {text: (error as Error).message, plans: plans.slice(at)}})); }
    }
    change(id, () => ({running: false}));
  }
  async function run(id: string, text: string, more: {asked?: string; answer?: string} = {}) {
    const stop = new AbortController();
    live.current.set(id, {text, accounts: accounts.current, ...live.current.get(id), stop});
    change(id, () => ({running: true, failed: undefined, left: undefined}));
    try {
      const {plans} = await askAgent({agent: name!, text, project: place.project, ...more}, stop.signal);
      await carry(id, plans.map(plan => ({...plan, id: crypto.randomUUID(), ...(!item && part && plan.project === project?.id && plan.do === 'file' && {parts: [part.id]})})));
    } catch (error) { if (!stop.signal.aborted) change(id, () => ({running: false, failed: {text: (error as Error).message}})); }
  }
  function send(text: string) {
    const id = crypto.randomUUID();
    setJobs(list => [{id, text, running: true, asks: [], done: []}, ...list]);
    void run(id, text);
  }
  function answer(job: Job, plan: Plan, option: Option) {
    const asks = job.asks.filter(a => a !== plan);
    change(job.id, () => ({asks, running: true}));
    if (option.record) return void carry(job.id, [{...plan, do: 'add', record: option.record, why: plan.shown ? plan.why : 'Added to the task you chose.', description: plan.description || job.text}]);
    if (option.project) return void carry(job.id, [{...plan, do: 'file', record: undefined, project: option.project, title: plan.title || job.text.split('\n')[0], why: plan.shown ? plan.why : 'Filed in the project you chose.'}]);
    void run(job.id, plan.title ? [plan.title, plan.description].join('\n') : job.text, {asked: plan.question, answer: option.label});
  }
  const retry = (job: Job) => {
    if (!job.failed?.plans) return void run(job.id, job.text);
    change(job.id, () => ({running: true, failed: undefined}));
    void carry(job.id, job.failed.plans);
  };
  // Without the agent the request becomes a task in the person's own words.
  function asIs(job: Job, picked?: string) {
    const project = (picked && projectFor(picked)) || named(job.text) || home;
    if (!project) return false;
    const [title, ...lines] = unprefixed(job.text).split('\n');
    change(job.id, () => ({running: true, failed: undefined}));
    void carry(job.id, [{id: crypto.randomUUID(), do: 'file', title, description: lines.join('\n'), kind: 'task', priority: null, next: false, why: 'Added in your own words.', project: project.id}]);
    return true;
  }
  const undo = (job: Job) => {
    const added = job.done.flatMap(d => d.how === 'new' ? items.find(i => recordKey(i) === recordKey(d.ref)) ?? [] : []);
    void patch(added, {status: 'Canceled', bucket: 'archive'}, added.length > 1 ? added.length + ' removed' : 'Removed');
    close(job.id);
  };
  // A repeat that is not one after all: the words stay on the other record and get a task of their own.
  function separate(job: Job, done: Done) {
    const item = items.find(i => recordKey(i) === recordKey(done.ref));
    if (!item) return;
    change(job.id, j => ({done: j.done.filter(d => d !== done), running: true}));
    void carry(job.id, [{...done.plan, id: crypto.randomUUID(), do: 'file', record: undefined, shown: undefined, project: item.project, title: done.plan.title || job.text.split('\n')[0], why: 'Filed as its own task.'}]);
  }
  return {name, installed: agents, choose, jobs, send, close, answer, retry, asIs, undo, separate};
}
type Agency = ReturnType<typeof useAgent>;

export function AgentMenu({agency: {name, installed, choose}}: {agency: Agency}) {
  if (!installed) return null;
  const list = Object.keys(agentNames) as Name[];
  return <Pop label="Agent" align="start" className="o-agents" trigger={<button type="button" className="o-face-btn" aria-label={name ? 'Agent: ' + agentNames[name] : 'Connect your agent'}>
    {name ? <><AgentLogo name={name}/><i/></> : <Plug size={19}/>}</button>}>{close => <>
      <div className="o-lift"><h4>{name ? 'Who files your requests' : 'Connect your agent'}</h4>
        <p>It runs on this computer with the sign-in you already have there. It is sent the names of your projects and open tasks to find the right place.</p></div>
      {list.map(key => { const here = installed.includes(key); return <button key={key} type="button" className="o-choice" aria-pressed={name === key} disabled={!here} onClick={() => { choose(key); close(); }}>
        <Agent name={logos[key]} size={18}/><span>{agentNames[key]}</span>{!here ? <small>Not installed</small> : name === key && <Check size={16}/>}</button>; })}
      <button type="button" className="o-choice" aria-pressed={!name} onClick={() => { choose(''); close(); }}><Laptop size={17}/><span>No agent, I fill it in</span>{!name && <Check size={16}/>}</button></>}</Pop>;
}

function Fix({item}: {item: RecordItem}) {
  const {toNext, fromNext, isNext} = useDesk(), {project, priority} = useFields([item]);
  return <><div className="project"><Chip arrow field={project} name="Project"/></div>
    <Chip arrow field={{...priority, empty: 'No priority'}} name="Priority"/>
    <Destination value={isNext(item) ? 'next' : 'backlog'} onChange={value => void (value === 'next' ? toNext([item]) : fromNext(item))}/></>;
}

function Card({job, agency: {name, close, answer, retry, asIs, undo, separate}}: {job: Job; agency: Agency}) {
  const {items, projectFor} = useProjects();
  const {isNext} = useDesk();
  const [another, setAnother] = useState<Plan>();
  const [placing, setPlacing] = useState(false);
  const [held, hold] = useState(false);
  const card = useRef<HTMLElement>(null);
  // The picker takes the place of the button that opened it, and the keyboard with it.
  useEffect(() => { if (placing || another) card.current?.querySelector<HTMLElement>('.project .trigger')?.focus(); }, [placing, another]);
  // Once a project is picked the picker goes, and the keyboard stays on the card.
  useEffect(() => { if (job.running && (placing || another)) { setPlacing(false); setAnother(undefined); card.current?.focus(); } }, [job.running]);
  const finished = !job.running && !job.asks.length && !job.failed;
  const rows = job.done.map(d => ({...d, item: items.find(i => recordKey(i) === recordKey(d.ref))}));
  const one = finished && rows.length === 1 && rows[0].how !== 'match' ? rows[0] : null;
  // A finished card leaves by itself; the task stays in its list. Looking at the card or using it keeps it.
  useEffect(() => {
    if (!finished || held || !rows.length) return;
    const timer = setTimeout(() => close(job.id), 20000);
    return () => clearTimeout(timer);
  }, [finished, held]);
  const cancel = (label: string) => <button type="button" className="o-act" aria-label={label} onClick={() => close(job.id)}><X size={16}/></button>;
  return <section ref={card} tabIndex={-1} className="o-job" aria-live="polite" data-busy={finished ? undefined : ''} onPointerEnter={() => hold(true)} onPointerLeave={() => hold(false)} onFocus={() => hold(true)}>
    {job.running && <div className="o-job-line"><Spin/><span><b>{agentNames[name ?? 'claude']} is finding the place</b><small>{job.text.split('\n').join(' · ')}</small></span>{cancel('Cancel the request')}</div>}
    {job.failed && <div className="o-job-line"><CircleAlert size={17}/><span><b role="alert">{job.failed.text}</b><small>{job.text.split('\n').join(' · ')}</small></span>
      <button type="button" className="o-chip" onClick={() => retry(job)}>Try again</button>{!job.failed.plans && (placing ? <ProjectPicker value="" onChange={project => asIs(job, project)}/> :
        <button type="button" className="o-chip" onClick={() => { if (!asIs(job)) setPlacing(true); }}>Add as is</button>)}{cancel('Discard the request')}</div>}
    {job.asks.map((plan, at) => <div key={at} className="o-job-ask"><p>{plan.question}{plan.shown ? <small data-whole dir="auto">{words(plan)}</small> : plan.title && <small>{plan.title}</small>}</p>{cancel('Cancel the request')}
      <div className="o-replies">{plan.choices!.map(option => {
        // The agent words the label; the real name beside it says where a press saves.
        const to = option.record ? items.find(i => recordKey(i) === recordKey(option.record!))?.title : option.project && projectFor(option.project)?.name;
        return <button key={option.label} type="button" className="o-chip" onClick={() => { card.current?.focus(); answer(job, plan, option); }}>{option.label}{!plan.shown && to && to !== option.label && <small>{to}</small>}</button>;
      })}
        {another === plan ? <ProjectPicker value="" onChange={project => answer(job, plan, {label: '', project})}/> :
          <button type="button" className="o-chip" data-quiet onClick={() => setAnother(plan)}>Another…</button>}</div></div>)}
    {rows.map(({ref, item, how, plan}) => <div key={recordKey(ref) + how} className="o-job-did"><Kind kind={(item ?? plan).kind} size={one ? 30 : 22}/>
      <a href={recordPath(item ?? ref)}><span>{item?.title ?? plan.title}</span><small>{one ? plan.why :
        [item && projectFor(item.project)?.name, how === 'repeat' ? 'added to this task' : how === 'match' ? item?.status : item && isNext(item) ? 'Next' : 'Backlog'].filter(Boolean).join(' · ')}</small></a></div>)}
    {finished && !rows.length && <div className="o-job-line"><span><b>{job.why || 'Nothing found'}</b></span>{cancel('Close')}</div>}
    {finished && !!rows.length && <div className="o-job-foot">{one ? one.item && <Fix item={one.item}/> : <small>{rows[0].how === 'match' ? job.why : rows.length + ' handled'}</small>}<span/>
      {one?.how === 'repeat' && <button type="button" className="o-chip" data-quiet onClick={() => separate(job, one)}>Make it separate</button>}
      {rows.some(d => d.how === 'new' && d.item) && <button type="button" className="o-chip" data-quiet onClick={() => undo(job)}>Undo</button>}{cancel('Close')}</div>}
  </section>;
}

export function Jobs({agency}: {agency: Agency}) {
  const list = useRef<HTMLDivElement>(null), newest = agency.jobs[0];
  // The newest request lies lowest, beside the input, and stays in sight however many wait above it. One too long to fit shows its start.
  useEffect(() => {
    const box = list.current, card = box?.lastElementChild as HTMLElement | null;
    if (box && card) box.scrollTop = card.offsetTop - box.offsetTop;
  }, [newest?.id, newest?.running]);
  return agency.jobs.length ? <div className="o-jobs" ref={list}>{agency.jobs.toReversed().map(job => <Card key={job.id} job={job} agency={agency}/>)}</div> : null;
}
