// When the cron syncs Last.fm (Vietnam time). The trigger fires every hour; other hours do nothing.
// Native plays are primary. Last.fm is a fallback/reconciliation source, so four
// evenly-spaced runs per day are enough to discover listening outside the app.
// The app's sync button (POST /sync) works at any time.
const SYNC_HOURS = [0, 6, 12, 18];

export function isSyncHour(now = new Date()) {
  const vn = new Date(now.getTime() + 7 * 3600 * 1000 + 5 * 60 * 1000); // +5 min: a late trigger still counts
  return SYNC_HOURS.includes(vn.getUTCHours());
}
