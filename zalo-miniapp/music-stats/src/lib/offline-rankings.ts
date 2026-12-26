import {getSavedData, lastGood} from './api';
import {savedArtistBoard, validResponse} from './last-good';

let preparing: Promise<void> | undefined;
// Seed missing current boards once, sequentially. Saved data is not refreshed here;
// normal screen revision checks remain responsible for freshness.
export function prepareOfflineRankings(): Promise<void> {
  if (preparing) return preparing;
  preparing = (async () => {
    const paths = [
      '/artists/alltime?sort=hours&limit=100',
      '/artists/alltime?sort=plays&limit=100',
      '/artists/alltime?sort=points&limit=100',
      '/history/songs?top=5000&months=36&history=v3',
      '/history/artists?top=300&months=36',
    ];
    const asOf = lastGood.get('/summary')?.data?.asOf;
    if (/^\d{4}-\d{2}-\d{2}$/.test(asOf || '')) paths.push(`/ratings?asOf=${asOf}&v=rank-weight-stars-v1`);
    for (const path of paths) {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) break;
      const saved = lastGood.get(path) || savedArtistBoard(lastGood, path);
      if (saved && validResponse(path, saved.data)) continue;
      try { await getSavedData(path); } catch { break; }
    }
  })().finally(() => { preparing = undefined; });
  return preparing;
}
