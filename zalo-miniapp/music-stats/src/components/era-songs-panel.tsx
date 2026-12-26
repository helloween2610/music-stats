import { useMemo, useState } from 'react';
import { ini, vn, vnToday } from '@/lib/fmt';
import {
  buildForgottenGemsQueue,
  computeEraForgottenGems,
  computeEraSignatureSongs,
  type EraSignatureSong,
} from '@/lib/era-songs';
import { playSectionFromHereInNativeApp, playTrackInNativeApp, type NativeQueueItem } from '@/lib/ios-bridge';
import { catalogQueueItems, ShortcutTarget } from '@/components/shortcuts';
import type { EraSegment, EraWeekInput } from '@/lib/musical-eras';
import { Thumb } from './ui';
import type { Ctx, VM } from '@/vm';

export function EraSongsPanel({
  segment,
  allWeeks,
  library,
  trackImageById,
  vm,
  c,
}: {
  segment: EraSegment;
  allWeeks: EraWeekInput[];
  library: readonly any[];
  trackImageById: Map<string, string>;
  vm: VM;
  c: Ctx;
}) {
  const [showAllSig, setShowAllSig] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const asOfYmd = allWeeks[allWeeks.length - 1]?.endDate || vnToday();

  const sig = useMemo(
    () => computeEraSignatureSongs(segment, allWeeks, library),
    [segment, allWeeks, library],
  );
  const gems = useMemo(
    () => computeEraForgottenGems(segment, allWeeks, library, asOfYmd),
    [segment, allWeeks, library, asOfYmd],
  );

  const playSingle = async (item: NativeQueueItem, mode: 'play' | 'next', label: string) => {
    if (busyKey) return;
    setBusyKey(`${mode}:${item.title}`);
    try {
      const resolved = await catalogQueueItems([item]);
      const first = resolved[0] || item;
      if (mode === 'next') {
        await playTrackInNativeApp(first.persistentId || '', 'next', {
          persistentId: first.persistentId,
          storeId: first.storeId,
          catalogUrl: first.catalogUrl,
          artist: first.artist,
          title: first.title,
          album: first.album,
        });
      } else {
        await playSectionFromHereInNativeApp(
          resolved,
          0,
          'play',
          undefined,
          true,
          undefined,
          false,
          undefined,
          label,
        );
      }
      c.ptoast(mode === 'play' ? `Đang phát ${item.title}.` : `Đã thêm ${item.title} vào hàng chờ.`);
    } catch {
      c.ptoast(`Chưa phát được ${item.title}.`);
    } finally {
      setBusyKey(null);
    }
  };

  const playForgotten45 = async () => {
    if (busyKey) return;
    const rawQueue = buildForgottenGemsQueue(gems.gems, 45);
    if (!rawQueue.length) {
      c.ptoast('Không có bài khả dụng trong thư viện để phát.');
      return;
    }
    setBusyKey('gems45');
    try {
      const totalMins = Math.max(1, Math.round(rawQueue.reduce((s, t) => s + (Number(t.duration) || 0), 0) / 60));
      const resolved = await catalogQueueItems(rawQueue);
      await playSectionFromHereInNativeApp(
        resolved,
        0,
        'play',
        undefined,
        true,
        undefined,
        false,
        undefined,
        `Lâu chưa nghe · ${segment.topArtists[0]?.artist || 'Era'}`,
      );
      c.ptoast(`Đang nghe lại ${resolved.length} bài lâu chưa nghe (~${totalMins} phút).`);
    } catch {
      c.ptoast('Chưa phát được danh sách lâu chưa nghe.');
    } finally {
      setBusyKey(null);
    }
  };

  const visibleSig: EraSignatureSong[] = showAllSig ? sig.songs.slice(0, 10) : sig.songs.slice(0, 3);
  const playableGemsCount = gems.gems.filter(g => g.playable && !g.disliked).length;

  return (
    <div className="era-songs-panel">
      {/* F35 · Era Signature Songs */}
      <section className="era-songs-section">
        <div className="era-songs-head">
          <div className="era-songs-title-wrap">
            <span className="lbl">Bài hát đại diện</span>
            {sig.isProvisional && <span className="era-phase-pill">Tạm tính</span>}
          </div>
          {sig.trackedRangeLabel && (
            <span className="t3 num" style={{ fontSize: '10.5px' }}>{sig.trackedRangeLabel}</span>
          )}
        </div>

        {!sig.available ? (
          <div className="era-sub-empty t3">{sig.unavailableReason}</div>
        ) : sig.songs.length === 0 ? (
          <div className="era-sub-empty t3">Chưa có bài nào đạt ngưỡng ≥ 5 lượt phát trong kỷ nguyên này.</div>
        ) : (
          <>
            <div className="era-songs-list">
              {visibleSig.map((s, idx) => {
                const img = s.trackId
                  ? vm?.artwork?.tracks?.[s.trackId] || trackImageById.get(s.trackId)
                  : undefined;
                return (
                  <ShortcutTarget
                    key={s.stableKey}
                    entity={{
                      kind: 'song',
                      id: s.trackId,
                      title: s.title,
                      artist: s.artist,
                      album: s.queueItem?.album,
                      image: img,
                      initials: ini(s.title),
                      applePid: s.queueItem?.persistentId,
                      storeId: s.queueItem?.storeId,
                      catalogUrl: s.queueItem?.catalogUrl,
                      durationSeconds: s.queueItem?.duration,
                      disliked: s.disliked,
                      detail: s.trackId ? () => c.go('song', s.trackId!) : undefined,
                    }}
                  >
                  <div className="era-song-row">
                    <span className="era-song-rank num t3">{idx + 1}</span>
                    <button
                      type="button"
                      className="era-song-main"
                      onClick={() => { if (s.trackId) c.go('song', s.trackId); }}
                    >
                      <Thumb ini={ini(s.title)} img={img} size={28} />
                      <div className="era-song-copy">
                        <div className="era-song-title-line">
                          <strong className="ell">{s.title}</strong>
                          <span className="t3 ell">· {s.artist}</span>
                        </div>
                        <span className="era-song-reason t3 num">{s.reason}</span>
                      </div>
                    </button>
                    <span className="era-song-score num" title={`Điểm đại diện ${s.rawScore.toFixed(1)}/100`}>
                      {s.score}đ
                    </span>
                    {s.playable && s.queueItem && (
                      <button
                        type="button"
                        className="era-song-act-btn"
                        title="Thêm phát tiếp"
                        aria-label={`Thêm ${s.title} vào hàng chờ`}
                        disabled={!!busyKey}
                        onClick={() => void playSingle(s.queueItem!, 'next', s.title)}
                      >
                        +
                      </button>
                    )}
                  </div>
                  </ShortcutTarget>
                );
              })}
            </div>
            {sig.songs.length > 3 && (
              <button
                type="button"
                className="eras-more-btn"
                onClick={() => setShowAllSig(prev => !prev)}
              >
                {showAllSig ? 'Thu gọn Top 3' : `Xem thêm Top ${Math.min(10, sig.songs.length)}`}
              </button>
            )}
          </>
        )}
      </section>

      {/* F42 · Forgotten Gems */}
      <section className="era-songs-section">
        <div className="era-songs-head">
          <span className="lbl">Lâu chưa nghe (≥ 180 ngày)</span>
          {gems.available && playableGemsCount > 0 && (
            <button
              type="button"
              className="eras-replay-pill"
              disabled={!!busyKey}
              onClick={() => void playForgotten45()}
            >
              <svg viewBox="0 0 24 24" width="11" height="11" fill="currentColor" aria-hidden="true">
                <path d="M8 5.5v13l11-6.5Z" />
              </svg>
              <span>{busyKey === 'gems45' ? 'Đang tạo…' : 'Nghe lại 45 phút'}</span>
            </button>
          )}
        </div>

        {!gems.available ? (
          <div className="era-sub-empty t3">{gems.unavailableReason}</div>
        ) : gems.gems.length === 0 ? (
          <div className="era-sub-empty t3">
            Không có bài nổi bật nào bị bỏ quên quá 180 ngày (tính trên mọi nguồn nghe).
          </div>
        ) : (
          <div className="era-songs-list">
            {gems.gems.slice(0, 10).map(g => {
              const img = g.trackId
                ? vm?.artwork?.tracks?.[g.trackId] || trackImageById.get(g.trackId)
                : undefined;
              return (
                <ShortcutTarget
                  key={g.stableKey}
                  entity={{
                    kind: 'song',
                    id: g.trackId,
                    title: g.title,
                    artist: g.artist,
                    album: g.queueItem?.album,
                    image: img,
                    initials: ini(g.title),
                    applePid: g.queueItem?.persistentId,
                    storeId: g.queueItem?.storeId,
                    catalogUrl: g.queueItem?.catalogUrl,
                    durationSeconds: g.queueItem?.duration,
                    disliked: g.disliked,
                    outsideLibrary: !g.inLibrary,
                    detail: g.trackId ? () => c.go('song', g.trackId!) : undefined,
                  }}
                >
                <div className="era-song-row">
                  <span className="era-song-rank num t3">#{g.eraRank}</span>
                  <button
                    type="button"
                    className="era-song-main"
                    onClick={() => { if (g.trackId) c.go('song', g.trackId); }}
                  >
                    <Thumb ini={ini(g.title)} img={img} size={28} />
                    <div className="era-song-copy">
                      <div className="era-song-title-line">
                        <strong className="ell">{g.title}</strong>
                        <span className="t3 ell">· {g.artist}</span>
                      </div>
                      <span className="era-song-reason t3 num">
                        {vn(g.eraPlays)}x · cuối {g.lastPlayedLabel} ({vn(g.daysSince)}d)
                        {!g.inLibrary ? ' · Ngoài TV' : g.disliked ? ' · Bỏ thích' : ''}
                      </span>
                    </div>
                  </button>
                </div>
                </ShortcutTarget>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
