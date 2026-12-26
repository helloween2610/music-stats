import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  MEMORY_LINK_KIND_LABELS,
  filterMemoryAnchors,
  type MemoryAnchor,
  type MemoryAnchorLink,
  type MemoryLinkKind,
  type MemoryQueueSnapshotItem,
} from '../../../../shared/memory-anchors';
import { IOS_APP, MAC_APP } from '@/config';
import { vnToday } from '@/lib/fmt';
import { playSectionFromHereInNativeApp, type NativeQueueItem } from '@/lib/ios-bridge';
import { readEraMemoriesState, softDeleteEraMemory } from '@/lib/era-personal-store';
import { getLocalLibrary } from '@/lib/local-library';
import {
  deleteMemoryAnchor,
  dismissMemoryConflictCopies,
  restoreMemoryAnchor,
  upsertMemoryAnchor,
  useMemoryAnchorsStore,
} from '@/lib/memory-anchors-store';
import type { Ctx, VM } from '@/vm';

const FILTER_KINDS: Array<{ key: MemoryLinkKind | 'all'; label: string }> = [
  { key: 'all', label: 'Tất cả' },
  { key: 'era', label: 'Era' },
  { key: 'artist', label: 'Artist' },
  { key: 'track', label: 'Bài hát' },
  { key: 'session', label: 'Phiên nghe' },
  { key: 'album', label: 'Album' },
  { key: 'book', label: 'Sách' },
  { key: 'place', label: 'Địa điểm' },
  { key: 'trip', label: 'Chuyến đi' },
];

const LINK_KIND_OPTIONS: MemoryLinkKind[] = [
  'book',
  'place',
  'trip',
  'track',
  'album',
  'artist',
  'playlist',
  'era',
  'session',
];

function fmtShortDay(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return ymd;
  return `${Number(m[3])}/${Number(m[2])}/${m[1]}`;
}

function fmtDayRange(startDay: string, endDay: string): string {
  if (!endDay || endDay === startDay) return fmtShortDay(startDay);
  const s = /^(\d{4})-(\d{2})-(\d{2})$/.exec(startDay);
  const e = /^(\d{4})-(\d{2})-(\d{2})$/.exec(endDay);
  if (s && e && s[1] === e[1]) {
    return `${Number(s[3])}/${Number(s[2])}–${Number(e[3])}/${Number(e[2])}/${e[1]}`;
  }
  return `${fmtShortDay(startDay)} – ${fmtShortDay(endDay)}`;
}

const MEMORY_PHOTOS_STORAGE_KEY = 'music_stats_memory_photos_v1';

export function readMemoryPhoto(anchorId: string): string | null {
  try {
    if (typeof localStorage === 'undefined' || !anchorId) return null;
    const raw = localStorage.getItem(MEMORY_PHOTOS_STORAGE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw);
    return typeof map?.[anchorId] === 'string' ? map[anchorId] : null;
  } catch {
    return null;
  }
}

export function writeMemoryPhoto(anchorId: string, dataUrl: string | null): void {
  try {
    if (typeof localStorage === 'undefined' || !anchorId) return;
    const raw = localStorage.getItem(MEMORY_PHOTOS_STORAGE_KEY);
    const map = raw ? JSON.parse(raw) : {};
    if (dataUrl) map[anchorId] = dataUrl;
    else delete map[anchorId];
    localStorage.setItem(MEMORY_PHOTOS_STORAGE_KEY, JSON.stringify(map));
  } catch {}
}

function readFileAsResizedDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Không đọc được ảnh.'));
    reader.onload = () => {
      const src = String(reader.result || '');
      const img = new Image();
      img.onload = () => {
        const maxDim = 960;
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(src);
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        try {
          resolve(canvas.toDataURL('image/jpeg', 0.82));
        } catch {
          resolve(src);
        }
      };
      img.onerror = () => resolve(src);
      img.src = src;
    };
    reader.readAsDataURL(file);
  });
}

