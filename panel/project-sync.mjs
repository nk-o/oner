import { projectScope, teamConnections, validScope } from './project-catalog.mjs';
import { decodeImage, imageAction } from './project-images.mjs';
import { projectJournal, validSubmissionBody } from './project-journal.mjs';
import { submissionDigest } from './project-storage.mjs';
import { changed, projects, refreshProjects, requestId, validateSubmission } from './projects.mjs';
import { workspaceRoot } from './workspace.mjs';

export const syncInterval = 15_000;
const maxBackoff = 60_000;

const invalid = { status: 400, reason: 'invalid', error: 'Invalid submitted change.' };
const outdated = { status: 409, reason: 'invalid', error: 'The submitted change already changed. Review it again.' };
const sameSubmission = (entry, body) => entry?.digest === submissionDigest(body);
const publicEntry = ({ scope, id, value: { state, body, result } }) => ({
  scope, id, state, team: body.team, operation: body.operation, uuid: body.uuid, project: body.project, action: body.action,
  ...(state !== 'confirmed' ? { body: imageAction(body.action) ? { ...body, image: undefined } : body, result } : {}),
});
function finished(entry, state, result) {
  const { operation, uuid, project, team, action, changes } = entry.body;
  const savedFields = state === 'confirmed' && action === 'edit' ? Object.keys(changes) : undefined;
  return { ...entry, state, body: { operation, uuid, project, team, action }, result, savedFields };
}

function dismissSuperseded(edits) {
  const saved = new Map();
  for (const { value: { savedFields, body, createdAt } } of edits) {
    for (const field of savedFields ?? []) {
      const key = JSON.stringify([body.team, body.uuid, field]);
      saved.set(key, Math.max(saved.get(key) ?? -Infinity, createdAt));
    }
  }
  for (const entry of edits) {
    const { state, body, createdAt } = entry.value;
    if (state !== 'blocked') continue;
    const fields = Object.keys(body.changes);
    if (fields.length && fields.every(field => saved.get(JSON.stringify([body.team, body.uuid, field])) > createdAt)) {
      const dismissed = finished(entry.value, 'dismissed');
      if (entry.save(dismissed)) entry.value = dismissed;
    }
  }
}

export function projectSubmissions(damaged) {
  const workspace = workspaceRoot();
  return [projectJournal(workspace), projectJournal(workspace, 'images')]
    .flatMap(journal => journal.entries(undefined, damaged))
    .sort((a, b) => a.value.createdAt - b.value.createdAt)
    .filter(entry => entry.value.state !== 'dismissed').map(publicEntry);
}

export function submitProject(input) {
  const workspace = workspaceRoot();
  const { replace, replacesOperation, ...body } = input;
  const scope = projectScope(body.project);
  if (!scope || !validSubmissionBody(body, scope) ||
      replace !== undefined && (!requestId(replace) || !requestId(replacesOperation))) return invalid;
  if (imageAction(body.action) && (body.scope !== undefined && body.scope !== scope ||
      body.image !== null && !decodeImage(body.image))) return invalid;
  const image = imageAction(body.action);
  const journal = projectJournal(workspace, image ? 'images' : undefined);
  const other = projectJournal(workspace, image ? undefined : 'images');
  const entryId = replace ?? body.operation;
  if ([...new Set([entryId, body.operation])].some(id => other.entry(scope, id).value)) return outdated;
  const entry = journal.entry(scope, entryId);
  const previous = entry.value;
  if (previous?.body.operation === body.operation) {
    return sameSubmission(previous, body) ? publicEntry(entry) : outdated;
  }
  if (replace && (!previous || previous.body.operation !== replacesOperation || previous.state !== 'conflict' ||
      previous.body.uuid !== body.uuid || previous.body.project !== body.project ||
      previous.body.team !== body.team || previous.body.action !== body.action)) return outdated;
  if (!replace && previous) return outdated;
  const result = validateSubmission(workspace, teamConnections(workspace).get(scope), body);
  if (result?.status === 400) return result;
  const value = { body, digest: submissionDigest(body), state: result ? 'blocked' : 'pending', createdAt: Date.now(), ...(result && { result }) };
  if (entry.save(value)) return publicEntry({ ...entry, value });
  const latest = journal.entry(scope, entry.id);
  return sameSubmission(latest.value, body) ? publicEntry(latest) : outdated;
}

