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
      file.localFile ? file.localFile === other.localFile : file.url === other.url));
    const privateMedia = projectMediaLinks(item.description).filter(ref => !ref.team);
    const teamMedia = privateMedia.length ? projectMediaLinks(confirmed.description) : [];
    return commentsShared && attachmentsShared && privateMedia.every(ref =>
      teamMedia.some(other => other.team && other.name === ref.name));
  }).map(item => item.uuid);
}
