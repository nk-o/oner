import { parentPort, workerData } from 'node:worker_threads';
import { projects, uploadProjectMedia } from './projects.mjs';
import { privateImageRevision, projectImage } from './project-images.mjs';
import { submitProject, syncProjectWorkspace } from './project-sync.mjs';
import { changeConnection, repositoryPermissions, workspaceRoot } from './workspace.mjs';

const { path, body } = workerData;
const projectRead = () => {
  const imageRevision = privateImageRevision(workspaceRoot());
  return { ...projects(undefined, body.activity, body.shared, body.scope), imageRevision };
};
parentPort.postMessage(path === 'project-sync' ? syncProjectWorkspace(body.scope, body.version) :
  path === 'project-submit' ? submitProject(body) :
  path === 'project-media' ? uploadProjectMedia(body.binding, body.type, Buffer.from(body.bytes.buffer, body.bytes.byteOffset, body.bytes.byteLength)) :
  path === 'project-image' ? projectImage(body.path) :
  path === 'project-read' ? projectRead() :
  path === '/api/projects' ? projects(body) :
  path === '/api/permissions' ? repositoryPermissions(body) : changeConnection(body));
