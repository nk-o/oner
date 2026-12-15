export const kinds = ['task', 'bug', 'idea', 'document', 'reference'];
export const buckets = { work: 'Work', review: 'To sort', library: 'Library', history: 'History' };
export const statuses = ['Backlog', 'To do', 'In progress', 'Needs decision', 'Paused', 'Done', 'Canceled', 'Duplicate'];
export const isDocument = kind => kind === 'document' || kind === 'reference';
export const isMedia = name => typeof name === 'string' && /^[a-f0-9]{64}\.(png|jpg|webp|gif|mp4|webm|mov)$/.test(name);
