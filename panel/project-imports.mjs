import { mediaPath } from '../ui/project-model.mjs';
import { projectMediaLinks } from './project-media.mjs';

export function pilotCopiesInTeam(imported, shared, edits) {
  if (!shared?.length) return [];
  const byUuid = new Map(shared.map(item => [item.uuid, item]));
  const localEdits = new Set(edits.filter(edit => !edit.scope).map(edit => edit.uuid));
  return imported.filter(item => {
    const confirmed = byUuid.get(item.uuid);
    if (!confirmed || localEdits.has(item.uuid)) return false;
    const commentsShared = item.comments.every(comment => confirmed.comments.some(other =>
      comment.author === other.author && comment.body === other.body));
    const attachmentsShared = item.attachments.every(file => confirmed.attachments?.some(other =>
      file.url === other.url && mediaPath({}, file.localFile, file.mediaScope) ===
        mediaPath(confirmed, other.localFile, other.mediaScope)));
    return commentsShared && attachmentsShared && !projectMediaLinks(item.description).some(ref => !ref.team);
  }).map(item => item.uuid);
}
