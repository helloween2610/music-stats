import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  SONG_LIFECYCLE_META,
  type SongLifecycleState,
} from '../../../../shared/song-lifecycle';
import { getFresh, getSavedData } from '@/lib/api';
import { ini, vn, vnToday } from '@/lib/fmt';
import { getLocalLibrary } from '@/lib/local-library';
import { trackMetadata } from '@/lib/metadata';
import { canonicalAlbum } from '@/lib/album-groups';
import { SongListRow } from '@/screens/main';
import { LONGEVITY_LABEL_META } from '@/lib/listening-longevity';
import { useLongevityIndexMap, type TrackLongevityIcon } from '@/lib/longevity-index-store';
import { hydrateLifecycleIndex } from '@/lib/lifecycle-index-store';
import type { Ctx, VM } from '@/vm';

interface LifecycleSongRow {
  trackId: string;
  title: string;
  artist: string;
  album?: string;
  persistentId?: string;
  durationSeconds: number;
  state: SongLifecycleState;
  prevState?: SongLifecycleState | null;
  label: string;
  n: number;
  p: number;
  a: number;
  g: number;
  plays7d?: number;
  plays15d?: number;
  playsMonth?: number;
  playsAll?: number;
  eff7d?: number;
  eff15d?: number;
  eff30d?: number;
  effPrev30d?: number;
  effMonth?: number;
  effAll?: number;
  firstPlayDate: string;
  lastPlayDate: string;
  reason: string;
  anchorDate: string;
}

const UNIFIED_CHIP_ORDER: Array<
  | { kind: 'state'; id: SongLifecycleState }
  | { kind: 'special'; id: 'Seasonal'; color: string }
> = [
  { kind: 'state', id: 'obsession' },
  { kind: 'state', id: 'peak' },
  { kind: 'state', id: 'growing' },
  { kind: 'state', id: 'revival' },
  { kind: 'state', id: 'discovery' },
  { kind: 'state', id: 'evergreen' },
  { kind: 'state', id: 'stable' },
  { kind: 'state', id: 'cooling' },
  { kind: 'state', id: 'dormant' },
  { kind: 'special', id: 'Seasonal', color: '#7dd3fc' },
];

type UnifiedFilter = 'all' | SongLifecycleState | 'Seasonal';
type LifecycleDatePreset = 'all' | '7d' | '15d' | '30d' | 'month';

function shiftYmdLocal(ymd: string, deltaDays: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return ymd;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) + deltaDays * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

export function LifecycleStateIcon({ state, size = 13 }: { state: string; size?: number }) {
  const common = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    className: 'lifecycle-state-icon',
    'aria-hidden': true as const,
  };
  switch (state) {
    case 'obsession':
    case 'peak':
    case 'dominance':
      return <svg {...common}><path d="m3 18 2-10 4.5 4L12 5l2.5 7L19 8l2 10H3Z" /></svg>;
    case 'golden_age':
      return <svg {...common}><polygon points="12 3 14.8 8.7 21 9.6 16.5 14 17.6 20.2 12 17.2 6.4 20.2 7.5 14 3 9.6 9.2 8.7 12 3" /></svg>;
    case 'growing':
    case 'breakthrough':
      return <svg {...common}><polyline points="22 7 13.5 15.5 8.5 10.5 2 17" /><polyline points="16 7 22 7 22 13" /></svg>;
    case 'revival':
    case 'comeback':
      return <svg {...common}><path d="M3 12a9 9 0 0 1 15.5-6.3L21 8" /><path d="M21 3v5h-5" /><path d="M21 12a9 9 0 0 1-15.5 6.3L3 16" /><path d="M3 21v-5h5" /></svg>;
    case 'discovery':
      return <svg {...common}><path d="M12 5l1.9 5.1L19 12l-5.1 1.9L12 19l-1.9-5.1L5 12l5.1-1.9L12 5Z" /></svg>;
    case 'evergreen':
      return <svg {...common}><path d="M18.178 8c5.096 0 5.096 8 0 8-5.095 0-7.133-8-12.739-8-4.585 0-4.585 8 0 8 5.606 0 7.644-8 12.74-8Z" /></svg>;
    case 'stable':
    case 'steady':
      return <svg {...common}><polyline points="2 12 6 12 9 7 15 17 18 12 22 12" /></svg>;
    case 'cooling':
    case 'decline':
      return <svg {...common}><polyline points="22 17 13.5 8.5 8.5 13.5 2 7" /><polyline points="16 17 22 17 22 11" /></svg>;
    case 'dormant':
      return <svg {...common}><path d="M20 15.5A8.5 8.5 0 0 1 8.5 4a8.5 8.5 0 1 0 11.5 11.5Z" /></svg>;
    default:
      return <svg {...common}><circle cx="12" cy="12" r="4" /></svg>;
  }
}

