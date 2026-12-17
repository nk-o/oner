import { closed, homeBucket, isDocument, relatedItem } from '../ui/project-model.mjs';

const archiveAge = 30 * 24 * 60 * 60 * 1000;

// Versions before the archive refuse a whole team file over an unknown bucket or edit field, so the
// archive keeps its old name there and closing dates sit in `changes.archive`, beside the edits.
export const isStoredBucket = bucket => ['work', 'review', 'library', 'history'].includes(bucket);
export const storedBucket = bucket => bucket === 'archive' ? 'history' : bucket;

const closingDate = item => item.closedAt ?? item.completedAt ?? item.canceledAt ?? item.updatedAt;

export function archiveState(item, edit, mark) {
  return {
    closedAt: mark?.closedAt ?? (edit.status ? edit.updatedAt : closingDate(item)),
    archivedAt: edit.bucket === 'history' ? edit.updatedAt : edit.bucket || edit.status ? null : item.archivedAt,
    restored: mark ? mark.restored : item.restored,
  };
}

export function archiveMark(item, patch, at) {
  if (!closed({ ...item, ...patch, statusType: patch.status ? null : item.statusType })) return;
  if (!closed(item)) return { closedAt: at };
  const restored = patch.bucket !== 'archive' && (item.restored || Boolean(patch.bucket) && item.bucket === 'archive');
  return { closedAt: item.closedAt, ...(restored && { restored }) };
}

export function fileRecords(items, now = Date.now()) {
  const parents = new Set(items.filter(item => item.parentId && !closed(item) && !item.archivedAt)
    .map(item => relatedItem(items, item.parentId, item)));
  return items.map(item => {
    const closedAt = closed(item) ? closingDate(item) : undefined;
    const openSubtasks = parents.has(item) || undefined;
    const old = !isDocument(item.kind) && !item.restored && now - Date.parse(closedAt) >= archiveAge;
    const bucket = !openSubtasks && (item.archivedAt || old) ? 'archive'
      : ['history', 'archive'].includes(item.bucket) ? homeBucket(item.kind) : item.bucket;
    return { ...item, bucket, closedAt, openSubtasks };
  });
}
