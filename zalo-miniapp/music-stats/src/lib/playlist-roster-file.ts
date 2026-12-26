import { IOS_APP, MAC_APP } from '@/config';
import {
  readPlaylistRosterDiagnosticInNativeApp,
  readPlaylistRosterFileInNativeApp,
  readPlaylistRosterStatusInNativeApp,
  writePlaylistRosterDiagnosticInNativeApp,
  writePlaylistRosterFileInNativeApp,
} from './ios-bridge';

const FILE_PATH = 'music-stats/playlist-device-roster-v2.json';


const DIAGNOSTIC_PATH = 'music-stats/playlist-device-roster-v2.status.json';

export type PlaylistRosterFile = {
  version: 2;
  savedAt: number;
  generation: string;
  snapshot: unknown;
};
export type PlaylistRosterDiagnostic = {
  version: 1;
  at: number;
  stage: string;
  nativePlaylists?: number;
  candidatePlaylists?: number;
  exactMatches?: number;
  rawOverlap?: boolean;
  canonicalOverlap?: boolean;
  nameMatches?: number;
  contentPlaylistMatches?: number;
  contentIdentityOverlap?: number;
  contentIdentityCoverage?: number;
  branch?: string;
  accepted?: boolean;
  error?: string;
};

async function readNativeRoster(): Promise<PlaylistRosterFile | null> {
  if (!IOS_APP && !MAC_APP) return null;
  try {
    const text = await readPlaylistRosterFileInNativeApp();
    if (!text) return null;
    const parsed = JSON.parse(text);
    return parsed?.version === 2 && Number.isFinite(parsed.savedAt) && parsed.savedAt > 0
      && typeof parsed.generation === 'string' && parsed.snapshot && typeof parsed.snapshot === 'object'
      ? parsed as PlaylistRosterFile
      : null;
  } catch { return null; }
}

export async function readPlaylistRosterFile() {
  return await readNativeRoster();
}

export async function readPlaylistRosterStatus() {
  if (!IOS_APP && !MAC_APP) return null;
  try { return await readPlaylistRosterStatusInNativeApp(); }
  catch { return null; }
}

export async function writePlaylistRosterDiagnostic(value: Omit<PlaylistRosterDiagnostic,'version'|'at'>) {
  if (!IOS_APP && !MAC_APP) return false;
  let previous: Partial<PlaylistRosterDiagnostic> = {};
  try {
    try {
      const parsed = await readPlaylistRosterDiagnosticInNativeApp();
      if (parsed?.version === 1 && typeof parsed.stage === 'string') previous = parsed;
    } catch {}
    const diagnostic: PlaylistRosterDiagnostic = { ...previous, version: 1, at: Date.now(), ...value } as PlaylistRosterDiagnostic;
    return await writePlaylistRosterDiagnosticInNativeApp(diagnostic);
  } catch (error) {
    // Counts and booleans only: never include playlist or track names/IDs.
    console.warn('[playlist-roster]', JSON.stringify({stage:value.stage,nativePlaylists:value.nativePlaylists,
      candidatePlaylists:value.candidatePlaylists,exactMatches:value.exactMatches,nameMatches:value.nameMatches,
      contentPlaylistMatches:value.contentPlaylistMatches,contentIdentityOverlap:value.contentIdentityOverlap,
      contentIdentityCoverage:value.contentIdentityCoverage,rawOverlap:value.rawOverlap,
      canonicalOverlap:value.canonicalOverlap,accepted:value.accepted,
      error:error instanceof Error ? error.name : 'error'}));
    return false;
  }
}

/**
 * Keep the roster outside the large aggregate offline snapshot. The previous
 * file stays readable as a backup until the complete new JSON has moved into
 * place, so a killed WebView cannot turn a good roster into a partial file.
 */
export async function writePlaylistRosterFile(value: PlaylistRosterFile) {
  if (!IOS_APP && !MAC_APP) return false;
  if (value.version !== 2 || !Number.isFinite(value.savedAt) || value.savedAt <= 0
    || !value.generation || !value.snapshot || typeof value.snapshot !== 'object') return false;
  const data = JSON.stringify(value);
  const counts = value.snapshot && typeof value.snapshot === 'object'
    ? { candidatePlaylists: Array.isArray((value.snapshot as any).playlists) ? (value.snapshot as any).playlists.length : undefined }
    : {};
  await writePlaylistRosterDiagnostic({ stage: 'filesystem-temp-start', ...counts });
  try {
    const written = await writePlaylistRosterFileInNativeApp(data);
    if (!written) throw new Error('native playlist roster write failed');
  } catch (error) {
    await writePlaylistRosterDiagnostic({ stage: 'filesystem-temp-error', ...counts, error: error instanceof Error ? error.name : 'error' });
    throw error;
  }
  await writePlaylistRosterDiagnostic({ stage: 'filesystem-replace-ready', ...counts, accepted: true });
  return true;
}

export const PLAYLIST_ROSTER_FILE_PATH = FILE_PATH;
export const PLAYLIST_ROSTER_DIAGNOSTIC_PATH = DIAGNOSTIC_PATH;
