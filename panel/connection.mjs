import { parentPort, workerData } from 'node:worker_threads';
import { projects, uploadProjectMedia } from './projects.mjs';
import { privateImageRevision, projectImage } from './project-images.mjs';
import { submitProject, syncProjectWorkspace } from './project-sync.mjs';
import { changeConnection, repositoryPermissions, workspaceRoot } from './workspace.mjs';

const { path, body } = workerData;
const projectRead = () => {
  const imageRevision = privateImageRevision(workspaceRoot());
  const data = projects(undefined, body.activity, body.shared, body.scope);
  const warning = data.warning ?? (!data.items.length && !Object.keys(data.workspaces).length
    ? 'To see team tasks, connect a workspace in Settings → Team workspace.' : undefined);
  return { ...data, imageRevision, warning };
};
parentPort.postMessage(path === 'project-sync' ? syncProjectWorkspace(body.scope, body.version) :
  path === 'project-submit' ? submitProject(body) :
  path === 'project-media' ? uploadProjectMedia(body.binding, body.type, Buffer.from(body.bytes.buffer, body.bytes.byteOffset, body.bytes.byteLength)) :
  path === 'project-image' ? projectImage(body.path) :
  path === 'project-read' ? projectRead() :
  path === '/api/projects' ? projects(body) :
  path === '/api/permissions' ? repositoryPermissions(body) : changeConnection(body));
