import { buckets, isDocument, isMedia, kinds, statuses } from './product-model.mjs';
import { bareLink, markdown, picker } from './product-controls.js';

const $ = selector => document.querySelector(selector);
const params = new URLSearchParams(location.search);
const main = $('main');
const dialog = $('dialog');
const query = $('dialog input');
const results = $('#results');
const agents = params.get('agents') === '1';
const path = values => '/products?' + new URLSearchParams(agents ? { ...values, agents: '1' } : values);
const recordPath = item => path({ item: item.uuid, ...(item.localCopy && { shared: '1' }) });
const cap = value => value[0].toUpperCase() + value.slice(1);
const when = date => date ? new Date(date).toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
let projects, items, people, me, originals, pilotProject, teamVersion, writer, readOnly;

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

const projectName = id => projects.find(p => p.id === id)?.name || 'Unavailable project';
const projectMark = id => id === pilotProject ? el('img', { class: 'logo', src: '/portfolio.webp', alt: '' }) :
  id === 'personal' ? initials('Personal') : initials(projectName(id));
const participants = item => [item.assignee, item.creator, ...item.comments.map(c => c.author)].filter(name => people.includes(name));
const personRow = name => row(path({ person: name }), initials(name), name);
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
  const meta = [context ? projectName(item.project) : item.executor, item.agentActivity ? 'Agent' : '', when(item.updatedAt)].filter(Boolean);
  const assignee = people.includes(item.assignee) && item.assignee;
  const label = el('span', { class: 'name' }, el('span', {}, item.title), !home && meta.length ? muted(meta.join(' · ')) : null);
  const status = el('small', { class: 'status', 'data-status': item.status }, item.status);
  const node = row(recordPath(item), badge(item, home ? 31 : 25), label,
    home ? muted('›') : status, !home && assignee ? initials(assignee) : null);
  node.title = [item.id, item.status, assignee].filter(Boolean).join(' · ');
  return node;
}

