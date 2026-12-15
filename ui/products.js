import { buckets, isDocument, isMedia, kinds, statuses } from './product-model.mjs';

const $ = selector => document.querySelector(selector);
const params = new URLSearchParams(location.search);
const main = $('main');
const dialog = $('dialog');
const query = $('dialog input');
const results = $('#results');
const path = values => '/products?' + new URLSearchParams(values);
const recordPath = item => path({ item: item.uuid });
const cap = value => value[0].toUpperCase() + value.slice(1);
const when = date => date ? new Date(date).toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
let projects, items, people;

function el(tag, attrs, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  node.append(...children.filter(child => child != null));
  return node;
}

const link = (href, ...children) => el('a', { href }, ...children);
const muted = text => el('small', {}, text);
const row = (href, ...children) => el('a', { href, class: 'row' }, ...children);
const initials = name => el('span', { class: 'initial' }, name.slice(0, 1).toUpperCase());
const projectName = id => projects.find(p => p.id === id).name;
const projectMark = id => id === 'personal' ? initials('Personal') : el('img', { class: 'logo', src: '/portfolio.webp', alt: '' });
const participants = item => [item.assignee, item.creator, ...item.comments.map(c => c.author)].filter(Boolean);
const personRow = name => row(path({ person: name }), initials(name), name);
const projectRow = p => row(path({ project: p.id }), projectMark(p.id), p.name);

function itemRow(item, context = false) {
  const mark = isDocument(item.kind) ? 'paper' : item.status === 'Done' || item.statusType === 'completed' ? 'done' : 'circle';
  const label = el('span', { class: 'name' }, el('span', {}, item.title), context ? muted(projectName(item.project)) : null);
  return row(recordPath(item), el('span', { class: mark, 'aria-hidden': 'true' }), label, muted(item.id));
}

function select(name, label, values, current) {
  const control = el('select', { name, 'aria-label': label });
  for (const [key, text] of Object.entries(values)) control.add(new Option(text, key));
  control.value = current;
  return control;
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
    const controls = node.querySelectorAll('input,textarea,select,button');
    for (const control of controls) control.disabled = true;
    try {
      const destination = await submit(data, initial);
      delete node.dataset.dirty;
      if (destination) location.assign(destination);
      else if (!$('form[data-dirty]')) location.reload();
    } catch (e) {
      error.textContent = e.message;
    } finally {
      for (const control of controls) control.disabled = false;
    }
  };
  return node;
}

