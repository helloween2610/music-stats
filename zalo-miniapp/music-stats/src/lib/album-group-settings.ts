import {API_BASE,API_TOKEN} from '@/config';
import {getFresh,invalidate,postJson} from './api';
import {albumGroupSettings,configureAlbumGroups,normalizeAlbumGroupSettings,type AlbumGroupSettings} from './album-groups';
import {cacheScope} from './last-good';

const STORAGE_KEY=cacheScope(API_BASE,API_TOKEN)+':album-groups-v1';

function storage():Storage|undefined { try{return window.localStorage;}catch{return undefined;} }
function persist(settings:AlbumGroupSettings) { try{storage()?.setItem(STORAGE_KEY,JSON.stringify(settings));}catch{} }

// Album groups change the identity of album aggregates, but not the underlying
// library rows or metadata pages. Refresh only payloads whose server/native SQL
// groups by album; invalidate() still notifies derived client views so artist,
// album and playlist projections rebuild from their existing raw rows.
export function albumGroupCachePath(path:string) {
  const pathname=path.split('?',1)[0];
  return pathname==='/charts/albums'
    || pathname==='/history/albums'
    || pathname==='/history/albums-summary'
    || pathname==='/overview';
}

export function hydrateCachedAlbumGroups() {
  try {
    const raw=storage()?.getItem(STORAGE_KEY);
    if(raw)configureAlbumGroups(JSON.parse(raw));
  } catch {}
  return albumGroupSettings();
}

export function applyAlbumGroupSettings(value:unknown) {
  const settings=normalizeAlbumGroupSettings(value);
  const changed=configureAlbumGroups(settings);
  persist(settings);
  if(changed)invalidate(albumGroupCachePath);
  return settings;
}

export async function refreshAlbumGroups() {
  const response=await getFresh('/settings/album-groups');
  return applyAlbumGroupSettings(response);
}

export async function mergeAlbumEdition(input:{artist:string;target:string;edition:string}) {
  const result=await postJson('/settings/album-groups',input);
  if(result.status===200&&result.data?.settings)applyAlbumGroupSettings(result.data.settings);
  return result;
}

hydrateCachedAlbumGroups();
