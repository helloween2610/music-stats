import { postJson } from './api';
import { loadPlaylistSnapshot, type Playlist } from './playlists';
import { refreshCustomPlaylistCover } from './playlist-cover-artwork';

function counts(values:string[],limit:number){
  const map=new Map<string,number>();for(const value of values)if(value)map.set(value,(map.get(value)||0)+1);
  return [...map].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0],'vi')).slice(0,limit).map(([value])=>value);
}

export async function generateAndAssignPlaylistCover(playlist:Playlist){
  const snapshot=await loadPlaylistSnapshot();
  const tracks=playlist.items.flatMap(id=>snapshot.tracks[id]?[snapshot.tracks[id]]:[]);
  const evidence={playlistName:playlist.name,trackCount:playlist.items.length,
    artists:counts(tracks.map(track=>track.albumArtist||track.artist||''),12),
    albums:counts(tracks.map(track=>track.album||''),12),
    tracks:tracks.slice(0,30).map(track=>({title:track.title,artist:track.albumArtist||track.artist||'',album:track.album||'',year:String(track.year||''),genre:''})),
  };
  const generated=await postJson('/playlist-covers/generate',evidence,{timeoutMs:240000});
  if(generated.status!==200){
    if(generated.code==='openrouter_not_configured')throw new Error('Chưa cấu hình OpenRouter cho server.');
    if(generated.code==='openrouter_credit_required')throw new Error('OpenRouter cần số dư trên 1 USD để tạo ảnh.');
    if(generated.status==='timeout')throw new Error('Tạo ảnh quá lâu. Hãy thử lại.');
    throw new Error(generated.data?.message||'Chưa tạo được cover từ OpenRouter.');
  }
  const key=String(generated.data?.key||''),updatedAt=String(generated.data?.updatedAt||'');
  if(!key||!updatedAt)throw new Error('Cover đã tạo nhưng server chưa xác nhận lưu ảnh.');
  await refreshCustomPlaylistCover(playlist.name,key,updatedAt);
  return {prompt:String(generated.data.prompt||''),model:String(generated.data.imageModel||''),costUsd:Number(generated.data.costUsd)||undefined};
}
