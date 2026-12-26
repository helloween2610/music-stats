export const DETAIL_AMBIENT_PREPARE_EVENT='stats-detail-ambient-prepare';

export function detailAmbientSource(screen:string,vm:any) {
  if(screen==='album')return vm?.album?.img
    || vm?.album?.tracks?.find?.((track:any)=>track?.img)?.img
    || vm?.album?.songs?.find?.((track:any)=>track?.img)?.img || '';
  if(screen==='artist')return vm?.artist?.img
    || vm?.artist?.albums?.find?.((album:any)=>album?.img)?.img
    || vm?.artist?.allSongs?.find?.((track:any)=>track?.img)?.img || '';
  return '';
}

export function shortcutDetailAmbientSource(kind:'artist'|'album',entity:any,artwork:any) {
  if(kind==='artist')return artwork?.artists?.[entity?.artist] || entity?.image || '';
  const artist=entity?.albumArtist || entity?.artist || '';
  return artwork?.albums?.[`${artist}\u001f${entity?.album || ''}`] || entity?.image || '';
}

export function prepareDetailAmbientNavigation(routeKey:string,source:string) {
  if(typeof window==='undefined'||!routeKey||!source)return;
  window.dispatchEvent(new CustomEvent(DETAIL_AMBIENT_PREPARE_EVENT,{detail:{routeKey,source}}));
}
