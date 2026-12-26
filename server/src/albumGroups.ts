import type { Env } from './index';

export const ALBUM_GROUPS_KEY = 'album_groups_v1';
const MAX_GROUPS = 100;
const MAX_EDITIONS = 20;
const MAX_TEXT = 300;
const MAX_BYTES = 100_000;

export type AlbumGroup = { artist: string; target: string; editions: string[] };
export type AlbumGroupSettings = { version: 1; groups: AlbumGroup[] };

const builtinGroups: AlbumGroup[] = [{
  artist: 'In Flames',
  target: 'The Jester Race',
  editions: ['The Jester Race (Black Ash-Inheritance Version)'],
}];

const text = (value: unknown) => typeof value === 'string' ? value.normalize('NFC').trim() : '';
export const albumGroupKey = (value: unknown) => text(value).toLocaleLowerCase();
const validText = (value: string) => !!value && value.length <= MAX_TEXT && !/[\u0000-\u001f]/.test(value);

export function normalizeAlbumGroupSettings(value: unknown): AlbumGroupSettings | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const source = value as { version?: unknown; groups?: unknown };
  if (source.version !== 1 || !Array.isArray(source.groups) || source.groups.length > MAX_GROUPS) return null;
  const groups: AlbumGroup[] = [];
  const sources = new Set<string>(), targets = new Set<string>();
  for (const raw of source.groups) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const row = raw as { artist?: unknown; target?: unknown; editions?: unknown };
    const artist = text(row.artist), target = text(row.target);
    if (!validText(artist) || !validText(target) || !Array.isArray(row.editions) || !row.editions.length || row.editions.length > MAX_EDITIONS) return null;
    const artistKey = albumGroupKey(artist), targetKey = `${artistKey}\u001f${albumGroupKey(target)}`;
    if (targets.has(targetKey) || sources.has(targetKey)) return null;
    const editions: string[] = [];
    for (const rawEdition of row.editions) {
      const edition = text(rawEdition), editionKey = `${artistKey}\u001f${albumGroupKey(edition)}`;
      if (!validText(edition) || editionKey === targetKey || sources.has(editionKey) || targets.has(editionKey)) return null;
      sources.add(editionKey);
      editions.push(edition);
    }
    targets.add(targetKey);
    groups.push({ artist, target, editions });
  }
  const normalized = { version: 1 as const, groups };
  return new TextEncoder().encode(JSON.stringify(normalized)).byteLength <= MAX_BYTES ? normalized : null;
}

export async function getAlbumGroupSettings(db: D1Database): Promise<AlbumGroupSettings> {
  const row = await db.prepare('SELECT value FROM settings WHERE key=?1').bind(ALBUM_GROUPS_KEY).first<{ value: string }>();
  if (!row?.value) return { version: 1, groups: [] };
  try { return normalizeAlbumGroupSettings(JSON.parse(row.value)) ?? { version: 1, groups: [] }; }
  catch { return { version: 1, groups: [] }; }
}

export function effectiveAlbumGroups(settings: AlbumGroupSettings): AlbumGroup[] {
  const persistedSources = new Set(settings.groups.flatMap(group => group.editions.map(edition => `${albumGroupKey(group.artist)}\u001f${albumGroupKey(edition)}`)));
  return [...builtinGroups.filter(group => group.editions.every(edition => !persistedSources.has(`${albumGroupKey(group.artist)}\u001f${albumGroupKey(edition)}`))), ...settings.groups];
}

export function canonicalAlbumFromGroups(groups: AlbumGroup[], artist: unknown, album: unknown): string {
  const safe = text(album), artistKey = albumGroupKey(artist), albumKey = albumGroupKey(album);
  const group = groups.find(row => albumGroupKey(row.artist) === artistKey && row.editions.some(edition => albumGroupKey(edition) === albumKey));
  return group?.target ?? safe;
}

