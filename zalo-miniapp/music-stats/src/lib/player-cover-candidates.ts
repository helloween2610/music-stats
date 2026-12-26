import {canonicalAlbum} from './album-groups';
import type {NativePlayerSemanticTrack} from './native-player-presentation';
export type PlayerCovers = {tracks?:Record<string,string>;albums?:Record<string,string>};
export function playerCoverCandidates(covers:PlayerCovers|undefined, track:{trackID?:string;album:string;artist?:string;subtitle?:string;albumArtist?:string}, semantic?:NativePlayerSemanticTrack) {
  const byAlbum=(artist:string|undefined,album:string|undefined)=>{
    if(!artist||!album)return [];
    return [covers?.albums?.[`${artist}\u001f${album}`],covers?.albums?.[`${artist}\u001f${canonicalAlbum(artist,album)}`]];
  };
  return [...new Set([
    covers?.tracks?.[track.trackID||''],covers?.tracks?.[semantic?.libraryTrackId||''],covers?.tracks?.[semantic?.id||''],
    ...byAlbum(track.albumArtist||track.artist||track.subtitle,track.album),
    ...byAlbum(semantic?.album_artist||semantic?.artist,semantic?.album),
    semantic?.img,
  ].filter((url):url is string=>!!url))];
}

