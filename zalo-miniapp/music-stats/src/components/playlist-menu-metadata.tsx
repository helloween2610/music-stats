import {useEffect,useState} from 'react';
import {loadPlaylistSnapshot,sharedPlaylistLastPlayed,type Playlist,type PlaylistSnapshot} from '@/lib/playlists';
import {collectionMetadata,collectionDurationTone,addedTone,durationLabel,type MetaItem} from '@/lib/metadata';
import {vnToday,fmtWhen} from '@/lib/fmt';
import {MusicMetadata} from './music-metadata';
import {PlaylistName} from './playlist-name';

export function PlaylistMenuMetadata({playlist,review=false,forceShuffle=false}:{playlist:Playlist;review?:boolean;forceShuffle?:boolean}) {
  const [snapshot,setSnapshot]=useState<PlaylistSnapshot|null>(null);
  useEffect(()=>{let active=true;void loadPlaylistSnapshot().then(value=>{if(active)setSnapshot(value);}).catch(()=>{});return()=>{active=false;};},[playlist.id]);
  const tracks=playlist.items.flatMap(id=>snapshot?.tracks[id]?[snapshot.tracks[id]]:[]);
  const seconds=tracks.reduce((sum,t)=>sum+(Number(t.duration)||0),0);
  const source=snapshot?.playlists.find(row=>row.id===playlist.id)||playlist;
  const lastPlayed=sharedPlaylistLastPlayed(source)/1000;
  const recency:MetaItem[]=lastPlayed>0?collectionMetadata({totalTracks:playlist.items.length,listened:0,lastPlayed},vnToday(),true).filter(item=>item.title==='Lần nghe cuối'):[{title:'Lần nghe cuối',text:'-',tone:'gray'}];
  const dateLabel=(value?:string)=>value?fmtWhen(value).split(',')[0].replace(/(\d{2}\/\d{2}\/)\d{2}(\d{2})/,'$1$2'):'—';
  const dates:MetaItem[]=[
    {text:`+ ${dateLabel(source.dateAdded||source.dateCreated)}`,title:'Ngày thêm playlist',tone:addedTone(source.dateAdded||source.dateCreated||'',vnToday())},
    ...recency,
  ];
  const metadata:MetaItem[]=[{text:`${playlist.items.length}♪`,title:'Số bài',tone:'gray'},...(seconds>0?[{text:seconds>=3600?`${Math.floor(seconds/3600)}h ${Math.floor(seconds%3600/60)}m`:durationLabel(seconds),title:'Độ dài playlist',tone:collectionDurationTone(seconds)}]:[]),...dates];
  return <span className="playlist-menu-heading-copy">
    <span className="shortcut-song-label">Playlist</span>
    <span className="playlist-menu-title-row"><strong className="shortcut-song-title"><PlaylistName playlistId={playlist.id} name={playlist.name} wrap={false}/></strong></span>
    {(playlist.folder||playlist.path||playlist.description?.trim())&&<span className="playlist-menu-description-row">
      {(playlist.folder||playlist.path)&&<span className="playlist-menu-folder" title={playlist.folder||playlist.path} aria-label={`Thư mục: ${playlist.folder||playlist.path}`}>{playlist.folder||playlist.path}</span>}
      {playlist.description?.trim()&&<span className="playlist-menu-description">{playlist.description}</span>}
    </span>}
    <MusicMetadata items={metadata}/>
  </span>;
}
