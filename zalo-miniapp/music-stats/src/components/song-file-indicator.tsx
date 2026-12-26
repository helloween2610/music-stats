import {useSongFileAvailable, type FileTrack} from '@/lib/song-file-availability';

export function SongFileIndicator({track}: {track: FileTrack}) {
  const vu = useSongFileAvailable(track);
  if (!vu) return null;
  return <span className="song-file-indicator" style={{color: 'var(--meta-gray)', opacity: 1}} role="img" aria-label="Có file VU">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.5 21h9" transform="rotate(-45 12 21)"/></svg>
  </span>;
}
