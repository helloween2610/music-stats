import type { Playlist, PlaylistSnapshot } from './playlists';

// Keep random filler order stable across playback-driven renders in this session.
const fillerPriority = new Map<string, number>();
function randomPriority(id: string) {
  if (!fillerPriority.has(id)) fillerPriority.set(id, Math.random());
  return fillerPriority.get(id)!;
}

// Related means shared songs first, then shared artists; folder alone is not evidence.
export function relatedPlaylists(current: Playlist, data: PlaylistSnapshot, eligible: (playlist: Playlist) => boolean, hasCover: (playlist: Playlist) => boolean, options: {fillers?:boolean; songsOnly?:boolean} = {}) {
  const artists = (playlist: Playlist) => new Set(playlist.items.flatMap(id => {
    const track = data.tracks[id];
    const artist = (track?.artist || track?.albumArtist || '').normalize('NFC').trim().toLocaleLowerCase();
    return artist ? [artist] : [];
  }));
  const songs = new Set(current.items), currentArtists = artists(current);
  const seen = new Set([current.id]);
  const candidates = data.playlists.filter(p => {
    if (p.items.length < 5 || seen.has(p.id) || /^(?:M_|N_|A_)/i.test(p.name.trim()) || /^Test$/i.test(p.name.trim()) || !eligible(p)) return false;
    seen.add(p.id);
    return true;
  });
  const related = candidates.map(playlist => ({
    playlist,
    songs: [...new Set(playlist.items)].filter(id => songs.has(id)).length,
    artists: [...artists(playlist)].filter(artist => currentArtists.has(artist)).length,
  })).filter(row => row.songs || !options.songsOnly && row.artists)
    .sort((a,b) => b.songs-a.songs || b.artists-a.artists || a.playlist.name.localeCompare(b.playlist.name, 'vi'))
    .slice(0,12).map(row => row.playlist);
  if(options.fillers===false)return related;
  const chosen = new Set(related.map(p => p.id));
  const fillers = candidates.filter(p => !chosen.has(p.id) && hasCover(p))
    .map(playlist => ({playlist, priority:randomPriority(playlist.id)}))
    .sort((a,b) => a.priority-b.priority)
    .slice(0,12-related.length).map(row => row.playlist);
  return [...related,...fillers];
}
