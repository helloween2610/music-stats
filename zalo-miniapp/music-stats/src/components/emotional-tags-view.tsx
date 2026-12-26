import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  EMOTIONAL_TAGS,
  EMOTIONAL_TAG_BY_KEY,
  filterTracksByEmotions,
  type EmotionalTagKey,
} from '../../../../shared/emotional-tags';
import { IOS_APP, MAC_APP } from '@/config';
import { ini, vn, vnToday } from '@/lib/fmt';
import { playSectionFromHereInNativeApp, type NativeQueueItem } from '@/lib/ios-bridge';
import { getLocalLibrary } from '@/lib/local-library';
import { trackMetadata } from '@/lib/metadata';
import { canonicalAlbum } from '@/lib/album-groups';
import {
  setTrackEmotionalTags,
  useEmotionalTagsStore,
  useTrackEmotionalTags,
} from '@/lib/emotional-tags-store';
import { SongListRow } from '@/screens/main';
import type { Ctx, VM } from '@/vm';

export function EmotionalTagIcon({ tagKey, size = 13 }: { tagKey: EmotionalTagKey; size?: number }) {
  const common = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.9,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    className: 'emotion-tag-icon',
    'aria-hidden': true as const,
  };
  switch (tagKey) {
    case 'mood_01': // Creative — lightbulb / spark
      return <svg {...common}><path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7V16h8v-1.3A7 7 0 0 0 12 2Z" /></svg>;
    case 'mood_02': // Pain — cracked heart
      return <svg {...common}><path d="M12 20.5s-7.5-4.7-9.2-8.9C1.5 8.5 3.4 5 6.9 5c2 0 3.6 1.1 5.1 2.8C13.5 6.1 15.1 5 17.1 5c3.5 0 5.4 3.5 4.1 6.6-1.7 4.2-9.2 8.9-9.2 8.9Z" /><path d="m12 8-1.6 3 2.8 1.5-1.4 3" /></svg>;
    case 'mood_03': // Scream — flame
      return <svg {...common}><path d="M12 2c.5 3.5-2 5.5-2 8.2a2.5 2.5 0 0 0 5 0c0-1.2-.5-2.2-1-3.2 2.5 1.4 4.5 4.1 4.5 7.2a6.5 6.5 0 0 1-13 0c0-4.4 3.2-7.8 6.5-12.2Z" /></svg>;
    case 'mood_04': // Sad — raindrop
      return <svg {...common}><path d="M12 2.6 6.2 11a6.5 6.5 0 1 0 11.6 0L12 2.6Z" /></svg>;
    case 'mood_05': // Silent — crescent moon
      return <svg {...common}><path d="M20 15.5A8.5 8.5 0 0 1 8.5 4a8.5 8.5 0 1 0 11.5 11.5Z" /></svg>;
    case 'mood_06': // Peace — leaf
      return <svg {...common}><path d="M19 5c-7 0-12 4-13 13 9-1 13-6 13-13Z" /><path d="M6 18 13 11" /></svg>;
    case 'mood_07': // Happy — sun
      return <svg {...common}><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>;
    case 'mood_08': // High — lightning bolt
      return <svg {...common}><path d="M13 2 4.5 13.5H12L11 22l8.5-11.5H12L13 2Z" /></svg>;
    case 'mood_09': // Light — 4-point star
      return <svg {...common}><path d="M12 3l2 5.2L19.2 10 14 12l-2 5.2L10 12 4.8 10 10 8.2 12 3Z" /></svg>;
  }
}

