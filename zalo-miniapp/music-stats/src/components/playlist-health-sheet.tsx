import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { MAC_DESKTOP } from '@/config';
import { vn } from '@/lib/fmt';
import { playSectionFromHereInNativeApp } from '@/lib/ios-bridge';
import { analyzePlaylistHealth, type PlaylistHealthItem, type PlaylistHealthTrackInput } from '@/lib/playlist-health';
import type { Playlist } from '@/lib/playlists';
import { requestPlaylistManagement } from '@/components/playlist-management';
import type { Ctx } from '@/vm';

type HealthTab = 'dormant' | 'lowQuality' | 'carriers';

export function PlaylistHealthSheet({
  playlist,
  tracks,
  c,
  onClose,
}: {
  playlist: Playlist;
  tracks: PlaylistHealthTrackInput[];
  c: Ctx;
  onClose: () => void;
}) {
  const report = useMemo(() => analyzePlaylistHealth(tracks), [tracks]);
  const [tab, setTab] = useState<HealthTab>(() =>
    report.dormant.length > 0 ? 'dormant' : report.lowQuality.length > 0 ? 'lowQuality' : 'carriers',
  );
  const [busy, setBusy] = useState(false);

  const items: PlaylistHealthItem[] =
    tab === 'dormant' ? report.dormant : tab === 'lowQuality' ? report.lowQuality : report.carriers;

  const playDormant = async () => {
    if (busy || !report.dormant.length) return;
    setBusy(true);
    try {
      const queue = report.dormant
        .filter(t => t.persistentId || (t.artist && t.title))
        .slice(0, 50)
        .map(t => ({
          persistentId: t.persistentId,
          artist: t.artist,
          title: t.title,
          album: t.album,
          duration: t.durationSeconds,
        }));
      const ok = await playSectionFromHereInNativeApp(queue, 0, 'play', undefined, false, undefined, false, undefined, `${playlist.name} · Ngủ đông`);
      c.ptoast(ok ? `Đang phát ${queue.length} bài ngủ đông để nghe lại.` : 'Chỉ phát trực tiếp được trên app Mac hoặc iPhone.');
      if (ok) onClose();
    } catch (err) {
      c.ptoast(err instanceof Error ? err.message : 'Chưa phát được danh sách.');
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div className="shortcut-backdrop" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <section className="shortcut-sheet playlist-health-sheet" role="dialog" aria-modal="true" aria-label={`Sức khỏe playlist · ${playlist.name}`}>
        <div className="mood-bio-head">
          <div>
            <h3>Sức khỏe playlist</h3>
            <p className="t3 num">
              {vn(report.totalTracks)} bài · Top {report.topCarrierCount} gánh {report.topConcentrationPct}% lượt · {vn(report.dormant.length)} ngủ đông · {vn(report.lowQuality.length)} chú ý
            </p>
          </div>
          <button type="button" className="mood-bio-close" aria-label="Đóng" onClick={onClose}>×</button>
        </div>

        <div className="playlist-health-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'dormant'} className={tab === 'dormant' ? 'is-active' : ''} onClick={() => setTab('dormant')}>
            Ngủ đông <span className="num">({vn(report.dormant.length)})</span>
          </button>
          <button type="button" role="tab" aria-selected={tab === 'lowQuality'} className={tab === 'lowQuality' ? 'is-active' : ''} onClick={() => setTab('lowQuality')}>
            Chú ý <span className="num">({vn(report.lowQuality.length)})</span>
          </button>
          <button type="button" role="tab" aria-selected={tab === 'carriers'} className={tab === 'carriers' ? 'is-active' : ''} onClick={() => setTab('carriers')}>
            Bài gánh <span className="num">({vn(report.carriers.length)})</span>
          </button>
        </div>

        {tab === 'dormant' && report.dormant.length > 0 && (
          <div className="playlist-health-toolbar">
            <span className="t3">Các bài &gt; 6 tháng chưa nghe hoặc 0 lượt</span>
            <button type="button" className="mood-bio-suggest" disabled={busy} onClick={() => void playDormant()}>
              ▶ Phát thử lại ({Math.min(50, report.dormant.length)})
            </button>
          </div>
        )}

        <div className="playlist-health-list">
          {items.length === 0 ? (
            <div className="playlist-health-empty t3">
              {tab === 'dormant'
                ? 'Playlist này không có bài nào bị bỏ quên > 6 tháng.'
                : tab === 'lowQuality'
                  ? 'Không có bài Disliked hoặc Nghe kèm nào trong playlist.'
                  : 'Chưa có lượt nghe nào cho các bài trong playlist.'}
            </div>
          ) : (
            items.map(item => (
              <div key={`${item.sourceIndex}:${item.id || item.persistentId || item.title}`} className="playlist-health-row">
                <button
                  type="button"
                  className="playlist-health-row-main"
                  onClick={() => {
                    if (item.id) {
                      onClose();
                      c.go('song', item.id);
                    }
                  }}
                >
                  <div className="playlist-health-copy">
                    <strong className="ell">{item.title}</strong>
                    <span className="t3 ell">{item.artist}</span>
                  </div>
                  <div className="playlist-health-tags">
                    {item.reasons.map(r => (
                      <span key={r} className={`playlist-health-tag num${tab === 'lowQuality' ? ' is-warn' : ''}`}>{r}</span>
                    ))}
                  </div>
                </button>
                {MAC_DESKTOP && tab === 'lowQuality' && item.persistentId && (
                  <button
                    type="button"
                    className="playlist-health-remove"
                    aria-label={`Gỡ ${item.title} khỏi playlist`}
                    onClick={() => {
                      onClose();
                      requestPlaylistManagement({
                        action: 'remove',
                        playlist,
                        pids: [item.persistentId!],
                        indices: [item.sourceIndex],
                      });
                    }}
                  >
                    Gỡ
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </section>
    </div>,
    document.body,
  );
}
