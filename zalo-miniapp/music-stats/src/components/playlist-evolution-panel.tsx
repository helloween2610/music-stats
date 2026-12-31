import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import type { Playlist, PlaylistSnapshot } from '@/lib/playlists';
import {
  buildReplayQueueFromVersion,
  diffPlaylistVersions,
  getPlaylistVersions,
  groupVersionsByMonth,
  subscribePlaylistVersions,
  syncPlaylistVersionsWithServer,
  versionAtVietnamDate,
  type PlaylistVersion,
} from '@/lib/playlist-evolution';
import { playSectionFromHereInNativeApp } from '@/lib/ios-bridge';
import { nativePlayerSnapshot } from '@/lib/native-player';
import { runQueueReplacement } from '@/lib/queue-replacement';
import { vn } from '@/lib/fmt';

function formatVnDateTime(ts: number): string {
  try {
    return new Date(ts).toLocaleString('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      day: '2-digit',
      month: '2-digit',
      year: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  } catch {
    return '';
  }
}

function formatVnDateOnly(ts: number): string {
  try {
    return new Date(ts).toLocaleDateString('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  } catch {
    return '';
  }
}

export function PlaylistEvolutionSheet({
  playlist,
  snapshot,
  library,
  notify,
  onClose,
}: {
  playlist: Playlist;
  snapshot: PlaylistSnapshot;
  library: any[];
  notify: (message: string) => void;
  onClose: () => void;
}) {
  const versions = useSyncExternalStore(
    subscribePlaylistVersions,
    () => getPlaylistVersions(playlist.id),
    () => getPlaylistVersions(playlist.id),
  );
  const grouped = useMemo(() => groupVersionsByMonth(versions), [versions]);
  const [selectedId, setSelectedId] = useState<string>(() => versions[versions.length - 1]?.versionId || '');
  const [compareId, setCompareId] = useState<string>('');
  const [pickDate, setPickDate] = useState<string>('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void syncPlaylistVersionsWithServer(playlist.id, playlist.name);
  }, [playlist.id, playlist.name]);

  const dateLookup = useMemo(
    () => (pickDate ? versionAtVietnamDate(versions, pickDate) : null),
    [versions, pickDate],
  );

  const activeVersion: PlaylistVersion | undefined = useMemo(() => {
    if (pickDate && dateLookup?.version) return dateLookup.version;
    return versions.find(v => v.versionId === selectedId) || versions[versions.length - 1];
  }, [versions, selectedId, pickDate, dateLookup]);

  const previousVersion: PlaylistVersion | undefined = useMemo(() => {
    if (!activeVersion) return undefined;
    if (compareId) {
      const explicit = versions.find(v => v.versionId === compareId);
      if (explicit && explicit.versionId !== activeVersion.versionId) return explicit;
    }
    const idx = versions.findIndex(v => v.versionId === activeVersion.versionId);
    return idx > 0 ? versions[idx - 1] : undefined;
  }, [versions, activeVersion, compareId]);

  const diff = useMemo(() => {
    if (!activeVersion || !previousVersion) return null;
    return diffPlaylistVersions(previousVersion, activeVersion);
  }, [activeVersion, previousVersion]);

  const replayPlan = useMemo(
    () => (activeVersion ? buildReplayQueueFromVersion(activeVersion, snapshot.tracks, library) : null),
    [activeVersion, snapshot.tracks, library],
  );

  const replayVersion = async () => {
    if (!activeVersion || !replayPlan || busy) return;
    if (!replayPlan.playableItems.length) {
      notify('Không có bài nào còn khả dụng để phát trong phiên bản này.');
      return;
    }
    const totalSec = replayPlan.playableItems.reduce((sum, it) => sum + Math.max(0, Number(it.duration || 0)), 0);
    await runQueueReplacement(nativePlayerSnapshot().state, () => {
      setBusy(true);
      void playSectionFromHereInNativeApp(
        replayPlan.playableItems,
        0,
        'play',
        undefined,
        false,
        undefined,
        false,
        undefined,
        `${activeVersion.nameAtCapture} (${formatVnDateOnly(activeVersion.observedAt)})`,
      )
        .then(ok => {
          if (!ok) {
            notify('Phát phiên bản playlist chỉ hỗ trợ trên ứng dụng Mac / iPhone.');
          } else {
            const skipNote = replayPlan.unavailableItems.length
              ? ` · bỏ qua ${replayPlan.unavailableItems.length} bài không khả dụng`
              : '';
            notify(`Đang phát ${replayPlan.playableItems.length} bài từ bản ${formatVnDateOnly(activeVersion.observedAt)}${skipNote}.`);
          }
        })
        .finally(() => setBusy(false));
    }, { title: activeVersion.nameAtCapture, trackCount: replayPlan.playableItems.length, durationSec: totalSec || undefined });
  };

  return createPortal(
    <div className="shortcut-backdrop" onClick={onClose}>
      <section
        className="shortcut-sheet playlist-evolution-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="playlist-evolution-title"
        onClick={e => e.stopPropagation()}
      >
        <div className="pe-head">
          <div>
            <h2 id="playlist-evolution-title">Lịch sử playlist</h2>
            <div className="t3 pe-sub">{playlist.name}</div>
          </div>
          <button type="button" className="pe-close" aria-label="Đóng" onClick={onClose}>×</button>
        </div>

        {versions.length === 0 ? (
          <div className="pe-empty t2">
            Chưa có phiên bản nào được ghi nhận. Phiên bản đầu tiên sẽ tự động lưu khi roster tải xong.
          </div>
        ) : (
          <div className="pe-body">
            <div className="pe-date-bar">
              <label className="t3" htmlFor="pe-date-input">Xem tại ngày:</label>
              <input
                id="pe-date-input"
                type="date"
                className="pe-date-input"
                value={pickDate}
                onChange={e => setPickDate(e.target.value)}
              />
              {pickDate && (
                <button type="button" className="pe-clear-btn" onClick={() => setPickDate('')}>Xóa</button>
              )}
            </div>

            {pickDate && dateLookup && !dateLookup.version && dateLookup.trackingStartedAt && (
              <div className="pe-note t2">
                Chưa có bản ghi nhận trước ngày này. Bắt đầu theo dõi từ {formatVnDateOnly(dateLookup.trackingStartedAt)}.
              </div>
            )}

            {pickDate && dateLookup?.version && (
              <div className="pe-note t2">
                Bản gần nhất ghi nhận ngày {formatVnDateTime(dateLookup.version.observedAt)}.
              </div>
            )}

            <div className="pe-months">
              {grouped.map(group => (
                <div key={group.month} className="pe-month-group">
                  <div className="pe-month-label t3">{group.label}</div>
                  {group.versions.map(v => {
                    const idx = versions.findIndex(x => x.versionId === v.versionId);
                    const prev = idx > 0 ? versions[idx - 1] : undefined;
                    const rowDiff = prev ? diffPlaylistVersions(prev, v) : null;
                    const isSelected = activeVersion?.versionId === v.versionId;
                    return (
                      <button
                        key={v.versionId}
                        type="button"
                        className={'pe-version-row' + (isSelected ? ' is-selected' : '')}
                        onClick={() => {
                          setPickDate('');
                          setSelectedId(v.versionId);
                        }}
                      >
                        <div className="pe-version-main">
                          <strong>{formatVnDateTime(v.observedAt)}</strong>
                          <span className="t3 ell">{v.nameAtCapture}</span>
                        </div>
                        <div className="pe-version-badges num">
                          <span>{vn(v.itemCount)}♪</span>
                          {rowDiff ? (
                            <>
                              {rowDiff.added.length > 0 && <span className="pe-add">+{rowDiff.added.length}</span>}
                              {rowDiff.removed.length > 0 && <span className="pe-rem">−{rowDiff.removed.length}</span>}
                              {rowDiff.reordered && <span className="pe-reord">Đổi thứ tự</span>}
                              {rowDiff.renamed && <span className="pe-reord">Đổi tên</span>}
                            </>
                          ) : (
                            <span className="t3">Bản gốc</span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>

            {activeVersion && (
              <div className="pe-detail">
                <div className="pe-detail-head">
                  <div>
                    <strong>{activeVersion.nameAtCapture}</strong>
                    <div className="t3 num">
                      {formatVnDateTime(activeVersion.observedAt)} · {vn(activeVersion.itemCount)} bài
                    </div>
                  </div>
                  <button
                    type="button"
                    className="pe-play-btn"
                    disabled={busy || !replayPlan?.playableItems.length}
                    onClick={() => void replayVersion()}
                  >
                    ▶ Phát phiên bản này
                  </button>
                </div>

                {replayPlan && (replayPlan.unavailableItems.length > 0 || replayPlan.hasDuplicates) && (
                  <div className="pe-warn t3">
                    {replayPlan.unavailableItems.length > 0 && (
                      <span>
                        Khả dụng {vn(replayPlan.playableItems.length)}/{vn(activeVersion.itemCount)} bài ({vn(replayPlan.unavailableItems.length)} bài không còn trong thư viện).{' '}
                      </span>
                    )}
                    {replayPlan.hasDuplicates && (
                      <span>Phiên bản có bài lặp; phát theo đúng thứ tự gốc (không sửa playlist Apple Music).</span>
                    )}
                  </div>
                )}

                {versions.length > 1 && (
                  <div className="pe-compare-row">
                    <label className="t3" htmlFor="pe-compare-select">So sánh với:</label>
                    <select
                      id="pe-compare-select"
                      className="pe-select"
                      value={compareId}
                      onChange={e => setCompareId(e.target.value)}
                    >
                      <option value="">Phiên bản liền trước</option>
                      {versions
                        .filter(v => v.versionId !== activeVersion.versionId)
                        .map(v => (
                          <option key={v.versionId} value={v.versionId}>
                            {formatVnDateTime(v.observedAt)} · {v.itemCount} bài
                          </option>
                        ))}
                    </select>
                  </div>
                )}

                {diff && (
                  <div className="pe-diff-box">
                    <div className="pe-diff-summary num">
                      {diff.renamed && <span className="pe-reord">Tên: {diff.oldName} → {diff.newName}</span>}
                      <span className="pe-add">+{diff.added.length} thêm</span>
                      <span className="pe-rem">−{diff.removed.length} bỏ</span>
                      {diff.reordered && <span className="pe-reord">Đổi thứ tự ({diff.reorderedCount} vị trí)</span>}
                    </div>
                    {diff.added.length > 0 && (
                      <div className="pe-diff-list">
                        {diff.added.map((item, i) => (
                          <div key={`add-${i}-${item.sourceTrackId}`} className="pe-diff-item is-add">
                            <span>+ {item.titleAtCapture}</span>
                            <small className="t3 ell">{item.artistAtCapture}</small>
                          </div>
                        ))}
                      </div>
                    )}
                    {diff.removed.length > 0 && (
                      <div className="pe-diff-list">
                        {diff.removed.map((item, i) => (
                          <div key={`rem-${i}-${item.sourceTrackId}`} className="pe-diff-item is-rem">
                            <span>− {item.titleAtCapture}</span>
                            <small className="t3 ell">{item.artistAtCapture}</small>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                <div className="pe-tracks-list">
                  {activeVersion.items.map(item => (
                    <div key={`${activeVersion.versionId}:${item.position}`} className="pe-track-row">
                      <span className="pe-pos t3 num">{item.position + 1}</span>
                      <div className="pe-track-copy">
                        <span className="pe-track-title ell">{item.titleAtCapture}</span>
                        {item.artistAtCapture && <span className="pe-track-artist t3 ell">· {item.artistAtCapture}</span>}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </div>,
    document.body,
  );
}