export function resolveProjectSubmission({ action, scope, id, operation }) {
  if (!validScope.test(scope ?? '') || !requestId(id) || !requestId(operation)) return invalid;
  const workspace = workspaceRoot();
  const entry = [projectJournal(workspace), projectJournal(workspace, 'images')]
    .map(journal => journal.entry(scope, id)).find(candidate => candidate.value?.body.operation === operation);
  if (!entry) return outdated;
  if (action === 'dismiss' && entry.value?.state === 'dismissed') return {};
  if (entry.value?.body.operation !== operation || !['conflict', 'blocked'].includes(entry.value?.state)) return outdated;
  if (action === 'dismiss') return entry.save(finished(entry.value, 'dismissed')) ? {} : outdated;
  if (entry.value.state !== 'blocked') return outdated;
  const { body } = entry.value;
  const problem = validateSubmission(workspace, teamConnections(workspace).get(scope), body);
  if (problem) return problem;
  const value = { ...entry.value, state: 'pending', result: undefined };
  return entry.save(value) ? publicEntry({ ...entry, value }) : outdated;
}

export function syncProjectWorkspace(scope, version) {
  const workspace = workspaceRoot();
  const connections = teamConnections(workspace);
  const connection = connections.get(scope);
  const damaged = new Set();
  const records = projectJournal(workspace).entries(scope, damaged);
  const images = projectJournal(workspace, 'images').entries(scope, damaged);
  const pending = [...records, ...images].filter(entry => entry.value.state === 'pending')
    .sort((a, b) => a.value.createdAt - b.value.createdAt);
  if (damaged.size) return { state: 'blocked' };
  const edits = records.filter(entry => entry.value.body.action === 'edit');
  dismissSuperseded(edits);
  const entry = pending[0];
  if (!entry) {
    const result = refreshProjects(connection, version);
    return { state: result.status === 503 ? 'offline' : result.status ? 'blocked' : 'current' };
  }
  const { body } = entry.value;
  const result = validateSubmission(workspace, connection, body) ?? projects(body);
  if (result.status === 503) return { state: 'offline' };
  const state = result.conflicts ? 'conflict' : result.status ? 'blocked' : 'confirmed';
  const value = state === 'confirmed' ? finished(entry.value, state, result) : { ...entry.value, state, result };
  if (entry.save(value) && value.savedFields) {
    entry.value = value;
    dismissSuperseded(edits);
  }
  return { state: 'current', more: pending.length > 1 || state !== 'confirmed' };
}

// Each worker owns one operation at a time. Scheduling and backoff never run on the Git worker.
export function createProjectSync(run) {
  const jobs = new Map();
  let running = 0;
  function pump() {
    const now = Date.now();
    for (const [scope, job] of [...jobs].sort((a, b) => a[1].due - b[1].due)) {
      if (running >= 4) break;
      if (job.running || job.due > now) continue;
      const { version } = job;
      job.running = true;
      running++;
      run(scope, version).catch(() => ({ state: 'offline' })).then(({ state, more }) => {
        running--;
        job.running = false;
        if (job.version !== version) {
          job.due = Date.now();
        } else {
          job.state = state;
          job.changedAt = Date.now();
          job.failures = state === 'offline' ? job.failures + 1 : 0;
          const delay = state === 'offline' ? Math.min(2000 * 2 ** (job.failures - 1), maxBackoff) : syncInterval;
          job.due = more || job.interrupted && state === 'current' ? Date.now()
            : state === 'blocked' ? Infinity : job.changedAt + delay;
          job.interrupted = false;
        }
        pump();
      });
    }
  }
  const timer = setInterval(pump, 1000).unref();
  return {
    kick(scope, version, submit = false) {
      if (!validScope.test(scope ?? '') || !validScope.test(version ?? '')) return invalid;
      const job = jobs.get(scope);
      if (!job) jobs.set(scope, { version, due: 0, failures: 0 });
      else if (job.version !== version || submit || job.state === 'blocked' || !job.changedAt || Date.now() - job.changedAt >= 1000) {
        job.version = version;
        job.due = 0;
        if (submit && job.running) job.interrupted = true;
      }
      pump();
      return {};
    },
    states: () => Object.fromEntries([...jobs].map(([scope, { state, changedAt }]) => [scope, { state, changedAt }])),
    close: () => clearInterval(timer),
  };
}
