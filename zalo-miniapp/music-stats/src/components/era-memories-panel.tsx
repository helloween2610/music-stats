import { useMemo, useState } from 'react';
import {
  relinkEraMemory,
  restoreEraMemory,
  softDeleteEraMemory,
  type EraMemoryStoreState,
  type ResolvedMemories,
} from '@/lib/era-personal-store';
import type { EraSegment } from '@/lib/musical-eras';
import {
  deleteMemoryAnchor,
  restoreMemoryAnchor,
  useMemoryAnchorsStore,
} from '@/lib/memory-anchors-store';
import {
  MemoryAnchorEditorModal,
  readMemoryPhoto,
} from '@/components/memory-anchors-view';
import {
  MEMORY_LINK_KIND_LABELS,
  type MemoryAnchor,
} from '../../../../shared/memory-anchors';

function fmtDayRangeShort(startDay: string, endDay: string): string {
  const fmt = (ymd: string) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
    return m ? `${Number(m[3])}/${Number(m[2])}/${m[1]}` : ymd;
  };
  if (!endDay || endDay === startDay) return fmt(startDay);
  return `${fmt(startDay)} – ${fmt(endDay)}`;
}

export function EraMemoriesPanel({
  segment,
  memoryState,
  resolved,
  onChangeState,
}: {
  segment: EraSegment;
  memoryState: EraMemoryStoreState;
  resolved: ResolvedMemories;
  onChangeState: (next: EraMemoryStoreState) => void;
}) {
  const { state: anchorState } = useMemoryAnchorsStore();
  const legacyExisting = resolved.byEraId.get(segment.id)?.[0];

  const [modalTarget, setModalTarget] = useState<'new' | MemoryAnchor | null>(null);
  const [confirmLegacyDelete, setConfirmLegacyDelete] = useState(false);
  const [lastDeletedLegacyId, setLastDeletedLegacyId] = useState<string | null>(null);
  const [undoAnchor, setUndoAnchor] = useState<MemoryAnchor | null>(null);

  const eraAnchors = useMemo(() => {
    const all = Object.values(anchorState.byId || {}).filter(a => a && !a.deletedAt);
    return all
      .filter(a =>
        (a.links || []).some(
          l =>
            l.kind === 'era' &&
            (l.targetId === segment.id || l.targetId === segment.boundaryKey),
        ),
      )
      .sort((a, b) => (b.startDay || '').localeCompare(a.startDay || ''));
  }, [anchorState.byId, segment.id, segment.boundaryKey]);

  const quickAlbums = useMemo(
    () =>
      (segment.topAlbums || []).slice(0, 8).map(al => ({
        artist: al.artist || segment.topArtists[0]?.artist || '',
        album: al.album,
      })),
    [segment.topAlbums, segment.topArtists],
  );

  const quickSongs = useMemo(
    () =>
      (segment.topSongs || []).slice(0, 8).map(s => ({
        trackId: s.trackId,
        title: s.title,
        artist: s.artist || segment.topArtists[0]?.artist || '',
      })),
    [segment.topSongs, segment.topArtists],
  );

  const eraStartDay = segment.startDate || (segment.startMonth ? `${segment.startMonth}-01` : undefined);
  const eraEndDay = segment.endDate || (segment.endMonth ? `${segment.endMonth}-28` : eraStartDay);
  const eraDisplayLabel = segment.topArtists[0]?.artist
    ? `Kỷ nguyên · ${segment.topArtists[0].artist}`
    : 'Kỷ nguyên âm nhạc';

  const handleDeleteLegacy = () => {
    if (!legacyExisting) return;
    const next = softDeleteEraMemory(memoryState, legacyExisting.memoryId);
    onChangeState(next);
    setLastDeletedLegacyId(legacyExisting.memoryId);
    setConfirmLegacyDelete(false);
  };

  const hasAny = eraAnchors.length > 0 || Boolean(legacyExisting);

  return (
    <div className="era-memory-panel">
      {lastDeletedLegacyId && (
        <div className="era-memory-undo">
          <span>Đã xóa ký ức.</span>
          <button
            type="button"
            className="eras-more-btn"
            onClick={() => {
              onChangeState(restoreEraMemory(memoryState, lastDeletedLegacyId));
              setLastDeletedLegacyId(null);
            }}
          >
            Hoàn tác
          </button>
        </div>
      )}

      {undoAnchor && (
        <div className="era-memory-undo">
          <span>Đã xóa ký ức “{undoAnchor.title}”.</span>
          <button
            type="button"
            className="eras-more-btn"
            onClick={() => {
              restoreMemoryAnchor(undoAnchor);
              setUndoAnchor(null);
            }}
          >
            Hoàn tác
          </button>
        </div>
      )}

      {!hasAny ? (
        <div className="era-memory-empty">
          <span className="t3">Chưa có ký ức cá nhân nào cho kỷ nguyên này.</span>
          <button type="button" className="eras-replay-pill" onClick={() => setModalTarget('new')}>
            + Thêm ký ức
          </button>
        </div>
      ) : (
        <div className="era-memory-view" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button type="button" className="eras-replay-pill" onClick={() => setModalTarget('new')}>
              + Thêm ký ức
            </button>
          </div>

          {eraAnchors.map(anchor => {
            const photo = readMemoryPhoto(anchor.id);
            return (
              <div key={anchor.id} className="memory-anchor-card">
                <div className="memory-anchor-head">
                  <div className="memory-anchor-title-col">
                    <strong className="memory-anchor-title">{anchor.title}</strong>
                    <span className="memory-anchor-date">
                      {fmtDayRangeShort(anchor.startDay, anchor.endDay)}
                    </span>
                  </div>
                  <div className="memory-anchor-actions">
                    <button
                      type="button"
                      className="eras-more-btn"
                      onClick={() => setModalTarget(anchor)}
                    >
                      Sửa
                    </button>
                    <button
                      type="button"
                      className="eras-more-btn"
                      onClick={() => {
                        const prev = deleteMemoryAnchor(anchor.id);
                        if (prev) setUndoAnchor(prev);
                      }}
                    >
                      Xóa
                    </button>
                  </div>
                </div>
                {anchor.body && <p className="memory-anchor-body">{anchor.body}</p>}
                {photo && (
                  <div className="era-memory-media" style={{ marginTop: 4 }}>
                    <img src={photo} alt="" style={{ maxHeight: 160, borderRadius: 8, objectFit: 'cover' }} />
                  </div>
                )}
                {anchor.links.length > 0 && (
                  <div className="memory-chip-list">
                    {anchor.links.map((l, idx) => (
                      <span key={`${l.kind}-${l.labelSnapshot}-${idx}`} className="memory-link-chip">
                        <span className="memory-link-kind">{MEMORY_LINK_KIND_LABELS[l.kind]}</span>
                        <span>{l.labelSnapshot}</span>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            );
          })}

          {legacyExisting && (
            <div className="memory-anchor-card">
              <div className="era-memory-view-head">
                <div>
                  {legacyExisting.title && <strong className="era-memory-title">{legacyExisting.title}</strong>}
                  {(legacyExisting.eventLabel || legacyExisting.place) && (
                    <div className="era-memory-tags t3">
                      {legacyExisting.eventLabel && <span>{legacyExisting.eventLabel}</span>}
                      {legacyExisting.place && <span>· {legacyExisting.place}</span>}
                    </div>
                  )}
                </div>
                <div className="era-memory-actions">
                  {confirmLegacyDelete ? (
                    <>
                      <button type="button" className="eras-more-btn is-danger" onClick={handleDeleteLegacy}>
                        Xác nhận xóa
                      </button>
                      <button type="button" className="eras-more-btn" onClick={() => setConfirmLegacyDelete(false)}>
                        Hủy
                      </button>
                    </>
                  ) : (
                    <button type="button" className="eras-more-btn" onClick={() => setConfirmLegacyDelete(true)}>
                      Xóa
                    </button>
                  )}
                </div>
              </div>
              {legacyExisting.body && <p className="era-memory-body">{legacyExisting.body}</p>}
              {legacyExisting.mediaRef?.url && (
                <div className="era-memory-media">
                  <img src={legacyExisting.mediaRef.url} alt="" />
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {modalTarget && (
        <MemoryAnchorEditorModal
          initial={modalTarget === 'new' ? null : modalTarget}
          defaultStartDay={eraStartDay}
          defaultEndDay={eraEndDay}
          presetLinks={[
            {
              kind: 'era',
              targetId: segment.id,
              labelSnapshot: eraDisplayLabel,
            },
          ]}
          quickAlbums={quickAlbums}
          quickSongs={quickSongs}
          onClose={() => setModalTarget(null)}
        />
      )}

      {resolved.orphaned.length > 0 && (
        <div className="era-transition-box" style={{ marginTop: 8 }}>
          <span className="lbl">Ký ức cần liên kết lại ({resolved.orphaned.length})</span>
          {resolved.orphaned.map(({ memory, suggestedEras }) => (
            <div key={memory.memoryId} className="era-orphan-row">
              <div>
                <strong>{memory.title || 'Ký ức chưa đặt tên'}</strong>
                <div className="t3" style={{ fontSize: '11px' }}>{memory.body.slice(0, 80)}</div>
              </div>
              <div className="eras-origin-chips">
                {suggestedEras.map(sug => (
                  <button
                    key={sug.id}
                    type="button"
                    className="eras-more-btn"
                    onClick={() => onChangeState(relinkEraMemory(memoryState, memory.memoryId, sug.eraKey, sug.anchor))}
                  >
                    Gắn vào {sug.label}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
