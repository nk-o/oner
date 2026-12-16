import {
  buckets, contentLink, isDocument, itemFor, kinds, mediaPath, projectWrite, recordParams,
  relatedItem, sharedDestination, statuses,
} from './project-model.mjs';
import { bareLink, markdown, picker } from './project-controls.js';
import { projectDrafts } from './project-drafts.js';

const $ = selector => document.querySelector(selector);
const params = new URLSearchParams(location.search);
const main = $('main');
const dialog = $('dialog');
const query = $('dialog input');
const results = $('#results');
const agents = params.get('agents') === '1';
const path = values => '/projects?' + new URLSearchParams(agents ? { ...values, agents: '1' } : values);
const recordPath = (item, shared) => path(recordParams(item, shared));
const selectedItem = list => {
  const scope = params.get('scope');
  if (params.get('shared') !== '1' || scope) return itemFor(list, params.get('item'), scope);
};
const cap = value => value[0].toUpperCase() + value.slice(1);
const when = date => date ? new Date(date).toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
let projects, items, people, me, originals, pilotProject, workspaces;
let drafts;
const profile = $('meta[name=draft-profile]').content;
const profileHeaders = { 'X-Profile': profile };
const knownSubmissions = new Map();
let syncStates = {};
let damagedOutboxes = [];
let syncLost = false;
let renderedSync = '';
let lastSnapshot;
let newestSnapshot;
let searchSnapshot;
let detailComments;
let detailCleanup;
let loading;
let polling;

function el(tag, attrs, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  node.append(...children.filter(child => child != null));
  return node;
}

const link = (href, ...children) => el('a', { href }, ...children);
const muted = text => el('small', {}, text);
const row = (href, ...children) => el('a', { href, class: 'row' }, ...children);
const initials = name => el('span', { class: 'initial', 'aria-hidden': 'true' }, name.slice(0, 1).toUpperCase());

const projectFor = id => projects.find(p => p.id === id);
const projectName = id => projectFor(id)?.name || 'Unavailable project';
const projectLabel = p => [p.name, p.workspace].filter(Boolean).join(' · ');
const workspaceFor = scope => scope ? workspaces[scope] : undefined;
const roster = scope => scope ? workspaceFor(scope)?.people ?? [] : people;
const peopleScope = item => item.teamCopy ? null : item.scope ?? null;
const projectMark = id => id === pilotProject ? el('img', { class: 'logo', src: '/portfolio.webp', alt: '' }) :
  id === 'personal' ? initials('Personal') : initials(projectName(id));
const participants = item => [item.assignee, item.creator, ...item.comments.map(c => c.author)].filter(name => roster(peopleScope(item)).includes(name));
const personPath = (person, scope) => path({ person, ...(scope && { scope }) });
const personRow = ({ name, scope }) => row(personPath(name, scope), initials(name), name, muted(workspaceFor(scope)?.name || 'Local'));
const projectRow = p => row(path({ project: p.id }), projectMark(p.id), p.name, muted(p.workspace || 'Local'));
const closed = item => ['completed', 'duplicate', 'canceled'].includes(item.statusType) || ['Done', 'Canceled', 'Duplicate'].includes(item.status);
const button = (label, action, className = '') => {
  const node = el('button', { type: 'button', class: className }, label);
  node.onclick = action;
  return node;
};
const fold = (label, ...children) => el('details', {}, el('summary', {}, label), ...children);
const attrs = (tag, values) => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k,v] of Object.entries(values)) node.setAttribute(k, v);
  return node;
};
const paints = ['#8060e9', '#0cad80', '#ef8b24', '#eb5372', '#4184ed', '#747780'];
const shapes = {
  bug: [3,'M9 10 5 6m18 4 4-4M7 17H2m23 0h5M9 24l-4 4m18-4 4 4','M16 4C9 4 6 10 6 18s5 12 10 12 10-4 10-12S23 4 16 4','M11 13h10m-5 1v10m-4-5h.2m7.6 0h.2'],
  reference: [4,'','M16 1 28 6Q30 7 29 13Q28 24 18 30Q16 31 14 30Q3 24 3 12Q2 7 4 6Z','M10 15l4 4 8-8'],
  task: [1,'','M11 5Q16-2 21 5L28 12Q34 17 27 23L21 29Q16 34 10 28L4 22Q-1 16 5 11Z','M10 16h12m-6-6v12'],
  idea: [0,'','M1 16Q2 12 7 8Q16 0 25 8Q30 12 31 16Q30 21 24 25Q16 31 8 25Q2 21 1 16','M21 16a5 5 0 1 1-10 0 5 5 0 1 1 10 0'],
  document: [2,'','M3 9Q3 4 8 4H24Q29 4 29 9V24Q29 29 24 29H8Q3 29 3 24Z','M11 11h10M11 16h10m-10 5h6'],
  done: [5,'','M2 16a14 14 0 1 1 28 0 14 14 0 1 1-28 0','M10 16l4 4 8-8'],
};

