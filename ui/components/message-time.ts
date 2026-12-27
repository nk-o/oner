const clock = new Intl.DateTimeFormat('en-GB', {hour: '2-digit', minute: '2-digit'});
const day = new Intl.DateTimeFormat('en', {month: 'short', day: 'numeric'});
const fullDay = new Intl.DateTimeFormat('en', {month: 'short', day: 'numeric', year: 'numeric'});

export function messageTime(iso: string, now = new Date()): string {
  const date = new Date(iso);
  if (!iso || isNaN(date.getTime())) return '';
  const time = clock.format(date);
  if (date.toDateString() === now.toDateString()) return time;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday ' + time;
  return (date.getFullYear() === now.getFullYear() ? day : fullDay).format(date) + ' ' + time;
}

export function closeInTime(previous: string, current: string): boolean {
  if (!previous || !current) return false;
  const start = new Date(previous), end = new Date(current);
  const gap = end.getTime() - start.getTime();
  return gap >= 0 && gap <= 120_000 && start.toDateString() === end.toDateString();
}
