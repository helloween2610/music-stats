import { loadLocalStarUpInputsInNativeApp } from './ios-bridge';
import { loadLocalStarUpPlaylistSnapshot } from './playlists';
import {
  applyStarUpPlaylists, findStarUpCandidates,
  type StarUpCandidateInput, type StarUpPlaylistSnapshot,
} from '../../../../shared/star-up';

type LocalStarUpInputs = { asOf?: string; rows?: StarUpCandidateInput[] };

/**
 * Build the Star Up page entirely from the native SQLite mirror. Playlist
 * rules are loaded by the local-only projection owned by playlists.ts; this
 * function deliberately returns null rather than silently omitting those
 * rules when that projection is not ready.
 */
export async function loadLocalStarUp(options: {asOf: string; lastfmFrom: string}) {
  const [input, snapshot] = await Promise.all([
    loadLocalStarUpInputsInNativeApp(options) as Promise<LocalStarUpInputs | null>,
    loadLocalStarUpPlaylistSnapshot() as Promise<StarUpPlaylistSnapshot | null>,
  ]);
  if (!input || !Array.isArray(input.rows) || !snapshot) return null;
  const asOf = input.asOf || options.asOf;
  const rows = findStarUpCandidates(applyStarUpPlaylists(input.rows, snapshot), asOf);
  return {
    asOf,
    source: 'Baseline + Last.fm',
    rule_version: 'marvis-bounded-v2',
    total: rows.length,
    rows,
    limitations: ['Suggest Less is available only when present in library metadata; Marvis Limit & Sort is not reproduced.'],
    playlist_snapshot_at: snapshot.exportedAt || null,
  };
}
