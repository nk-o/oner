import { parentPort, workerData } from 'node:worker_threads';
import { projects } from './projects.mjs';
import { submitProject, syncProjectWorkspace } from './project-sync.mjs';
import { changeConnection, repositoryPermissions } from './workspace.mjs';

const { path, body } = workerData;
parentPort.postMessage(path === 'project-sync' ? syncProjectWorkspace(body.scope, body.version) :
  path === 'project-submit' ? submitProject(body) :
  path === 'project-read' ? projects(undefined, body.activity, body.shared, body.scope) :
  path === '/api/projects' ? projects(body) :
  path === '/api/permissions' ? repositoryPermissions(body) : changeConnection(body));