async function save(body) {
  const response = await fetch('/api/products', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': $('meta[name=token]').content },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

const choices = values => Object.fromEntries(values.map(value => [value, cap(value)]));
const submit = label => el('button', { type: 'submit', class: 'primary' }, label);

function composer(project, bucket) {
  const uuid = crypto.randomUUID();
  const scope = select('project', 'Project', Object.fromEntries(projects.map(p => [p.id, p.name])), project || 'personal');
  const kind = select('kind', 'Kind', choices(kinds), bucket === 'library' ? 'document' : 'task');
  const input = el('input', { name: 'title', 'aria-label': 'Title', required: '', autocomplete: 'off' });
  const send = submit('↑');
  const destination = () => {
    const article = kind.value === 'idea' ? 'an' : 'a';
    input.placeholder = 'Add ' + article + ' ' + kind.value + ' to ' + (isDocument(kind.value) ? 'Library' : 'Work') + '…';
  };
  kind.onchange = destination;
  destination();
  send.setAttribute('aria-label', 'Create');
  const entry = form(async data => {
    await save({ action: 'create', uuid, ...data, title: data.title.trim() });
    return recordPath({ uuid });
  }, input, el('div', { class: 'line' }, scope, kind, send));
  $('footer').append(entry);
}

function list(records, context = false) {
  if (!records.length) return muted('Nothing here yet.');
  return el('div', { class: 'list' }, ...records.map(item => itemRow(item, context)));
}

function home() {
  main.className = 'home';
  main.append(el('h1', {}, 'Home'));
  for (const p of projects) {
    const work = items.filter(item => item.project === p.id && item.bucket === 'work' &&
      !['completed', 'duplicate', 'canceled'].includes(item.statusType) &&
      !['Done', 'Canceled', 'Duplicate'].includes(item.status));
    const heading = link(path({ project: p.id }), projectMark(p.id), p.name);
    const group = el('section', {}, el('h2', {}, heading));
    if (work.length) group.append(list(work.slice(0, 2)));
    if (work.length > 2) {
      const more = el('button', { class: 'more' }, '+' + (work.length - 2) + ' more');
      more.onclick = () => {
        const expanded = more.textContent === 'Less';
        group.querySelector('.list').replaceWith(list(expanded ? work.slice(0, 2) : work));
        more.textContent = expanded ? '+' + (work.length - 2) + ' more' : 'Less';
      };
      group.querySelector('h2').append(more);
    }
    if (!work.length) group.append(muted('No open work'));
    main.append(group);
  }
  composer();
}

function projectPage(project) {
  const records = items.filter(item => item.project === project.id);
  const bucket = params.get('bucket') || 'work';
  const tabs = el('nav', { class: 'buckets', 'aria-label': 'Filing' });
  for (const [key, name] of Object.entries(buckets)) {
    const tab = link(path({ project: project.id, bucket: key }), name, muted(records.filter(i => i.bucket === key).length));
    if (key === bucket) tab.setAttribute('aria-current', 'page');
    tabs.append(tab);
  }
  const visible = records.filter(i => i.bucket === bucket);
  main.append(el('h1', {}, projectMark(project.id), project.name), tabs);
  const groups = new Map();
  for (const item of visible) {
    const name = item.plan || item.area || 'Other';
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(item);
  }
  for (const [name, group] of groups) {
    if (groups.size > 1 || name !== 'Other') main.append(el('h2', {}, name));
    main.append(list(group));
  }
  if (!visible.length) main.append(muted('Nothing here yet.'));
  composer(project.id, bucket);
}

function external(url, title) {
  if (!/^https?:\/\//i.test(url)) return null;
  return el('a', { href: url, rel: 'noreferrer', target: '_blank' }, title || url);
}

function textBlock(text) {
  const block = el('div', { class: 'prose' });
  const cleaned = text.replace(/~~~linear-(?:image|embed)[\s\S]*?~~~/gi, '')
    .replace(/\x60{3}linear-(?:image|embed)[\s\S]*?\x60{3}/gi, '').trim();
  for (const line of cleaned.split('\n')) {
    if (/^\s*\{.*"linear-(image|embed)".*\}\s*$/.test(line)) continue;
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
        const extra = {
          ')': raw.split(')').length - raw.split('(').length,
          ']': raw.split(']').length - raw.split('[').length,
        };
        let end = raw.length;
        while (end) {
          const last = raw[end - 1];
          if (extra[last] > 0) extra[last]--;
          else if (!'.,!?:;'.includes(last)) break;
          end--;
        }
        part.append(external(raw.slice(0, end)), raw.slice(end));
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
  const button = submit(label);
  button.hidden = true;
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
    if (Object.keys(changes).length) await save({ action: 'edit', uuid: item.uuid, changes, before });
    Object.assign(item, changes);
    for (const [key, value] of Object.entries(data)) initial.set(key, value);
    button.hidden = true;
    onSave?.();
  }, ...fields, button);
  node.oninput = () => { button.hidden = !node.hasAttribute('data-dirty'); };
  return node;
}

function properties(item) {
  const metadata = el('details', { class: 'metadata' }, el('summary', {}, 'Details'));
  const desktop = matchMedia('(min-width: 860px)');
  metadata.open = desktop.matches;
  desktop.onchange = () => { metadata.open = desktop.matches; };
  const options = { status: choices([item.status, ...statuses]), bucket: buckets, kind: choices(kinds) };
  const labels = { status: 'Status', assignee: 'Assignee', executor: 'Executor', bucket: 'Filed in', kind: 'Kind', plan: 'Plan' };
  const controls = Object.entries(labels).map(([key, name]) => {
    const field = options[key] ? select(key, name, options[key], item[key]) :
      el('input', { name: key, value: item[key] || '', placeholder: 'None', ...(key === 'assignee' && { list: 'people' }) });
    return el('label', {}, name, field);
  });
  metadata.append(editor(item, controls, 'Save details'), el('datalist', { id: 'people' }, ...people.map(name => new Option(name))));
  const extra = {
    Area: item.area, Milestone: item.milestone, Labels: item.labels?.join(', '),
    Creator: item.creator, Updated: when(item.updatedAt), 'Import note': item.reason,
  };
  if (item.url) extra.Source = external(item.url, 'Linear · ' + item.id);
  for (const [key, value] of Object.entries(extra)) {
    if (value) metadata.append(el('div', {}, muted(key), value));
  }
  const related = new Set([item.parentId, ...(item.related || []), ...items.filter(i => i.parentId === item.id).map(i => i.id)].filter(Boolean));
  if (related.size) metadata.append(muted('Related'));
  for (const id of related) {
    const other = items.find(i => i.id === id);
    metadata.append(el('div', {}, other ? link(recordPath(other), id + ' · ' + other.title) : id));
  }
  return metadata;
}

function detail(item) {
  main.className = 'detail';
  const project = link(path({ project: item.project, bucket: item.bucket }), projectMark(item.project), projectName(item.project));
  const crumbs = el('div', { class: 'crumbs' }, project, '/', item.id);
  const change = el('button', { type: 'button' }, 'Edit');
  const content = el('section', {});
  function showContent() {
    content.replaceChildren(el('h1', {}, item.title), textBlock(item.description));
    change.hidden = false;
    document.title = item.title + ' · Oner';
  }
  showContent();
  change.onclick = () => {
    const input = el('input', { name: 'title', 'aria-label': 'Title', value: item.title, required: '' });
    const text = el('textarea', { name: 'description', 'aria-label': 'Description', placeholder: 'Add a description…' }, item.description);
    const cancel = el('button', { type: 'button' }, 'Cancel');
    const edit = editor(item, [input, text, cancel], 'Save changes', showContent);
    cancel.onclick = () => {
      showContent();
      change.focus();
    };
    change.hidden = true;
    content.replaceChildren(edit);
    input.focus();
  };
  crumbs.append(change);
  const article = el('article', {}, crumbs, content);
  article.append(copyButton(item));
  if (item.attachments?.length) article.append(el('h2', {}, 'Materials'), ...item.attachments.map(attachment));
  article.append(el('h2', {}, 'Discussion'));
  const discussion = el('div', {});
  article.append(discussion);
  function addComment(comment) {
    discussion.append(el('section', { class: 'comment' },
      el('div', { class: 'line' }, initials(comment.author), comment.author, muted(when(comment.createdAt))),
      textBlock(comment.body)));
  }
  item.comments.forEach(addComment);
  let id = crypto.randomUUID();
  const input = el('textarea', { name: 'text', 'aria-label': 'Comment', placeholder: 'Write a comment…', required: '' });
  article.append(form(async ({ text }) => {
    await save({ action: 'comment', uuid: item.uuid, text: text.trim(), id });
    addComment({ author: 'Me', createdAt: new Date(), body: text.trim() });
    id = crypto.randomUUID();
    input.value = '';
  }, input, submit('Comment')));
  main.append(article, properties(item));
}

function render() {
  main.replaceChildren();
  const view = params.get('view');
  if (params.has('item')) {
    const item = items.find(i => i.uuid === params.get('item'));
    if (item) detail(item);
  } else if (params.has('project')) {
    const project = projects.find(p => p.id === params.get('project'));
    if (project) projectPage(project);
  } else if (params.has('person')) {
    const name = params.get('person');
    main.append(el('h1', {}, name), list(items.filter(i => participants(i).includes(name)), true));
  } else if (view === 'projects') {
    main.append(el('h1', {}, 'Projects'), ...projects.map(projectRow));
  } else if (view === 'people') {
    main.append(el('h1', {}, 'People'), ...people.map(personRow));
    if (!people.length) main.append(muted('No contributors yet.'));
  } else home();
  if (!main.childElementCount) main.append(el('h1', {}, 'Item unavailable'), link('/products', 'Back home'));
  document.title = $('h1').textContent + ' · Oner';
}

function search() {
  const term = query.value.toLowerCase().trim();
  const matches = text => text.toLowerCase().includes(term);
  const found = items.filter(i => matches([i.id, i.title, i.description, i.plan, i.area, ...participants(i),
    ...i.comments.map(c => c.body)].join(' ')));
  results.replaceChildren();
  const group = (title, records, create) => {
    if (records.length) results.append(el('h2', {}, title), ...(term ? records : records.slice(0, 5)).map(r => create(r)));
  };
  group('Projects', projects.filter(p => matches(p.name)), projectRow);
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

async function load() {
  const response = await fetch('/api/products');
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  projects = data.projects;
  items = data.items.sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0));
  people = [...new Set(items.flatMap(participants))].sort();
  if (data.warning) {
    $('#warning').textContent = data.warning;
    $('#warning').hidden = false;
  }
  render();
  $('#search').disabled = false;
}
load().catch(() => main.replaceChildren('Could not load products. ', link(location.href, 'Retry')));
