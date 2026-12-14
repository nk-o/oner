import { parentPort, workerData } from 'node:worker_threads';
import { changeConnection, repositoryPermissions } from './workspace.mjs';

parentPort.postMessage(workerData.path === '/api/permissions' ? repositoryPermissions(workerData.body) : changeConnection(workerData.body));