function badge(item, size = 25) {
  const [index, legs, body, line] = shapes[closed(item) ? 'done' : item.kind];
  const svg = attrs('svg', { width: size, height: size, viewBox: '0 0 32 32', 'aria-hidden': true, class: 'badge' });
  const group = attrs('g', { transform: 'rotate(' + (legs ? 12 : -8) + ' 16 16)', 'stroke-width': 2.8,
    'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
  if (legs) group.append(attrs('path', { stroke: paints[index], d: legs }));
  group.append(attrs('path', { fill: paints[index], d: body }), attrs('path', { fill: 'none', stroke: 'white', d: line }));
  svg.append(group);
  return svg;
}

function itemRow(item, context = false) {
  const home = main.className === 'home' && !context;
  const project = projectFor(item.project);
  const workspace = workspaceFor(item.scope)?.name || 'Local';
  const scopeLabel = item.teamCopy ? 'Local version' : (project?.scope ?? null) === (item.scope ?? null) ? null : workspace;
  const meta = [context ? project && projectLabel(project) : item.executor, scopeLabel,
    item.agentActivity ? 'Agent' : '', when(item.updatedAt)].filter(Boolean);
  const assignee = roster(peopleScope(item)).includes(item.assignee) && item.assignee;
  const label = el('span', { class: 'name' }, el('span', {}, item.title), !home && meta.length ? muted(meta.join(' · ')) : null);
  const status = el('small', { class: 'status', 'data-status': item.status }, item.status);
  const node = row(recordPath(item), badge(item, home ? 31 : 25), label,
    home ? scopeLabel ? el('small', { class: 'scope-label' }, scopeLabel) : muted('›') : status,
    !home && assignee ? initials(assignee) : null);
  node.title = [item.id, item.status, assignee].filter(Boolean).join(' · ');
  return node;
}

function form(submit, ...children) {
  const error = el('p', { role: 'alert' });
  const node = el('form', {}, ...children, error);
  const initial = new FormData(node);
  node.initial = initial;
  node.addEventListener('input', () => {
    const dirty = [...new FormData(node)].some(([key, value]) => value !== initial.get(key));
    node.toggleAttribute('data-dirty', dirty);
  });
  const button = node.querySelector('[type=submit]');
  node.onsubmit = async event => {
    event.preventDefault();
    if (button.disabled) return;
    button.disabled = true;
    error.textContent = '';
    const data = Object.fromEntries(new FormData(node));
    node.inert = true;
    try {
      const destination = await submit(data, initial);
      delete node.dataset.dirty;
      if (destination) location.assign(destination);
    } catch (e) {
      error.textContent = e.message;
    } finally {
      node.inert = false;
      button.disabled = false;
    }
  };
  return node;
}

function formDraft(node, address, initial, readValues, loadValues) {
  const error = node.querySelector('[role=alert]');
  const restore = draft => {
    for (const [key, value] of Object.entries(draft.before ?? {})) initial?.set(key, value);
    loadValues(draft.values);
    node.dispatchEvent(new Event('input'));
  };
  node.addEventListener('input', () => {
    try {
      const values = readValues();
      const before = initial && Object.fromEntries([...initial].filter(([key]) => Object.hasOwn(values, key)));
      drafts.save(address, Object.keys(values).length ? { values, before } : null);
      delete node.dataset.draftError;
    } catch {
      node.dataset.draftError = '';
      error.textContent = 'Could not keep this draft on this device. Copy your text before leaving.';
    }
  });
  const draft = drafts.read(address);
  if (draft) restore(draft);
  else {
    const saved = drafts.others(address);
    if (saved.length) {
      const recovery = fold('Recover a draft', ...saved.map(draft => {
        const time = new Date(draft.time).toLocaleString();
        return draft.previousConnection ? fold(time + ' · Previous connection',
          el('textarea', { readonly: '', 'aria-label': 'Draft from the previous connection' },
            draft.values.text ?? Object.values(draft.values).join('\n\n')))
          : button(time, () => { recovery.remove(); restore(draft); });
      }));
      node.append(recovery);
    }
  }
  return () => drafts.save(address, null);
}

function draftAddress(target, surface) {
  return [target?.scope ?? null, workspaceFor(target?.scope)?.version ?? null,
    target?.uuid ?? target?.id ?? params.get('view') ?? 'home', Boolean(target?.teamCopy), surface];
}

async function post(path, body) {
  const token = $('meta[name=token]');
  const send = () => fetch(path, {
    method: 'POST', headers: { ...profileHeaders, 'Content-Type': 'application/json', 'X-Token': token.content },
    body: JSON.stringify(body),
  });
  let response = await send();
  if (response.status === 403) {
    const page = await fetch('/projects');
    const html = new DOMParser().parseFromString(await page.text(), 'text/html');
    if (!page.ok || html.querySelector('meta[name=draft-profile]')?.content !== profile) {
      throw new Error('Waiting for the original Projects panel to reconnect.');
    }
    token.content = html.querySelector('meta[name=token]').content;
    response = await send();
  }
  const result = await response.json();
  if (result.profileChanged) throw new Error(result.error);
  if (!response.ok) throw Object.assign(new Error(result.error), { status: response.status });
  return result;
}

const terminal = error => [400, 403, 409, 413].includes(error.status);
const submissionScope = change => change.project.split(':')[1];

function handOff(scope, target) {
  return drafts.sequence(scope, async () => {
    for (const change of drafts.submissions()) {
      if (change.error || submissionScope(change) !== scope) continue;
      try {
        const result = await post('/api/project-sync', { action: 'submit', change });
        drafts.acknowledged(change.operation);
        knownSubmissions.set(result.id, result);
        if (change.operation === target) return result;
      } catch (error) {
        if (!terminal(error)) throw error;
        drafts.reject(change, error.message);
        if (change.operation === target) throw error;
      }
    }
    return { state: 'pending' };
  });
}

async function submitShared(body) {
  const change = { ...body, operation: crypto.randomUUID() };
  drafts.enqueue(change);
  try {
    return await handOff(submissionScope(change), change.operation).catch(error => {
      if (terminal(error)) throw error;
      return { state: 'pending' };
    });
  } finally {
    showSync();
  }
}

async function save(body, target) {
  const workspace = workspaceFor(target?.scope);
  body = projectWrite(body, target, workspace);
  if (target && body.team && !workspace.writer && body.action !== 'identify') {
    const name = window.prompt('What name should ' + workspace.name + ' see on your edits and comments?')?.trim();
    if (!name) throw new Error('Enter your name to share with the team.');
    workspace.writer = (await save({ action: 'identify', name }, target)).writer;
    body.writer = workspace.writer;
  }
  return body.team && body.action !== 'identify' ? submitShared(body) : post('/api/projects', body);
}

const choices = values => Object.fromEntries(values.map(value => [value, cap(value)]));
const submit = label => el('button', { type: 'submit', class: 'primary' }, label);

function projectOptions(item, selected) {
  const scope = item?.scope;
  const options = Object.fromEntries(projects.filter(project =>
    !scope || (project.scope === scope && (!item.shared || project.shared)) || (!project.scope && item.teamCopy))
    .map(project => [project.id, scope ? project.name : projectLabel(project)]));
  if (selected && !Object.hasOwn(options, selected)) options[selected] = projectName(selected);
  return options;
}
const personOptions = scope => Object.fromEntries(roster(scope).map(name => [name, name]));
const projectPicker = (project, onChange, item) => picker('project', 'Project', projectOptions(item, project), project,
  { searchable: true, icon: 'project', pilotProject, onChange });

function answer(text, project, item) {
  const box = $('#answer');
  const words = text.toLowerCase().match(/[\p{L}\d]+/gu) || [];
  const terms = words.filter(w => w.length > 1 && !['what', 'how', 'the', 'are', 'who', 'is', 'was', 'where', 'when', 'about', 'does', 'did', 'for', 'что', 'как', 'где', 'кто'].includes(w));
  const rows = item ? [item] : items.filter(i => i.project === project);
  const hits = [];
  for (const i of rows) {
    const facts = [i.id, i.status, roster(peopleScope(i)).includes(i.assignee) && i.assignee, i.executor, i.plan, i.groupTitle].filter(Boolean).join(' · ');
    const lines = [i.title, facts, ...[i.description, ...i.comments.map(c => c.body)].flatMap(t => clean(t).split('\n'))];
    let best = { line: i.title, score: 0 };
    for (const line of lines) {
      const lower = line.toLowerCase();
      const score = terms.filter(w => lower.includes(w)).length;
      if (score > best.score) best = { line, score };
    }
    if (best.score || item || !terms.length) hits.push({ i, facts, ...best });
  }
  const heading = el('div', { class: 'line' }, muted(item ? item.id : projectName(project)),
    button('Close', () => box.replaceChildren()));
  box.replaceChildren(heading);
  for (const { i, facts, line } of hits.sort((a, b) => b.score - a.score).slice(0, 4)) {
    box.append(link(recordPath(i), i.title), muted(facts));
    if (line !== i.title && line !== facts) box.append(el('p', {}, line.slice(0, 240)));
  }
  if (!hits.length) box.append('No local matches. Try a task ID or a shorter phrase.');
}

function composer(project, bucket, item, onComment) {
  let uuid = crypto.randomUUID();
  const panel = el('div', { id: 'answer', 'aria-live': 'polite' });
  const input = el('textarea', { rows: 1, name: 'text', 'aria-label': item ? 'Comment' : 'Quick input', required: '' });
  const send = submit('↑');
  const modes = { ...(item && { comment: 'Comment' }), ...choices(kinds), ask: 'Ask' };
  let mode = item ? 'comment' : bucket === 'library' ? 'document' : 'task';
  let projectId = project || 'personal';
  const destination = () => item || projectFor(projectId);
  let version = workspaceFor(destination()?.scope)?.version;
  const audience = muted('');
  function refresh() {
    const target = destination();
    const workspace = workspaceFor(target?.scope);
    const shared = sharedDestination(target);
    audience.hidden = !Object.keys(workspaces).length || mode === 'ask';
    const changed = !target || version !== workspace?.version;
    const unavailable = changed || shared && (!target.shared || target.readOnly || !workspace?.version || workspace.readOnly);
    const name = workspace?.name || 'workspace';
    audience.textContent = unavailable ? 'Refresh ' + name + ' before sharing' :
      shared ? 'Share with ' + name + (workspace.writer ? ' as ' + workspace.writer : '') : 'Only on this device';
    input.placeholder = mode === 'ask' ? 'Search local notes and answers…' : mode === 'comment' ?
      'Write a comment…' : 'Add ' + (mode === 'idea' ? 'an ' : 'a ') + mode + '…';
    send.setAttribute('aria-label', mode === 'ask' ? 'Ask' : mode === 'comment' ? 'Comment' : 'Create');
    input.readOnly = Boolean(unavailable && mode !== 'ask');
    send.disabled = input.readOnly || !input.value.trim();
  }
  const kind = picker('kind', 'Action', modes, mode, { onChange(value) { panel.replaceChildren(); mode = value; refresh(); } });
  const target = item ? muted(item.id) : projectPicker(projectId, value => {
    panel.replaceChildren();
    projectId = value;
    version = workspaceFor(destination()?.scope)?.version;
    refresh();
    entry.dispatchEvent(new Event('input'));
  });
  const entry = form(async ({ text }) => {
    text = text.trim();
    if (!text) throw new Error('Enter some text.');
    const target = destination();
    if (mode !== 'ask' && (!target || version !== workspaceFor(target.scope)?.version)) {
      throw new Error('The destination changed. Review it before submitting.');
    }
    if (mode === 'ask') {
      answer(text, item?.project || projectId, item);
    } else if (mode === 'comment') {
      const saved = await save({ action: 'comment', uuid: item.uuid, text, id: uuid }, item);
      if (!saved.state) {
        const comment = { id: uuid, author: me, createdAt: new Date(), body: text };
        item.comments.push(comment);
        onComment(comment);
      }
    } else {
      const [title, ...lines] = text.split('\n');
      const saved = await save({ action: 'create', uuid, project: item?.project || projectId, kind: mode, title, description: lines.join('\n') }, target);
      const href = recordPath({ uuid, scope: target?.shared ? target.scope : undefined });
      if (!saved.state && !$('main [data-dirty]')) {
        clearDraft();
        return href;
      }
      if (!saved.state) panel.replaceChildren('Created ', link(href, text));
    }
    clearDraft();
    input.value = '';
    input.style.height = '';
    uuid = crypto.randomUUID();
    requestAnimationFrame(refresh);
  }, target, input, kind, send);
  entry.oninput = () => {
    entry.toggleAttribute('data-dirty', !!input.value);
    input.style.height = 'auto';
    input.style.height = input.scrollHeight + 'px';
    refresh();
  };
  input.onkeydown = e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && (!item || mode !== 'comment' || e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      if (!send.disabled) entry.requestSubmit();
    }
  };
  const clearDraft = formDraft(entry, draftAddress(item ?? projectFor(project), 'composer'), null,
    () => input.value ? { text: input.value, mode, projectId, version, uuid } : {},
    saved => {
      input.value = saved.text;
      if (!item && saved.projectId !== projectId) target.choose(saved.projectId);
      kind.choose(saved.mode);
      version = saved.version;
      uuid = saved.uuid;
    });
  refresh();
  $('footer').append(panel, audience, entry);
}

function list(records, context = false) {
  return el('div', { class: 'list' }, ...records.map(item => itemRow(item, context)));
}

function home() {
  main.className = 'home';
  const work = items.filter(item => item.bucket === 'work' && !closed(item));
  const groups = Map.groupBy(work, item => item.project);
  const sections = [];
  for (const [id, records] of groups) {
    const project = projectFor(id);
    const heading = el('h2', {}, link(path({ project: id }), project ? projectLabel(project) : projectName(id)));
    const group = el('section', {}, heading, list(records.slice(0, 2)));
    if (records.length > 2) {
      const label = '+' + (records.length - 2) + ' ⌄';
      const more = button(label, () => {
        const expanded = more.getAttribute('aria-expanded') === 'true';
        group.querySelector('.list').replaceWith(list(expanded ? records.slice(0, 2) : records));
        more.textContent = expanded ? label : 'Less ⌃';
        more.setAttribute('aria-expanded', String(!expanded));
      }, 'more');
      more.setAttribute('aria-expanded', 'false');
      heading.append(more);
    }
    sections.push(group);
    group.hidden = sections.length > 3;
    main.append(group);
  }
  if (groups.size > 3) {
    const label = 'Show ' + (groups.size - 3) + ' more projects';
    const more = button(label, () => {
      for (const section of sections.slice(3)) section.hidden = !section.hidden;
      more.textContent = sections[3].hidden ? label : 'Show fewer projects';
    }, 'more');
    main.append(more);
  }
  if (!work.length) main.append(el('h1', {}, 'All caught up'), link(path({ view: 'projects' }), 'Browse projects ›'));
  composer();
}

function team(scope, project, showWorkspace = !project && Object.keys(workspaces).length) {
  const records = items.filter(item => peopleScope(item) === (scope ?? null) && (!project || item.project === project.id));
  const names = roster(scope);
  const section = el('section', {});
  if (showWorkspace) section.append(el('h2', {}, workspaceFor(scope)?.name || 'Personal'));
  if (!names.length) section.append(muted(scope ? 'No people in this workspace.' : 'Add a local roster to assign personal work.'));
  const filters = el('div', { class: 'filters' });
  const output = el('div', {});
  const selected = {};
  const add = (name, label, options, icon) => filters.append(picker(name, label, options, '', {
    searchable: true, icon, onChange(value) { selected[name] = value; update(); },
  }));
  add('assignee', 'Assignee', { '': 'Everyone', ...personOptions(scope) }, 'person');
  add('executor', 'Executor', { '': 'All executors', ...choices(records.map(i => i.executor).filter(Boolean)) });
  add('status', 'Status', { '': 'All statuses', ...choices(records.map(i => i.status)) });
  if (!project) {
    const filedUnder = new Set(records.map(i => i.project));
    add('project', 'Project', { '': 'All projects', ...Object.fromEntries(projects
      .filter(p => filedUnder.has(p.id)).map(p => [p.id, projectLabel(p)])) }, 'project');
  }
  function update() {
    output.replaceChildren();
    const filtered = records.filter(i => Object.entries(selected).every(([key, value]) => !value || i[key] === value));
    for (const name of [...names, null]) {
      const subset = filtered.filter(i => name ? i.assignee === name : !names.includes(i.assignee));
      if ((!name && !subset.length) || (selected.assignee && selected.assignee !== name)) continue;
      output.append(el('h2', {}, name ? link(personPath(name, scope), initials(name), name) : 'Unassigned', muted(subset.length)),
        subset.length ? list(subset, !project) : muted('No assignments here.'));
    }
    if (!output.childElementCount) output.append(muted('No work matches these filters.'));
  }
  section.append(filters, output);
  main.append(section);
  update();
}

function projectPage(project) {
  const records = items.filter(item => item.project === project.id);
  const bucket = params.get('bucket') || 'work';
  const tabs = el('nav', { class: 'buckets', 'aria-label': 'Project views' });
  const page = (bucket, extra = {}) => path({ project: project.id, bucket, ...extra });
  for (const [key, name] of Object.entries({ work: 'Work', people: 'People', library: 'Library',
    plans: 'Plans', activity: 'Activity', review: 'To sort' })) {
    const tab = link(page(key), name);
    if (key === 'review') tab.append(muted(records.filter(i => i.bucket === key).length));
    if (key === bucket) tab.setAttribute('aria-current', 'page');
    tabs.append(tab);
  }
  const heading = el('h1', {}, projectMark(project.id), project.name, project.workspace && muted(project.workspace));
  const related = projects.filter(p => p.scope === project.scope && (project.related?.includes(p.id) || p.related?.includes(project.id)));
  const connections = el('div', { class: 'connections' });
  for (const p of related) {
    const node = link(path({ project: p.id }), projectMark(p.id));
    node.title = p.name;
    node.setAttribute('aria-label', p.name);
    connections.append(node);
  }
  main.append(el('div', { class: 'project-head' }, heading, connections), tabs);
  if (bucket === 'people') {
    const personal = project.scope && records.some(item => peopleScope(item) === null);
    team(project.scope, project, personal);
    if (personal) team(null, project, true);
  } else if (bucket === 'activity') {
    main.append(el('h2', {}, 'Recently updated', link(page('history'), 'History ›')));
    const activity = records.flatMap(item => [{ item, date: item.updatedAt || item.createdAt }, ...item.comments.map(comment =>
      ({ item, date: comment.createdAt, comment }))]).sort((a,b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0));
    if (!activity.length) main.append(muted('Changes to local records will appear here.'));
    for (const { item, date, comment } of activity) {
      if (!comment) main.append(itemRow(item));
      else main.append(row(recordPath(item) + '#discussion', initials(comment.author),
        el('span', { class: 'name' }, muted(comment.author + ' · ' + item.title),
          el('span', {}, clean(comment.body).slice(0, 180))), muted(when(date))));
    }
    if (agents && project.tasks?.length) {
      main.append(el('h2', {}, 'Workspace activity'), ...project.tasks.map(t => el('p', { class: 'line' }, t.title, muted(t.status))));
    }
  } else {
    const plan = params.get('plan');
    const visible = records.filter(i => bucket === 'plans' ? i.plan && (!plan || plan === i.plan) : i.bucket === bucket);
    const groups = Map.groupBy(visible, i => {
      if (bucket === 'work' && closed(i)) return 'Completed';
      if (bucket === 'work' && i.status === 'Needs decision') return 'Needs decision';
      if (bucket === 'plans') return i.plan;
      return (bucket !== 'work' && i.groupTitle) || i.plan || i.groupTitle || i.area || 'Other';
    });
    const rank = key => key === 'Needs decision' ? -1 : key === 'Completed' ? 1 : 0;
    for (const [name, group] of [...groups].sort(([a], [b]) => rank(a) - rank(b))) {
      const title = group.every(i => i.plan === name) && !plan ? link(page('plans', { plan: name }), name, ' ›') : name;
      main.append(el('h2', {}, title, muted(group.length)), list(group));
    }
    if (!visible.length) main.append(muted(({ work: 'No work yet. Add a task below.', plans: 'Choose a plan in a task’s details to group work here.',
      review: 'Everything has been sorted.', library: 'Add a document below to start the library.', history: 'No archived records.' })[bucket] || 'No records.'));
  }
  const info = fold('Project details', muted(project.workspace || 'Local'), el('p', {}, project.description));
  for (const { title, role, url } of project.links || []) info.append(el('p', {}, external(url, title), role ? muted(' · ' + role) : null));
  if (related.length) info.append(el('h2', {}, 'Connected projects'), ...related.map(projectRow));
  const audience = !project.scope ? 'Edits and new records stay on this device.' :
    project.shared && !workspaceFor(project.scope)?.readOnly ? 'New records are shared with ' + project.workspace + '.' : 'Read only';
  info.append(el('p', {}, muted(audience)));
  main.append(info);
  composer(project.id, bucket);
}
function external(url, title, item = {}) {
  url = contentLink(url, item);
  if (!url) return null;
  return el('a', { href: url, rel: 'noreferrer', target: '_blank' }, title || url);
}

function clean(text) {
  return text.replace(/~~~linear-(?:image|embed)[\s\S]*?~~~/gi, '')
    .replace(/\x60{3}linear-(?:image|embed)[\s\S]*?\x60{3}/gi, '')
    .replace(/^\s*\{.*"linear-(image|embed)".*\}\s*$/gim, '').trim();
}

function textBlock(text, item) {
  const block = el('div', { class: 'prose' });
  for (const line of clean(text).split('\n')) {
    const heading = /^#{1,6}\s+/.exec(line);
    const part = el(heading ? 'h3' : 'p', {});
    const content = line.slice(heading?.[0].length || 0);
    let at = 0;
    for (const m of content.matchAll(/!?\[([^\]\n]*)\]\(((?:https?:\/\/|\/project-media\/)[^)\s]+|\/projects(?:[?#](?:[^\s()]|\([^)]*\))+)?)\)|https?:\/\/[^\s<>]+|(?<![\w~/-])(?:\/project-media\/[^\s<>]+|\/projects(?:[?#][^\s<>]+)?(?![\w/-]|\.[\w/-]))|\*\*([^*]+)\*\*|\x60([^\x60]+)\x60/g)) {
      part.append(content.slice(at, m.index));
      if (m[2]) {
        const href = contentLink(m[2], item);
        const image = m[0].startsWith('!') && href?.startsWith('/project-media/') && /\.(png|jpg|webp|gif)(?:[?#]|$)/.test(href);
        part.append(image ? el('img', { src: href, alt: m[1], loading: 'lazy' }) : external(m[2], m[1], item) || m[0]);
      } else if (m[3]) part.append(el('strong', {}, m[3]));
      else if (m[4]) part.append(el('code', {}, m[4]));
      else {
        const raw = m[0];
        const url = bareLink(raw);
        part.append(external(url, undefined, item) || url, raw.slice(url.length));
      }
      at = m.index + m[0].length;
    }
    part.append(content.slice(at));
    block.append(part);
  }
  return block;
}

function attachment({ localFile, url, title, mediaScope }, item) {
  const figure = el('figure', {}, external(url, title, item));
  const src = mediaPath(item, localFile, mediaScope);
  if (src) {
    const preview = /\.(mp4|mov|webm)$/.test(localFile) ?
      el('video', { src, controls: '', preload: 'metadata', 'aria-label': title }) :
      el('img', { src, loading: 'lazy', alt: title });
    preview.onerror = () => preview.remove();
    figure.prepend(preview);
  }
  return figure;
}

function copyButton(item) {
  const button = el('button', { type: 'button', class: 'primary' }, 'Copy prompt');
  const message = el('span', { role: 'status' });
  button.onclick = async () => {
    const instruction = 'Study ' + item.id + (isDocument(item.kind) ? ' and summarize it.' : ' and start implementation.');
    const text = [instruction, new URL(recordPath(item), location.origin).href, item.url].filter(Boolean).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      message.textContent = 'Copied';
    } catch {
      const manual = el('textarea', { readonly: '', 'aria-label': 'Copy manually' }, text);
      message.replaceChildren('Select and copy the prompt', manual);
      manual.select();
    }
  };
  return el('div', { class: 'copy' }, button, message);
}

function editor(item, fields, label, onSave) {
  const confirm = submit(label);
  confirm.hidden = true;
  const recovery = el('div', { class: 'recovery' });
  const result = el('span', { role: 'status' });
  const version = workspaceFor(item.scope)?.version;
  const node = form(async (data, initial) => {
    const changes = {}, before = {};
    for (const [key, input] of Object.entries(data)) {
      if (input === initial.get(key)) continue;
      const value = key === 'description' ? input : input.trim() || null;
      const previous = key === 'description' ? initial.get(key) : initial.get(key)?.trim() || null;
      if (value !== previous) {
        changes[key] = value;
        before[key] = previous;
      }
    }
    if (changes.title === null) throw new Error('Enter a title.');
    let saved;
    try {
      if (sharedDestination(item) && version !== workspaceFor(item.scope)?.version) throw new Error('The destination changed. Reopen this record to review it.');
      if (Object.keys(changes).length) saved = await save({ action: 'edit', uuid: item.uuid, changes, before }, item);
    } catch (error) {
      const copy = button('Copy draft', async () => {
        const text = Object.values(data).join('\n\n');
        try {
          await navigator.clipboard.writeText(text);
          copy.textContent = 'Copied';
        } catch {
          const manual = el('textarea', { readonly: '', 'aria-label': 'Your draft' }, text);
          copy.replaceWith(manual);
          manual.select();
        }
      });
      const latest = el('a', { href: recordPath(item), target: '_blank', rel: 'noopener' }, 'Compare in a new tab');
      recovery.replaceChildren(copy, latest);
      confirm.textContent = 'Retry';
      throw error;
    }
    recovery.replaceChildren();
    clearDraft();
    if (saved?.state) {
      result.textContent = saved.state === 'confirmed' ? 'Saved in ' + workspaceFor(item.scope).name : 'Submitted';
      for (const [key, value] of Object.entries(data)) initial.set(key, value);
      confirm.hidden = true;
      return;
    }
    Object.assign(item, changes);
    for (const [key, value] of Object.entries(data)) initial.set(key, value);
    confirm.hidden = true;
    confirm.textContent = label;
    result.textContent = item.shared ? 'Saved in ' + workspaceFor(item.scope).name : 'Saved on this device';
    onSave(changes);
  }, ...fields, el('div', { class: 'actions' }, confirm, result), recovery);
  node.addEventListener('input', () => {
    result.textContent = '';
    confirm.hidden = !node.hasAttribute('data-dirty');
  });
  node.onkeydown = e => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !e.isComposing && !confirm.hidden) {
      e.preventDefault();
      node.requestSubmit();
    }
  };
  const clearDraft = formDraft(node, draftAddress(item, label), node.initial,
    () => Object.fromEntries([...new FormData(node)].filter(([key, value]) => value !== node.initial.get(key))),
    values => {
      for (const [name, value] of Object.entries(values)) {
        const input = node.elements.namedItem(name);
        if (input?.parentElement.classList.contains('picker')) input.parentElement.choose(value);
        else if (input) {
          input.value = value;
          input.restore?.(value);
        }
      }
    });
  return node;
}

function properties(item, update) {
  const metadata = el('details', { class: 'metadata' }, el('summary', {}, 'Details'));
  const desktop = matchMedia('(min-width: 860px)');
  metadata.open = desktop.matches;
  desktop.onchange = () => { metadata.open = desktop.matches; };
  const heading = el('div', { class: 'identity' });
  const scopedItems = items.filter(i => (i.scope ?? null) === (item.scope ?? null));
  const executors = [...new Set(['Codex', 'Claude Code', 'Grok', ...scopedItems.map(i => i.executor).filter(Boolean)])];
  const plans = scopedItems.filter(i => i.project === item.project && i.plan).map(i => i.plan);
  const optional = (key, name, values, placeholder, config) => picker(key, name, { '': placeholder, ...values },
    item[key] || '', { searchable: true, ...config });
  const field = (label, control) => el('div', { class: 'field' }, muted(label), control);
  const status = picker('status', 'Status', choices([item.status, ...statuses]), item.status);
  const fields = [
    field('Status', status),
    field('Assignee', picker('assignee', 'Assignee', { '': 'Unassigned', ...personOptions(peopleScope(item)) },
      item.assignee || '', { searchable: true, icon: 'person' })),
    field('Executor', optional('executor', 'Executor', choices(executors), 'None', { custom: true })),
    field('Project', projectPicker(item.project, undefined, item)),
    field('Filed in', picker('bucket', 'Filed in', buckets, item.bucket)),
    field('Kind', picker('kind', 'Kind', choices(kinds), item.kind)),
    field('Plan', optional('plan', 'Plan', choices(plans), 'None', { custom: true })),
  ];
  const pause = button('', () => {
    const next = item.status === 'Paused' ? 'In progress' : 'Paused';
    status.choose(next);
    edit.requestSubmit();
  });
  const refresh = () => {
    const workspace = workspaceFor(item.scope)?.name || 'workspace';
    const scope = item.readOnly ? workspace + ' · Read only' : item.shared ? 'Shared with ' + workspace : 'Edits stay on this device';
    heading.replaceChildren(badge(item, 54), el('strong', {}, cap(item.kind), ' · ', item.id), muted(scope));
    pause.hidden = !['In progress', 'Paused'].includes(item.status);
    pause.textContent = item.status === 'Paused' ? 'Continue' : 'Pause';
  };
  const edit = editor(item, [el('div', { class: 'sheet' }, ...fields)], 'Save details', changes => {
    if (changes.status) item.statusType = null;
    pause.disabled = false;
    refresh();
    update();
  });
  edit.addEventListener('input', () => { pause.disabled = edit.hasAttribute('data-dirty'); });
  const controls = el('div', { class: 'quick' }, pause, copyButton(item));
  refresh();
  metadata.append(heading, controls);
  if (item.readOnly) {
    pause.hidden = true;
    metadata.append(el('div', { class: 'sheet' }, field('Status', item.status), field('Assignee', item.assignee || 'Unassigned'),
      field('Executor', item.executor || 'None'), field('Project', projectName(item.project)), field('Filed in', buckets[item.bucket]),
      field('Kind', cap(item.kind)), field('Plan', item.plan || 'None')));
  } else metadata.append(edit);
  const extra = {
    Topic: item.groupTitle, Area: item.area, Milestone: item.milestone, Labels: item.labels?.join(', '),
    Creator: item.creator, Updated: when(item.updatedAt), 'Import note': item.reason,
  };
  if (item.assignee && !roster(peopleScope(item)).includes(item.assignee)) extra['Original assignee'] = item.assignee;
  if (item.url) extra.Source = external(item.url, 'Linear · ' + item.id);
  const fieldsWithData = Object.entries(extra).filter(([, value]) => value);
  if (fieldsWithData.length) metadata.append(fold('Source and details', ...fieldsWithData.map(([key, value]) => field(key, value))));
  const links = new Map();
  for (const id of [item.parentId, ...(item.related || [])].filter(Boolean)) {
    const other = relatedItem(originals, id, item);
    links.set(other ? recordPath(other) : id, { id, other });
  }
  for (const child of originals) {
    if (child.parentId === item.id && (child.scope ?? null) === (item.scope ?? null) &&
      relatedItem(originals, child.parentId, child)?.uuid === item.uuid) {
      links.set(recordPath(child), { id: child.id, other: child });
    }
  }
  const connections = projects.filter(project => item.relatedProjects?.includes(project.id));
  if (links.size || connections.length) {
    const related = fold('Related · ' + (links.size + connections.length), ...connections.map(projectRow));
    for (const { id, other } of links.values()) {
      related.append(el('p', {}, other ? link(recordPath(other), other.agentActivity && !agents ? id + ' · Agent record' : id + ' · ' + other.title) : id));
    }
    metadata.append(related);
  }
  return metadata;
}

function detail(item) {
  main.className = 'detail';
  const crumbs = el('div', { class: 'crumbs' });
  const title = el('textarea', { name: 'title', 'aria-label': 'Title', required: '', rows: 1 }, item.title);
  const description = el('input', { name: 'description', type: 'hidden', value: item.description });
  const body = el('div', { class: 'body' });
  const edit = editor(item, [el('h1', {}, title), body, description], 'Save changes', () => {
    document.title = item.title + ' · Oner';
  });
  const copy = item.teamCopy ? link(recordPath(item, true), 'Open team version') :
    item.localCopy ? link(recordPath(item, false), 'Open local version') : null;
  const article = el('article', {}, crumbs, copy && el('div', { class: 'recovery' }, copy), edit);
  const update = () => {
    const destination = projectFor(item.project);
    const project = link(path({ project: item.project, bucket: item.bucket }), projectMark(item.project),
      destination ? projectLabel(destination) : projectName(item.project));
    crumbs.replaceChildren(project, muted('›'), item.id, item.agentActivity ? ' · Agent record' : '');
  };
  update();
  if (item.attachments?.length) article.append(el('h2', {}, 'Materials'), ...item.attachments.map(file => attachment(file, item)));
  const discussion = el('div', { class: 'discussion', id: 'discussion' });
  function addComment(comment) {
    discussion.append(el('section', { class: 'comment' },
      el('div', { class: 'line' }, initials(comment.author), comment.author, muted(when(comment.createdAt)),
        comment.agentActivity ? muted('Agent') : null), textBlock(comment.body, item)));
  }
  let visibleComments = item.comments.map(comment => JSON.stringify(comment));
  item.comments.forEach(addComment);
  detailComments = comments => {
    const snapshot = comments.map(comment => JSON.stringify(comment));
    if (visibleComments.every((comment, i) => comment === snapshot[i])) {
      comments.slice(visibleComments.length).forEach(addComment);
    } else {
      discussion.replaceChildren();
      comments.forEach(addComment);
    }
    visibleComments = snapshot;
  };
  const heading = el('h2', {}, 'Discussion');
  if (!agents && itemFor(originals, item.uuid, item.scope).comments.some(c => c.agentActivity)) {
    heading.append(link(recordPath(item) + '&agents=1', 'Show agent comments'));
  }
  article.append(heading, discussion);
  main.append(properties(item, update), article);
  const resolveLink = href => contentLink(href, item);
  if (item.readOnly) {
    edit.replaceWith(el('h1', {}, item.title), body);
    const model = markdown(body, item.description, () => {}, resolveLink);
    model.setEditable(false, false);
    detailCleanup = () => model.destroy();
    $('footer').append(muted('Read only'));
    if (location.hash === '#discussion') discussion.scrollIntoView();
    return;
  }
  function resize() {
    title.style.height = 'auto';
    title.style.height = title.scrollHeight + 'px';
  }
  title.oninput = resize;
  title.onkeydown = e => {
    if (e.key === 'Enter' && !e.isComposing && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      body.querySelector('[contenteditable]').focus();
    }
  };
  const observer = new ResizeObserver(resize);
  observer.observe(edit.querySelector('h1'));
  const model = markdown(body, description.value, text => {
    description.value = text;
    description.dispatchEvent(new Event('input', { bubbles: true }));
  }, resolveLink);
  description.restore = model.setSource;
  detailCleanup = () => { observer.disconnect(); model.destroy(); };
  if (location.hash === '#discussion') discussion.scrollIntoView();
  composer(item.project, item.bucket, item, comment => {
    addComment(comment);
    article.scrollTop = article.scrollHeight;
  });
}

function render() {
  detailCleanup?.();
  detailCleanup = detailComments = undefined;
  for (const host of document.querySelectorAll('main .picker, footer .picker')) host.dispose?.();
  main.replaceChildren();
  $('footer').replaceChildren();
  const view = params.get('view');
  let pageTitle;
  if (params.has('item')) {
    const item = selectedItem(items);
    if (item) detail(item);
    else if (selectedItem(originals)?.agentActivity) {
      main.append(el('h1', {}, 'Agent record'), link($('#agents').href, 'Show this record'));
    }
  } else if (params.has('project')) {
    const id = params.get('project');
    const project = projectFor(id);
    if (project) {
      pageTitle = project.name;
      projectPage(project);
    }
  } else if (params.has('person')) {
    const name = params.get('person');
    const scope = params.get('scope');
    if (roster(scope).includes(name)) {
      pageTitle = name;
      const records = items.filter(i => peopleScope(i) === scope && participants(i).includes(name));
      main.append(el('h1', {}, initials(name), name, scope && muted(workspaceFor(scope).name)),
        records.length ? list(records, true) : muted('No work or discussions yet.'));
    }
  } else if (view === 'projects') {
    main.append(el('h1', {}, 'Projects'));
    const filter = el('input', { type: 'search', placeholder: 'Find a project…', 'aria-label': 'Find a project' });
    const output = el('div', {});
    filter.oninput = () => {
      const matches = projects.filter(p => projectLabel(p).toLowerCase().includes(filter.value.toLowerCase().trim()));
      output.replaceChildren(...matches.map(projectRow));
      if (!matches.length) output.append(muted('No matching projects.'));
    };
    filter.oninput();
    main.append(filter, output);
  } else if (view === 'people') {
    main.append(el('h1', {}, 'People'));
    team(null);
    for (const scope of Object.keys(workspaces)) team(scope);
  } else home();
  if (!main.childElementCount) main.append(el('h1', {}, 'Item unavailable'), link('/projects', 'Back home'));
  if (!$('footer').childElementCount) composer();
  document.title = (pageTitle || $('textarea[name=title]')?.value || $('h1')?.textContent || 'Home') + ' · Oner';
}
function search(preserve = false) {
  const cursor = preserve && results.querySelector('.current')?.href;
  const scroll = preserve ? results.scrollTop : 0;
  const term = query.value.toLowerCase().trim();
  const matches = text => text.toLowerCase().includes(term);
  const found = items.filter(i => matches([i.id, i.title, i.description, i.plan, i.groupTitle, i.area, i.executor, i.status, ...participants(i),
    ...i.comments.map(c => c.body)].join(' ')));
  results.replaceChildren();
  const group = (title, records, create) => {
    if (records.length) results.append(el('h2', {}, title), ...(term ? records : records.slice(0, 5)).map(r => create(r)));
  };
  group('Projects', projects.filter(p => matches([p.name, p.description, p.workspace, ...(p.links || []).map(l => l.title)].join(' '))), projectRow);
  const people = [null, ...Object.keys(workspaces)].flatMap(scope => roster(scope).map(name => ({ scope, name })));
  group('People', people.filter(({ scope, name }) => matches([name, workspaceFor(scope)?.name].join(' '))), personRow);
  group('Tasks', found.filter(i => !isDocument(i.kind)), i => itemRow(i, true));
  group('Documents', found.filter(i => isDocument(i.kind)), i => itemRow(i, true));
  if (!results.childElementCount) results.append(el('h2', {}, 'No matches'));
  ([...results.querySelectorAll('a')].find(row => row.href === cursor) ?? results.querySelector('a'))?.classList.add('current');
  results.scrollTop = scroll;
}

query.oninput = () => search();
query.onkeydown = event => {
  if (event.isComposing) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    dialog.close();
    return;
  }
  const selected = results.querySelector('.current');
  if (!selected) return;
  if (event.key === 'Enter') {
    event.preventDefault();
    if (event.ctrlKey || event.metaKey) window.open(selected.href, '_blank', 'noopener');
    else selected.click();
  }
  if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
  event.preventDefault();
  const rows = [...results.querySelectorAll('a')];
  const next = rows[(rows.indexOf(selected) + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length];
  selected.classList.remove('current');
  next.classList.add('current');
  next.scrollIntoView({ block: 'nearest' });
};

$('#search').onclick = () => {
  query.value = '';
  search();
  dialog.showModal();
  query.focus();
};
if (!navigator.platform.includes('Mac')) $('kbd').textContent = 'Ctrl K';
document.addEventListener('keydown', event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    if (!dialog.open) $('#search').click();
    else query.select();
  }
});
dialog.onclick = event => {
  if (event.target === dialog) dialog.close();
};

window.addEventListener('beforeunload', event => {
  if ($('form[data-dirty]')) event.preventDefault();
});

function activeScope() {
  return params.get('scope') || selectedItem(originals)?.scope || projectFor(params.get('project'))?.scope;
}

function askSync(scope) {
  const version = workspaceFor(scope)?.version;
  return version ? post('/api/project-sync', { action: 'refresh', scope, version }) : Promise.resolve();
}

function refreshControl() {
  const button = $('#refresh');
  const chooser = $('#refresh-workspaces');
  const targets = Object.entries(workspaces).filter(([, workspace]) => workspace.version);
  button.hidden = !targets.length;
  const scope = activeScope();
  function refresh(key) {
    askSync(key).then(poll).catch(() => {
      syncLost = true;
      showSync();
    });
  }
  if (workspaceFor(scope)) {
    button.title = 'Refresh ' + workspaceFor(scope).name;
    button.onclick = () => refresh(scope);
  } else {
    button.title = 'Refresh team projects';
    $('#refresh-targets').replaceChildren(...targets.map(([key, workspace]) => (
      el('button', { type: 'button', class: 'option' }, workspace.name)
    )).map((option, i) => {
      option.onclick = () => {
        chooser.close();
        refresh(targets[i][0]);
      };
      return option;
    }));
    button.onclick = () => targets.length === 1 ? refresh(targets[0][0]) : chooser.showModal();
  }
  button.setAttribute('aria-label', button.title);
}

function conflictEditor(entry) {
  const { body, result } = entry;
  const labels = { title: 'Title', description: 'Description', project: 'Project', bucket: 'Filed in', plan: 'Plan',
    kind: 'Kind', status: 'Status', assignee: 'Assignee', executor: 'Executor' };
  const display = (key, value) => value === null ? 'Unset' : key === 'project' ? projectName(value) : key === 'bucket' ? buckets[value] : value;
  const kept = el('span', { role: 'status' });
  const copy = button('Keep a private copy', () => {
    try {
      for (const [label, names] of [['Save changes', ['title', 'description']], ['Save details', ['project', 'bucket', 'status', 'kind', 'assignee', 'executor', 'plan']]]) {
        const selected = Object.entries(body.changes).filter(([key]) => names.includes(key));
        if (!selected.length) continue;
        const before = Object.fromEntries(selected.map(([key]) => [key, body.before[key] ?? '']));
        const values = Object.fromEntries(selected.map(([key, value]) => [key, value ?? '']));
        drafts.saveCopy([entry.scope, entry.team, entry.uuid, false, label], entry.operation, { before, values });
      }
      kept.textContent = 'Available under Recover a draft';
    } catch { kept.textContent = 'Could not keep a copy on this device'; }
  });
  const node = form(async data => {
    const changes = { ...body.changes };
    const before = { ...body.before };
    for (const [key, current] of Object.entries(result.conflicts)) {
      if (data[key] === 'team') {
        delete changes[key];
        delete before[key];
      } else {
        before[key] = current;
      }
    }
    if (Object.keys(changes).length) {
      await submitShared({ ...body, changes, before, replace: entry.id, replacesOperation: entry.operation });
    } else {
      await post('/api/project-sync', { action: 'dismiss', scope: entry.scope, id: entry.id, operation: entry.operation });
      knownSubmissions.delete(entry.id);
    }
    clearDraft();
    showSync(true);
  }, ...Object.entries(result.conflicts).map(([key, current]) => el('fieldset', {},
    el('legend', {}, labels[key] ?? key),
    ...[['team', 'Team version', current], ['mine', 'Your version', body.changes[key]]].map(([value, name, text]) => (
      el('label', {}, el('input', { type: 'radio', name: key, value, required: '' }), el('span', {}, name),
        el('span', { class: 'sync-value' }, display(key, text)))
    )),
  )), el('div', { class: 'actions' }, submit('Apply choices'), copy, kept));
  const clearDraft = formDraft(node, [entry.scope, entry.id, entry.operation, 'conflict'], node.initial,
    () => Object.fromEntries(new FormData(node)),
    values => {
      for (const radio of node.querySelectorAll('input[type=radio]')) radio.checked = values[radio.name] === radio.value;
    });
  return node;
}

function showSync(force = false) {
  const panel = $('#sync-status');
  const active = activeScope();
  const overview = !['item', 'project', 'person'].some(key => params.has(key));
  const applies = scope => overview || Boolean(active && active === scope);
  const outgoing = drafts.submissions().filter(change => applies(submissionScope(change)));
  const entries = [...knownSubmissions.values()].filter(entry => entry.state !== 'confirmed' && applies(entry.scope));
  const offline = Object.entries(syncStates).filter(([scope, job]) => job.state === 'offline' &&
    workspaceFor(scope) && applies(scope));
  const blocked = Object.entries(syncStates).filter(([scope, job]) => job.state === 'blocked' &&
    workspaceFor(scope) && applies(scope)).map(([scope]) => scope);
  const damaged = damagedOutboxes.filter(applies);
  const current = selectedItem(items);
  const signature = JSON.stringify([outgoing, entries, offline.map(([scope]) => scope), blocked, damaged, syncLost]);
  const focused = document.activeElement;
  if (signature === renderedSync || !force && focused?.closest('#sync-status form, #sync-status textarea')) return;
  const open = new Set([...panel.querySelectorAll('details[open]')].map(node => node.dataset.submission));
  const focusedEntry = focused?.closest('#sync-status details')?.dataset.submission;
  const scroll = panel.scrollTop;
  renderedSync = signature;
  panel.replaceChildren();
  function append(detail, id) {
    detail.dataset.submission = id;
    detail.open = open.has(id);
    panel.append(detail);
  }
  const status = el('p', { role: 'status' });
  if (syncLost) status.append('Panel unavailable. Changes stay on this device until it reconnects.');
  else if (damaged.length) status.append('Could not read one workspace’s saved submissions. Other workspaces can still sync.');
  else if (offline.length) status.append(offline.map(([scope]) => workspaceFor(scope).name).join(', ') + ' offline. Oner will retry.');
  else if (blocked.length) status.append(blocked.map(scope => workspaceFor(scope).name).join(', ') + ' sync needs attention. Check the workspace and retry.');
  panel.append(status);
  const count = outgoing.filter(change => !change.error).length + entries.filter(entry => entry.state === 'pending').length;
  if (count) panel.append(el('p', { role: 'status' }, count === 1 ? 'One change waiting to sync' : count + ' changes waiting to sync'));
  for (const entry of entries) {
    const item = itemFor(items, entry.uuid, entry.scope);
    const inContext = current && current.uuid === entry.uuid && current.scope === entry.scope;
    const title = entry.state === 'conflict' ? 'Review changes' : entry.state === 'blocked' ? 'Change needs attention' : 'Waiting to sync';
    if (entry.state === 'pending' && !inContext && entry.action !== 'create') continue;
    const detail = fold(item ? title + ' · ' + item.title : title);
    if (!inContext && item) detail.append(link(recordPath(item), 'Open record'));
    if (entry.state === 'conflict') detail.append(conflictEditor(entry));
    else {
      const error = el('p', { role: 'alert' }, entry.result?.error);
      const draft = Object.values(entry.body.changes ?? { text: entry.body.text ?? entry.body.title, description: entry.body.description })
        .filter(value => value != null).join('\n\n');
      detail.append(error, el('textarea', { readonly: '', 'aria-label': 'Submitted text' }, draft));
      if (entry.state === 'blocked') {
        const action = (label, action) => button(label, async () => {
          try {
            const result = await post('/api/project-sync', { action, scope: entry.scope, id: entry.id, operation: entry.operation });
            if (action === 'dismiss') knownSubmissions.delete(entry.id);
            else knownSubmissions.set(entry.id, result);
            showSync(true);
          } catch (e) { error.textContent = e.message; }
        });
        detail.append(el('div', { class: 'actions' }, action('Retry', 'retry'), action('Dismiss', 'dismiss')));
      }
    }
    append(detail, entry.scope + ':' + entry.id);
  }
  for (const change of outgoing.filter(change => change.error)) {
    const text = Object.values(change.changes ?? { text: change.text ?? change.title, description: change.description })
      .filter(value => value != null).join('\n\n');
    append(fold('Change needs attention', el('p', { role: 'alert' }, change.error),
      el('textarea', { readonly: '', 'aria-label': 'Submitted text' }, text),
      button('Dismiss', () => { drafts.acknowledged(change.operation); showSync(true); })), change.operation);
  }
  panel.hidden = !status.textContent && !count && !panel.querySelector('details');
  if (focusedEntry) {
    [...panel.querySelectorAll('details')].find(node => node.dataset.submission === focusedEntry)
      ?.querySelector('summary').focus({ preventScroll: true });
  }
  panel.scrollTop = scroll;
}

function readSnapshot() {
  const activity = agents && params.get('bucket') === 'activity' && params.get('project');
  const url = new URL('/api/projects', location.origin);
  if (activity) url.searchParams.set('activity', activity);
  if (params.get('shared') === '1' && params.has('item') && params.has('scope')) {
    url.searchParams.set('shared', params.get('item'));
    url.searchParams.set('scope', params.get('scope'));
  }
  return fetch(url, { headers: profileHeaders }).then(async response => {
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    return data;
  });
}

function setProjectData(data) {
  workspaces = data.workspaces;
  projects = data.projects;
  pilotProject = data.pilotProject;
  const from = params.get('project');
  if (Object.hasOwn(data.projectAliases, from)) params.set('project', data.projectAliases[from]);
  people = data.people;
  me = data.me;
  originals = data.items;
  items = originals.filter(i => agents || !i.agentActivity)
    .map(i => ({ ...i,
      readOnly: i.readOnly || (sharedDestination(i) && workspaceFor(i.scope)?.readOnly),
      comments: i.comments.filter(c => agents || !c.agentActivity),
    }))
    .sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0));
}

