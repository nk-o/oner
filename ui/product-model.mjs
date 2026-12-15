export const kinds = ['task', 'bug', 'idea', 'document', 'reference'];
export const buckets = { work: 'Work', review: 'To sort', library: 'Library', history: 'History' };
export const statuses = ['Backlog', 'To do', 'In progress', 'Paused', 'Done', 'Canceled', 'Duplicate'];
export const isDocument = kind => kind === 'document' || kind === 'reference';
