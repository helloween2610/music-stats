import {LastGoodStore} from './last-good';
import {registerOfflineStore} from './offline-snapshot';
import {getSavedData, lastGood, inspectSavedData, fetchJson} from './api';
import {inspectOfflineScreen, type Ctx} from '@/vm';
import {BASE, type Screen, type UI} from '@/state';
import {prevYm} from './fmt';
import {prepareOfflineRankings} from './offline-rankings';

const noop = () => {};
export function offlinePageContexts(asOf: string): Ctx[] {
  const contexts: Ctx[] = [];
  const add = (screen: Screen, id: string | null = null, patch: Partial<UI> = {}) => contexts.push({
    screen, id, p: {...BASE, ...patch}, set: noop, go: noop, goTab: noop, back: noop, later: noop, ptoast: noop,
  });
  for (const screen of ['today','recent','reconciliation','rising','top100','releaseYears','settings','unmatched','rules','playlists','topPlaylistsAllTime','topGenres'] as Screen[]) add(screen);
  // Trend panels are independent at runtime. Include each focus explicitly so
  // web offline preparation covers them without making the default Artist
  // screen eagerly read invisible Song/Rank/Star data.
  for (const trendFocus of ['Artist','Song','Rank','Star'] as UI['trendFocus'][]) add('trend', null, {trendFocus});
  for (const scope of ['Tháng','Tháng trước','Năm','All time']) add('overview', scope === 'All time' ? null : 'trend~', {scope});
  for (const sort of ['Giờ nghe','Lượt','Điểm','Lịch sử'] as UI['sort'][]) add('artistsAll', null, {sort});
  for (const scope of [asOf.slice(0,7), prevYm(asOf), asOf.slice(0,4),'all']) {
    for (const kind of ['songs','artists','albums']) {
      if (scope === 'all' && kind !== 'albums') continue;
      add('periodTop', `${kind}~${scope}~${asOf}`);
    }
  }
  return contexts;
}

const preparationStatus = new LastGoodStore('offline-preparation', undefined, 4000);
registerOfflineStore('offline-preparation', preparationStatus);
const record = (state:string, detail:Record<string,unknown>={}) => preparationStatus.set('latest',{state,...detail});
let preparing: Promise<void> | undefined;
export function prepareOfflinePages(): Promise<void> {
  if (preparing) return preparing;
  preparing = (async () => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) { record('offline'); return; }
    record('starting');
    try { await getSavedData('/summary'); } catch { record('summary-unavailable'); return; }
    record('rankings');
    await prepareOfflineRankings();
    const asOf = lastGood.get('/summary')?.data?.asOf;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf || '')) { record('summary-date-missing'); return; }
    const attempted = new Set<string>();
    let requests = 0, failures = 0;
    // Dependencies can reveal another metadata page or a date after an earlier
    // response. Bound both passes and requests; resume missing data next session.
    for (let pass = 0; pass < 8; pass++) {
      const paths = new Set<string>();
      for (const context of offlinePageContexts(lastGood.get('/summary')?.data?.asOf || asOf)) {
        const inspected = inspectOfflineScreen(context);
        for (const path of inspected.paths) paths.add(path);
      }
      const missing = [...paths].filter(path => !attempted.has(path));
      if (!missing.length) break;
      let downloaded = false;
      for (const path of missing) {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
        attempted.add(path);
        // Inspection already recognizes exact and compatible saved data, including
        // separate artwork/metadata stores. Never refresh a saved payload here.
        const {value} = inspectSavedData(() => fetchJson(path));
        if (value.data != null) continue;
        if (requests++ >= 120) { record('budget',{requests:120}); return; }
        record('loading',{path,requests});
        try { await getSavedData(path); downloaded = true; failures = 0; }
        catch(error) { if (++failures >= 3) { record('retry-needed',{path,requests,error:String(error)}); return; } }
      }
      if (!downloaded) break;
    }
    record('complete',{requests});
  })().catch(error => { record('failed',{error:String(error)}); }).finally(() => { preparing = undefined; });
  return preparing;
}