function applySnapshot(data) {
  workspaces = data.workspaces;
  $('#warning').textContent = data.warning ?? '';
  $('#warning').hidden = !data.warning;
  if (lastSnapshot && $('form[data-dirty], form[inert], dialog[open], .menu, :is(main,footer) :focus, .toolbar:not([hidden])')) {
    const updated = selectedItem(data.items);
    if (updated) detailComments?.(updated.comments.filter(c => agents || !c.agentActivity));
    if (dialog.open && searchSnapshot !== data) {
      searchSnapshot = data;
      setProjectData(data);
      search(true);
    }
    return;
  }
  if (lastSnapshot === data) return;
  const update = !lastSnapshot || JSON.stringify([data.projects, data.items, data.people, data.workspaces]) !==
    JSON.stringify([lastSnapshot.projects, lastSnapshot.items, lastSnapshot.people, lastSnapshot.workspaces]);
  lastSnapshot = data;
  if (!update) return;
  setProjectData(data);
  refreshControl();
  const scroll = [main, $('article'), $('.metadata')].map(node => node?.scrollTop);
  render();
  [main, $('article'), $('.metadata')].forEach((node, i) => { if (node) node.scrollTop = scroll[i] ?? 0; });
  renderedSync = '';
  showSync();
}

function updateProjects() {
  loading ??= readSnapshot().then(data => {
    newestSnapshot = data;
    applySnapshot(data);
  }).finally(() => { loading = undefined; });
  return loading;
}

