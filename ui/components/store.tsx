import { useSyncExternalStore } from 'react';
import { findProject, isPage, projectWrite } from '../project-model.mjs';
import { projectDrafts } from '../project-drafts.js';
import type { Plan } from './agent';
import type { Desk } from './desk';
import { proven, read as readServer } from './server';
import { addressOf, behind, found, isNamed, isOpen, isOver, opened, place, placePath, projectData, readLocation, recordKey, recordPath, settings, settingsPath, type Comment, type Data, type Drafts, type Place, type RecordItem, type Save, type Snapshot, type Values } from './model';

const profile = document.querySelector<HTMLMetaElement>('meta[name=draft-profile]')!.content;
const headers = { 'X-Profile': profile };
const token = document.querySelector<HTMLMetaElement>('meta[name=token]')!;

export async function renewToken() {
  const page = await readServer('/projects');
  const html = new DOMParser().parseFromString(await page.text(), 'text/html');
  if (!page.ok || html.querySelector<HTMLMetaElement>('meta[name=draft-profile]')?.content !== profile) {
    throw new Error('Waiting for the original Projects panel to reconnect.');
  }
  token.content = html.querySelector<HTMLMetaElement>('meta[name=token]')!.content;
}

/** Oner Cloud serves this page itself; a server on the computer names the cloud's address. */
export const onCloud = () => !!state.data && !state.data.cloudUrl;

export type Refusal = Error & {status?: number; reason?: string; conflicts?: Values};

export async function post(path: string, body: object, signal?: AbortSignal) {
  const send = () => proven(signal).then(() => fetch(path, {
    method: 'POST', signal, headers: { ...headers, 'Content-Type': 'application/json', 'X-Token': token.content },
    body: JSON.stringify(body),
  }));
  let response = await send().catch(error => {
    throw signal?.aborted ? error : new Error(onCloud() ? 'No connection to Oner. Check your internet and try again.' : 'Oner isn’t answering. Check that it is running.');
  });
  if (response.status === 403) {
    await renewToken();
    response = await send();
  }
  const result = await response.json();
  if (result.profileChanged) throw new Error(result.error);
  if (!response.ok) throw Object.assign(new Error(result.error), { status: response.status, reason: result.reason, conflicts: result.conflicts });
  return result;
}

