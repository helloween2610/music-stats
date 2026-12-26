// SQLite creation timestamps are UTC without a suffix; local notices use ISO.
// Keep Vietnam calendar grouping independent of the device timezone.
export function notificationCreatedTime(createdAt:string|undefined,fallback=''):string {
  if(!createdAt)return fallback;
  const iso=createdAt.trim().replace(' ','T');
  const millis=Date.parse(/[zZ]$|[+-]\d{2}:?\d{2}$/.test(iso)?iso:iso+'Z');
  return Number.isFinite(millis)?new Date(millis+7*3600000).toISOString().slice(0,19)+'+07:00':fallback;
}
