import { parentPort, workerData } from 'node:worker_threads';
import { projects } from './projects.mjs';
import { changeConnection, repositoryPermissions } from './workspace.mjs';

const { path, body } = workerData;
parentPort.postMessage(path === '/api/projects' ? projects(body) :
  path === '/api/permissions' ? repositoryPermissions(body) : changeConnection(body));