// `page` keys what is on screen, so each address starts with fresh components as a page load did;
// `waiting` marks a page shown from the last snapshot before the panel answered for its address,
// `unread` a team record whose text was asked for and did not come. `minute` redraws ages while nothing else changes.
// `desk` is for what stands outside it.
type State = {data?: Data; lost?: boolean; error?: boolean; waiting?: boolean; unread?: boolean; minute?: number; desk?: Desk; page: string};
let state: State = {page: location.pathname + location.search + location.hash};
let drafts: Drafts;
const listeners = new Set<() => void>();
function publish(update: Partial<State>) {
  state = { ...state, ...update };
  listeners.forEach(listener => listener());
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
/** What the page knows now, for work that goes on after its component is gone. */
export const snapshot = () => state.data;
export const usePanel = <T,>(pick: (state: State) => T) => useSyncExternalStore(subscribe, () => pick(state));
export const lend = (desk: Desk) => publish({desk});

// A team change goes to Oner Cloud through the panel and is confirmed or refused there.
const save: Save = async (change, target) => {
  const body = projectWrite(change, target, state.data!.workspace(target.scope));
  const image = change.action === 'logo';
  const saved = await post('/api/projects', image && !body.team ? {...body, operation:crypto.randomUUID()} : body);
  if (image) {
    images.postMessage('changed');
    await update();
  } else void wake();
  return saved;
};

const images = new BroadcastChannel('project-images:' + profile);
images.onmessage = () => void wake();

let request = 0;
let pending = false;
// What the page last read from Oner Cloud: an outage under the same account keeps it on screen.
let team: Pick<Snapshot, 'projects'|'items'|'workspaces'|'groups'|'order'|'teamOrder'|'proposals'|'settled'|'amp'|'ampHere'> | undefined;
// The last answer, while the page still holds it as it came: the panel then only says that nothing changed.
let answered: {tag: string; data: Snapshot} | undefined;

// A team record comes in the snapshot without its text and discussion. What was read of it stays for
// this visit, so a record opened again shows at once while it is read anew.
const texts = new Map<string, Pick<RecordItem, 'description'|'comments'|'attachments'|'relatedProjects'|'labels'|'creator'|'url'|'milestone'|'reason'|'related'>>();
function keepText({description, comments, attachments, relatedProjects, labels, creator, url, milestone, reason, related, ...item}: RecordItem) {
  texts.set(recordKey(item), {description, comments, attachments, relatedProjects, labels, creator, url, milestone, reason, related});
}
function withText(data: Snapshot): Snapshot {
  const item = opened?.team && data.items.find(isOpen), text = item && texts.get(recordKey(item));
  return text ? {...data, items: data.items.map(i => isOpen(i) && i.shared ? {...i, ...text, whole: true} : i)} : data;
}
/** Adds to the snapshot what was read apart from it. */
function fill(add: (data: Snapshot) => Snapshot) {
  const same = answered?.data === saved;
  saved = add(saved!);
  if (same && answered) answered.data = saved;
  latest = pendingChanges.reduce((data, apply) => apply(data), saved);
}
const showText = () => fill(withText);
const reading = new Map<string, Promise<RecordItem | undefined>>();
function fetchText(ref: string, scope?: string) {
  const query = new URLSearchParams({record: ref, ...(scope && {scope})}).toString();
  let read = reading.get(query);
  if (!read) reading.set(query, read = readServer('/api/projects?' + query, {headers}).then(async response => response.ok ? (await response.json()).item : undefined)
    .catch(() => undefined).finally(() => { if (reading.get(query) === read) reading.delete(query); }));
  return read;
}
async function readText(id: number) {
  const team = opened?.team, item = team ? await fetchText(opened!.ref, opened!.scope) : undefined;
  if (request !== id || pendingChanges.length) return;
  if (!item) return publish({unread: !!team});
  keepText(item);
  if (!saved) return;
  showText();
  publish({data: readData(), unread: false});
}
// What was said lately on a team's records, which the snapshot leaves out. Only History shows it, so it is read while that is on screen.
let lately: {tag: string | null; by: Map<string, Comment[]>} | undefined;
const withTalk = (data: Snapshot): Snapshot => lately ? {...data, items: data.items.map(i => i.shared ? {...i, lately: lately!.by.get(recordKey(i))} : i)} : data;
const tells = (at: Place) => at.tab === 'history' && !at.archive;
let asked = 0, heard = 0;
async function readTalk() {
  const id = ++asked, response = await readServer('/api/projects?comments=1', {headers: {...headers, ...(lately?.tag && {'If-None-Match': lately.tag})}}).catch(() => undefined);
  if (!response?.ok) return;
  const {scope, comments = []}: {scope?: string; comments?: (Comment & {record: string})[]} = await response.json();
  // What a pointer asked for ahead shows until the page it opened has an answer of its own, not after it.
  if (id < heard) return;
  heard = id;
  lately = {tag: response.headers.get('ETag'), by: Map.groupBy(comments, c => recordKey({uuid: c.record, scope}))};
  if (!saved) return;
  fill(withTalk);
  publish({data: readData()});
}
// A pointer resting on a team record is about to open it, so its text is on the way before the click, and so is what History shows.
let resting = 0;
// Counts saved changes, so a text asked for before one does not stand for what it left.
let written = 0;
function foresee(event: Event) {
  clearTimeout(resting);
  const link = (event.target as Element).closest?.<HTMLAnchorElement>('a[href]');
  const to = link?.origin === location.origin ? addressOf(new URL(link.href)) : undefined, record = to?.record, delay = event.type === 'pointerdown' ? 0 : 60;
  if (to?.place && tells(to.place) && !asked) resting = window.setTimeout(readTalk, delay);
  const item = record && saved?.items.find(i => isNamed(record, i));
  if (!item?.scope || texts.has(recordKey(item))) return;
  const {uuid, scope} = item;
  resting = window.setTimeout(async () => {
    const at = written, item = await fetchText(uuid, scope);
    if (item && at === written && !texts.has(recordKey(item))) keepText(item);
  }, delay);
}

// The map read last is asked for along with pages that need none, so going between them reads nothing anew.
let mapped: string | undefined;
function mapFor(data?: Snapshot) {
  const id = opened ? data?.items.find(isOpen)?.project : place.project && data && findProject(data.projects.map(p => p.id), place.project);
  const known = (id?: string | false) => data?.projects.find(p => p.id === id && p.mapped)?.id;
  return mapped = known(id) ?? known(mapped);
}

async function update() {
  const id = ++request;
  // The page asks for its first snapshot while this script is on its way; the same address picks up that answer.
  const early = !saved && document.querySelector<HTMLLinkElement>('link[as=fetch]')?.href;
  const url = new URL(early || '/api/projects', location.origin);
  const map = mapFor(saved);
  if (map) url.searchParams.set('map', map);
  pending = true;
  void readText(id);
  if (tells(place) && !opened) void readTalk();
  try {
    const response = await readServer(url, {headers: {...headers, ...(answered?.data === saved && answered && {'If-None-Match': answered.tag})}});
    if (!response.ok && response.status !== 304) throw Object.assign(new Error('Could not load projects.'), {status: response.status});
    const result: Snapshot | undefined = response.status === 304 ? undefined : await response.json();
    if (request !== id || pendingChanges.length) return;
    if (!result) return publish({lost: false, waiting: false, minute: Math.floor(Date.now() / 6e4)});
    if (result.cloud !== 'signed_in') team = undefined;
    else if (!result.cloudUnavailable) {
      team = {projects: result.projects.filter(p => p.shared), items: result.items.filter(i => i.shared), workspaces: result.workspaces, proposals: result.proposals, settled: result.settled, amp: result.amp, ampHere: result.ampHere,
        groups: result.groups?.filter(g => g.shared), teamOrder: result.teamOrder, order: Object.fromEntries(Object.entries(result.order ?? {}).filter(([id]) => id.startsWith('team:')))};
    } else if (team && Object.values(team.workspaces).some(w => w.version === result.cloudUnavailable)) {
      Object.assign(result, {projects: [...result.projects, ...team.projects], items: [...result.items, ...team.items], workspaces: team.workspaces, proposals: team.proposals, settled: team.settled, amp: team.amp, ampHere: team.ampHere,
        groups: [...result.groups ?? [], ...team.groups ?? []], teamOrder: team.teamOrder, order: {...team.order, ...result.order}});
    }
    const tag = response.headers.get('ETag');
    latest = saved = withText(withTalk(result));
    answered = tag ? {tag, data: saved} : undefined;
    publish({data: readData(), lost: false, waiting: false});
    // The page shows what came, also when the map it turns out to need does not.
    if (mapFor(saved) !== map) await wake();
  } catch (error) {
    // A newer request answers for the page on screen.
    if (request === id) throw error;
  } finally {
    if (request === id) pending = false;
  }
}

export async function wake() {
  try { await update(); } catch { publish({lost:true, waiting:false}); }
}

export function readAgain() {
  publish({unread: false});
  return wake();
}

let latest: Snapshot | undefined;
// What the panel last answered with, and the changes shown over it until each is saved or refused.
let saved: Snapshot | undefined;
const pendingChanges: ((data: Snapshot) => Snapshot)[] = [];
function showChanges() {
  latest = pendingChanges.reduce((data, apply) => apply(data), saved!);
  publish({data: projectData(latest)});
}
let turn: Promise<unknown> = Promise.resolve();
// Shows a change at once and takes it back when it was refused, also while the panel is gone. Changes
// are sent one at a time in the order they were made, so an Undo cannot overtake what it undoes. With
// `asks` closing the page would lose something, text its form has already let go or requests still to be
// sent, so the page asks first.
let asking = 0;
export async function change<T>(apply: (data: Snapshot) => Snapshot, send: (before: Snapshot) => Promise<T>, asks = false) {
  if (asks) asking++;
  pendingChanges.push(apply);
  showChanges();
  const sent = turn.then(() => send(saved!));
  turn = sent.catch(() => {});
  try {
    const result = await sent;
    const before = new Map(saved!.items.map(i => [recordKey(i), i]));
    saved = apply(saved!);
    // What was read of a record whose card has closed since is no longer what it says.
    for (const item of saved.items) {
      const old = before.get(recordKey(item));
      if (item !== old && (item.description !== old?.description || item.comments !== old.comments)) texts.delete(recordKey(item));
    }
    const open = saved.items.find(isOpen);
    if (open?.whole) keepText(open);
    reading.clear();
    written++;
    return result;
  } finally {
    if (asks) asking--;
    pendingChanges.splice(pendingChanges.indexOf(apply), 1);
    showChanges();
    if (!pendingChanges.length) void wake();
  }
}

// This person's Next and notes: kept beside the local records, or in Oner Cloud for a team's.
export type Mine = {action: 'next'; uuid: string; after?: string | null; remove?: boolean} |
  {action: 'note'; id: string; text?: string; done?: boolean; createdAt?: string; add?: boolean; remove?: boolean; before?: {text?: string; done?: boolean}};
export const saveMine = (body: Mine, scope?: string) =>
  post('/api/projects', {...body, ...(scope && {team: state.data!.workspace(scope)?.version})});

// Check a replay against the saved values, not the optimistic screen, which may already
// contain several later moves. A partial snapshot cannot tell a removal from an outage.
export async function readSnapshot() {
  const known = answered;
  const response = await readServer('/api/projects', {headers: {...headers, ...(known && {'If-None-Match': known.tag})}});
  const data: Snapshot | undefined = response.status === 304 ? known?.data : response.ok ? await response.json() : undefined;
  if (!data || data.cloudUnavailable) throw new Error('Could not check the latest changes. Try again.');
  return data;
}

// The person's own agent reads one request and answers where it belongs; nothing is saved by it.
export const askAgent = (body: {agent: string; text: string; project?: string; asked?: string; answer?: string}, signal: AbortSignal): Promise<{plans: Omit<Plan, 'id'>[]}> =>
  post('/api/agent', body, signal);

const at = () => location.pathname + location.search;
// The address of the page on screen. `page` keeps the one it was opened by, so a new title does not start it anew.
let shown = at();
// The address reads as the page does now, also after an old link, a new title or a move. A record opened by its
// own link shows over its project. The entry keeps the record's uuid, which finds its draft once the record is gone.
function readData() {
  projectData(latest!);
  readLocation();
  const {item, project, group, product, part} = projectData(latest!);
  if (!opened && place.part && !part && (!project?.mapped || product) && !(place.tab === 'backlog' && place.part === 'none' && project?.mapped)) {
    const old = state.data?.maps.get(place.project!)?.byId.get(place.part);
    place.part = old?.path.findLast(p => product?.byId.has(p.id))?.id;
  }
  const now = item ? recordPath(item) : location.pathname === '/chats' || opened || place.project && !project || place.group && !group ? at() : settings === undefined ? placePath(place) : settingsPath(settings);
  if (now !== at() || item && !history.state?.record) {
    const entry = item && {behind: behind ?? placePath({project: item.project, tab: 'today'}), record: {uuid: item.uuid, scope: item.scope}};
    history.replaceState({...history.state, ...entry}, '', now + location.hash);
    shown = at();
    readLocation();
  }
  return projectData(latest!);
}

// A page with unsaved work asks before it goes, so it still loads a new document.
function routable(url: URL) {
  const here = new URL(location.href);
  return !!latest && url.origin === here.origin && isPage(url.pathname) && !document.querySelector('[data-dirty]') &&
    !(url.hash && url.pathname + url.search === here.pathname + here.search);
}

function show() {
  shown = at();
  // With the focus still in it, taking the record away makes the browser lay out the page once more while it is half changed.
  document.querySelector<HTMLElement>('.o-record :focus')?.blur();
  readLocation();
  showText();
  publish({data: readData(), waiting: true, unread: false, page: location.pathname + location.search + location.hash});
  update().catch(error => {
    // Oner Cloud answers 401 once the session ends; loading the address shows its sign-in page, as a link did.
    if (error.status === 401) location.reload();
    else publish({lost:true, waiting:false});
  });
}

// The entry on screen, and the list entry a record or Settings can go back to. A direct link has no such entry.
let entry: {index: number; listIndex?: number} = {...history.state, index: history.state?.index ?? 0};
history.replaceState(entry, '');
let leaving: string | undefined;

export function navigate(href: string) {
  const url = new URL(href, location.href);
  if (!routable(url)) return location.assign(url);
  // A record or Settings opens over the list it was opened from, and one after another keeps that list.
  const list = !isOver(addressOf(url)) ? {} : isOver(addressOf(new URL(location.href))) ?
    {behind, listIndex: entry.listIndex} : {behind: at(), listIndex: entry.index};
  const same = url.href === location.href;
  entry = {index: same ? entry.index : entry.index + 1, ...list};
  if (same) history.replaceState(entry, '', url);
  else history.pushState(entry, '', url);
  show();
}

/** Back to the list a record or Settings was opened over. */
export function leave(item?: RecordItem) {
  // A long trail of links can push the list out of the browser's history.
  const steps = entry.listIndex === undefined ? 0 : entry.index - entry.listIndex;
  const available = window.navigation?.currentEntry?.index ?? history.length - 1;
  if (steps > 0 && steps <= available && behind && routable(new URL(behind, location.origin))) return history.go(-steps);
  navigate(behind ?? (item ? placePath({project: item.project, tab: 'today'}) : '/'));
}

addEventListener('click', event => {
  if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = (event.target as Element).closest?.('a[href]') as HTMLAnchorElement | null;
  if (!link || link.target || link.hasAttribute('download') || !routable(new URL(link.href))) return;
  event.preventDefault();
  navigate(link.href);
});

addEventListener('popstate', () => {
  if (leaving) {
    // Back at the page on screen: leaving it now asks first, as it did before.
    const target = leaving;
    leaving = undefined;
    return location.assign(target);
  }
  // A link to a place on the same page adds an entry without state. Count it, keeping the page and its way back.
  if (history.state?.index === undefined) history.replaceState({index: entry.index + 1, listIndex: entry.listIndex, behind, record: found}, '');
  const next = history.state;
  if (!latest || shown === at() && next.behind === behind) {
    entry = next;
    return;
  }
  if (document.querySelector('[data-dirty]')) {
    const restore = entry.index - next.index, target = window.navigation?.currentEntry;
    // Reload the destination in place so beforeunload asks without adding a history entry.
    // Stay cancels the reload. Return to the form's address unless another navigation took over.
    if (target) {
      return navigation.reload().committed?.catch(() => {
        if (navigation.currentEntry === target) history.go(restore);
      });
    }
    // Older browsers cannot report a canceled reload, so restore the address before asking.
    leaving = location.href;
    return history.go(restore);
  }
  entry = next;
  show();
});

// import() answers a frame late even once the module is here, and a record would show without its text for that frame.
export let markdownModule: typeof import('./markdown.js') | undefined;
export const loadMarkdown = () => proven().then(async () => markdownModule = await import('./markdown.js'));

export async function load() {
  try {
    drafts = await projectDrafts(profile);
    await update();
  } catch {
    publish({error:true});
    return;
  }
  const resume = () => void wake();
  // The editor is ready before the first record opens.
  setTimeout(() => void loadMarkdown(), 300);
  addEventListener('pointerover', foresee);
  addEventListener('pointerdown', foresee);
  // Out of the window it comes over nothing else.
  addEventListener('pointerout', event => { if (!event.relatedTarget) clearTimeout(resting); });
  addEventListener('focus', resume);
  addEventListener('online', resume);
  addEventListener('pageshow', event => { if (event.persisted) resume(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) resume(); });
  setInterval(() => { if (!document.hidden && !pending) resume(); }, 15000);
  // Another panel on this workspace can change a personal image; checking its revision is cheap. Oner Cloud
  // keeps none and names no revision.
  setInterval(async () => {
    if (document.hidden || !state.data?.imageRevision) return;
    try {
      const {imageRevision} = await (await readServer('/api/projects?images=1', {headers})).json();
      if (imageRevision !== state.data?.imageRevision) await update();
    } catch { publish({lost:true}); }
  }, 1500);
  addEventListener('beforeunload', event => {
    // Of several changes only the first is on its way; the rest would be lost.
    if (pendingChanges.length > 1 || asking || document.querySelector('[data-dirty],[data-busy]')) event.preventDefault();
  });
}

// Projects and people: one change, applied once however often it is retried. With `team` it goes
// to Oner Cloud: a new project, who may see one, or a personal project moved there.
export async function organize(change: {action: 'project' | 'person' | 'access' | 'move'; [key: string]: unknown}) {
  const result = await post('/api/projects', {...change, operation: crypto.randomUUID()});
  await update();
  return result as {id?: string; name?: string};
}

// The person's own name or avatar. Signed in it changes in Oner Cloud, and the panel keeps the same on this computer.
export async function saveProfile(change: {action: 'me'; name: string} | {action: 'avatar'; image: string | null}) {
  const {account, avatar} = state.data!;
  await post('/api/projects', {...change, uuid: crypto.randomUUID(), operation: crypto.randomUUID(),
    ...(account ? {team: account.version} : {project: 'personal', previous: avatar?.revision ?? null})});
  images.postMessage('changed');
  await update();
}

export const context = (data: Data) => ({...data, drafts, save});