const LIFECYCLE_LEGEND_ITEMS: Array<{
  key: string;
  label: string;
  color: string;
  desc: string;
  state?: SongLifecycleState;
  glyph?: string;
}> = [
  { key: 'discovery', state: 'discovery', label: 'Khám phá', color: SONG_LIFECYCLE_META.discovery.color, desc: 'Bài mới hoàn toàn (chưa có nền cũ), nghe lần đầu trong 14 ngày gần đây với tối thiểu 3 lượt trên 2 ngày khác nhau (từ ngày thứ 11 nếu đạt mức Mê mẩn sẽ chuyển sớm).' },
  { key: 'growing', state: 'growing', label: 'Tăng trưởng', color: SONG_LIFECYCLE_META.growing.color, desc: 'Lượt nghe 30 ngày tăng mạnh so với 30 ngày liền trước (≥1.5×).' },
  { key: 'peak', state: 'peak', label: 'Đỉnh cao', color: SONG_LIFECYCLE_META.peak.color, desc: 'Lượt nghe 30 ngày đạt cực đại lịch sử của bài (≥15 lượt trên ≥7 ngày khác nhau và cao hơn 30 ngày liền trước).' },
  { key: 'obsession', state: 'obsession', label: 'Mê mẩn', color: SONG_LIFECYCLE_META.obsession.color, desc: 'Nghe dồn cực mạnh trong 15 ngày gần nhất (≥15 lượt trên ≥7 ngày khác nhau và có nghe hôm nay hoặc hôm qua).' },
  { key: 'cooling', state: 'cooling', label: 'Hạ nhiệt', color: SONG_LIFECYCLE_META.cooling.color, desc: 'Lượt nghe giảm dần hoặc tạm lắng dưới 90 ngày.' },
  { key: 'stable', state: 'stable', label: 'Ổn định', color: SONG_LIFECYCLE_META.stable.color, desc: 'Nhịp nghe duy trì đều đặn quanh mức trung bình.' },
  { key: 'evergreen', state: 'evergreen', label: 'Bền vững', color: SONG_LIFECYCLE_META.evergreen.color, desc: 'Sống bền qua nhiều giai đoạn dài hạn, vẫn duy trì nghe đều không bị ngủ đông.' },
  { key: 'dormant', state: 'dormant', label: 'Ngủ đông', color: SONG_LIFECYCLE_META.dormant.color, desc: 'Không có lượt phát nào từ 90 ngày trở lên.' },
  { key: 'revival', state: 'revival', label: 'Hồi sinh', color: SONG_LIFECYCLE_META.revival.color, desc: 'Được nghe lại sau khoảng ngủ đông dài (≥90 ngày không phát).' },
  { key: 'Seasonal', glyph: '❖', label: 'Theo mùa', color: '#86cfe0', desc: 'Có xu hướng lặp lại vào cùng một mùa / tháng qua nhiều năm.' },
];