const sqlLiteral = (value: string) => `'${value.replaceAll("'", "''")}'`;
/** SQL expression only; values have already passed the bounded settings validator. */
export function canonicalAlbumSQL(groups: AlbumGroup[], alias = 't'): string {
  return `CASE ${groups.map(group =>
    `WHEN lower(trim(COALESCE(${alias}.album_artist,${alias}.artist)))=lower(${sqlLiteral(group.artist)})
      AND lower(trim(${alias}.album)) IN (${group.editions.map(edition => `lower(${sqlLiteral(edition)})`).join(',')})
      THEN ${sqlLiteral(group.target)}`
  ).join(' ')} ELSE ${alias}.album END`;
}

async function store(db: D1Database, settings: AlbumGroupSettings) {
  await db.prepare('INSERT OR REPLACE INTO settings(key,value) VALUES(?1,?2)')
    .bind(ALBUM_GROUPS_KEY, JSON.stringify(settings)).run();
}

export async function addAlbumGroup(env: Env, input: unknown): Promise<{ settings?: AlbumGroupSettings; changed?: boolean; error?: string }> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: 'invalid album group' };
  const row = input as { artist?: unknown; target?: unknown; edition?: unknown };
  const artist = text(row.artist), target = text(row.target), edition = text(row.edition);
  if (![artist, target, edition].every(validText) || albumGroupKey(target) === albumGroupKey(edition)) return { error: 'invalid album group' };
  const current = await getAlbumGroupSettings(env.DB);
  const artistKey = albumGroupKey(artist), targetKey = albumGroupKey(target), editionKey = albumGroupKey(edition);
  const existingSource = effectiveAlbumGroups(current).find(group => albumGroupKey(group.artist) === artistKey && group.editions.some(value => albumGroupKey(value) === editionKey));
  if (existingSource) {
    if (albumGroupKey(existingSource.target) !== targetKey) return { error: 'album edition already belongs to another group' };
    return { settings: current, changed: false };
  }
  const targetIsSource = effectiveAlbumGroups(current).some(group => albumGroupKey(group.artist) === artistKey && group.editions.some(value => albumGroupKey(value) === targetKey));
  const sourceIsTarget = effectiveAlbumGroups(current).some(group => albumGroupKey(group.artist) === artistKey && albumGroupKey(group.target) === editionKey);
  if (targetIsSource || sourceIsTarget) return { error: 'album group cycle is not allowed' };
  const groups = current.groups.map(group => ({ ...group, editions: [...group.editions] }));
  const destination = groups.find(group => albumGroupKey(group.artist) === artistKey && albumGroupKey(group.target) === targetKey);
  if (destination) destination.editions.push(edition);
  else groups.push({ artist, target, editions: [edition] });
  const settings = normalizeAlbumGroupSettings({ version: 1, groups });
  if (!settings) return { error: 'invalid album group' };
  await store(env.DB, settings);
  return { settings, changed: true };
}

export async function deleteAlbumGroup(env: Env, artistValue: unknown, editionValue: unknown): Promise<{ settings?: AlbumGroupSettings; changed?: boolean; error?: string }> {
  const artist = text(artistValue), edition = text(editionValue);
  if (!validText(artist) || !validText(edition)) return { error: 'invalid album group' };
  const artistKey = albumGroupKey(artist), editionKey = albumGroupKey(edition), current = await getAlbumGroupSettings(env.DB);
  let changed = false;
  const groups = current.groups.flatMap(group => {
    if (albumGroupKey(group.artist) !== artistKey) return [group];
    const editions = group.editions.filter(value => {
      const remove = albumGroupKey(value) === editionKey;
      changed ||= remove;
      return !remove;
    });
    return editions.length ? [{ ...group, editions }] : [];
  });
  if (!changed) return { settings: current, changed: false };
  const settings = normalizeAlbumGroupSettings({ version: 1, groups });
  if (!settings) return { error: 'invalid album group' };
  await store(env.DB, settings);
  return { settings, changed: true };
}
