import { parentPort, workerData } from 'node:worker_threads';
import { changeConnection } from './workspace.mjs';

parentPort.postMessage(changeConnection(workerData));
