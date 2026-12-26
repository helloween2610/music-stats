// Keep the cached artwork map keyed by its canonical server URL. Only the
// album hero asks Last.fm's image CDN for a larger rendition; compact song
// rows keep the original URL and therefore add no per-row network work.
export function albumHeroArtworkUrl(value: unknown): string {
  const source=typeof value==='string'?value:'';
  if(!source)return '';
  return source.replace(
    /^(https:\/\/lastfm-img\.freetls\.fastly\.net\/i\/u\/)300x300(\/[^?#]+(?:[?#].*)?)$/i,
    '$1'+'600x600'+'$2',
  );
}
