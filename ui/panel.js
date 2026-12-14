// The panel's views. `el`, `$`, `TOKEN`, and `load` come from the settings script in index.html.
import { addDays, bucketize, compact, dayList, mergeDays, normalize, parseRange, presetRange, PRESETS, rangeToQuery, sumDays } from '/range.js';

const VIEWS = ['today', 'workspace', 'machine', 'skills', 'settings'];
let view = null;
let timer = null;
let statsTimer = null;
let settingsLoaded = false;

const safeHref = (url) => {
  try {
    const u = new URL(url);
    if (u.protocol === 'https:' || u.protocol === 'claude:') return url;
    if (u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)) return url;
  } catch {}
  return null;
};

const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
function age(ms, now) {
  const minutes = Math.max(0, Math.round((now - ms) / 60000));
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)}h`;
  return `${Math.round(minutes / 1440)}d`;
}
const bytes = (n) => {
  if (n == null) return 'measuring…';
  if (n < 1e9) return `${Math.round(n / 1e6)} MB`;
  return `${(n / 1e9).toFixed(n < 1e10 ? 1 : 0)} GB`;
};
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const link = (url, text, attrs = {}) => {
  const href = url && safeHref(url);
  return href ? el('a', { href, ...attrs }, text) : el('span', {}, text);
};
const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const dateLabel = (day, withYear = false) => new Date(`${day}T12:00:00`).toLocaleDateString('en', { month: 'short', day: 'numeric', ...(withYear ? { year: 'numeric' } : {}) });

// Rewrites a region only when its content changed, and keeps focus and open folds, so a
// background refresh never moves what the person is reading.
function patch(region, kids) {
  const next = el('div', {}, kids.flat().filter(Boolean));
  for (const open of region.querySelectorAll('details[open][data-open-key]')) {
    next.querySelector(`details[data-open-key="${CSS.escape(open.dataset.openKey)}"]`)?.setAttribute('open', '');
  }
  if (next.innerHTML === region.innerHTML) return;
  const key = document.activeElement?.dataset?.key;
  region.replaceChildren(...next.childNodes);
  if (key) region.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus();
}

// --- Today ---------------------------------------------------------------

const WAITING_SHOWN = 6;
let today = null;
let showAllWaiting = false;

function notChecked(source, check) {
  const since = source.checkedAt ? ` Last checked at ${clock(source.checkedAt)}.` : '';
  return el('div', { class: 'notice', role: 'alert' },
    el('span', {}, el('b', {}, `${source.label} not checked. `), `${source.reason}.${since}`),
    el('button', { type: 'button', class: 'btn', 'data-key': `check-${source.id}`, onclick: () => check(source.id) },
      source.checking ? 'Checking…' : 'Check again'));
}

function itemRow(item, now) {
  const clean = item.kind === 'pr' && item.detail === 'Ready to review or merge';
  const meta = [item.repo, clean ? null : item.detail].filter(Boolean).join(' · ');
  const label = item.kind === 'pr' ? 'PR' : item.kind === 'ask' ? 'Ask' : item.agent;
  return el('div', { class: `item${safeHref(item.url) ? ' link' : ''}` },
    el('div', { class: 'item-title', title: item.title }, link(item.url, item.title, { 'data-key': item.id })),
    el('div', { class: 'item-aside' }, `${label} · ${age(item.at, now)}`),
    meta ? el('div', { class: 'item-meta', title: meta }, meta) : null,
    item.from ? el('div', { class: 'item-from' }, `From ${clock(item.from)}, not checked since`) : null);
}

function liveRow(item, now) {
  const href = safeHref(item.url);
  return el(href ? 'a' : 'div', { class: `live-row${href ? ' link' : ''}`, ...(href ? { href, 'data-key': item.id } : {}) },
    el('i', { class: 'dot', 'aria-hidden': 'true' }),
    el('span', { class: 'name' }, item.title, el('span', { class: 'sub' }, [item.agent, item.repo].filter(Boolean).join(' · '))),
    el('span', { class: 'aside' }, age(item.at, now)));
}

function renderToday() {
  const data = today;
  if (!data) return;
  const { waiting, running, finished } = data.groups;
  const failed = data.sources.filter((s) => s.state === 'failed');
  const checking = data.sources.filter((s) => s.state === 'checking');
  const unknown = [...failed, ...checking];
  const n = waiting.length;
  const title = n ? `${plural(n, 'thing waits', 'things wait')} on you`
    : checking.length ? 'Checking your work…'
    : failed.length ? 'Nothing known yet'
    : 'Nothing waits on you';
  const summary = [
    running.length ? `${plural(running.length, 'agent')} running` : null,
    finished.length ? `${finished.length} finished today` : null,
  ].filter(Boolean).join(', ');
  const capped = !showAllWaiting && n > WAITING_SHOWN;
  const check = (id) => fetchToday(id).then(pollToday);
  const partial = data.sources.filter((s) => s.state === 'partial').map((s) => `${s.label}: ${plural(s.unread, 'record')} unread`);
  const notes = data.sources.filter((s) => s.note && s.id === 'github').map((s) => s.note);
  const stale = data.sources.filter((s) => s.stale).map((s) => `${s.label} is out of date`);
  const checkedAt = Math.min(...data.sources.map((s) => s.checkedAt).filter(Boolean));
  patch($('today'), [
    el('div', { class: 'lead' },
      el('h2', {}, title),
      summary ? el('p', {}, summary) : null),
    failed.map((s) => notChecked(s, check)),
    n ? el('div', { class: 'card' },
      (capped ? waiting.slice(0, WAITING_SHOWN) : waiting).map((item) => itemRow(item, data.now)),
      capped ? el('button', { type: 'button', class: 'more-row', 'data-key': 'more-waiting', onclick: () => { showAllWaiting = true; renderToday(); } }, `Show ${n - WAITING_SHOWN} more`) : null) : null,
    running.length ? el('section', { class: 'block', 'aria-labelledby': 'h-running' },
      el('h2', { id: 'h-running' }, 'Running'),
      el('div', { class: 'live' }, running.map((item) => liveRow(item, data.now)))) : null,
    finished.length ? el('details', { class: 'fold block', 'data-open-key': 'finished' },
      el('summary', { 'data-key': 'finished' }, `${finished.length} finished today`),
      el('div', { class: 'fold-body card' }, finished.map((item) => itemRow(item, data.now)))) : null,
    unknown.length && !n && !running.length ? null : el('p', { class: 'foot' },
      [Number.isFinite(checkedAt) ? `Updated ${clock(checkedAt)}` : null, ...partial, ...stale, ...notes].filter(Boolean).join(' · ')),
  ]);
}

let todayRequest = null;
function fetchToday(check) {
  if (todayRequest && !check) return todayRequest;
  const request = fetch(`/api/today${check ? `?check=${encodeURIComponent(check)}` : ''}`)
    .then((res) => res.json())
    .then((body) => {
      today = body;
      renderToday();
      return body;
    })
    .catch((err) => {
      $('today').replaceChildren(el('div', { class: 'lead' }, el('h2', {}, 'Panel server not answering')),
        el('div', { class: 'notice', role: 'alert' }, el('span', {}, `${err.message}. Start it with node bin/ui.mjs.`)));
      return null;
    })
    .finally(() => {
      if (todayRequest === request) todayRequest = null;
    });
  todayRequest = request;
  return request;
}

// The next read is scheduled only after this one answers, so a page left open never piles up requests.
async function pollToday() {
  clearTimeout(timer);
  if (view !== 'today') return;
  const body = await fetchToday();
  if (view !== 'today') return;
  const busy = body?.sources.some((s) => s.checking);
  clearTimeout(timer);
  timer = setTimeout(pollToday, busy ? 2000 : 15000);
}

// --- Activity ------------------------------------------------------------

const EARLIEST_DAYS = 400;
let stats = null;
let range = null;

const earliest = () => addDays(localToday(), -EARLIEST_DAYS);

// The address carries the range, so a reload or a shared tab keeps it.
function syncUrl() {
  const params = new URLSearchParams(location.search);
  for (const key of ['range', 'from', 'to', 'view']) params.delete(key);
  for (const [k, v] of new URLSearchParams(rangeToQuery(range))) params.set(k, v);
  const text = params.toString();
  history.replaceState(null, '', text ? `/?${text}` : '/');
}

function setRange(next) {
  range = next;
  syncUrl();
  renderControls();
  renderCharts();
  pollStats();
}

// The control lives outside the charts region, so a refresh never closes the picker.
function buildControls() {
  const seg = el('div', { class: 'seg', role: 'group', 'aria-label': 'Date range' },
    el('i', { class: 'seg-hi', id: 'seg-hi', 'aria-hidden': 'true' }),
    PRESETS.map((days) => el('button', { type: 'button', 'data-days': days, 'aria-pressed': 'false', onclick: (e) => { e.currentTarget.parentElement.classList.add('moves'); setRange(presetRange(days, localToday())); } },
      days === 365 ? '1Y' : `${days}D`)));
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.setAttribute('viewBox', '0 0 16 16');
  icon.setAttribute('fill', 'none');
  icon.setAttribute('stroke', 'currentColor');
  icon.setAttribute('aria-hidden', 'true');
  icon.innerHTML = '<rect x="2.5" y="3.5" width="11" height="10" rx="2"/><path d="M2.5 6.5h11M5.5 2v3M10.5 2v3"/>';
  const label = el('span', { id: 'date-label' });
  const button = el('button', { type: 'button', class: 'date-btn', id: 'date-btn', 'aria-expanded': 'false', 'aria-haspopup': 'dialog', onclick: () => togglePicker() }, icon, label);
  const pick = () => {
    const { value: a } = $('date-from');
    const { value: b } = $('date-to');
    if (a && b) setRange(normalize(a, b, localToday(), earliest()));
  };
  const pop = el('div', { class: 'date-pop', id: 'date-pop', role: 'dialog', 'aria-label': 'Choose dates', hidden: true,
    onkeydown: (e) => { if (e.key === 'Escape') { togglePicker(false); $('date-btn').focus(); } } },
    el('label', {}, 'From', el('input', { type: 'date', id: 'date-from', onchange: pick })),
    el('label', {}, 'To', el('input', { type: 'date', id: 'date-to', onchange: pick })));
  $('range-controls').replaceChildren(seg, button, pop);
  document.addEventListener('pointerdown', (e) => {
    if (!$('date-pop').hidden && !$('range-controls').contains(e.target)) togglePicker(false);
  });
}

function togglePicker(open = $('date-pop').hidden) {
  $('date-pop').hidden = !open;
  $('date-btn').setAttribute('aria-expanded', String(open));
  if (open) {
    renderControls();
    $('date-from').focus();
  }
}

function renderControls() {
  const today_ = localToday();
  for (const button of $('range-controls').querySelectorAll('[data-days]')) {
    const on = Number(button.dataset.days) === range.preset;
    button.setAttribute('aria-pressed', String(on));
    if (on) {
      const hi = $('seg-hi');
      hi.style.width = `${button.offsetWidth}px`;
      hi.style.transform = `translateX(${button.offsetLeft}px)`;
    }
  }
  $('seg-hi').style.opacity = range.preset ? '1' : '0';
  const sameYear = range.from.slice(0, 4) === range.to.slice(0, 4);
  $('date-label').textContent = range.from === range.to
    ? dateLabel(range.from, true)
    : `${dateLabel(range.from, !sameYear)} – ${dateLabel(range.to, !sameYear)}`;
  const [from, to] = [$('date-from'), $('date-to')];
  for (const input of [from, to]) {
    input.min = earliest();
    input.max = today_;
  }
  if (document.activeElement !== from) from.value = range.from;
  if (document.activeElement !== to) to.value = range.to;
}

function plot({ series, plan }) {
  const totals = plan.buckets.map((b) => series.reduce((sum, s) => sum + s.sum(b.days), 0));
  const max = Math.max(...totals, 0);
  if (!max) return el('div', { class: 'plot' }, el('div', { class: 'plot-empty' }, 'Nothing in this range'));
  const bucketLabel = (b) => {
    if (plan.unit === 'month') return new Date(`${b.key}-15T12:00:00`).toLocaleDateString('en', { month: 'long', year: 'numeric' });
    if (plan.unit === 'week') return `Week of ${dateLabel(b.days[0])}`;
    return dateLabel(b.days[0]);
  };
  return el('div', { class: 'plot' },
    el('div', { class: `bars-plot${plan.buckets.length > 45 ? ' dense' : ''}` },
      plan.buckets.map((b, i) => {
        const parts = series.map((s) => ({ s, value: s.sum(b.days) }));
        const text = series.length > 1
          ? `${bucketLabel(b)}: ${parts.map((p) => `${p.s.label} ${p.s.format(p.value)}`).join(', ')}`
          : `${bucketLabel(b)}: ${series[0].format(totals[i])}`;
        return el('div', { class: 'col', 'data-tip': text },
          parts.map((p) => (p.value ? el('div', { class: `seg-bar ${p.s.cls}`, style: `height:${(p.value / max) * 100}%` }) : null)));
      })),
    el('div', { class: 'axis-row' }, [range.from, range.to].map((day) => el('span', {}, dateLabel(day, range.from.slice(0, 4) !== range.to.slice(0, 4))))));
}

function chartState(sources) {
  const failed = sources.find((s) => s.state === 'failed');
  if (failed) {
    return el('div', { class: 'plot-state', role: 'alert' }, `${failed.label} not checked. ${failed.reason}.`,
      el('button', { type: 'button', class: 'btn', 'data-key': `check-${failed.id}`, onclick: () => fetchStats(failed.id).then(pollStats) }, failed.checking ? 'Checking…' : 'Check again'));
  }
  if (sources.every((s) => s.state === 'off' || s.data)) return el('div', { class: 'plot-state' }, 'No history on this machine.');
  return el('div', { class: 'plot-state' }, 'Reading your history…');
}

function chartCard({ label, sources, value, unit, legend, series, plan }) {
  const ready = series.length > 0 && sources.every((s) => s.state === 'ok' || s.state === 'partial' || s.state === 'off' || s.data);
  const late = ready ? sources.find((s) => s.state === 'failed') : null;
  return el('div', { class: 'card chart-card' },
    el('div', { class: 'chart-label' }, label),
    late ? el('div', { class: 'chart-late', role: 'alert' }, `Not checked since ${clock(late.checkedAt)}. `,
      el('button', { type: 'button', class: 'plain', 'data-key': `check-${late.id}`, onclick: () => fetchStats(late.id).then(pollStats) }, 'Check again')) : null,
    ready ? el('div', { class: 'chart-value' }, value, unit ? el('span', { class: 'chart-unit' }, unit) : null) : null,
    ready && legend ? el('div', { class: 'legend' }, legend.map((l) => el('span', {}, el('i', { class: `swatch ${l.cls}` }), l.text))) : null,
    ready ? plot({ series, plan }) : chartState(sources));
}

function barList(entries, unit, cls) {
  const sorted = entries.filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const top = sorted.slice(0, 8);
  const rest = sorted.slice(8).reduce((sum, [, v]) => sum + v, 0);
  if (rest) top.push(['Other', rest]);
  const max = Math.max(1, ...top.map(([, v]) => v));
  return el('div', { class: 'bars-list' }, top.map(([name, value]) =>
    el('div', { class: 'bar-row' },
      el('span', { class: 'wrap' }, name),
      el('span', { class: 'bar-track' }, el('span', { class: `bar-fill ${cls}`, style: `width:${(value / max) * 100}%` })),
      el('span', { class: 'num' }, unit(value)))));
}

const AGENT_SERIES = [
  { id: 'stats-claude', name: 'Claude', cls: 's1' },
  { id: 'stats-codex', name: 'Codex', cls: 's2' },
  { id: 'stats-grok', name: 'Grok', cls: 's3' },
];
const has = (data, field) => Object.values(data.daily).some((d) => d[field] > 0);

function renderChartsLoading() {
  $('charts').replaceChildren(el('div', { class: 'charts', style: '--cards:2' },
    ['Sessions', 'Merged pull requests'].map((label) =>
      el('div', { class: 'card chart-card' }, el('div', { class: 'chart-label' }, label), el('div', { class: 'plot-state' }, 'Reading your history…')))));
}

function renderCharts() {
  if (!stats || !range) return;
  const find = (id) => stats.sources.find((s) => s.id === id);
  const prs = find('stats-prs');
  const known = AGENT_SERIES.map((a) => ({ ...a, source: find(a.id) })).filter((a) => a.source);
  const agents = known.filter(({ source }) => (source.data ? has(source.data, 'tokens') : source.state === 'failed'));
  const plan = bucketize(range.from, range.to);
  const days = dayList(range.from, range.to);
  const number = (n) => n.toLocaleString('en');
  const tokens = (a) => (ds) => sumDays(a.source.data?.daily, ds, (d) => d.tokens);
  const withData = agents.filter((a) => a.source.data);
  const inRange = withData.filter((a) => tokens(a)(days) > 0);
  const sessionSeries = known.filter((a) => a.source.data && has(a.source.data, 'sessions')).map((a) => ({ label: a.name, cls: a.cls, format: number, sum: (ds) => sumDays(a.source.data.daily, ds, (d) => d.sessions) }));
  const sessionsTotal = sessionSeries.reduce((sum, s) => sum + s.sum(days), 0);
  const merged = (ds) => sumDays(prs.data?.daily, ds, (d) => d.merged);
  const prsLoading = prs.data && prs.data.from > range.from;
  const byModel = (a) => {
    const models = Object.entries(mergeDays(a.source.data.daily, days, 'models'));
    if (a.id !== 'stats-claude') return barList(models, compact, a.cls);
    const rows = models.map(([model, r]) => [model, r.input + r.cacheRead + r.cacheWrite + r.output, r]).filter(([, total]) => total > 0).sort((x, y) => y[1] - x[1]);
    return el('table', {},
      el('thead', {}, el('tr', {}, ['Model', 'Total', 'Input', 'Cache read', 'Cache write', 'Output'].map((h, i) => el('th', { class: i ? 'num' : '' }, h)))),
      el('tbody', {}, rows.map(([model, total, r]) => el('tr', {},
        el('td', { class: 'mono wrap' }, model),
        [total, r.input, r.cacheRead, r.cacheWrite, r.output].map((v) => el('td', { class: 'num' }, compact(v)))))));
  };
  const detailSections = [
    prs.data ? ['Merged pull requests by repository', barList(Object.entries(mergeDays(prs.data.daily, days, 'repos')), String, 's0')] : null,
    ...inRange.map((a) => [`${a.name} tokens by project`, barList(Object.entries(mergeDays(a.source.data.daily, days, 'repos')), compact, a.cls)]),
    ...inRange.map((a) => [`${a.name} tokens by model`, byModel(a)]),
    ['Every day', el('table', {},
      el('thead', {}, el('tr', {}, ['Day', 'Sessions', 'Merged', ...withData.map((a) => `${a.name} tokens`)].map((h, i) => el('th', { class: i ? 'num' : '' }, h)))),
      el('tbody', {}, days.slice().reverse().map((day) => el('tr', {},
        el('td', {}, dateLabel(day, true)),
        [sessionSeries.reduce((sum, s) => sum + s.sum([day]), 0), merged([day])].map((v) => el('td', { class: 'num' }, number(v))),
        withData.map((a) => el('td', { class: 'num' }, compact(tokens(a)([day]))))))))],
  ].filter(Boolean);
  patch($('charts'), [
    el('div', { class: 'charts', style: `--cards:${2 + agents.length}` },
      chartCard({
        label: 'Sessions',
        sources: known.map((a) => a.source),
        value: number(sessionsTotal),
        legend: sessionSeries.length > 1 ? sessionSeries.map((s) => ({ cls: s.cls, text: `${s.label} ${number(s.sum(days))}` })) : null,
        series: sessionSeries,
        plan,
      }),
      chartCard({
        label: 'Merged pull requests',
        sources: [prs],
        value: prsLoading ? '…' : number(merged(days)),
        series: prs.data ? [{ label: 'Merged', cls: 's0', format: number, sum: merged }] : [],
        plan,
      }),
      agents.map((a) => chartCard({
        label: `${a.name} tokens`,
        sources: [a.source],
        value: compact(tokens(a)(days)),
        series: a.source.data ? [{ label: 'Tokens', cls: a.cls, format: compact, sum: tokens(a) }] : [],
        plan,
      }))),
    el('details', { class: 'fold block', 'data-open-key': 'details' },
      el('summary', { 'data-key': 'details' }, 'Details'),
      el('div', { class: 'fold-body card details-body' }, detailSections.map(([title, content]) => el('div', {}, el('h3', {}, title), content)))),
  ]);
}

async function fetchStats(check) {
  try {
    const query = new URLSearchParams({ ...(check ? { check } : {}), ...(range ? { from: range.from } : {}) });
    const res = await fetch(`/api/stats?${query}`);
    stats = await res.json();
    renderCharts();
    return stats;
  } catch (err) {
    $('charts').replaceChildren(el('div', { class: 'notice', role: 'alert' }, el('span', {}, `The panel server did not answer: ${err.message}.`)));
    return null;
  }
}

async function pollStats() {
  clearTimeout(statsTimer);
  if (view !== 'today') return;
  const body = await fetchStats();
  if (view !== 'today') return;
  clearTimeout(statsTimer);
  statsTimer = setTimeout(pollStats, body?.sources.some((s) => s.checking) ? 2000 : 60000);
}

// One shared tooltip follows the pointer, so the bars stay free of per-mark listeners.
$('charts').addEventListener('pointermove', (e) => {
  const tip = $('tip');
  const text = e.target.closest?.('[data-tip]')?.dataset.tip;
  tip.hidden = !text;
  if (!text) return;
  tip.textContent = text;
  const x = Math.min(e.clientX + 10, innerWidth - tip.offsetWidth - 8);
  const y = Math.min(e.clientY + 14, innerHeight - tip.offsetHeight - 8);
  tip.style.left = `${Math.max(8, x)}px`;
  tip.style.top = `${y}px`;
});
$('charts').addEventListener('pointerleave', () => { $('tip').hidden = true; });

const workspaceNotice = (message) => el('p', { class: 'notice', role: 'alert' }, message);
const workspaceEmpty = (message) => el('p', { class: 'empty' }, message);

async function readWorkspace(query = '') {
  const response = await fetch('/api/workspace' + query);
  if (!response.ok) throw new Error('Workspace unavailable');
  return response.json();
}

function projectRow(project, name, version) {
  const info = el('div', { class: 'project-info' });
  const row = el('details', {},
    el('summary', {}, el('span', { class: 'title' }, project.name),
      el('span', { class: 'sub' }, plural(project.repositories, 'repository', 'repositories'))),
    info);
  row.addEventListener('toggle', async () => {
    if (!row.open || info.childElementCount) return;
    info.replaceChildren(el('p', { class: 'loading' }, 'Reading project…'));
    try {
      const { purpose, repos, rules, tasks } = await readWorkspace('?' + new URLSearchParams({ name, version, project: project.id }));
      info.replaceChildren();
      if (project.conflicts) info.append(workspaceNotice('Conflicting edits need a decision before work can continue.'));
      if (purpose) info.append(el('p', {}, purpose));
      const list = (title, items, empty) => {
        info.append(el('h3', {}, title));
        if (items.length) info.append(...items);
        else info.append(el('p', { class: 'sub' }, empty));
      };
      list('Repositories', repos.map(({ repo, role }) =>
        el('p', {}, el('code', {}, repo), role ? ' · ' + role : null)), 'No repositories yet.');
      if (tasks) {
        list('Open tasks', tasks.map(({ goal, repo, status, next }) =>
          el('p', {}, goal, el('br'), el('span', { class: 'sub' }, [status, repo, next].filter(Boolean).join(' · ')))), 'No open tasks.');
      } else {
        info.append(workspaceNotice('Task status is unconfirmed. Refresh after the next team sync.'));
      }
      list('Rules', rules.map(({ mandatory, roles, text, when }) =>
        el('p', {}, el('span', { class: 'sub' }, [mandatory ? 'Required' : 'Advice', roles?.join(', ') || 'All roles', when].filter(Boolean).join(' · ')),
          el('br'), text)), 'No rules apply to these repositories.');
    } catch {
      info.replaceChildren(workspaceNotice('Could not read this project. Refresh the workspace to try again.'));
    }
  });
  return row;
}

function teamSection(team, name, version) {
  if (team?.error) return workspaceNotice('Could not read the team workspace. Check the local copy and refresh.');
  if (!team) return el('p', { class: 'help' }, 'Choose Manage access to connect a private Git repository.');
  return el('div', {},
    el('p', { class: 'help' },
      el('code', {}, team.repository), ' · Local copy · ', team.pending ? plural(team.pending, 'edit') + ' pending sync' : 'No pending edits'),
    el('div', { class: 'card' }, team.projects.length ? team.projects.map(project => projectRow(project, name, version)) :
      workspaceEmpty('No team projects yet. Ask your agent to add a project.')));
}

function localRuns(runs, incomplete) {
  if (!runs.length && incomplete) return null;
  return el('div', { class: 'card' }, runs.length ? runs.map(({ branch, repo, status, updated }) =>
    el('div', { class: 'item' },
      el('div', { class: 'title' }, branch),
      el('div', { class: 'sub' }, [status, repo, updated ? 'Saved ' + new Date(updated).toLocaleString() : null].filter(Boolean).join(' · ')))) :
    workspaceEmpty('No open runs on this computer.'));
}

const workspaceView = $('workspace-view');
const selectedWorkspace = () => new URLSearchParams(location.search).get('name') ?? 'default';
function rememberWorkspace(name) {
  const url = new URL(location.href);
  url.searchParams.set('name', name);
  history.replaceState(null, '', url);
}
const restartPanel = 'Run oner in a terminal to start the updated panel.';
function connectionOptions(items) {
  return items.map(({ name, destination }) => {
    const label = name === 'default' ? 'Default' : name;
    return el('option', { value: name }, label + ' · ' + (destination?.split('/').slice(-2).join('/') || 'Not connected'));
  });
}
workspaceView.onchange = () => {
  rememberWorkspace(workspaceView.value);
  refreshWorkspace();
};
let workspaceRead;
async function refreshWorkspace() {
  const region = $('workspace');
  region.replaceChildren(el('p', { class: 'loading' }, 'Reading workspace…'));
  const name = selectedWorkspace();
  document.querySelector('#view-workspace a[data-view-link=settings]').href = '/?view=settings&section=team&name=' + encodeURIComponent(name || 'default');
  workspaceView.hidden = true;
  const request = readWorkspace('?name=' + encodeURIComponent(name));
  workspaceRead = request;
  try {
    const { path, team, runs, incomplete, connections, version } = await request;
    if (request !== workspaceRead) return;
    if (connections?.length) {
      workspaceView.replaceChildren(...connectionOptions(connections), el('option', { value: '' }, 'Personal runs only'));
      if (name && !connections.some(item => item.name === name)) {
        workspaceView.prepend(el('option', { value: name, disabled: true }, 'Workspace unavailable'));
      }
      workspaceView.value = name;
      workspaceView.hidden = false;
    }
    region.replaceChildren(
      !connections && !team?.error ? workspaceNotice(restartPanel) : '',
      name ? el('section', { class: 'machine-block' }, el('h2', { class: 'section-title' }, 'Team projects'), teamSection(team, name, version)) : '',
      el('section', { class: 'machine-block' }, el('h2', { class: 'section-title' }, 'Personal runs'),
        el('p', { class: 'help' }, 'Runs stay on this computer in ', el('code', {}, path), '.'),
        incomplete ? workspaceNotice('Could not read all saved runs. Check the local files and refresh.') : null,
        localRuns(runs, incomplete)));
  } catch {
    if (request === workspaceRead) region.replaceChildren(workspaceNotice('Could not read the workspace. Check the local files and refresh.'));
  }
}

$('workspace-refresh').addEventListener('click', refreshWorkspace);

// --- Machine -------------------------------------------------------------

let machine = null;
const openWorktrees = new Set();

function emptyMachine(source, text) {
  if (source.state === 'failed') return `${source.label} not checked. ${source.reason}.`;
  if (source.state === 'checking') return 'Checking…';
  if (source.state === 'off') return `${source.label} off. ${source.reason}.`;
  return text;
}

function worktreeRow(group) {
  const landed = group.trees.filter((t) => t.pr === 'MERGED' || t.pr === 'CLOSED');
  const measuring = group.trees.some((t) => t.bytes == null);
  const total = group.trees.reduce((sum, t) => sum + (t.bytes ?? 0), 0);
  return el('details', { class: 'tree-group', open: openWorktrees.has(group.id), ontoggle: (e) => { e.target.open ? openWorktrees.add(group.id) : openWorktrees.delete(group.id); } },
    el('summary', { 'data-key': group.id },
      el('span', { class: 'title' }, group.repo),
      el('span', { class: 'sub' }, `${plural(group.trees.length, 'worktree')}${landed.length ? `, ${landed.length} closed` : ''}`),
      el('span', { class: 'aside' }, measuring && !total ? bytes(null) : `${bytes(total)}${measuring ? '+' : ''}`)),
    landed.length ? el('p', { class: 'hint' }, 'To remove the closed ones, ask an agent to run ', el('code', {}, '/dev-tidy'), '.') : null,
    group.trees.slice().sort((a, b) => (b.bytes ?? 0) - (a.bytes ?? 0)).map((tree) =>
      el('div', { class: 'tree' },
        el('div', {},
          el('div', { class: 'mono wrap' }, tree.branch ?? 'detached'),
          el('div', { class: 'sub mono wrap' }, tree.path)),
        el('div', { class: 'aside' }, [tree.pr ? tree.pr.toLowerCase() : null, bytes(tree.bytes)].filter(Boolean).join(' · ')))));
}

function renderMachine() {
  if (!machine) return;
  const [trees, servers] = ['worktrees', 'servers'].map((id) => machine.sources.find((s) => s.id === id));
  const total = machine.worktrees.flatMap((g) => g.trees).reduce((sum, t) => sum + (t.bytes ?? 0), 0);
  patch($('machine'), [
    el('section', { class: 'machine-block', 'aria-labelledby': 'h-trees' },
      el('h2', { class: 'section-title', id: 'h-trees' }, total ? `Worktrees, ${bytes(total)}` : 'Worktrees'),
      el('div', { class: 'card' }, machine.worktrees.length ? machine.worktrees.map(worktreeRow) : el('div', { class: 'empty' }, emptyMachine(trees, 'No worktrees besides the main checkouts.')))),
    el('section', { class: 'machine-block', 'aria-labelledby': 'h-servers' },
      el('h2', { class: 'section-title', id: 'h-servers' }, 'Dev servers'),
      el('div', { class: 'card' }, machine.servers.length
        ? machine.servers.map((s) => el('div', { class: 'item link' },
            el('div', { class: 'item-title' }, link(s.url, `${s.repo} :${s.port}`, { 'data-key': s.id, target: '_blank', rel: 'noreferrer' })),
            el('div', { class: 'item-meta' }, [s.command, s.branch].filter(Boolean).join(' · '))))
        : el('div', { class: 'empty' }, emptyMachine(servers, 'No dev server is running.')))),
  ]);
}

async function pollMachine() {
  clearTimeout(timer);
  if (view !== 'machine') return;
  try {
    machine = await (await fetch('/api/machine')).json();
    renderMachine();
  } catch (err) {
    $('machine').replaceChildren(el('div', { class: 'notice', role: 'alert' }, el('span', {}, `The panel server did not answer: ${err.message}.`)));
  }
  if (view !== 'machine') return;
  clearTimeout(timer);
  timer = setTimeout(pollMachine, machine?.sources.some((s) => s.checking) ? 2000 : 15000);
}

// --- Local skills --------------------------------------------------------

const AGENTS = 'AGENTS.md';
let local = null;
let file = null;

const dirtyFile = () => file && file.text !== file.saved;

async function api(path, body) {
  const url = '/api/local' + path;
  const res = await (body ? panelPost(url, body) : fetch(url));
  const json = await res.json();
  if (!res.ok) throw Object.assign(new Error(json.error), json, { status: res.status });
  return json;
}
const query = (path) => `?path=${encodeURIComponent(path)}`;

const leave = () => !dirtyFile() || window.confirm(`Discard your changes to ${file.path}?`);

async function openFile(path, { create = false } = {}) {
  if (!leave()) return;
  const body = create ? { text: '', hash: null } : await api(`/file${query(path)}`);
  file = { path, text: body.text, saved: body.text, hash: body.hash, status: null, conflict: null, versions: [] };
  file.versions = create ? [] : await api(`/versions${query(path)}`);
  renderLocal();
  $('editor-text')?.focus();
}

async function refreshLocal() {
  local = await api('');
  renderLocal();
}

function renderEditor() {
  if (!file) return el('div', { class: 'card empty' }, local.skills.length ? 'Pick a file to edit.' : 'No local skills yet. Create one to start.');
  const save = async () => {
    // What is sent is what counts as saved. Text typed meanwhile stays unsaved, and a file
    // opened meanwhile keeps its own state.
    const saving = file;
    if (saving.saving) return;
    saving.saving = true;
    const text = saving.text;
    const button = $('editor-save');
    button.disabled = true;
    button.textContent = 'Saving…';
    saving.status = null;
    try {
      const out = await api('/save', { path: saving.path, text, baseHash: saving.hash });
      saving.hash = out.hash;
      saving.saved = text;
      saving.conflict = null;
      saving.status = { kind: 'ok', text: out.changed ? 'Saved and rebuilt. New sessions pick the change up.' : 'No changes to save.', lines: out.lines };
      saving.versions = await api(`/versions${query(saving.path)}`);
      local = await api('');
    } catch (err) {
      if (err.status === 409) saving.conflict = { disk: err.disk, hash: err.hash };
      else saving.status = { kind: 'error', text: `Not saved: ${err.message}` };
    }
    saving.saving = false;
    if (file !== saving) return;
    renderLocal();
    $('editor-text')?.focus();
  };
  const textarea = el('textarea', { id: 'editor-text', class: 'editor', spellcheck: 'false', 'aria-label': `Contents of ${file.path}`,
    oninput: (e) => { file.text = e.target.value; $('editor-save').disabled = file.saving || !dirtyFile(); },
    onkeydown: (e) => { if ((e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); if (dirtyFile()) save(); } } });
  textarea.value = file.text;
  return el('div', { class: 'editor-pane' },
    el('div', { class: 'editor-head' },
      el('code', { class: 'wrap' }, `local/${file.path}`),
      el('button', { type: 'button', class: 'btn primary', id: 'editor-save', disabled: file.saving || !dirtyFile(), onclick: save }, file.saving ? 'Saving…' : 'Save and rebuild')),
    file.conflict ? el('div', { class: 'result error', role: 'alert' },
      el('strong', {}, 'This file changed on disk after you opened it.'),
      el('textarea', { class: 'editor small', readonly: true, 'aria-label': 'Version on disk' }, file.conflict.disk),
      el('div', { class: 'actions' },
        el('button', { type: 'button', onclick: () => { file.text = file.conflict.disk; file.saved = file.conflict.disk; file.hash = file.conflict.hash; file.conflict = null; renderLocal(); } }, 'Use the version on disk'),
        el('button', { type: 'button', onclick: () => { file.hash = file.conflict.hash; file.saved = file.conflict.disk; file.conflict = null; renderLocal(); } }, 'Keep my text'))) : null,
    textarea,
    file.status ? el('div', { class: `result${file.status.kind === 'error' ? ' error' : ''}`, role: file.status.kind === 'error' ? 'alert' : 'status' }, el('strong', {}, file.status.text),
      file.status.lines?.length ? el('pre', {}, file.status.lines.filter((l) => !/: off \(/.test(l)).join('\n')) : null) : null,
    file.versions.length ? el('details', { class: 'versions' },
      el('summary', {}, plural(file.versions.length, 'previous version')),
      file.versions.map((v) => el('div', { class: 'tree' },
        el('span', {}, new Date(v.at).toLocaleString()),
        el('button', { type: 'button', onclick: async () => {
          if (!leave()) return;
          const old = await api(`/version${query(file.path)}&id=${v.id}`);
          file.text = old.text;
          file.status = { kind: 'ok', text: 'Loaded an older version. Save to make it current.' };
          renderLocal();
        } }, 'Load')))) : null);
}

function renderLocal() {
  if (!local) return;
  const act = async (fn) => {
    try {
      await fn();
    } catch (err) {
      window.alert(err.message);
    }
  };
  $('local').replaceChildren(el('div', { class: 'local-grid' },
    el('nav', { class: 'card file-list', 'aria-label': 'Local files' },
      el('button', { type: 'button', class: `file${file?.path === AGENTS ? ' current' : ''}`, 'data-key': AGENTS, onclick: () => openFile(AGENTS) }, 'Your rules', el('span', { class: 'sub' }, local.agents ? 'local/AGENTS.md' : 'not created yet')),
      local.skills.map((skill) => el('div', { class: 'skill-block' },
        el('div', { class: 'skill-name' },
          el('span', { class: 'title wrap' }, skill.name),
          el('button', { type: 'button', class: 'plain', 'aria-label': `Add a file to ${skill.name}`, onclick: () => {
            const name = window.prompt(`New file in ${skill.name}`, 'reference.md');
            if (name) act(() => openFile(`skills/${skill.name}/${name}`, { create: true }));
          } }, 'Add file'),
          el('button', { type: 'button', class: 'plain danger', 'aria-label': `Delete ${skill.name}`, onclick: () => {
            if (!window.confirm(`Delete ${skill.name}? It stops reaching your agents, and you can restore it from this page.`)) return;
            act(async () => {
              await api('/delete', { name: skill.name });
              if (file?.path.startsWith(`skills/${skill.name}/`)) file = null;
              await refreshLocal();
            });
          } }, 'Delete')),
        skill.files.map((f) => f.editable
          ? el('button', { type: 'button', class: `file${file?.path === f.path ? ' current' : ''}`, 'data-key': f.path, onclick: () => act(() => openFile(f.path)) }, f.name)
          : el('div', { class: 'file off', title: 'Not a text file' }, f.name)))),
      el('form', { class: 'new-skill', onsubmit: (e) => {
        e.preventDefault();
        const form = e.target;
        act(async () => {
          if (!leave()) return;
          file = null;
          const out = await api('/create', { name: form.elements.name.value.trim(), description: form.elements.description.value });
          await refreshLocal();
          await openFile(out.path);
        });
      } },
        el('label', { for: 'new-name' }, 'New skill'),
        el('input', { type: 'text', id: 'new-name', name: 'name', placeholder: 'skill-name', required: true, autocomplete: 'off', spellcheck: 'false' }),
        el('input', { type: 'text', name: 'description', placeholder: 'What it does and when to use it', 'aria-label': 'Description', autocomplete: 'off' }),
        el('button', { type: 'submit' }, 'Create')),
      local.deleted.length ? el('div', { class: 'deleted' },
        el('div', { class: 'sub' }, 'Deleted'),
        local.deleted.map((d) => el('div', { class: 'skill-name' },
          el('span', { class: 'wrap' }, d.name),
          el('button', { type: 'button', class: 'plain', 'aria-label': `Restore ${d.name}`, onclick: () => act(async () => {
            await api('/restore', { id: d.id, name: d.name });
            await refreshLocal();
          }) }, 'Restore')))) : null),
    renderEditor()));
}

window.addEventListener('beforeunload', (e) => {
  if (dirtyFile() || (draft && dirty())) e.preventDefault();
});

// --- Settings ------------------------------------------------------------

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

for (const [key, label, path] of categories) {
  const link = el('a', { href: `/?view=settings&section=${key}`, 'data-view-link': 'settings', 'data-section': key });
  link.innerHTML = `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
  link.append(label);
  $('settings-nav').append(link);
  $('category').append(el('option', { value: key }, label));
}