export function EmotionalTagHeroButton({
  trackId,
  title,
  artist,
}: {
  trackId: string;
  title: string;
  artist?: string;
}) {
  const tags = useTrackEmotionalTags(trackId);
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        className={'emotion-hero-btn' + (tags.length > 0 ? ' has-tags' : '')}
        aria-label={`Gắn Mood cảm xúc cho ${title}`}
        title={tags.length > 0 ? tags.map(k => EMOTIONAL_TAG_BY_KEY[k]?.label || k).join(', ') : 'Gắn Mood (01–09)'}
        onClick={e => {
          e.stopPropagation();
          setOpen(true);
        }}
      >
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 20.2s-6.8-4.3-8.6-8.2C2.1 9.1 3.8 5.8 7 5.8c1.9 0 3.4 1 5 2.7 1.6-1.7 3.1-2.7 5-2.7 3.2 0 4.9 3.3 3.6 6.2-.5 1.1-1.3 2.2-2.2 3.2" />
          <path d="M17 15v6M14 18h6" />
        </svg>
        {tags.length > 0 && <span className="emotion-hero-count num">{tags.length}</span>}
      </button>
      {open && (
        <EmotionalTagPickerModal
          trackId={trackId}
          title={title}
          artist={artist}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

export function EmotionalTagPickerModal({
  trackId,
  title,
  artist,
  onClose,
  onSaved,
}: {
  trackId: string;
  title: string;
  artist?: string;
  onClose: () => void;
  onSaved?: (tags: EmotionalTagKey[]) => void;
}) {
  const existing = useTrackEmotionalTags(trackId);
  const [draft, setDraft] = useState<EmotionalTagKey[]>(() => [...existing]);

  const toggle = (key: EmotionalTagKey) => {
    setDraft(prev => (prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]));
  };

  const handleSave = () => {
    setTrackEmotionalTags(trackId, draft);
    onSaved?.(draft);
    onClose();
  };

  const content = (
    <div
      className="affinity-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Gắn cảm xúc cho ${title}`}
      onClick={onClose}
    >
      <div className="affinity-modal-card emotion-picker-card" onClick={e => e.stopPropagation()}>
        <div className="affinity-modal-head">
          <div className="affinity-modal-title">
            <strong>Mood (01–09) · {title}</strong>
            {artist && <span className="t3">{artist}</span>}
          </div>
          <button type="button" className="affinity-modal-close" aria-label="Đóng" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="emotion-picker-grid" role="group" aria-label="Chọn nhãn cảm xúc">
          {EMOTIONAL_TAGS.map(tag => {
            const on = draft.includes(tag.key);
            return (
              <button
                key={tag.key}
                type="button"
                aria-pressed={on}
                className={'emotion-tag-chip' + (on ? ' is-selected' : '')}
                style={{ ['--em-color' as any]: tag.color }}
                onClick={() => toggle(tag.key)}
              >
                <EmotionalTagIcon tagKey={tag.key} size={13} />
                {tag.label}
              </button>
            );
          })}
        </div>

        <div className="emotion-picker-actions">
          <button type="button" className="insights-action-btn" onClick={onClose}>
            Hủy
          </button>
          <button type="button" className="insights-action-btn is-primary" onClick={handleSave}>
            Lưu ({draft.length})
          </button>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
}

export function TrackEmotionalTagsSection({
  trackId,
  title,
  artist,
  onSelectTag,
}: {
  trackId: string;
  title: string;
  artist?: string;
  onSelectTag?: (tag: EmotionalTagKey) => void;
}) {
  const tags = useTrackEmotionalTags(trackId);
  const { pendingSync } = useEmotionalTagsStore();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [undoInfo, setUndoInfo] = useState<{ removed: EmotionalTagKey; prev: EmotionalTagKey[] } | null>(null);

  const removeOne = (key: EmotionalTagKey) => {
    const prev = setTrackEmotionalTags(
      trackId,
      tags.filter(k => k !== key),
    );
    setUndoInfo({ removed: key, prev });
  };

  const handleUndo = () => {
    if (!undoInfo) return;
    setTrackEmotionalTags(trackId, undoInfo.prev);
    setUndoInfo(null);
  };

  if (tags.length === 0 && !undoInfo) return null;

  return (
    <div className="emotion-detail-strip" aria-label="Nhãn cảm xúc bài hát">
      <div className="emotion-detail-chips">
        {tags.map(key => {
          const meta = EMOTIONAL_TAG_BY_KEY[key];
          if (!meta) return null;
          return (
            <span
              key={key}
              className="emotion-detail-chip"
              style={{ ['--em-color' as any]: meta.color }}
            >
              <button
                type="button"
                className="emotion-detail-chip-label"
                onClick={() => onSelectTag?.(key)}
              >
                <EmotionalTagIcon tagKey={key} size={11} />
                {meta.label}
              </button>
              <button
                type="button"
                className="emotion-detail-chip-remove"
                aria-label={`Bỏ nhãn ${meta.label}`}
                onClick={() => removeOne(key)}
              >
                ×
              </button>
            </span>
          );
        })}
        {pendingSync && tags.length > 0 && (
          <span className="t3 emotion-sync-note">Đang chờ đồng bộ</span>
        )}
      </div>

      {undoInfo && (
        <div className="emotion-undo-bar t3">
          <span>Đã bỏ "{EMOTIONAL_TAG_BY_KEY[undoInfo.removed]?.label}"</span>
          <button type="button" className="emotion-undo-btn" onClick={handleUndo}>
            Hoàn tác
          </button>
        </div>
      )}

      {pickerOpen && (
        <EmotionalTagPickerModal
          trackId={trackId}
          title={title}
          artist={artist}
          onClose={() => setPickerOpen(false)}
        />
      )}
    </div>
  );
}

export function EmotionalMemoriesView({
  vm,
  c,
  initialTag,
}: {
  vm: VM;
  c: Ctx;
  initialTag?: EmotionalTagKey;
}) {
  const today = vnToday();
  const { state, pendingSync } = useEmotionalTagsStore();
  const [selectedTags, setSelectedTags] = useState<EmotionalTagKey[]>(() =>
    initialTag ? [initialTag] : [],
  );
  const [matchMode, setMatchMode] = useState<'any' | 'all'>('any');
  const [query, setQuery] = useState('');
  const [playBusy, setPlayBusy] = useState(false);

  const library = useMemo(() => {
    if (vm?.nowPlayingLibrary?.length) return vm.nowPlayingLibrary;
    if (vm?.playlistLibrary?.length) return vm.playlistLibrary;
    return getLocalLibrary();
  }, [vm?.nowPlayingLibrary, vm?.playlistLibrary]);

  const trackById = useMemo(() => {
    const m = new Map<string, any>();
    for (const row of library) {
      const id = String(row?.id || row?.tid || row?.track_id || '').trim();
      if (id) m.set(id, row);
    }
    return m;
  }, [library]);

  const taggedTracks = useMemo(() => {
    const out: Array<{
      trackId: string;
      title: string;
      artist: string;
      album?: string;
      tags: EmotionalTagKey[];
      updatedAt: string;
      lib?: any;
    }> = [];
    for (const rec of Object.values(state.byTrackId || {})) {
      if (!rec?.tags?.length) continue;
      const lib = trackById.get(rec.trackId);
      out.push({
        trackId: rec.trackId,
        title: String(lib?.title || rec.trackId),
        artist: String(lib?.artist || lib?.album_artist || ''),
        album: lib?.album ? String(lib.album) : undefined,
        tags: rec.tags,
        updatedAt: rec.updatedAt || '',
        lib,
      });
    }
    out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.trackId.localeCompare(b.trackId));
    return out;
  }, [state.byTrackId, trackById]);

  const countsByTag = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const t of EMOTIONAL_TAGS) counts[t.key] = 0;
    for (const row of taggedTracks) {
      for (const k of row.tags) counts[k] = (counts[k] || 0) + 1;
    }
    return counts;
  }, [taggedTracks]);

  const filtered = useMemo(
    () => filterTracksByEmotions(taggedTracks, selectedTags, matchMode, query),
    [taggedTracks, selectedTags, matchMode, query],
  );

  const toggleFilterTag = (key: EmotionalTagKey) => {
    setSelectedTags(prev => (prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]));
  };

  const playFiltered = async () => {
    if (playBusy) return;
    if (!IOS_APP && !MAC_APP) {
      c.ptoast('Phát hàng chờ chỉ hỗ trợ trên ứng dụng Mac / iPhone.');
      return;
    }
    const queue: NativeQueueItem[] = [];
    for (const row of filtered) {
      const pid = String(row.lib?.apple_pid || row.lib?.applePid || row.lib?.persistentId || '').trim();
      if (!pid) continue;
      queue.push({ persistentId: pid, title: row.title, artist: row.artist, album: row.album });
    }
    if (!queue.length) {
      c.ptoast('Không có bài khả dụng trong thư viện thiết bị.');
      return;
    }
    setPlayBusy(true);
    try {
      const ok = await playSectionFromHereInNativeApp(queue, 0, 'play');
      c.ptoast(ok ? `Đang phát ${queue.length} bài theo cảm xúc` : 'Chưa gửi được hàng chờ phát.');
    } catch {
      c.ptoast('Chưa phát được danh sách cảm xúc.');
    } finally {
      setPlayBusy(false);
    }
  };

  return (
    <div className="insights-embedded emotion-memories-view">
      <div className="emotion-filter-bar">
        <input
          type="search"
          className="emotion-search-input"
          placeholder="Tìm theo bài hát, nghệ sĩ, album…"
          value={query}
          onChange={e => setQuery(e.target.value)}
        />
        {selectedTags.length > 1 && (
          <div className="affinity-tabs" role="tablist" aria-label="Kiểu khớp nhãn">
            <button
              type="button"
              role="tab"
              aria-selected={matchMode === 'any'}
              className={matchMode === 'any' ? 'is-active' : ''}
              onClick={() => setMatchMode('any')}
            >
              Bất kỳ
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={matchMode === 'all'}
              className={matchMode === 'all' ? 'is-active' : ''}
              onClick={() => setMatchMode('all')}
            >
              Tất cả
            </button>
          </div>
        )}
      </div>

      <div className="lifecycle-chips" role="group" aria-label="Lọc theo cảm xúc">
        {EMOTIONAL_TAGS.map(tag => {
          const on = selectedTags.includes(tag.key);
          return (
            <button
              key={tag.key}
              type="button"
              aria-pressed={on}
              className={'lifecycle-chip' + (on ? ' is-active' : '')}
              style={{ ['--lc-color' as any]: tag.color }}
              onClick={() => toggleFilterTag(tag.key)}
            >
              <EmotionalTagIcon tagKey={tag.key} size={13} />
              {tag.label} <span className="num">({vn(countsByTag[tag.key] || 0)})</span>
            </button>
          );
        })}
      </div>

      <div className="emotion-summary-bar">
        <span className="t3 num">
          {vn(filtered.length)} bài{pendingSync ? ' · Đang chờ đồng bộ' : ''}
        </span>
        {filtered.length > 0 && (
          <button
            type="button"
            className="insights-action-btn is-primary"
            disabled={playBusy}
            onClick={() => void playFiltered()}
          >
            ▶ {playBusy ? 'Đang phát…' : `Phát (${vn(filtered.length)})`}
          </button>
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="insights-state-box t3">
          {taggedTracks.length === 0
            ? 'Chưa gắn cảm xúc cho bài nào. Mở Chi tiết bài hát và bấm "+ Cảm xúc" để bắt đầu.'
            : 'Không có bài hát nào khớp bộ lọc cảm xúc hiện tại.'}
        </div>
      ) : (
        <div className="card song-list affinity-list">
          {filtered.map((item, idx) => {
            const lib = item.lib;
            const img = vm?.artwork?.tracks?.[item.trackId] || lib?.image;
            const rawMeta = lib
              ? (Array.isArray(lib.metadata) && lib.metadata.length ? lib.metadata : trackMetadata(lib, today))
              : [];
            const albumArtist = lib?.albumArtist || lib?.album_artist || item.artist;
            const canonicalAlb = canonicalAlbum(albumArtist, lib?.album || item.album || '');
            const pid = lib?.apple_pid || lib?.applePid || lib?.persistentId;
            const inLibrary = lib ? lib.in_library !== 0 : !!pid;

            const row: any = {
              tid: item.trackId,
              listIndex: idx + 1,
              title: lib?.title || item.title,
              artist: lib?.artist || item.artist,
              album: canonicalAlb,
              albumDisplay: canonicalAlb,
              albumDisplayTone: lib?.albumTone || 'gray',
              originalAlbum: lib?.originalAlbum || lib?.album || item.album,
              albumArtist,
              ini: ini(lib?.title || item.title),
              img,
              metadata: rawMeta,
              titleTone: !inLibrary ? 'outside-library' : (lib?.titleTone || 'gray'),
              disliked: lib?.disliked === true,
              artistTone: lib?.artistTone || 'gray',
              albumTone: lib?.albumTone || 'gray',
              allTimeRank: lib?.allTimeRank,
              applePid: pid,
              duration_s: lib?.duration_s,
              last_played: lib?.last_played ?? lib?.lastPlayed,
              outsideLibrary: !inLibrary,
              historySelectable: true,
              onTap: () => c.go('song', item.trackId),
            };

            return (
              <SongListRow
                key={item.trackId}
                r={row}
                twoLine
                overrideRight
                right={
                  <div className="emotion-row-tags">
                    {item.tags.slice(0, 2).map(k => {
                      const m = EMOTIONAL_TAG_BY_KEY[k];
                      return (
                        <span
                          key={k}
                          className="lifecycle-state-pill"
                          style={{ ['--lc-color' as any]: m?.color || '#cbd5e1' }}
                        >
                          {m?.label || k}
                        </span>
                      );
                    })}
                    {item.tags.length > 2 && (
                      <span className="t3 num" style={{ fontSize: 10 }}>+{item.tags.length - 2}</span>
                    )}
                  </div>
                }
              />
            );
          })}
        </div>
      )}
    </div>
  );
}