function form(submit, ...children) {
  const error = el('p', { role: 'alert' });
  const node = el('form', {}, ...children, error);
  const initial = new FormData(node);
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

async function save(body, target) {
  if (target?.shared) {
    const project = target.project ?? target.id;
    if (!writer) {
      const name = window.prompt('What name should your teammates see on your edits and comments?')?.trim();
      if (!name) throw new Error('Enter your name to share with the team.');
      writer = (await save({ action: 'identify', team: teamVersion, project, name })).writer;
    }
    body = { ...body, team: teamVersion, project, writer };
  }
  const response = await fetch('/api/products', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': $('meta[name=token]').content },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (target?.shared && response.status === 403) throw new Error('Copy your draft before reloading. The panel restarted.');
  if (!response.ok) throw new Error(result.error);
  return result;
}

const choices = values => Object.fromEntries(values.map(value => [value, cap(value)]));
const submit = label => el('button', { type: 'submit', class: 'primary' }, label);

const projectOptions = (sharedOnly = false) => Object.fromEntries(projects.filter(p => !sharedOnly || p.shared).map(p => [p.id, p.name +
  (projects.some(other => other !== p && other.name === p.name) ? ' · ' + (p.workspace || 'Local') : '')]));
const personOptions = () => Object.fromEntries(people.map(name => [name, name]));
const projectPicker = (project, onChange, sharedOnly) => picker('project', 'Project', projectOptions(sharedOnly), project,
  { searchable: true, icon: 'project', pilotProject, onChange });

function answer(text, project, item) {
  const box = $('#answer');
  const words = text.toLowerCase().match(/[\p{L}\d]+/gu) || [];
  const terms = words.filter(w => w.length > 1 && !['what', 'how', 'the', 'are', 'who', 'is', 'was', 'where', 'when', 'about', 'does', 'did', 'for', 'что', 'как', 'где', 'кто'].includes(w));
  const rows = item ? [item] : items.filter(i => i.project === project);
  const hits = [];
  for (const i of rows) {
    const facts = [i.id, i.status, people.includes(i.assignee) && i.assignee, i.executor, i.plan, i.groupTitle].filter(Boolean).join(' · ');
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
  let scope = project || 'personal';
  const destination = () => item || projects.find(p => p.id === scope);
  const audience = muted('');
  const unavailable = () => readOnly && destination()?.shared && mode !== 'ask';
  function refresh() {
    audience.hidden = !teamVersion || mode === 'ask';
    const share = writer ? 'Share with team as ' + writer : 'Share with team';
    audience.textContent = unavailable() ? 'Refresh before sharing' : destination()?.shared ? share : 'Only on this device';
    input.placeholder = mode === 'ask' ? 'Search local notes and answers…' : mode === 'comment' ?
      'Write a comment…' : 'Add ' + (mode === 'idea' ? 'an ' : 'a ') + mode + '…';
    send.setAttribute('aria-label', mode === 'ask' ? 'Ask' : mode === 'comment' ? 'Comment' : 'Create');
    input.readOnly = unavailable();
    send.disabled = input.readOnly || !input.value.trim();
  }
  const kind = picker('kind', 'Action', modes, mode, { onChange(value) { panel.replaceChildren(); mode = value; refresh(); } });
  const target = item ? muted(item.id) : projectPicker(scope, value => { panel.replaceChildren(); scope = value; refresh(); });
  const entry = form(async ({ text }) => {
    text = text.trim();
    if (!text) throw new Error('Enter some text.');
    if (mode === 'ask') {
      answer(text, item?.project || scope, item);
    } else if (mode === 'comment') {
      await save({ action: 'comment', uuid: item.uuid, text, id: uuid }, item);
      const comment = { author: item.shared ? writer : me, createdAt: new Date(), body: text };
      item.comments.push(comment);
      onComment(comment);
    } else {
      const [title, ...lines] = text.split('\n');
      await save({ action: 'create', uuid, project: item?.project || scope, kind: mode, title, description: lines.join('\n') }, destination());
      const href = recordPath({ uuid });
      if (!$('main [data-dirty]')) return href;
      panel.replaceChildren('Created ', link(href, text));
    }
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
    const heading = el('h2', {}, link(path({ project: id }), projectName(id)));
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

function team(records, project) {
  if (!people.length) main.append(muted('No team roster yet. Add a local roster to assign work.'));
  const filters = el('div', { class: 'filters' });
  const output = el('div', {});
  const selected = {};
  const add = (name, label, options, icon) => filters.append(picker(name, label, options, '', {
    searchable: true, icon, onChange(value) { selected[name] = value; update(); },
  }));
  add('assignee', 'Assignee', { '': 'Everyone', ...personOptions() }, 'person');
  add('executor', 'Executor', { '': 'All executors', ...choices(records.map(i => i.executor).filter(Boolean)) });
  add('status', 'Status', { '': 'All statuses', ...choices(records.map(i => i.status)) });
  if (!project) add('project', 'Project', { '': 'All projects', ...projectOptions() }, 'project');
  function update() {
    output.replaceChildren();
    const filtered = records.filter(i => Object.entries(selected).every(([key, value]) => !value || i[key] === value));
    for (const name of [...people, null]) {
      const subset = filtered.filter(i => name ? i.assignee === name : !people.includes(i.assignee));
      if ((!name && !subset.length) || (selected.assignee && selected.assignee !== name)) continue;
      output.append(el('h2', {}, name ? link(path({ person: name }), initials(name), name) : 'Unassigned', muted(subset.length)),
        subset.length ? list(subset, !project) : muted('No assignments here.'));
    }
    if (!output.childElementCount) output.append(muted('No work matches these filters.'));
  }
  main.append(filters, output);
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
  const heading = el('h1', {}, projectMark(project.id), project.name);
  const related = projects.filter(p => project.related?.includes(p.id) || p.related?.includes(project.id));
  const connections = el('div', { class: 'connections' });
  for (const p of related) {
    const node = link(path({ project: p.id }), projectMark(p.id));
    node.title = p.name;
    node.setAttribute('aria-label', p.name);
    connections.append(node);
  }
  main.append(el('div', { class: 'project-head' }, heading, connections), tabs);
  if (bucket === 'people') team(records, project);
  else if (bucket === 'activity') {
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
  info.append(el('p', {}, muted(project.shared ? 'New records are shared with the team.' : 'Edits and new records stay on this device.')));
  main.append(info);
  composer(project.id, bucket);
}
function external(url, title) {
  if (!/^https?:\/\//i.test(url)) return null;
  return el('a', { href: url, rel: 'noreferrer', target: '_blank' }, title || url);
}

function clean(text) {
  return text.replace(/~~~linear-(?:image|embed)[\s\S]*?~~~/gi, '')
    .replace(/\x60{3}linear-(?:image|embed)[\s\S]*?\x60{3}/gi, '')
    .replace(/^\s*\{.*"linear-(image|embed)".*\}\s*$/gim, '').trim();
}

function textBlock(text) {
  const block = el('div', { class: 'prose' });
  for (const line of clean(text).split('\n')) {
    const heading = /^#{1,6}\s+/.exec(line);
    const part = el(heading ? 'h3' : 'p', {});
    const content = line.slice(heading?.[0].length || 0);
    let at = 0;
    for (const m of content.matchAll(/!?\[([^\]\n]*)\]\((https?:\/\/[^)\s]+)\)|https?:\/\/[^\s<>]+|\*\*([^*]+)\*\*|\x60([^\x60]+)\x60/g)) {
      part.append(content.slice(at, m.index));
      if (m[2]) part.append(external(m[2], m[1]));
      else if (m[3]) part.append(el('strong', {}, m[3]));
      else if (m[4]) part.append(el('code', {}, m[4]));
      else {
        const raw = m[0];
        const url = bareLink(raw);
        part.append(external(url), raw.slice(url.length));
      }
      at = m.index + m[0].length;
    }
    part.append(content.slice(at));
    block.append(part);
  }
  return block;
}

function attachment({ localFile, url, title }) {
  const figure = el('figure', {}, external(url, title));
  if (isMedia(localFile)) {
    const src = '/product-media/' + localFile;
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
  const node = form(async (data, initial) => {
    const changes = {}, before = {};
    for (const [key, input] of Object.entries(data)) {
      if (input === initial.get(key)) continue;
      const value = key === 'description' ? input : input.trim() || null;
      if (value !== (item[key] ?? null)) {
        changes[key] = value;
        before[key] = item[key] ?? null;
      }
    }
    if (changes.title === null) throw new Error('Enter a title.');
    try {
      if (Object.keys(changes).length) await save({ action: 'edit', uuid: item.uuid, changes, before }, item);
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
    Object.assign(item, changes);
    for (const [key, value] of Object.entries(data)) initial.set(key, value);
    confirm.hidden = true;
    confirm.textContent = label;
    result.textContent = item.shared ? 'Shared with team' : 'Saved on this device';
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
  return node;
}

function properties(item, update) {
  const metadata = el('details', { class: 'metadata' }, el('summary', {}, 'Details'));
  const desktop = matchMedia('(min-width: 860px)');
  metadata.open = desktop.matches;
  desktop.onchange = () => { metadata.open = desktop.matches; };
  const heading = el('div', { class: 'identity' });
  const executors = [...new Set(['Codex', 'Claude Code', 'Grok', ...items.map(i => i.executor).filter(Boolean)])];
  const plans = items.filter(i => i.project === item.project && i.plan).map(i => i.plan);
  const optional = (key, name, values, placeholder, config) => picker(key, name, { '': placeholder, ...values },
    item[key] || '', { searchable: true, ...config });
  const field = (label, control) => el('div', { class: 'field' }, muted(label), control);
  const status = picker('status', 'Status', choices([item.status, ...statuses]), item.status);
  const fields = [
    field('Status', status),
    field('Assignee', picker('assignee', 'Assignee', { '': 'Unassigned', ...personOptions() },
      item.assignee || '', { searchable: true, icon: 'person' })),
    field('Executor', optional('executor', 'Executor', choices(executors), 'None', { custom: true })),
    field('Project', projectPicker(item.project, undefined, item.shared)),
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
    const scope = item.readOnly ? 'Read only' : item.shared ? 'Shared with team' : 'Edits stay on this device';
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
  if (item.assignee && !people.includes(item.assignee)) extra['Original assignee'] = item.assignee;
  if (item.url) extra.Source = external(item.url, 'Linear · ' + item.id);
  const fieldsWithData = Object.entries(extra).filter(([, value]) => value);
  if (fieldsWithData.length) metadata.append(fold('Source and details', ...fieldsWithData.map(([key, value]) => field(key, value))));
  const resolveLink = (id, project) => {
    const matches = originals.filter(i => i.id === id);
    if (matches.length === 1) return matches[0];
    const local = matches.filter(i => i.project === project);
    return local.length === 1 ? local[0] : null;
  };
  const links = new Map();
  for (const id of [item.parentId, ...(item.related || [])].filter(Boolean)) {
    const other = resolveLink(id, item.project);
    links.set(other?.uuid || id, { id, other });
  }
  for (const child of originals) {
    if (child.parentId === item.id && resolveLink(child.parentId, child.project)?.uuid === item.uuid) {
      links.set(child.uuid, { id: child.id, other: child });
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
  const copy = item.teamCopy ? link(path({ item: item.uuid, shared: '1' }), 'Open team version') :
    item.localCopy ? link(path({ item: item.uuid }), 'Open local version') : null;
  const article = el('article', {}, crumbs, copy && el('div', { class: 'recovery' }, copy), edit);
  const update = () => {
    const project = link(path({ project: item.project, bucket: item.bucket }), projectMark(item.project), projectName(item.project));
    crumbs.replaceChildren(project, muted('›'), item.id, item.agentActivity ? ' · Agent record' : '');
  };
  update();
  if (item.attachments?.length) article.append(el('h2', {}, 'Materials'), ...item.attachments.map(attachment));
  const discussion = el('div', { class: 'discussion', id: 'discussion' });
  function addComment(comment) {
    discussion.append(el('section', { class: 'comment' },
      el('div', { class: 'line' }, initials(comment.author), comment.author, muted(when(comment.createdAt)),
        comment.agentActivity ? muted('Agent') : null), textBlock(comment.body)));
  }
  item.comments.forEach(addComment);
  const heading = el('h2', {}, 'Discussion');
  if (!agents && originals.find(i => i.uuid === item.uuid).comments.some(c => c.agentActivity)) {
    heading.append(link(recordPath(item) + '&agents=1', 'Show agent comments'));
  }
  article.append(heading, discussion);
  main.append(properties(item, update), article);
  if (item.readOnly) {
    edit.replaceWith(el('h1', {}, item.title), body);
    markdown(body, item.description, () => {}).setEditable(false, false);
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
  new ResizeObserver(resize).observe(edit.querySelector('h1'));
  markdown(body, item.description, text => {
    description.value = text;
    description.dispatchEvent(new Event('input', { bubbles: true }));
  });
  if (location.hash === '#discussion') discussion.scrollIntoView();
  composer(item.project, item.bucket, item, comment => {
    addComment(comment);
    article.scrollTop = article.scrollHeight;
  });
}

function render() {
  main.replaceChildren();
  const view = params.get('view');
  let pageTitle;
  if (params.has('item')) {
    const item = items.find(i => i.uuid === params.get('item'));
    if (item) detail(item);
    else if (originals.some(i => i.uuid === params.get('item') && i.agentActivity)) {
      main.append(el('h1', {}, 'Agent record'), link($('#agents').href, 'Show this record'));
    }
  } else if (params.has('project')) {
    const id = params.get('project');
    const project = projects.find(p => p.id === (id === 'visual-portfolio' ? pilotProject : id));
    if (project) {
      pageTitle = project.name;
      projectPage(project);
    }
  } else if (params.has('person')) {
    const name = params.get('person');
    if (people.includes(name)) {
      pageTitle = name;
      const records = items.filter(i => participants(i).includes(name));
      main.append(el('h1', {}, initials(name), name), records.length ? list(records, true) : muted('No work or discussions yet.'));
    }
  } else if (view === 'projects') {
    main.append(el('h1', {}, 'Projects'));
    const filter = el('input', { type: 'search', placeholder: 'Find a project…', 'aria-label': 'Find a project' });
    const output = el('div', {});
    filter.oninput = () => {
      const matches = projects.filter(p => p.name.toLowerCase().includes(filter.value.toLowerCase().trim()));
      output.replaceChildren(...matches.map(projectRow));
      if (!matches.length) output.append(muted('No matching projects.'));
    };
    filter.oninput();
    main.append(filter, output);
  } else if (view === 'people') {
    main.append(el('h1', {}, 'People'));
    team(items);
  } else home();
  if (!main.childElementCount) main.append(el('h1', {}, 'Item unavailable'), link('/products', 'Back home'));
  if (!$('footer').childElementCount) composer();
  document.title = (pageTitle || $('textarea[name=title]')?.value || $('h1')?.textContent || 'Home') + ' · Oner';
}
function search() {
  const term = query.value.toLowerCase().trim();
  const matches = text => text.toLowerCase().includes(term);
  const found = items.filter(i => matches([i.id, i.title, i.description, i.plan, i.groupTitle, i.area, i.executor, i.status, ...participants(i),
    ...i.comments.map(c => c.body)].join(' ')));
  results.replaceChildren();
  const group = (title, records, create) => {
    if (records.length) results.append(el('h2', {}, title), ...(term ? records : records.slice(0, 5)).map(r => create(r)));
  };
  group('Projects', projects.filter(p => matches([p.name, p.description, p.workspace, ...(p.links || []).map(l => l.title)].join(' '))), projectRow);
  group('People', people.filter(matches), personRow);
  group('Tasks', found.filter(i => !isDocument(i.kind)), i => itemRow(i, true));
  group('Documents', found.filter(i => isDocument(i.kind)), i => itemRow(i, true));
  if (!results.childElementCount) results.append(el('h2', {}, 'No matches'));
  results.querySelector('a')?.classList.add('current');
  results.scrollTop = 0;
}

query.oninput = search;
query.onkeydown = event => {
  const selected = results.querySelector('.current');
  if (!selected || event.isComposing) return;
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
window.addEventListener('pageshow', event => {
  if (event.persisted && !$('form[data-dirty]')) location.reload();
});

function refreshControl() {
  const button = $('#refresh');
  button.hidden = false;
  button.onclick = async () => {
    button.disabled = true;
    const warning = $('#warning');
    try {
      await save({ action: 'refresh', team: teamVersion, project: projects.find(p => p.shared).id });
      if (!$('form[data-dirty]')) return location.reload();
      warning.textContent = 'Team updates downloaded. Save or copy your draft before reloading.';
    } catch (error) {
      warning.textContent = error.message;
    } finally {
      button.disabled = false;
      warning.hidden = false;
    }
  };
}

async function load() {
  const activity = agents && params.get('bucket') === 'activity' && params.get('project');
  const url = new URL('/api/products', location.origin);
  if (activity) url.searchParams.set('activity', activity);
  if (params.get('shared') === '1' && params.has('item')) url.searchParams.set('shared', params.get('item'));
  const response = await fetch(url);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  projects = data.projects;
  teamVersion = data.team;
  readOnly = data.readOnly;
  writer = data.writer;
  if (teamVersion) refreshControl();
  pilotProject = data.pilotProject;
  const from = params.get('project');
  if (Object.hasOwn(data.projectAliases, from)) params.set('project', data.projectAliases[from]);
  people = data.people;
  me = data.me;
  originals = data.items;
  items = originals.filter(i => agents || !i.agentActivity)
    .map(i => ({ ...i, comments: i.comments.filter(c => agents || !c.agentActivity) }))
    .sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0));
  const toggle = $('#agents');
  const next = new URL(location.href);
  if (agents) {
    next.searchParams.delete('agents');
    toggle.title = 'Hide agent activity';
    toggle.setAttribute('aria-label', toggle.title);
    toggle.setAttribute('aria-current', 'true');
    for (const a of document.querySelectorAll('header a[href^="/products"]')) {
      const url = new URL(a.href);
      url.searchParams.set('agents', '1');
      a.href = url.href;
    }
  } else next.searchParams.set('agents', '1');
  toggle.href = next.href;
  toggle.hidden = false;
  if (data.warning) {
    $('#warning').textContent = data.warning;
    $('#warning').hidden = false;
  }
  render();
  $('#search').disabled = false;
}
load().catch(() => main.replaceChildren('Could not load projects. ', link(location.href, 'Retry')));
