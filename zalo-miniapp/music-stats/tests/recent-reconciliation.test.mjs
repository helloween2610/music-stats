import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const screenSource = readFileSync(new URL('../src/screens/main.tsx', import.meta.url), 'utf8');
const detailSource = readFileSync(new URL('../src/screens/detail.tsx', import.meta.url), 'utf8');
const vmSource = readFileSync(new URL('../src/vm.ts', import.meta.url), 'utf8');
const cssSource = readFileSync(new URL('../src/css/app.scss', import.meta.url), 'utf8');
const shortcutSource = readFileSync(new URL('../src/components/shortcuts.tsx', import.meta.url), 'utf8');

test('recent plays presents merged native and Last.fm reconciliation badges', () => {
  assert.match(screenSource, /link="Xem thêm"/);
  assert.match(screenSource, /100 lượt nghe gần nhất/);
  assert.match(screenSource, /limits\.todayRecent\|\|15/);
  assert.ok(screenSource.includes('recent-source-badge source-${r.reconcileStatus}'));
  assert.match(screenSource, /Native \+ Last\.fm đã đối soát/);
  assert.match(screenSource, /Chỉ có trên Last\.fm/);

  assert.match(vmSource, /reconciliation_status: 'N'/);
  assert.match(vmSource, /\/recent\?limit=100&v=reconcile-v3/);
  assert.match(vmSource, /reconcileStatus,/);
  assert.match(vmSource, /\/recent\?limit=\$\{recentLimit\}&v=reconcile-v2/);
  assert.match(vmSource, /reconciliationPresentation\(r\)/);
  assert.match(screenSource, /Native Mac · chưa thấy trên Last\.fm/);
  assert.match(screenSource, /Native iPhone · chưa thấy trên Last\.fm/);

  assert.match(cssSource, /\.recent-source-badge/);
  assert.match(cssSource, /\.recent-source-badge\.source-N/);
  assert.match(cssSource, /\.recent-source-badge\.source-N \{ color:var\(--accent\); \}/);
  assert.match(cssSource, /\.recent-source-badge\.source-M/);
  assert.match(cssSource, /\.recent-source-badge\.source-M \{ color:var\(--up\); \}/);
  assert.match(cssSource, /\.recent-source-badge\.source-L/);
  assert.match(cssSource, /\.recent-source-badge\.source-O/);
  assert.match(screenSource, /<SongListRow[^>]+suppressCurrentPlaybackMetric/,
    'both Home and expanded Recent use the shared list that suppresses the live countdown');
  assert.match(screenSource, /isCurrentNativeSong&&!suppressCurrentPlaybackMetric\?<CurrentNativePlaybackMetric active\/>:null/);
});

test('recent reconciliation mode filters merged rows and replaces playback bulk actions', () => {
  assert.match(screenSource, /Ẩn các lượt đã đối soát/);
  assert.match(screenSource, /row\.reconcileStatus!=='M'&&row\.reconcileStatus!=='O'/);
  assert.match(screenSource, /Không còn lượt cần đối soát/);
  assert.match(vmSource, /playRecordId:r\.id/);
  assert.match(vmSource, /nativeEventId:r\.native_event_id/);
  assert.match(vmSource, /reconciliationReview:scr==='today'\|\|scr==='recent'/);
  assert.match(shortcutSource, /activeSelectionMode==='review-play'\?/);
  assert.match(shortcutSource, /Merge native và Last\.fm/);
  assert.match(shortcutSource, /recent-review-action recent-review-merge/);
  assert.match(cssSource, /\.recent-review-merge \{ color:var\(--accent\); \}/);
  assert.match(shortcutSource, /Chỉ xoá khỏi thống kê, không xoá trên Last\.fm/);
  assert.match(shortcutSource, /reconcilePlayRecords\('merge'/);
  assert.match(shortcutSource, /reconcilePlayRecords\('delete'/);
  assert.match(shortcutSource, /reconcilePlayRecords\('confirm'/);
  assert.match(shortcutSource, /beginReconciliationOverlay/);
  assert.match(shortcutSource, /forgetAcceptedNativeCompletedPlays\(items\.map\(item=>item\.reconciliationNativeEventId\)\)/);
  assert.match(shortcutSource, /reconcilePlayRecords\('confirm'/);
  assert.match(shortcutSource, />OK<\/span>/);
});

test('settings shows 20 pending plays and opens an independent unlimited reconciliation queue', () => {
  const settingsReconciliation = detailSource.slice(
    detailSource.indexOf('<div className="cap">Đối soát</div>'),
    detailSource.indexOf('<div className="cap">Quy tắc thay thế tên bài</div>'),
  );
  assert.match(detailSource, /c\.go\('reconciliation'\)/);
  assert.match(vmSource, /\/plays\/reconciliation\?limit=500&v=queue-v1/);
  assert.match(vmSource, /visibleReconciliationSource\.slice\(0, 20\)/,
    'Settings fills its 20-row preview after excluding the current Vietnam day');
  assert.match(vmSource, /scr === "reconciliation"/);
  assert.match(vmSource, /\/plays\/reconciliation\?v=queue-v1/);
  assert.doesNotMatch(detailSource, /c\.go\('recent'\)>Mở tất cả/);
  assert.ok(settingsReconciliation.indexOf("reviewSelection.toggle") < settingsReconciliation.indexOf("c.go('reconciliation')"));
  assert.match(settingsReconciliation, /reviewSelection\.active\?'Hủy':'Xử lý'/);
  assert.doesNotMatch(settingsReconciliation, /<RecentSongs[^>]+reviewActions/,
    'Settings enters empty selection from its header instead of auto-selecting from each row');
  assert.match(screenSource, /export function ReconciliationScreen/);
  assert.match(screenSource, /lượt chưa đối soát/);
});

test('settings keeps reconciliation and title rules in Data while hiding unmatched plays from Matching', () => {
  const librarySource = detailSource.slice(
    detailSource.indexOf('export function LibraryScreen'),
    detailSource.indexOf('export function UnmatchedScreen'),
  );
  assert.ok(librarySource.includes('<div className="cap">Đối soát</div>'));
  assert.ok(librarySource.includes('<div className="cap">Quy tắc thay thế tên bài</div>'));
  assert.ok(librarySource.indexOf('Đối soát</div>') < librarySource.indexOf('Quy tắc thay thế tên bài</div>'));
  assert.ok(!librarySource.includes('<div className="cap">Lượt nghe chưa khớp</div>'));
  assert.ok(!librarySource.includes('BaselineSyncControl'));
  assert.ok(!detailSource.includes('Đồng bộ baseline'));
  assert.match(vmSource, /if \(scr === "unmatched"\) pull\("un", "\/library\/unmatched\?limit=50", true\)/);
});
