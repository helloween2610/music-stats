import { loadAppleDetail } from './discovery';
import { openLocalLibraryMusicInNativeApp, openAppleMusicInNativeApp } from './ios-bridge';
import { BROWSER_PREVIEW } from '../config';

type Song = { trackId: string; title: string; artist: string; album?: string; storeId?: string; persistentId?: string };
const pending = new Set<string>();

export async function openAppleMusicSong(song: Song, notify: (message: string) => void): Promise<void> {
  if (pending.has(song.trackId)) return;
  pending.add(song.trackId);
  try {
    if (await openLocalLibraryMusicInNativeApp(song)) return;
    const storeId = String(song.storeId || '');
    const url = /^[1-9]\d*$/.test(storeId)
      ? `https://music.apple.com/vn/song/${storeId}`
      : (await loadAppleDetail({kind:'song',trackId:song.trackId,title:song.title,artist:song.artist,album:song.album})).url;
    if (BROWSER_PREVIEW || !await openAppleMusicInNativeApp(url)) window.open(url, '_blank', 'noopener,noreferrer');
  } catch (error) {
    if (await openLocalLibraryMusicInNativeApp(song, false)) return;
    notify(error instanceof Error ? error.message : 'Chưa mở được bài này trên Apple Music.');
  } finally {
    pending.delete(song.trackId);
  }
}