async function poll() {
  if (polling) return;
  polling = true;
  try {
    const scopes = new Set(drafts.submissions().filter(change => !change.error).map(submissionScope));
    await Promise.allSettled([...scopes].map(scope => handOff(scope)));
    const response = await fetch('/api/project-sync', { headers: profileHeaders });
    if (!response.ok) throw new Error();
    const data = await response.json();
    const previous = syncStates;
    syncStates = data.workspaces;
    damagedOutboxes = data.damaged;
    knownSubmissions.clear();
    for (const entry of data.submissions) knownSubmissions.set(entry.id, entry);
    if (syncLost || JSON.stringify(previous) !== JSON.stringify(syncStates)) await updateProjects();
    else if (newestSnapshot && newestSnapshot !== lastSnapshot) applySnapshot(newestSnapshot);
    syncLost = false;
  } catch {
    syncLost = true;
  } finally {
    polling = false;
    showSync();
  }
}

async function wake() {
  if (!lastSnapshot) return;
  const scope = activeScope();
  const scopes = scope ? [scope] : Object.keys(workspaces);
  await Promise.allSettled(scopes.map(askSync));
  await poll();
}

async function load() {
  drafts = await projectDrafts(profile);
  await updateProjects();
  const toggle = $('#agents');
  const next = new URL(location.href);
  if (agents) {
    next.searchParams.delete('agents');
    toggle.title = 'Hide agent activity';
    toggle.setAttribute('aria-label', toggle.title);
    toggle.setAttribute('aria-current', 'true');
    for (const a of document.querySelectorAll('header a[href^="/projects"]')) {
      const url = new URL(a.href);
      url.searchParams.set('agents', '1');
      a.href = url.href;
    }
  } else next.searchParams.set('agents', '1');
  toggle.href = next.href;
  toggle.hidden = false;
  $('#search').disabled = false;
  addEventListener('focus', wake);
  addEventListener('online', wake);
  addEventListener('pageshow', event => { if (event.persisted) wake(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(); });
  setInterval(() => { if (!document.hidden) poll(); }, 1500);
  await wake();
}
load().catch(() => main.replaceChildren('Could not load projects. ', link(location.href, 'Retry')));