function showCategory() {
  const requested = new URLSearchParams(location.search).get('section');
  const current = categories.some(([key]) => key === requested) ? requested : 'general';
  $('category').value = current;
  for (const link of $('settings-nav').children) {
    if (link.dataset.section === current) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  for (const section of document.querySelectorAll('[data-category]')) section.hidden = section.dataset.category !== current;
  $('settings-location').hidden = current === 'team';
  if (current === 'team' && !connecting) {
    if (connectionVersion && hasWorkspaceDraft()) {
      if (destination.value !== selectedWorkspace()) {
        $('connection-message').textContent = 'Finish your selection or choose another workspace above.';
      }
      rememberWorkspace(destination.value);
    } else readConnection();
  }
}

function navigateCategory(key) {
  history.pushState(null, '', `/?view=settings&section=${key}`);
  showCategory();
  window.scrollTo(0, 0);
}

$('category').addEventListener('change', (e) => navigateCategory(e.target.value));

const permissionFields = document.querySelector('#permissions fieldset');
const destination = $('connection-name');
const newName = $('workspace-name');
const editConnection = $('connection-edit');
const accessMode = $('permission-mode');
const searchOrigins = $('permission-search');
const selected = new Set();
let snapshot;
let lookup;
let loadingAccess = false;

function hasWorkspaceDraft() {
  return selected.size || newName.value || $('team-url').value || $('lookup-origin').value;
}

function renderPermissions() {
  selected.clear();
  const workspace = snapshot.workspaces.find(item => item.name === destination.value);
  const list = $('permission-list');
  list.replaceChildren();
  permissionFields.hidden = !workspace;
  if (!workspace) return;
  $('permission-note').textContent = workspace.waiting ? `${workspace.waiting} pending edits stay here until team access and sync resume.` : '';
  const query = searchOrigins.value.trim().toLowerCase();
  const rows = new Map(snapshot.repositories.map(row => [row.origin, row]));
  const known = new Set(workspace.projects.flatMap(project => project.origins));
  const other = [...rows.keys()].filter(key => !known.has(key) &&
    (rows.get(key).name === workspace.name || key === lookup || (query && key.toLowerCase().includes(query))));
  const groups = [...workspace.projects, { name: 'Outside this workspace’s projects', origins: other }];
  const boxes = [];
  const visible = new Set();
  function update() {
    for (const { box, keys } of boxes) {
      const count = keys.filter(key => selected.has(key)).length;
      box.checked = count === keys.length;
      box.indeterminate = count > 0 && !box.checked;
    }
    $('selection-count').textContent = `${selected.size} of ${visible.size} selected`;
    $('apply-access').disabled = $('clear-selection').disabled = !selected.size;
    $('select-visible').disabled = selected.size === visible.size;
    const terminal = snapshot.terminal && accessMode.value !== 'personal';
    $('apply-access').hidden = terminal;
    $('terminal-access').hidden = !terminal || !selected.size;
    $('access-command').value = terminal ? [`ONER_WORKSPACE='${snapshot.workspacePath.replaceAll("'", "'\\''")}'`,
      'node skills/oneshot/workspace.mjs access', accessMode.value,
      '--workspace', workspace.name, ...[...selected].map(key => '--origin ' + key)].join(' ') : '';
    $('access-help').textContent = accessMode.value === 'personal' ? 'Personal keeps these repositories offline.' :
      (accessMode.value === 'team' ? 'Team shares tasks and edits.' : 'Rules only reads project rules without sharing edits.') +
      (terminal ? ' Confirm in the terminal.' : ' Confirm in the system dialog after clicking Review access.');
    $('apply-access').textContent = accessMode.value === 'personal' ? 'Make personal' : 'Review access';
  }
  function select(keys, checked) {
    for (const key of keys) checked ? selected.add(key) : selected.delete(key);
    update();
  }
  function checkbox(keys, label, group, status) {
    const box = el('input', { type: 'checkbox', onchange: () => select(keys, box.checked) });
    boxes.push({ box, keys });
    list.append(el('label', { class: group ? 'project' : 'repo' }, box, label,
      status ? el('span', { class: 'sub mode' }, status) : null));
  }
  for (const group of groups) {
    const keys = group.origins.filter(key => group.name.toLowerCase().includes(query) || key.toLowerCase().includes(query));
    if (!keys.length) continue;
    const single = group.origins.length === 1;
    if (!single) checkbox(keys, group.name, true, plural(keys.length, 'repository', 'repositories'));
    for (const key of keys) {
      const row = rows.get(key);
      const mode = { team: 'Team', rules: 'Rules only', personal: 'Personal', unclassified: 'Unclassified · Local only' }[row.mode];
      const status = row.name && row.name !== workspace.name ? `${mode} · ${row.name} · ${row.destination}` : mode;
      visible.add(key);
      checkbox([key], el('span', { class: 'repo-name' }, single ? group.name : key,
        single ? el('small', {}, key) : null), single, status);
    }
  }
  if (!visible.size) list.append(el('p', { class: 'sub' }, query ? 'No matching repositories.' : 'No repositories yet. Check an origin below.'));
  $('select-visible').onclick = () => select(visible, true);
  $('clear-selection').onclick = () => select(visible, false);
  accessMode.onchange = update;
  update();
}

async function readPermissions(change = {}) {
  if (loadingAccess) return;
  loadingAccess = permissionFields.disabled = $('reload-access').disabled = true;
  destination.disabled = true;
  $('connection').inert = true;
  const message = $('permission-message');
  message.classList.remove('error');
  message.textContent = 'Reading permissions…';
  if (change.origins) message.textContent = change.mode === 'personal' ? 'Applying selection…' :
    'Waiting for confirmation in the system dialog…';
  try {
    const response = await panelPost('/api/permissions', change);
    if (response.status === 404) throw new Error(restartPanel);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    snapshot = data;
    lookup = change.lookup;
    searchOrigins.value = change.origins ? searchOrigins.value : lookup || '';
    renderPermissions();
    message.textContent = permissionFields.hidden ? 'Connect a workspace to manage access.' :
      change.origins ? `Updated ${plural(change.origins.length, 'repository', 'repositories')}.` : '';
  } catch (error) {
    message.classList.add('error');
    message.textContent = error.message || 'Could not verify access. Reload permissions.';
  } finally {
    destination.disabled = connecting;
    $('connection').inert = false;
    loadingAccess = permissionFields.disabled = $('reload-access').disabled = false;
  }
}
destination.onchange = () => {
  $('team-url').value = '';
  newName.value = '';
  accessMode.value = 'rules';
  $('lookup-origin').value = '';
  permissionFields.hidden = true;
  selected.clear();
  $('permissions').hidden = true;
  newName.hidden = destination.value !== '';
  newName.required = !newName.hidden;
  if (!newName.hidden) {
    editConnection.open = true;
    $('connection-status').textContent = '';
    $('connection-message').textContent = $('permission-message').textContent = '';
    $('personal').hidden = true;
    $('connect').textContent = 'Connect';
    newName.focus();
    return;
  }
  rememberWorkspace(destination.value);
  readConnection();
};
searchOrigins.oninput = renderPermissions;
$('lookup').onclick = () => readPermissions({ lookup: $('lookup-origin').value.trim() });
$('reload-access').onclick = () => readPermissions();
$('apply-access').onclick = () => readPermissions({
  name: destination.value, origins: [...selected], mode: accessMode.value, version: snapshot.version, lookup,
});

let connectionVersion;
let connecting = false;
async function readConnection(change) {
  if (connecting || loadingAccess) return;
  connecting = true;
  const create = Boolean(change && !destination.value);
  const name = create ? newName.value.trim() : change ? destination.value : selectedWorkspace() || 'default';
  const message = $('connection-message');
  const field = $('team-url');
  const status = $('connection-status');
  const button = $('connect');
  const personal = $('personal');
  destination.disabled = newName.disabled = field.disabled = button.disabled = personal.disabled = true;
  $('permissions').inert = true;
  if (!change) {
    $('retry-connection').hidden = true;
    status.textContent = 'Reading connection…';
    destination.hidden = editConnection.hidden = $('permissions').hidden = true;
  }
  message.classList.remove('error');
  message.textContent = change ? 'Switching workspace…' : '';
  try {
    const url = '/api/connection?name=' + encodeURIComponent(name);
    const response = await (change ? panelPost(url, { ...change, version: connectionVersion, name, create }) : fetch(url));
    const result = await response.json();
    if (!response.ok) {
      message.classList.add('error');
      message.textContent = result.error;
      if (!change) connectionVersion = undefined;
      return;
    }
    if (!result.connections?.some(item => item.name === result.name)) {
      connectionVersion = undefined;
      message.classList.add('error');
      message.textContent = result.connections ? 'Workspace unavailable. Choose another workspace.' : restartPanel;
      if (result.connections?.length) {
        destination.replaceChildren(el('option', { value: '', disabled: true }, 'Choose a workspace'), ...connectionOptions(result.connections));
        destination.hidden = false;
      }
      return;
    }
    connectionVersion = result.version;
    destination.hidden = false;
    destination.replaceChildren(...connectionOptions(result.connections), el('option', { value: '' }, 'Add workspace…'));
    destination.value = result.name;
    newName.hidden = true;
    newName.required = false;
    if (view === 'settings' && $('category').value === 'team') rememberWorkspace(result.name);
    editConnection.open = !result.repository || Boolean(field.value && !change);
    $('permissions').hidden = !result.repository;
    permissionFields.hidden = true;
    selected.clear();
    if (result.repository) await readPermissions();
    status.textContent = result.repository
      ? `Connected to ${result.repository}${result.pending ? ' · Pending edits: ' + result.pending : ''}`
      : 'Disconnected · Repositories stay local';
    personal.hidden = !result.repository;
    button.textContent = result.repository ? 'Change repository' : 'Connect';
    if (change) {
      newName.value = field.value = '';
      message.textContent = 'Workspace updated.';
      if (view === 'workspace') refreshWorkspace();
    }
  } catch {
    connectionVersion = undefined;
    message.classList.add('error');
    message.textContent = 'Could not read the connection. Check the local workspace and try again.';
  } finally {
    connecting = false;
    $('permissions').inert = false;
    destination.disabled = newName.disabled = false;
    editConnection.hidden = !connectionVersion;
    $('retry-connection').hidden = Boolean(connectionVersion);
    field.disabled = button.disabled = personal.disabled = !connectionVersion;
    if (!connectionVersion) {
      status.textContent = '';
      $('permissions').hidden = true;
      permissionFields.hidden = true;
    }
  }
}

$('retry-connection').onclick = () => readConnection();
$('connection').addEventListener('submit', (event) => {
  event.preventDefault();
  readConnection({ url: $('team-url').value.trim() });
});
$('personal').addEventListener('click', () => readConnection({ personal: true }));

// --- Navigation ----------------------------------------------------------

function show(next) {
  view = next;
  clearTimeout(timer);
  clearTimeout(statsTimer);
  $('tip').hidden = true;
  document.body.dataset.view = next;
  for (const name of VIEWS) {
    $(`view-${name}`).hidden = name !== next;
    const tab = document.querySelector(`[data-tab][data-view-link="${name}"]`);
    if (name === next) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
  if (next === 'today') {
    syncUrl();
    renderControls();
    pollToday();
    pollStats();
  }
  if (next === 'workspace') refreshWorkspace();
  if (next === 'machine') pollMachine();
  if (next === 'skills' && !local) refreshLocal().catch((err) => { $('local').replaceChildren(el('p', { class: 'loading', role: 'alert' }, err.message)); });
  if (next === 'settings') showCategory();
  if (next === 'settings' && !settingsLoaded) {
    settingsLoaded = true;
    load();
  }
}

const fromUrl = () => {
  const name = new URLSearchParams(location.search).get('view');
  return VIEWS.includes(name) ? name : 'today';
};

for (const a of document.querySelectorAll('[data-view-link]')) {
  a.addEventListener('click', (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
    e.preventDefault();
    history.pushState(null, '', a.getAttribute('href'));
    show(a.dataset.viewLink);
    if (a.dataset.viewLink === 'settings') window.scrollTo(0, 0);
  });
}
window.addEventListener('popstate', () => {
  range = parseRange(location.search, localToday(), earliest());
  show(fromUrl());
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  if (view === 'today') {
    pollToday();
    pollStats();
  }
  if (view === 'machine') pollMachine();
});

range = parseRange(location.search, localToday(), earliest());
buildControls();
renderChartsLoading();
show(fromUrl());
document.fonts?.ready.then(() => { if (view === 'today') renderControls(); });

let checkingPanel = false;
async function checkPanel() {
  if (checkingPanel || document.hidden) return;
  checkingPanel = true;
  try {
    const response = await fetch('/api/panel');
    const panel = await response.json();
    if (panel.app !== 'oner-panel') return;
    const notice = $('panel-update');
    const replaced = panel.outdated === false && panel.pid !== panelPid;
    notice.hidden = !panel.outdated && !replaced;
    if (panel.outdated) notice.textContent = restartPanel;
    else if (replaced) {
      const editing = dirtyFile() || file?.saving || (draft && dirty()) || $('settings').inert ||
        connecting || loadingAccess || hasWorkspaceDraft() ||
        [...document.querySelectorAll('.new-skill input')].some(input => input.value);
      if (editing) notice.textContent = 'Panel updated. Finish your changes, then reload this tab.';
      else if (sessionStorage.getItem('panelReload') !== String(panel.pid)) {
        sessionStorage.setItem('panelReload', String(panel.pid));
        location.reload();
      } else notice.textContent = 'Panel updated. Reload this tab to continue.';
    }
  } catch {
    // The port can be unavailable briefly while the panel restarts.
  } finally {
    checkingPanel = false;
  }
}
window.addEventListener('focus', checkPanel);
setInterval(checkPanel, 15000);
checkPanel();