export function LifecycleIconLegendModal({ onClose }: { onClose: () => void }) {
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div
      className="emotion-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Chú giải biểu tượng vòng đời"
      onClick={onClose}
    >
      <div className="emotion-modal lifecycle-legend-modal" onClick={e => e.stopPropagation()}>
        <div className="emotion-modal-head">
          <div>
            <strong>Chú giải biểu tượng Vòng đời</strong>
            <div className="emotion-modal-sub">Ý nghĩa các icon hiển thị cạnh tên bài hát và trong Insights › Vòng đời</div>
          </div>
          <button type="button" className="emotion-modal-close" aria-label="Đóng" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="lifecycle-legend-list">
          {LIFECYCLE_LEGEND_ITEMS.map(item => (
            <div key={item.key} className="lifecycle-legend-row">
              <span
                className="lifecycle-legend-icon"
                style={{ ['--lc-color' as any]: item.color, color: item.color }}
                aria-hidden="true"
              >
                {item.state ? <LifecycleStateIcon state={item.state} size={14} /> : item.glyph}
              </span>
              <div className="lifecycle-legend-copy">
                <strong style={{ color: item.color }}>{item.label}</strong>
                <span>{item.desc}</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}

const RADAR_GLYPH_BY_KEY: Record<string, string> = {
  peak: '♛',
  growing: '↗',
  revival: '↺',
  discovery: '✧',
  Obsession: '✦',
  evergreen: '∞',
  stable: '≈',
  cooling: '↘',
};

function ActiveLifecycleRadar({
  countsByState,
  activeFilters,
  onToggle,
}: {
  countsByState: Record<SongLifecycleState, number>;
  activeFilters: Array<Exclude<UnifiedFilter, 'all'>>;
  onToggle: (filter: Exclude<UnifiedFilter, 'all'>) => void;
}) {
  const axes: Array<{ key: Exclude<UnifiedFilter, 'all'>; label: string; count: number; color: string }> = [
    { key: 'obsession', label: SONG_LIFECYCLE_META.obsession.shortLabel, count: countsByState.obsession || 0, color: SONG_LIFECYCLE_META.obsession.color },
    { key: 'cooling', label: SONG_LIFECYCLE_META.cooling.shortLabel, count: countsByState.cooling || 0, color: SONG_LIFECYCLE_META.cooling.color },
    { key: 'stable', label: SONG_LIFECYCLE_META.stable.shortLabel, count: countsByState.stable || 0, color: SONG_LIFECYCLE_META.stable.color },
    { key: 'evergreen', label: SONG_LIFECYCLE_META.evergreen.shortLabel, count: countsByState.evergreen || 0, color: SONG_LIFECYCLE_META.evergreen.color },
    { key: 'revival', label: SONG_LIFECYCLE_META.revival.shortLabel, count: countsByState.revival || 0, color: SONG_LIFECYCLE_META.revival.color },
    { key: 'discovery', label: SONG_LIFECYCLE_META.discovery.shortLabel, count: countsByState.discovery || 0, color: SONG_LIFECYCLE_META.discovery.color },
    { key: 'growing', label: SONG_LIFECYCLE_META.growing.shortLabel, count: countsByState.growing || 0, color: SONG_LIFECYCLE_META.growing.color },
    { key: 'peak', label: SONG_LIFECYCLE_META.peak.shortLabel, count: countsByState.peak || 0, color: SONG_LIFECYCLE_META.peak.color },
  ];

  const maxCount = axes.reduce((mx, a) => Math.max(mx, a.count), 0);
  if (maxCount <= 0) return null;

  const n = axes.length;
  const cx = 180;
  const cy = 138;
  const R = 94;

  const ratioFor = (count: number) => (count > 0 ? Math.sqrt(count / maxCount) : 0);
  const pointFor = (idx: number, ratio: number) => {
    const angle = -Math.PI / 2 + (idx * 2 * Math.PI) / n;
    const r = Math.max(0, Math.min(1, ratio)) * R;
    return { x: cx + r * Math.cos(angle), y: cy + r * Math.sin(angle) };
  };
  const labelPointFor = (idx: number, radiusPx: number) => {
    const angle = -Math.PI / 2 + (idx * 2 * Math.PI) / n;
    return { x: cx + radiusPx * Math.cos(angle), y: cy + radiusPx * Math.sin(angle), angle };
  };

  const polyPts = axes
    .map((a, i) => {
      const p = pointFor(i, ratioFor(a.count));
      return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    })
    .join(' ');

  const segs = axes.map((a, i) => {
    const next = (i + 1) % n;
    const b = axes[next];
    const p1 = pointFor(i, ratioFor(a.count));
    const p2 = pointFor(next, ratioFor(b.count));
    return {
      id: `lc-seg-${a.key}-${b.key}`,
      x1: p1.x,
      y1: p1.y,
      x2: p2.x,
      y2: p2.y,
      c1: a.color,
      c2: b.color,
    };
  });

  return (
    <div className="personality-radar-card lifecycle-radar-card">
      <svg
        className="personality-radar-svg"
        viewBox="-56 0 472 276"
        role="img"
        aria-label="Biểu đồ radar trạng thái vòng đời đang hoạt động (không gồm Ngủ đông)"
      >
        <defs>
          {segs.map(s => (
            <linearGradient
              key={`g-${s.id}`}
              id={`g-${s.id}`}
              gradientUnits="userSpaceOnUse"
              x1={s.x1}
              y1={s.y1}
              x2={s.x2}
              y2={s.y2}
            >
              <stop offset="0%" stopColor={s.c1} />
              <stop offset="100%" stopColor={s.c2} />
            </linearGradient>
          ))}
        </defs>

        {[0.25, 0.5, 0.75, 1].map(lvl => {
          const pts = Array.from({ length: n }, (_, i) => {
            const p = pointFor(i, lvl);
            return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
          }).join(' ');
          return (
            <polygon
              key={lvl}
              points={pts}
              fill="none"
              stroke="rgba(255,255,255,0.09)"
              strokeWidth={lvl === 1 ? 1 : 0.7}
            />
          );
        })}

        {axes.map((a, i) => {
          const end = pointFor(i, 1);
          const rawAngle = -Math.PI / 2 + (i * 2 * Math.PI) / n;
          const isVertical = Math.abs(Math.cos(rawAngle)) < 0.2;
          const lbl = labelPointFor(i, isVertical ? R + 21 : R + 10);
          const countStr = String(a.count);
          const iconSize = 12;
          const labelW = Math.round(a.label.length * 6.5);
          const badgeW = Math.max(18, Math.round(countStr.length * 6.6 + 8));
          const pillW = Math.max(80, Math.round(7 + iconSize + 4.5 + labelW + 5.5 + badgeW + 5));
          const pillH = 23;
          const isCenter = Math.abs(lbl.x - cx) < 16;
          const boxX = isCenter ? lbl.x - pillW / 2 : lbl.x > cx ? lbl.x + 1 : lbl.x - pillW - 1;
          const boxY = lbl.y - pillH / 2;
          const iconX = boxX + 7;
          const textX = iconX + iconSize + 4.5;
          const badgeX = boxX + pillW - badgeW - 3.5;
          const isSelected = activeFilters.includes(a.key);
          return (
            <g key={a.key}>
              <line
                x1={cx}
                y1={cy}
                x2={end.x}
                y2={end.y}
                stroke="rgba(255,255,255,0.1)"
                strokeWidth="0.8"
              />
              <g
                style={{ cursor: 'pointer', color: a.color }}
                onClick={() => onToggle(a.key)}
              >
                <rect
                  x={boxX}
                  y={boxY}
                  width={pillW}
                  height={pillH}
                  rx={6}
                  fill={a.color}
                  fillOpacity={isSelected ? 0.32 : 0.14}
                  stroke={a.color}
                  strokeOpacity={isSelected ? 0.98 : 0.55}
                  strokeWidth={isSelected ? '1.4' : '0.9'}
                />
                <g transform={`translate(${iconX.toFixed(1)}, ${(lbl.y - iconSize / 2).toFixed(1)})`}>
                  <LifecycleStateIcon state={a.key} size={iconSize} />
                </g>
                <text
                  x={textX}
                  y={lbl.y + 0.5}
                  textAnchor="start"
                  dominantBaseline="middle"
                  fill={a.color}
                  style={{ fontSize: '11.5px', fontWeight: 700 }}
                >
                  {a.label}
                </text>
                <rect
                  x={badgeX}
                  y={boxY + 2.8}
                  width={badgeW}
                  height={pillH - 5.6}
                  rx={4}
                  fill={a.color}
                  fillOpacity={isSelected ? 0.42 : 0.24}
                />
                <text
                  x={badgeX + badgeW / 2}
                  y={lbl.y + 0.5}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  fill="#f6f6f7"
                  style={{ fontSize: '10.5px', fontWeight: 700 }}
                >
                  {countStr}
                </text>
              </g>
            </g>
          );
        })}

        <polygon points={polyPts} fill="rgba(255,255,255,0.08)" stroke="none" />
        {segs.map(s => (
          <line
            key={s.id}
            x1={s.x1}
            y1={s.y1}
            x2={s.x2}
            y2={s.y2}
            stroke={`url(#g-${s.id})`}
            strokeWidth="2.6"
            strokeLinecap="round"
          />
        ))}
        {axes.map((a, i) => {
          const p = pointFor(i, ratioFor(a.count));
          return (
            <circle
              key={`dot-${a.key}`}
              cx={p.x}
              cy={p.y}
              r="3.9"
              fill={a.color}
              stroke="#111318"
              strokeWidth="1.2"
            />
          );
        })}
      </svg>
    </div>
  );
}

export function SongLifecyclePanel({ vm, c }: { vm: VM; c: Ctx }) {
  const today = vnToday();
  const [datePreset, setDatePreset] = useState<LifecycleDatePreset>('30d');
  const [activeFilters, setActiveFilters] = useState<Array<Exclude<UnifiedFilter, 'all'>>>([]);
  const [legendOpen, setLegendOpen] = useState(false);
  const longevityMap = useLongevityIndexMap();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [usedCache, setUsedCache] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [items, setItems] = useState<LifecycleSongRow[]>([]);
  const [countsByState, setCountsByState] = useState<Record<SongLifecycleState, number>>({
    obsession: 0,
    peak: 0,
    growing: 0,
    revival: 0,
    discovery: 0,
    evergreen: 0,
    stable: 0,
    cooling: 0,
    dormant: 0,
    unclassified: 0,
  });
  const [visibleLimit, setVisibleLimit] = useState(30);
  const [explainItem, setExplainItem] = useState<LifecycleSongRow | null>(null);
  const [changesOpen, setChangesOpen] = useState(false);

  const library = useMemo(() => {
    if (vm?.nowPlayingLibrary?.length) return vm.nowPlayingLibrary;
    if (vm?.playlistLibrary?.length) return vm.playlistLibrary;
    return getLocalLibrary();
  }, [vm?.nowPlayingLibrary, vm?.playlistLibrary]);

  const trackById = useMemo(() => {
    const map = new Map<string, any>();
    for (const row of library) {
      const id = String(row?.id || row?.tid || row?.track_id || '').trim();
      if (id) map.set(id, row);
    }
    return map;
  }, [library]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setUsedCache(false);

    const apiPath = `/insights/lifecycle?kind=song&asOf=${encodeURIComponent(today)}&v=6`;
    const load = async () => {
      try {
        const res = await getFresh(apiPath);
        if (cancelled) return;
        const nextItems = Array.isArray(res?.items) ? res.items : [];
        setItems(nextItems);
        hydrateLifecycleIndex(String(res?.asOf || today), nextItems);
        if (res?.countsByState) setCountsByState(res.countsByState);
        setLoading(false);
      } catch {
        const cached = await getSavedData(apiPath).catch(() => null);
        if (cancelled) return;
        if (Array.isArray(cached?.items)) {
          setItems(cached.items);
          hydrateLifecycleIndex(String(cached?.asOf || today), cached.items);
          if (cached?.countsByState) setCountsByState(cached.countsByState);
          setUsedCache(true);
          setLoading(false);
        } else {
          setItems([]);
          setError('Chưa tải được dữ liệu Vòng đời bài hát.');
          setLoading(false);
        }
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [today, reloadTick]);

  const dateCutoff = useMemo(() => {
    if (datePreset === '7d') return shiftYmdLocal(today, -6);
    if (datePreset === '15d') return shiftYmdLocal(today, -14);
    if (datePreset === '30d') return shiftYmdLocal(today, -29);
    if (datePreset === 'month') return `${today.slice(0, 7)}-01`;
    return null;
  }, [datePreset, today]);

  const dateFilteredItems = useMemo(() => {
    if (!dateCutoff) return items;
    return items.filter(it => (it.lastPlayDate || '') >= dateCutoff);
  }, [items, dateCutoff]);

  const activeCountsByState = useMemo(() => {
    if (!dateCutoff) return countsByState;
    const next: Record<SongLifecycleState, number> = {
      obsession: 0,
      peak: 0,
      growing: 0,
      revival: 0,
      discovery: 0,
      evergreen: 0,
      stable: 0,
      cooling: 0,
      dormant: 0,
      unclassified: 0,
    };
    for (const it of dateFilteredItems) {
      if (it.state in next) next[it.state] += 1;
    }
    return next;
  }, [dateCutoff, countsByState, dateFilteredItems]);

  const itemByTrackId = useMemo(() => {
    const m = new Map<string, LifecycleSongRow>();
    for (const it of dateFilteredItems) m.set(it.trackId, it);
    return m;
  }, [dateFilteredItems]);

  const fmtEff = (v: number): string => {
    const rounded = Math.round(v * 10) / 10;
    return Number.isInteger(rounded) ? vn(rounded) : rounded.toFixed(1).replace(/\.0$/, '');
  };

  const playsForPreset = (it: LifecycleSongRow, preset: LifecycleDatePreset): number => {
    if (preset === '7d') return it.eff7d ?? it.plays7d ?? it.n;
    if (preset === '15d') return it.eff15d ?? it.plays15d ?? it.n;
    if (preset === 'month') return it.effMonth ?? it.playsMonth ?? it.n;
    return it.eff30d ?? it.n;
  };

  const specialRowsById = useMemo(() => {
    const out: Record<
      'Seasonal',
      Array<{
        trackId: string;
        label: TrackLongevityIcon;
        lifecycle?: LifecycleSongRow;
        lib?: any;
        allPlays: number;
        displayPlays: number;
      }>
    > = { Seasonal: [] };

    for (const [tid, labels] of Object.entries(longevityMap || {})) {
      if (!Array.isArray(labels) || !labels.length) continue;
      const lib = trackById.get(tid);
      const lc = itemByTrackId.get(tid);
      if (dateCutoff && !lc) continue;
      if (!lib && !lc) continue;
      const allPlays = Number(lc?.effAll ?? lib?.allPlays ?? lib?.plays ?? lc?.playsAll ?? lc?.n ?? 0);
      const displayPlays = datePreset === 'all' ? allPlays : (lc ? playsForPreset(lc, datePreset) : allPlays);
      const match = labels.find(l => l.id === 'Seasonal');
      if (match) out.Seasonal.push({ trackId: tid, label: match, lifecycle: lc, lib, allPlays, displayPlays });
    }
    out.Seasonal.sort((a, b) => b.displayPlays - a.displayPlays || b.allPlays - a.allPlays || a.trackId.localeCompare(b.trackId));
    return out;
  }, [longevityMap, trackById, itemByTrackId, dateCutoff, datePreset]);

  const seasonalTrackIds = useMemo(
    () => new Set(specialRowsById.Seasonal.map(e => e.trackId)),
    [specialRowsById.Seasonal],
  );

  const isOnlySpecialFilter = activeFilters.length === 1 && activeFilters[0] === 'Seasonal';
  const onlySpecialKey = isOnlySpecialFilter ? ('Seasonal' as const) : null;
  const filteredSpecial = onlySpecialKey ? specialRowsById[onlySpecialKey] : [];

  const filtered = useMemo(() => {
    const base =
      activeFilters.length === 0
        ? dateFilteredItems.filter(it => it.state !== 'unclassified')
        : isOnlySpecialFilter
          ? []
          : dateFilteredItems.filter(it => {
              if (activeFilters.includes(it.state)) return true;
              if (activeFilters.includes('Seasonal') && seasonalTrackIds.has(it.trackId)) return true;
              return false;
            });
    if (datePreset === 'all') return base;
    return [...base].sort((a, b) => playsForPreset(b, datePreset) - playsForPreset(a, datePreset) || b.n - a.n);
  }, [dateFilteredItems, activeFilters, isOnlySpecialFilter, seasonalTrackIds, datePreset]);

  const shown = filtered.slice(0, visibleLimit);
  const shownSpecial = filteredSpecial.slice(0, visibleLimit);

  const stateChanges = useMemo(() => {
    const changed = items.filter(
      it => it.prevState && it.prevState !== it.state && (it.state !== 'unclassified' || it.prevState !== 'unclassified'),
    );
    return changed.sort((a, b) => {
      const aOrder = Math.min(
        SONG_LIFECYCLE_META[a.state]?.order ?? 9,
        SONG_LIFECYCLE_META[a.prevState as SongLifecycleState]?.order ?? 9,
      );
      const bOrder = Math.min(
        SONG_LIFECYCLE_META[b.state]?.order ?? 9,
        SONG_LIFECYCLE_META[b.prevState as SongLifecycleState]?.order ?? 9,
      );
      return aOrder - bOrder || (b.eff30d ?? b.n) - (a.eff30d ?? a.n);
    });
  }, [items]);

  const leftSelectedStates = useMemo(() => {
    if (!activeFilters.length) return [];
    const selectedStates = new Set(activeFilters.filter(f => f !== 'Seasonal'));
    if (!selectedStates.size) return [];
    return stateChanges.filter(
      it => it.prevState && selectedStates.has(it.prevState) && !selectedStates.has(it.state),
    );
  }, [activeFilters, stateChanges]);

  const explainModal = explainItem && typeof document !== 'undefined' && createPortal(
    <div
      className="affinity-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Giải thích vòng đời ${explainItem.title}`}
      onClick={() => setExplainItem(null)}
    >
      <div className="affinity-modal-card" onClick={e => e.stopPropagation()}>
        <div className="affinity-modal-head">
          <div className="affinity-modal-title">
            <strong>{explainItem.title}</strong>
            <span className="t3">{explainItem.artist}</span>
          </div>
          <button
            type="button"
            className="affinity-modal-close"
            aria-label="Đóng"
            onClick={() => setExplainItem(null)}
          >
            ✕
          </button>
        </div>

        {(() => {
          const stMeta = SONG_LIFECYCLE_META[explainItem.state];
          const prevMeta = explainItem.prevState && explainItem.prevState !== explainItem.state
            ? SONG_LIFECYCLE_META[explainItem.prevState]
            : null;
          const eff30 = explainItem.eff30d ?? explainItem.n;
          const effPrev30 = explainItem.effPrev30d ?? explainItem.p;
          const effDelta = Math.round((eff30 - effPrev30) * 10) / 10;
          return (
            <>
              <div className="affinity-modal-hero num">
                <div className="affinity-modal-score-box" style={{ gap: 8, flexWrap: 'wrap' }}>
                  <span
                    className="lifecycle-explain-pill"
                    style={{ color: stMeta.color, borderColor: `${stMeta.color}55` }}
                  >
                    <LifecycleStateIcon state={explainItem.state} size={13} />
                    <strong>{stMeta.label}</strong>
                  </span>
                  {prevMeta && (
                    <span className="t3" style={{ fontSize: 11.5 }}>
                      Hôm qua: <span style={{ color: prevMeta.color, fontWeight: 600 }}>{prevMeta.shortLabel}</span> → {stMeta.shortLabel}
                    </span>
                  )}
                </div>
                <div className="affinity-modal-facts t3">
                  <span>Lần đầu: <b>{explainItem.firstPlayDate}</b></span>
                  <span>· Lần cuối: <b>{explainItem.g === 0 ? 'Hôm nay' : `${explainItem.g} ngày trước`}</b></span>
                </div>
              </div>

              <div className="affinity-comp-list">
                <div className="affinity-comp-row">
                  <div className="affinity-comp-head">
                    <strong>30 ngày gần nhất (W30)</strong>
                    <span className="num affinity-comp-val">
                      <b>{fmtEff(eff30)}x</b>
                      <span className={'affinity-comp-delta ' + (effDelta > 0 ? 'is-up' : effDelta < 0 ? 'is-down' : '')}>
                        {effDelta > 0 ? `+${fmtEff(effDelta)}` : effDelta < 0 ? `−${fmtEff(Math.abs(effDelta))}` : '0'}
                      </span>
                    </span>
                  </div>
                  <div className="affinity-comp-detail t3">
                    Thực nghe: {vn(explainItem.n)} lượt trên {vn(explainItem.a)} ngày · 30 ngày trước (P30): {fmtEff(effPrev30)}x ({vn(explainItem.p)} lượt thực)
                  </div>
                </div>

                <div className="affinity-comp-row">
                  <div className="affinity-comp-head">
                    <strong>15 ngày (W15) · 7 ngày · Tháng này</strong>
                    <span className="num affinity-comp-val">
                      <b>{fmtEff(explainItem.eff15d ?? explainItem.plays15d ?? 0)}x</b>
                      <span className="t3"> · {fmtEff(explainItem.eff7d ?? explainItem.plays7d ?? 0)}x · {fmtEff(explainItem.effMonth ?? explainItem.playsMonth ?? 0)}x</span>
                    </span>
                  </div>
                  <div className="affinity-comp-detail t3">
                    Thực nghe: {vn(explainItem.plays15d ?? 0)} lượt (15d) · {vn(explainItem.plays7d ?? 0)} lượt (7d) · {vn(explainItem.playsMonth ?? 0)} lượt (tháng này)
                  </div>
                </div>

                <div className="affinity-comp-row">
                  <div className="affinity-comp-head">
                    <strong>Lý do xếp trạng thái</strong>
                  </div>
                  <div className="affinity-comp-detail t3">{explainItem.reason}</div>
                </div>
              </div>
            </>
          );
        })()}
      </div>
    </div>,
    document.body,
  );

  return (
    <section className="lifecycle-panel" aria-label="Vòng đời bài hát">
      <div className="lifecycle-filter-bar">
        <div className="bpd-pills is-single-row" role="group" aria-label="Lọc thời gian vòng đời">
          {(
            [
              ['all', 'All'],
              ['7d', '7d'],
              ['15d', '15d'],
              ['30d', '30d'],
              ['month', 'Tháng này'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={datePreset === id ? 'on' : ''}
              aria-pressed={datePreset === id}
              onClick={() => {
                setDatePreset(id);
                setVisibleLimit(30);
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="lifecycle-radar-help-btn is-inline"
          aria-label="Chú giải biểu tượng vòng đời"
          title="Chú giải biểu tượng vòng đời"
          onClick={() => setLegendOpen(true)}
        >
          ?
        </button>
      </div>

      {usedCache && (
        <div className="lifecycle-head">
          <span className="insights-cache-pill">Bản lưu</span>
        </div>
      )}

      {!loading && !error && stateChanges.length > 0 && (
        <div className="lifecycle-changes-box">
          <button
            type="button"
            className="lifecycle-changes-toggle"
            aria-expanded={changesOpen}
            onClick={() => setChangesOpen(v => !v)}
          >
            <span>Đổi trạng thái hôm nay</span>
            <span className="lifecycle-changes-badge num">{stateChanges.length}</span>
            <span className="lifecycle-changes-chev" aria-hidden="true">{changesOpen ? '▾' : '▸'}</span>
          </button>
          {changesOpen && (
            <div className="lifecycle-changes-list">
              {stateChanges.map(it => {
                const prevM = SONG_LIFECYCLE_META[it.prevState as SongLifecycleState];
                const curM = SONG_LIFECYCLE_META[it.state];
                return (
                  <div key={it.trackId} className="lifecycle-change-row">
                    <button
                      type="button"
                      className="lifecycle-change-song"
                      onClick={() => c.go('song', it.trackId)}
                    >
                      <strong className="ellipsis">{it.title}</strong>
                      <span className="t3 ellipsis">{it.artist}</span>
                    </button>
                    <button
                      type="button"
                      className="lifecycle-change-trans"
                      onClick={() => setExplainItem(it)}
                      title="Xem chi tiết vòng đời"
                    >
                      <span style={{ color: prevM.color }}>{prevM.shortLabel}</span>
                      <span className="t3">→</span>
                      <span style={{ color: curM.color }}>{curM.shortLabel}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
      {!loading && !error && (
        <div className="lifecycle-radar-wrap">
          <ActiveLifecycleRadar
            countsByState={activeCountsByState}
            activeFilters={activeFilters}
            onToggle={key => {
              setActiveFilters(prev =>
                prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key],
              );
              setVisibleLimit(30);
            }}
          />
        </div>
      )}
      {!loading && !error && !changesOpen && leftSelectedStates.length > 0 && (
        <div className="lifecycle-left-notice">
          <div className="lifecycle-left-head t3">Vừa rời nhóm hôm nay ({leftSelectedStates.length})</div>
          <div className="lifecycle-left-list">
            {leftSelectedStates.map(it => {
              const prevM = SONG_LIFECYCLE_META[it.prevState!];
              const curM = SONG_LIFECYCLE_META[it.state];
              return (
                <div key={it.trackId} className="lifecycle-left-row">
                  <button
                    type="button"
                    className="lifecycle-change-song"
                    onClick={() => c.go('song', it.trackId)}
                  >
                    <strong className="ellipsis">{it.title}</strong>
                    <span className="t3 ellipsis">{it.artist}</span>
                  </button>
                  <button
                    type="button"
                    className="lifecycle-change-trans"
                    onClick={() => setExplainItem(it)}
                    title="Xem chi tiết vòng đời"
                  >
                    <span style={{ color: prevM.color }}>{prevM.shortLabel}</span>
                    <span className="t3">→</span>
                    <span style={{ color: curM.color }}>{curM.shortLabel}</span>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}
      {legendOpen && <LifecycleIconLegendModal onClose={() => setLegendOpen(false)} />}
      {explainModal}

      {isOnlySpecialFilter ? (
        shownSpecial.length === 0 ? (
          <div className="insights-state-box t3">Chưa có bài hát nào đạt nhãn này.</div>
        ) : (
          <>
            <div className="card song-list lifecycle-song-list">
              {shownSpecial.map((entry, idx) => {
                const lib = entry.lib;
                const lc = entry.lifecycle;
                const img = vm?.artwork?.tracks?.[entry.trackId] || lib?.image;
                const rawMeta = lib
                  ? (Array.isArray(lib.metadata) && lib.metadata.length ? lib.metadata : trackMetadata(lib, today))
                  : trackMetadata({ duration_s: lc?.durationSeconds || undefined }, today);
                const albumArtist = lib?.albumArtist || lib?.album_artist || lc?.artist || '';
                const canonicalAlb = canonicalAlbum(albumArtist, lib?.album || lc?.album || '');
                const pid = lib?.apple_pid || lib?.applePid || lib?.persistentId || lc?.persistentId;
                const inLibrary = lib ? lib.in_library !== 0 : !!pid;
                const primaryLbl = entry.label;
                const primaryColor = '#7dd3fc';

                const row: any = {
                  tid: entry.trackId,
                  listIndex: idx + 1,
                  title: lib?.title || lc?.title || '',
                  artist: lib?.artist || lc?.artist || '',
                  album: canonicalAlb,
                  albumDisplay: canonicalAlb,
                  albumDisplayTone: lib?.albumTone || 'gray',
                  originalAlbum: lib?.originalAlbum || lib?.album || lc?.album,
                  albumArtist,
                  ini: ini(lib?.title || lc?.title || ''),
                  img,
                  metadata: rawMeta,
                  titleTone: !inLibrary ? 'outside-library' : (lib?.titleTone || 'gray'),
                  disliked: lib?.disliked === true,
                  artistTone: lib?.artistTone || 'gray',
                  albumTone: lib?.albumTone || 'gray',
                  allTimeRank: lib?.allTimeRank,
                  rankWeight: lib?.rankWeight ?? lib?.rank_weight,
                  applePid: pid,
                  duration_s: lib?.duration_s || lc?.durationSeconds || undefined,
                  last_played: lib?.last_played ?? lib?.lastPlayed,
                  outsideLibrary: !inLibrary,
                  historySelectable: true,
                  onTap: () => c.go('song', entry.trackId),
                };

                const eff30 = lc?.eff30d ?? lc?.n ?? 0;
                const effPrev30 = lc?.effPrev30d ?? lc?.p ?? 0;
                const spDelta = Math.round((eff30 - effPrev30) * 10) / 10;

                return (
                  <SongListRow
                    key={entry.trackId}
                    r={row}
                    twoLine
                    overrideRight
                    right={
                      <button
                        type="button"
                        className="lifecycle-right lifecycle-score-trigger num"
                        data-shortcut-action="1"
                        disabled={!lc}
                        aria-label={`Giải thích vòng đời ${row.title}`}
                        title={lc?.reason || 'Chạm để xem chi tiết vòng đời'}
                        onPointerDown={e => e.stopPropagation()}
                        onTouchStart={e => e.stopPropagation()}
                        onMouseDown={e => e.stopPropagation()}
                        onClick={e => {
                          e.preventDefault();
                          e.stopPropagation();
                          if (lc) setExplainItem(lc);
                        }}
                      >
                        <span className="lifecycle-wp">
                          {fmtEff(entry.displayPlays)}x
                        </span>
                        {lc && (datePreset === '30d' || datePreset === 'all') && lc.state !== 'dormant' && (
                          <span className={'lifecycle-wp-delta' + (spDelta > 0 ? ' is-up' : spDelta < 0 ? ' is-down' : '')}>
                            {spDelta > 0 ? `+${fmtEff(spDelta)}` : spDelta < 0 ? `−${fmtEff(Math.abs(spDelta))}` : '0'}
                          </span>
                        )}
                      </button>
                    }
                  />
                );
              })}
            </div>

            {filteredSpecial.length > visibleLimit && (
              <div className="lifecycle-more-wrap">
                <button
                  type="button"
                  className="insights-action-btn"
                  onClick={() => setVisibleLimit(v => v + 40)}
                >
                  Xem thêm ({vn(filteredSpecial.length - visibleLimit)} bài)
                </button>
              </div>
            )}
          </>
        )
      ) : loading ? (
        <div className="insights-state-box t3">Đang phân loại vòng đời bài hát…</div>
      ) : error ? (
        <div className="insights-state-box is-error" role="alert">
          <p>{error}</p>
          <button type="button" className="insights-retry-btn" onClick={() => setReloadTick(t => t + 1)}>
            Thử lại
          </button>
        </div>
      ) : shown.length === 0 ? (
        <div className="insights-state-box t3">Không có bài hát nào ở trạng thái này.</div>
      ) : (
        <>
          <div className="card song-list lifecycle-song-list">
            {shown.map((it, idx) => {
              const lib = trackById.get(it.trackId);
              const img = vm?.artwork?.tracks?.[it.trackId] || lib?.image;
              const rawMeta = lib
                ? (Array.isArray(lib.metadata) && lib.metadata.length ? lib.metadata : trackMetadata(lib, today))
                : trackMetadata({ duration_s: it.durationSeconds || undefined }, today);
              const albumArtist = lib?.albumArtist || lib?.album_artist || it.artist;
              const canonicalAlb = canonicalAlbum(albumArtist, lib?.album || it.album || '');
              const pid = lib?.apple_pid || lib?.applePid || lib?.persistentId || it.persistentId;
              const inLibrary = lib ? lib.in_library !== 0 : !!pid;
              const meta = SONG_LIFECYCLE_META[it.state];
              const eff30 = it.eff30d ?? it.n;
              const effPrev30 = it.effPrev30d ?? it.p;
              const delta = Math.round((eff30 - effPrev30) * 10) / 10;

              const row: any = {
                tid: it.trackId,
                listIndex: idx + 1,
                title: lib?.title || it.title,
                artist: lib?.artist || it.artist,
                album: canonicalAlb,
                albumDisplay: canonicalAlb,
                albumDisplayTone: lib?.albumTone || 'gray',
                originalAlbum: lib?.originalAlbum || lib?.album || it.album,
                albumArtist,
                ini: ini(lib?.title || it.title),
                img,
                metadata: rawMeta,
                titleTone: !inLibrary ? 'outside-library' : (lib?.titleTone || 'gray'),
                disliked: lib?.disliked === true,
                artistTone: lib?.artistTone || 'gray',
                albumTone: lib?.albumTone || 'gray',
                allTimeRank: lib?.allTimeRank,
                rankWeight: lib?.rankWeight ?? lib?.rank_weight,
                applePid: pid,
                duration_s: lib?.duration_s || it.durationSeconds || undefined,
                last_played: lib?.last_played ?? lib?.lastPlayed,
                outsideLibrary: !inLibrary,
                historySelectable: true,
                onTap: () => c.go('song', it.trackId),
              };

              return (
                <SongListRow
                  key={it.trackId}
                  r={row}
                  twoLine
                  overrideRight
                  right={
                    <button
                      type="button"
                      className="lifecycle-right lifecycle-score-trigger num"
                      data-shortcut-action="1"
                      aria-label={`Giải thích vòng đời ${row.title}`}
                      title={it.reason}
                      onPointerDown={e => e.stopPropagation()}
                      onTouchStart={e => e.stopPropagation()}
                      onMouseDown={e => e.stopPropagation()}
                      onClick={e => {
                        e.preventDefault();
                        e.stopPropagation();
                        setExplainItem(it);
                      }}
                    >
                      <span className="lifecycle-wp">
                        {datePreset === '7d' || datePreset === '15d' || datePreset === 'month'
                          ? `${fmtEff(playsForPreset(it, datePreset))}x`
                          : it.state === 'dormant'
                            ? `${vn(it.g)}d`
                            : `${fmtEff(eff30)}x`}
                      </span>
                      {(datePreset === '30d' || datePreset === 'all') && it.state !== 'dormant' && (
                        <span className={'lifecycle-wp-delta' + (delta > 0 ? ' is-up' : delta < 0 ? ' is-down' : '')}>
                          {delta > 0 ? `+${fmtEff(delta)}` : delta < 0 ? `−${fmtEff(Math.abs(delta))}` : '0'}
                        </span>
                      )}
                    </button>
                  }
                />
              );
            })}
          </div>

          {filtered.length > visibleLimit && (
            <div className="lifecycle-more-wrap">
              <button
                type="button"
                className="insights-action-btn"
                onClick={() => setVisibleLimit(v => v + 40)}
              >
                Xem thêm ({vn(filtered.length - visibleLimit)} bài)
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
