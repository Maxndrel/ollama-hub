/** "just now", "5 min ago", "2 h ago", "3 d ago". */
export function timeAgo(from: number, now: number = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - from) / 1000));
  if (seconds < 45) {
    return "just now";
  }
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) {
    return `${String(minutes)} min ago`;
  }
  const hours = Math.round(minutes / 60);
  if (hours < 24) {
    return `${String(hours)} h ago`;
  }
  return `${String(Math.round(hours / 24))} d ago`;
}