export function MemoryAnchorEditorModal({
  initial,
  presetLinks,
  presetQueue,
  defaultTitle,
  defaultStartDay,
  defaultEndDay,
  quickAlbums,
  quickSongs,
  vm,
  onClose,
  onSaved,
}: {
  initial?: MemoryAnchor | null;
  presetLinks?: MemoryAnchorLink[];
  presetQueue?: MemoryQueueSnapshotItem[];
  defaultTitle?: string;
  defaultStartDay?: string;
  defaultEndDay?: string;
  quickAlbums?: Array<{ artist: string; album: string }>;
  quickSongs?: Array<{ trackId?: string; title: string; artist: string; album?: string }>;
  vm?: VM;
  onClose: () => void;
  onSaved?: () => void;
}) {
  const today = vnToday();
  const [title, setTitle] = useState(initial?.title || defaultTitle || '');
  const [startDay, setStartDay] = useState(initial?.startDay || defaultStartDay || today);
  const [endDay, setEndDay] = useState(initial?.endDay || defaultEndDay || defaultStartDay || today);
  const [body, setBody] = useState(initial?.body || '');
  const [links, setLinks] = useState<MemoryAnchorLink[]>(
    initial?.links || presetLinks || [],
  );
  const [queueSnapshot, setQueueSnapshot] = useState<MemoryQueueSnapshotItem[]>(
    initial?.queueSnapshot || presetQueue || [],
  );
  const [photoUrl, setPhotoUrl] = useState<string>(() => (initial?.id ? readMemoryPhoto(initial.id) || '' : ''));

  const [linkKind, setLinkKind] = useState<MemoryLinkKind>('book');
  const [linkLabel, setLinkLabel] = useState('');
  const [trackQuery, setTrackQuery] = useState('');

  const trackSuggestions = useMemo(() => {
    const q = trackQuery.trim().toLocaleLowerCase();
    if (!q || q.length < 2) return [];
    const results: Array<{ id: string; title: string; artist: string; album: string; pid?: string }> = [];
    const lib = getLocalLibrary();
    for (const s of lib) {
      const titleText = String(s.title || '');
      const artistText = String(s.artist || '');
      if (
        titleText.toLocaleLowerCase().includes(q) ||
        artistText.toLocaleLowerCase().includes(q)
      ) {
        const id = String(s.id || (s as any).track_id || '');
        if (!id) continue;
        results.push({
          id,
          title: titleText,
          artist: artistText,
          album: String(s.album || ''),
          pid: String((s as any).apple_pid || (s as any).applePid || (s as any).persistentId || '') || undefined,
        });
        if (results.length >= 6) break;
      }
    }
    return results;
  }, [trackQuery]);

  const addLink = (custom?: MemoryAnchorLink) => {
    const item = custom || {
      kind: linkKind,
      labelSnapshot: linkLabel.trim(),
    };
    if (!item.labelSnapshot) return;
    if (
      links.some(
        l =>
          l.kind === item.kind &&
          l.labelSnapshot.toLocaleLowerCase() === item.labelSnapshot.toLocaleLowerCase(),
      )
    ) {
      setLinkLabel('');
      return;
    }
    setLinks(prev => [...prev, item]);
    setLinkLabel('');
  };

  const addTrackToMemory = (s: { id: string; title: string; artist: string; album: string; pid?: string }) => {
    addLink({
      kind: 'track',
      targetId: s.id,
      labelSnapshot: `${s.title} · ${s.artist}`,
    });
    setQueueSnapshot(prev => {
      if (prev.some(q => q.trackId === s.id)) return prev;
      return [
        ...prev,
        {
          order: prev.length,
          trackId: s.id,
          persistentId: s.pid,
          titleSnapshot: s.title,
          artistSnapshot: s.artist,
          albumSnapshot: s.album || undefined,
        },
      ];
    });
    setTrackQuery('');
  };

  const handleSave = () => {
    if (!title.trim() && !body.trim()) return;
    const isLegacyEra = Boolean(initial?.id?.startsWith('era-mem:'));
    const saved = upsertMemoryAnchor({
      id: isLegacyEra ? undefined : initial?.id,
      title: title.trim() || 'Ký ức âm nhạc',
      body: body.trim(),
      startDay,
      endDay: endDay >= startDay ? endDay : startDay,
      links,
      ...(queueSnapshot.length > 0 ? { queueSnapshot } : {}),
    });
    if (isLegacyEra && initial?.id) {
      softDeleteEraMemory(readEraMemoriesState(), initial.id.slice('era-mem:'.length));
    }
    if (saved?.id) {
      writeMemoryPhoto(saved.id, photoUrl || null);
    }
    onSaved?.();
    onClose();
  };

  return createPortal(
    <div
      className="emotion-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={initial ? 'Sửa ký ức' : 'Thêm ký ức cá nhân'}
      onClick={onClose}
    >
      <div className="emotion-modal memory-anchor-modal" onClick={e => e.stopPropagation()}>
        <div className="emotion-modal-head">
          <div>
            <strong>{initial ? 'Sửa ký ức' : 'Thêm ký ức mới'}</strong>
            <div className="emotion-modal-sub">Gắn nhạc với sách, địa điểm, chuyến đi hoặc ngày cụ thể</div>
          </div>
          <button type="button" className="emotion-modal-close" aria-label="Đóng" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="memory-form">
          <label className="memory-field">
            <span>Tiêu đề</span>
            <input
              type="text"
              value={title}
              onChange={e => setTitle(e.target.value)}
              placeholder="VD: Đọc Nhà Giả Kim ở Đà Lạt"
              autoFocus
            />
          </label>

          <div className="memory-date-row">
            <label className="memory-field">
              <span>Từ ngày</span>
              <input
                type="date"
                value={startDay}
                onChange={e => {
                  const v = e.target.value;
                  setStartDay(v);
                  if (endDay < v) setEndDay(v);
                }}
              />
            </label>
            <label className="memory-field">
              <span>Đến ngày</span>
              <input
                type="date"
                value={endDay}
                min={startDay}
                onChange={e => setEndDay(e.target.value)}
              />
            </label>
          </div>

          <label className="memory-field">
            <span>Ghi chú / câu chuyện</span>
            <textarea
              rows={3}
              value={body}
              onChange={e => setBody(e.target.value)}
              placeholder="Ghi lại cảm xúc, khung cảnh hoặc những gì bạn đang làm lúc nghe..."
            />
          </label>

          <div className="memory-field">
            <span>Liên kết ngữ cảnh (Sách · Địa điểm · Chuyến đi · Nghệ sĩ...)</span>
            <div className="memory-link-builder">
              <select
                value={linkKind}
                onChange={e => setLinkKind(e.target.value as MemoryLinkKind)}
                aria-label="Loại liên kết"
              >
                {LINK_KIND_OPTIONS.map(k => (
                  <option key={k} value={k}>
                    {MEMORY_LINK_KIND_LABELS[k]}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={linkLabel}
                onChange={e => setLinkLabel(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addLink();
                  }
                }}
                placeholder="Nhập tên..."
              />
              <button type="button" className="memory-add-btn" onClick={() => addLink()}>
                +
              </button>
            </div>
            {links.length > 0 && (
              <div className="memory-chip-list">
                {links.map((l, idx) => (
                  <span key={`${l.kind}-${l.labelSnapshot}-${idx}`} className="memory-link-chip editable">
                    <span className="memory-link-kind">{MEMORY_LINK_KIND_LABELS[l.kind]}</span>
                    <span>{l.labelSnapshot}</span>
                    <button
                      type="button"
                      aria-label={`Bỏ ${l.labelSnapshot}`}
                      onClick={() => setLinks(prev => prev.filter((_, i) => i !== idx))}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="memory-field">
            <span>Đính kèm bài hát (để phát lại danh sách ký ức)</span>
            <input
              type="search"
              value={trackQuery}
              onChange={e => setTrackQuery(e.target.value)}
              placeholder="Tìm tên bài hát hoặc nghệ sĩ trong thư viện..."
            />
            {trackSuggestions.length > 0 && (
              <div className="memory-track-suggestions">
                {trackSuggestions.map(s => (
                  <button
                    key={s.id}
                    type="button"
                    className="memory-track-suggest-row"
                    onClick={() => addTrackToMemory(s)}
                  >
                    <strong>{s.title}</strong>
                    <span>{s.artist}</span>
                  </button>
                ))}
              </div>
            )}
            {queueSnapshot.length > 0 && (
              <div className="memory-queue-preview">
                {queueSnapshot.map((q, idx) => (
                  <span key={`${q.trackId || q.titleSnapshot}-${idx}`} className="memory-queue-pill">
                    <span>{idx + 1}. {q.titleSnapshot}</span>
                    <button
                      type="button"
                      aria-label={`Bỏ ${q.titleSnapshot}`}
                      onClick={() => setQueueSnapshot(prev => prev.filter((_, i) => i !== idx))}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          {quickAlbums && quickAlbums.length > 0 && (
            <div className="memory-field">
              <span>Ghim nhanh album của kỷ nguyên</span>
              <div className="memory-chip-list">
                {quickAlbums.slice(0, 8).map(al => {
                  const active = links.some(
                    l => l.kind === 'album' && l.labelSnapshot.toLocaleLowerCase() === al.album.toLocaleLowerCase(),
                  );
                  return (
                    <button
                      key={`${al.artist}:${al.album}`}
                      type="button"
                      className={'memory-filter-pill' + (active ? ' is-active' : '')}
                      onClick={() => {
                        if (active) {
                          setLinks(prev =>
                            prev.filter(
                              l => !(l.kind === 'album' && l.labelSnapshot.toLocaleLowerCase() === al.album.toLocaleLowerCase()),
                            ),
                          );
                        } else {
                          addLink({
                            kind: 'album',
                            targetId: `${al.artist}\u001f${al.album}`,
                            labelSnapshot: al.album,
                          });
                        }
                      }}
                    >
                      {active ? '✓ ' : '+ '}{al.album}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {quickSongs && quickSongs.length > 0 && (
            <div className="memory-field">
              <span>Ghim nhanh bài hát của kỷ nguyên</span>
              <div className="memory-chip-list">
                {quickSongs.slice(0, 8).map(s => {
                  const label = `${s.title} · ${s.artist}`;
                  const active = links.some(
                    l => l.kind === 'track' && l.labelSnapshot.toLocaleLowerCase() === label.toLocaleLowerCase(),
                  );
                  return (
                    <button
                      key={`${s.artist}:${s.title}`}
                      type="button"
                      className={'memory-filter-pill' + (active ? ' is-active' : '')}
                      onClick={() => {
                        if (active) {
                          setLinks(prev =>
                            prev.filter(
                              l => !(l.kind === 'track' && l.labelSnapshot.toLocaleLowerCase() === label.toLocaleLowerCase()),
                            ),
                          );
                        } else {
                          addTrackToMemory({
                            id: s.trackId || `${s.artist}:${s.title}`,
                            title: s.title,
                            artist: s.artist,
                            album: s.album || '',
                          });
                        }
                      }}
                    >
                      {active ? '✓ ' : '+ '}{s.title}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="memory-field">
            <span>Ảnh đính kèm (Chỉ lưu trên thiết bị này)</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <label className="eras-replay-pill" style={{ cursor: 'pointer' }}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="3" y="4" width="18" height="16" rx="2" />
                  <circle cx="8.5" cy="9.5" r="1.5" />
                  <path d="m21 15-5-5L5 20" />
                </svg>
                <span>{photoUrl ? 'Đổi ảnh' : 'Chọn từ Ảnh'}</span>
                <input
                  type="file"
                  accept="image/*"
                  style={{ display: 'none' }}
                  onChange={async e => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    try {
                      const url = await readFileAsResizedDataUrl(f);
                      setPhotoUrl(url);
                    } catch {}
                    e.target.value = '';
                  }}
                />
              </label>
              {photoUrl && (
                <button type="button" className="eras-more-btn" onClick={() => setPhotoUrl('')}>
                  Gỡ ảnh
                </button>
              )}
            </div>
            {photoUrl && (
              <div className="era-memory-media" style={{ marginTop: 6 }}>
                <img src={photoUrl} alt="Ảnh ký ức" style={{ maxHeight: 160, borderRadius: 8, objectFit: 'cover' }} />
              </div>
            )}
          </div>
        </div>

        <div className="emotion-modal-foot">
          <button type="button" className="emotion-modal-cancel" onClick={onClose}>
            Hủy
          </button>
          <button
            type="button"
            className="emotion-modal-save"
            disabled={!title.trim() && !body.trim()}
            onClick={handleSave}
          >
            Lưu ký ức
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function MemoryAnchorsView({ vm, c }: { vm: VM; c: Ctx }) {
  const { state, pendingSync } = useMemoryAnchorsStore();
  const [query, setQuery] = useState('');
  const [linkKind, setLinkKind] = useState<MemoryLinkKind | 'all'>('all');
  const [yearFilter, setYearFilter] = useState<string>('');
  const [editing, setEditing] = useState<MemoryAnchor | null | 'new'>(null);
  const [undoItem, setUndoItem] = useState<MemoryAnchor | null>(null);
  const [eraTick, setEraTick] = useState(0);

  const allActive = useMemo(() => {
    const anchors = Object.values(state.byId || {}).filter(a => a && !a.deletedAt);
    const eraState = readEraMemoriesState();
    const libArtistsByLower = new Map<string, string>();
    for (const s of getLocalLibrary()) {
      const a = String(s.artist || '').trim();
      if (a && !libArtistsByLower.has(a.toLocaleLowerCase())) {
        libArtistsByLower.set(a.toLocaleLowerCase(), a);
      }
    }
    const resolveEraName = (m: (typeof eraState.memories)[number], startDay: string, endDay: string): string => {
      const leadKey = String(m.anchor?.leadArtistKey || '').trim().toLocaleLowerCase();
      if (leadKey) {
        const fromLib = libArtistsByLower.get(leadKey);
        if (fromLib) return fromLib;
        const fromPin =
          (m.pinnedSongs || []).find(s => s.artist?.toLocaleLowerCase() === leadKey)?.artist ||
          (m.pinnedAlbums || []).find(a => a.artist?.toLocaleLowerCase() === leadKey)?.artist;
        if (fromPin) return fromPin;
        return leadKey.replace(/\b\w/g, ch => ch.toUpperCase());
      }
      return fmtDayRange(startDay, endDay);
    };
    const eraAnchors: MemoryAnchor[] = [];
    for (const m of eraState.memories || []) {
      if (!m || m.deletedAt) continue;
      const updatedIso = m.updatedAt ? new Date(m.updatedAt).toISOString() : '';
      const startDay = m.anchor?.startDate || (updatedIso ? updatedIso.slice(0, 10) : vnToday());
      const endDay = m.anchor?.endDate || startDay;
      const eraLabel = resolveEraName(m, startDay, endDay);
      const mappedLinks: MemoryAnchorLink[] = [
        {
          kind: 'era',
          targetId: m.anchor?.segmentIdAtSave || m.eraKey,
          labelSnapshot: eraLabel,
        },
      ];
      if (m.place) mappedLinks.push({ kind: 'place', labelSnapshot: m.place });
      for (const alb of m.pinnedAlbums || []) {
        mappedLinks.push({
          kind: 'album',
          targetId: `${alb.artist}\u001f${alb.album}`,
          labelSnapshot: alb.album,
        });
      }
      for (const s of m.pinnedSongs || []) {
        mappedLinks.push({
          kind: 'track',
          targetId: s.trackId,
          labelSnapshot: `${s.title} · ${s.artist}`,
        });
      }
      eraAnchors.push({
        id: `era-mem:${m.memoryId}`,
        title: m.title || m.eventLabel || 'Ký ức Kỷ nguyên',
        body: m.body || '',
        startDay,
        endDay: endDay >= startDay ? endDay : startDay,
        links: mappedLinks,
        updatedAt: updatedIso,
        deletedAt: null,
        revision: m.revision || 1,
      });
    }
    return [...anchors, ...eraAnchors];
  }, [state.byId, eraTick]);

  const years = useMemo(() => {
    const ys = new Set<string>();
    for (const a of allActive) {
      if (a.startDay) ys.add(a.startDay.slice(0, 4));
      if (a.endDay) ys.add(a.endDay.slice(0, 4));
    }
    return [...ys].sort((a, b) => b.localeCompare(a));
  }, [allActive]);

  const filtered = useMemo(
    () =>
      filterMemoryAnchors(allActive, {
        query,
        year: yearFilter || undefined,
        linkKind,
      }),
    [allActive, query, yearFilter, linkKind],
  );

  const handleDelete = (anchor: MemoryAnchor) => {
    if (anchor.id.startsWith('era-mem:')) {
      softDeleteEraMemory(readEraMemoriesState(), anchor.id.slice('era-mem:'.length));
      setEraTick(t => t + 1);
      return;
    }
    const prev = deleteMemoryAnchor(anchor.id);
    if (prev) setUndoItem(prev);
  };

  const handleLinkClick = (link: MemoryAnchorLink, anchor: MemoryAnchor) => {
    if (link.kind === 'track' && link.targetId) {
      c.go('song', link.targetId);
      return;
    }
    if (link.kind === 'artist') {
      c.go('artist', link.targetId || link.labelSnapshot);
      return;
    }
    if (link.kind === 'album') {
      c.go('album', link.targetId || link.labelSnapshot);
      return;
    }
    if (link.kind === 'era') {
      c.go('dayReplay', 'eras');
      return;
    }
    if (link.kind === 'session') {
      c.go('dayReplay', `sessions:${anchor.startDay}`);
      return;
    }
    setQuery(link.labelSnapshot);
  };

  const handlePlayQueue = (anchor: MemoryAnchor) => {
    const snap = anchor.queueSnapshot || [];
    if (!snap.length) return;
    if (!IOS_APP && !MAC_APP) {
      const firstId = snap.find(q => q.trackId)?.trackId;
      if (firstId) c.go('song', firstId);
      return;
    }
    const lib = getLocalLibrary();
    const byId = new Map<string, any>();
    for (const s of lib) {
      const id = String(s.id || (s as any).track_id || '');
      if (id) byId.set(id, s);
    }
    const items: NativeQueueItem[] = [];
    for (const q of snap) {
      const entry = q.trackId ? byId.get(q.trackId) : undefined;
      const pid = String(q.persistentId || entry?.apple_pid || entry?.applePid || entry?.persistentId || '').trim();
      if (!pid && !q.titleSnapshot) continue;
      items.push({
        persistentId: pid,
        title: q.titleSnapshot,
        artist: q.artistSnapshot || '',
        album: q.albumSnapshot || '',
      });
    }
    if (items.length > 0) {
      void playSectionFromHereInNativeApp(items, 0, 'play');
    }
  };

  return (
    <div className="memory-anchors-view">
      <div className="memory-anchors-toolbar">
        <input
          type="search"
          className="memory-search-input"
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder="Tìm kỷ niệm, sách, địa điểm, nghệ sĩ..."
          aria-label="Tìm ký ức cá nhân"
        />
        <button
          type="button"
          className="memory-create-btn"
          onClick={() => setEditing('new')}
        >
          + Thêm
        </button>
      </div>

      <div className="memory-filter-strip" role="tablist" aria-label="Lọc theo loại liên kết">
        {FILTER_KINDS.map(f => (
          <button
            key={f.key}
            type="button"
            role="tab"
            aria-selected={linkKind === f.key}
            className={'memory-filter-pill' + (linkKind === f.key ? ' is-active' : '')}
            onClick={() => setLinkKind(f.key)}
          >
            {f.label}
          </button>
        ))}
        {years.length > 1 &&
          years.map(y => (
            <button
              key={y}
              type="button"
              className={'memory-filter-pill year' + (yearFilter === y ? ' is-active' : '')}
              onClick={() => setYearFilter(prev => (prev === y ? '' : y))}
            >
              {y}
            </button>
          ))}
      </div>

      {pendingSync && (
        <div className="memory-sync-hint">Đang đồng bộ ký ức lên Cloud…</div>
      )}

      {undoItem && (
        <div className="emotion-undo-bar memory-undo-bar">
          <span>Đã xóa ký ức “{undoItem.title}”</span>
          <button
            type="button"
            onClick={() => {
              restoreMemoryAnchor(undoItem);
              setUndoItem(null);
            }}
          >
            Hoàn tác
          </button>
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="memory-empty-card">
          <div className="memory-empty-title">
            {allActive.length === 0
              ? 'Chưa có ký ức nào được ghi lại'
              : 'Không tìm thấy ký ức khớp bộ lọc'}
          </div>
          <p className="memory-empty-desc">
            {allActive.length === 0
              ? 'Gắn một giai đoạn nghe nhạc với cuốn sách đang đọc, chuyến đi, địa điểm hay khoảnh khắc đáng nhớ.'
              : 'Thử đổi từ khóa hoặc chọn lại bộ lọc loại liên kết.'}
          </p>
          {allActive.length === 0 && (
            <button
              type="button"
              className="memory-create-btn"
              onClick={() => setEditing('new')}
            >
              + Tạo ký ức đầu tiên
            </button>
          )}
        </div>
      ) : (
        <div className="memory-anchor-list">
          {filtered.map(anchor => {
            const isEraMem = anchor.id.startsWith('era-mem:');
            return (
            <article key={anchor.id} className="memory-anchor-card">
              <div className="memory-anchor-head">
                <div className="memory-anchor-title-col">
                  <strong className="memory-anchor-title">{anchor.title}</strong>
                  <span className="memory-anchor-date">
                    {fmtDayRange(anchor.startDay, anchor.endDay)}{isEraMem ? ' · từ Eras' : ''}
                  </span>
                </div>
                <div className="memory-anchor-actions">
                  <button
                    type="button"
                    className="memory-icon-btn"
                    aria-label={`Sửa ${anchor.title}`}
                    title="Sửa"
                    onClick={() => setEditing(anchor)}
                  >
                    ✎
                  </button>
                  <button
                    type="button"
                    className="memory-icon-btn danger"
                    aria-label={`Xóa ${anchor.title}`}
                    title="Xóa"
                    onClick={() => handleDelete(anchor)}
                  >
                    ✕
                  </button>
                </div>
              </div>

              {anchor.body && <p className="memory-anchor-body">{anchor.body}</p>}

              {(() => {
                const imgSrc = readMemoryPhoto(anchor.id);
                return imgSrc ? (
                  <div className="era-memory-media" style={{ marginTop: 4 }}>
                    <img src={imgSrc} alt="" style={{ maxHeight: 180, borderRadius: 8, objectFit: 'cover' }} />
                  </div>
                ) : null;
              })()}

              {anchor.links.length > 0 && (
                <div className="memory-chip-list">
                  {anchor.links.map((l, idx) => (
                    <button
                      key={`${l.kind}-${l.labelSnapshot}-${idx}`}
                      type="button"
                      className="memory-link-chip"
                      onClick={() => handleLinkClick(l, anchor)}
                    >
                      <span className="memory-link-kind">{MEMORY_LINK_KIND_LABELS[l.kind]}</span>
                      <span>{l.labelSnapshot}</span>
                    </button>
                  ))}
                </div>
              )}

              {anchor.queueSnapshot && anchor.queueSnapshot.length > 0 && (
                <div className="memory-anchor-foot">
                  <button
                    type="button"
                    className="memory-play-btn"
                    onClick={() => handlePlayQueue(anchor)}
                  >
                    ▶ Phát danh sách ({anchor.queueSnapshot.length})
                  </button>
                  <button
                    type="button"
                    className="memory-session-btn"
                    onClick={() => c.go('dayReplay', `sessions:${anchor.startDay}`)}
                  >
                    Mở phiên nghe ›
                  </button>
                </div>
              )}

              {anchor.conflictCopies && anchor.conflictCopies.length > 0 && (
                <div className="memory-conflict-box">
                  <div className="memory-conflict-head">
                    <strong>Có {anchor.conflictCopies.length} bản chỉnh sửa song song từ thiết bị khác</strong>
                    <button
                      type="button"
                      onClick={() => dismissMemoryConflictCopies(anchor.id)}
                    >
                      Đã xem
                    </button>
                  </div>
                  {anchor.conflictCopies.map((copy, idx) => (
                    <div key={idx} className="memory-conflict-copy">
                      <strong>{copy.title}</strong>
                      {copy.body && <p>{copy.body}</p>}
                    </div>
                  ))}
                </div>
              )}
            </article>
            );
          })}
        </div>
      )}

      {editing && (
        <MemoryAnchorEditorModal
          initial={editing === 'new' ? null : editing}
          vm={vm}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setUndoItem(null);
            setEraTick(t => t + 1);
          }}
        />
      )}
    </div>
  );
}
