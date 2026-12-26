export type PresentationSettings = {
  interfacePreferences: Record<string, unknown>;
  appearancePreferences: Record<string, unknown>;
  updatedAt?: string;
};

export const PRESENTATION_SETTINGS_KEY = 'presentation_preferences_v1';
const MAX_SETTINGS_BYTES = 250_000;

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;

export function normalizePresentationSettings(value: unknown): PresentationSettings | null {
  const source = record(value);
  if (!source) return null;
  const interfacePreferences = record(source.interfacePreferences);
  const appearancePreferences = record(source.appearancePreferences);
  if (!interfacePreferences || !appearancePreferences) return null;
  const normalized: PresentationSettings = {
    interfacePreferences,
    appearancePreferences,
    updatedAt: typeof source.updatedAt === 'string' ? source.updatedAt : undefined,
  };
  return new TextEncoder().encode(JSON.stringify(normalized)).byteLength <= MAX_SETTINGS_BYTES ? normalized : null;
}

export async function getPresentationSettings(db: D1Database): Promise<PresentationSettings | null> {
  const row = await db.prepare('SELECT value FROM settings WHERE key=?1').bind(PRESENTATION_SETTINGS_KEY).first<{value: string}>();
  if (!row?.value) return null;
  try { return normalizePresentationSettings(JSON.parse(row.value)); }
  catch { return null; }
}

export async function savePresentationSettings(db: D1Database, input: unknown): Promise<PresentationSettings | null> {
  const normalized = normalizePresentationSettings(input);
  if (!normalized) return null;
  const settings: PresentationSettings = { ...normalized, updatedAt: new Date().toISOString() };
  await db.prepare('INSERT OR REPLACE INTO settings(key,value) VALUES(?1,?2)')
    .bind(PRESENTATION_SETTINGS_KEY, JSON.stringify(settings)).run();
  return settings;
}
