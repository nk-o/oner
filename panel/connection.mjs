import { parentPort, workerData } from 'node:worker_threads';
import { products } from './products.mjs';
import { changeConnection, repositoryPermissions } from './workspace.mjs';

const { path, body } = workerData;
parentPort.postMessage(path === '/api/products' ? products(body) :
  path === '/api/permissions' ? repositoryPermissions(body) : changeConnection(body));
