import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArtworkRank } from '@/components/artwork-rank';
import {
  BONUS_RULES,
  bonusHours,
  bonusRuleLabel,
  formatBonusEvidenceSummary,
  loadBonusDashboard,
  revokeBonus,
  saveBonusSetting,
  type BonusRule,
} from '@/lib/bonus';
import { fmtPlays, vnToday } from '@/lib/fmt';
import type { Ctx } from '@/vm';

type Preset = '7d' | '15d' | '30d' | '90d' | 'month' | 'year' | 'all' | 'custom';
type Metric = 'plays' | 'duration';
type ViewTab = 'overview' | 'ledger';
type AffectedTab = 'mostRewarded' | 'mostPenalized' | 'topNetGain' | 'topNetDrop';
type BoardTab = 'songs' | 'artists' | 'albums';
type LedgerStatus = 'effective' | 'revoked' | 'excluded' | 'disabled' | 'all';

const shiftDay = (day: string, delta: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + delta * 86_400_000).toISOString().slice(0, 10);

function presetRange(preset: Preset, today: string, customFrom: string, customTo: string): { from: string; to: string } {
  if (preset === '7d') return { from: shiftDay(today, -6), to: today };
  if (preset === '15d') return { from: shiftDay(today, -14), to: today };
  if (preset === '30d') return { from: shiftDay(today, -29), to: today };
  if (preset === '90d') return { from: shiftDay(today, -89), to: today };
  if (preset === 'month') return { from: `${today.slice(0, 7)}-01`, to: today };
  if (preset === 'year') return { from: `${today.slice(0, 4)}-01-01`, to: today };
  if (preset === 'all') return { from: '2024-04-01', to: today };
  return { from: customFrom || shiftDay(today, -29), to: customTo || today };
}

const RULE_ORDER = [
  'intentional_start',
  'consecutive_replay',
  'daily_replay',
  'daily_loyalty',
  'discovery_streak',
  'sustained_loyalty',
  'track_rediscovery',
  'era_journey',
  'sleep',
  'read',
  'work',
  'inactivity',
] as const;

const RULE_NAME: Record<string, string> = {
  intentional_start: 'Chủ động',
  consecutive_replay: 'Liên tiếp',
  daily_replay: 'Trong ngày',
  daily_loyalty: 'Chuỗi ngày',
  discovery_streak: 'Khám phá',
  sustained_loyalty: 'Bền vững',
  track_rediscovery: 'Hồi sinh',
  era_journey: 'Eras',
  sleep: 'Ngủ',
  read: 'Read',
  work: 'Work',
  inactivity: 'Ít nghe',
};

const RULE_FULL_NAME: Record<string, string> = {
  intentional_start: 'Chủ động bắt đầu',
  consecutive_replay: 'Nghe lại liên tiếp',
  daily_replay: 'Nghe lại trong ngày',
  daily_loyalty: 'Chuỗi ngày liên tiếp',
  discovery_streak: 'Khám phá thành công',
  era_journey: 'Eras',
  track_rediscovery: 'Hồi sinh bài hát',
  sustained_loyalty: 'Bền vững',
  sleep: 'Nghe ngủ (Sleep)',
  read: 'Nghe đọc (Read)',
  work: 'Nghe làm việc (Work)',
  inactivity: 'Không nghe đủ tháng',
};

const STATUS_LABEL: Record<string, string> = {
  effective: 'Đang tính',
  revoked: 'Đã thu hồi',
  excluded: 'Bị loại trùng',
  disabled: 'Rule đang tắt',
};

const fmtPct = (v: number | null | undefined, sign = false) =>
  v == null || !Number.isFinite(v) ? '—' : `${sign && v > 0 ? '+' : ''}${v.toFixed(1)}%`;

const round1 = (value: number) => Math.round((value + Number.EPSILON) * 10) / 10;

const fmtSignedAmount = (milli: number, durationMs: number, metric: Metric) =>
  metric === 'duration'
    ? `${durationMs < 0 ? '−' : durationMs > 0 ? '+' : ''}${bonusHours(Math.abs(durationMs))}`
    : fmtPlays(round1(milli / 1000), { sign: true });

const fmtUnsignedAmount = (milli: number, durationMs: number, metric: Metric) =>
  metric === 'duration' ? bonusHours(Math.abs(durationMs)) : fmtPlays(round1(Math.abs(milli) / 1000));

const BONUS_RULE_COLOR: Record<string, string> = {
  intentional_start: '#fde68a',
  consecutive_replay: '#f2b880',
  daily_replay: '#f5b041',
  daily_loyalty: '#9fd0a8',
  discovery_streak: '#7dd3fc',
  sustained_loyalty: '#f2d88f',
  track_rediscovery: '#e5989b',
  era_journey: '#a78bfa',
  sleep: '#818cf8',
  read: '#c084fc',
  work: '#60a5fa',
  inactivity: '#f87171',
};

const BONUS_RULE_GLYPH: Record<string, string> = {
  intentional_start: '◎',
  consecutive_replay: '↻',
  daily_replay: '✦',
  daily_loyalty: '↗',
  discovery_streak: '✧',
  sustained_loyalty: '∞',
  track_rediscovery: '↺',
  era_journey: '❖',
  sleep: '☾',
  read: '▤',
  work: '▣',
  inactivity: '↘',
};

function BonusRuleIcon({ ruleId, size = 13 }: { ruleId: string; size?: number }) {
  const common = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    className: 'bpd-rule-svg',
    'aria-hidden': true as const,
  };
  switch (ruleId) {
    case 'intentional_start':
      return <svg {...common}><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="3" /></svg>;
    case 'consecutive_replay':
      return <svg {...common}><path d="m17 2 4 4-4 4" /><path d="M3 11V9a4 4 0 0 1 4-4h14" /><path d="m7 22-4-4 4-4" /><path d="M21 13v2a4 4 0 0 1-4 4H3" /></svg>;
    case 'daily_replay':
      return <svg {...common}><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" /></svg>;
    case 'daily_loyalty':
      return <svg {...common}><polyline points="22 7 13.5 15.5 8.5 10.5 2 17" /><polyline points="16 7 22 7 22 13" /></svg>;
    case 'discovery_streak':
      return <svg {...common}><path d="M12 5l1.9 5.1L19 12l-5.1 1.9L12 19l-1.9-5.1L5 12l5.1-1.9L12 5Z" /></svg>;
    case 'sustained_loyalty':
      return <svg {...common}><path d="M18.178 8c5.096 0 5.096 8 0 8-5.095 0-7.133-8-12.739-8-4.585 0-4.585 8 0 8 5.606 0 7.644-8 12.74-8Z" /></svg>;
    case 'track_rediscovery':
      return <svg {...common}><path d="M3 12a9 9 0 0 1 15.5-6.3L21 8" /><path d="M21 3v5h-5" /><path d="M21 12a9 9 0 0 1-15.5 6.3L3 16" /><path d="M3 21v-5h5" /></svg>;
    case 'era_journey':
      return <svg {...common}><polygon points="12 2 15.5 8.5 22 12 15.5 15.5 12 22 8.5 15.5 2 12 8.5 8.5 12 2" /></svg>;
    case 'sleep':
      return <svg {...common}><path d="M20 15.5A8.5 8.5 0 0 1 8.5 4a8.5 8.5 0 1 0 11.5 11.5Z" /></svg>;
    case 'read':
      return <svg {...common}><path d="M12 6C9 4 5 4 2 5v14c3-1 7-1 10 1 3-2 7-2 10-1V5c-3-1-7-1-10 1Zm0 0v14" /></svg>;
    case 'work':
      return <svg {...common}><rect x="3" y="7" width="18" height="13" rx="2" /><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /></svg>;
    case 'inactivity':
      return <svg {...common}><polyline points="22 17 13.5 8.5 8.5 13.5 2 7" /><polyline points="16 17 22 17 22 11" /></svg>;
    default:
      return <svg {...common}><circle cx="12" cy="12" r="4" /></svg>;
  }
}

function toSettingRuleId(ruleId: string): BonusRule | null {
  if (ruleId === 'read' || ruleId === 'work') return 'sleep';
  const match = BONUS_RULES.find(r => r.id === ruleId);
  return match ? match.id : null;
}

const BONUS_RADAR_ORDER: readonly string[] = [
  'daily_replay',
  'daily_loyalty',
  'sustained_loyalty',
  'track_rediscovery',
  'era_journey',
  'discovery_streak',
  'intentional_start',
  'consecutive_replay',
];

function BonusRulesRadar({
  rows,
  metric,
  onSelectRule,
  onOpenHelp,
}: {
  rows: any[];
  metric: Metric;
  onSelectRule: (ruleId: string) => void;
  onOpenHelp: () => void;
}) {
  const bonusRows = [...(rows || [])]
    .filter((r: any) => r.kind === 'bonus')
    .sort((a: any, b: any) => {
      const ia = BONUS_RADAR_ORDER.indexOf(a.id);
      const ib = BONUS_RADAR_ORDER.indexOf(b.id);
      return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
    });

  const axes = bonusRows.map((r: any) => {
    const val = metric === 'duration' ? Math.max(0, Number(r.durationMs || 0)) : Math.max(0, Number(r.milli || 0));
    const displayVal =
      metric === 'duration'
        ? bonusHours(val)
        : fmtPlays(val / 1000);
    return {
      id: String(r.id),
      label: RULE_NAME[r.id] || bonusRuleLabel(r.id),
      val,
      displayVal,
      color: BONUS_RULE_COLOR[r.id] || '#f2d88f',
      glyph: BONUS_RULE_GLYPH[r.id] || '✦',
    };
  });

  const maxVal = axes.reduce((mx, a) => Math.max(mx, a.val), 0);
  if (axes.length < 3 || maxVal <= 0) return null;

  const n = axes.length;
  const cx = 180;
  const cy = 138;
  const R = 94;

  const ratioFor = (v: number) => (v > 0 ? Math.sqrt(v / maxVal) : 0);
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
      const p = pointFor(i, ratioFor(a.val));
      return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    })
    .join(' ');

  const segs = axes.map((a, i) => {
    const next = (i + 1) % n;
    const b = axes[next];
    const p1 = pointFor(i, ratioFor(a.val));
    const p2 = pointFor(next, ratioFor(b.val));
    return {
      id: `bpd-seg-${a.id}-${b.id}`,
      x1: p1.x,
      y1: p1.y,
      x2: p2.x,
      y2: p2.y,
      c1: a.color,
      c2: b.color,
    };
  });

  return (
    <div
      className="bpd-table-wrap"
      style={{ position: 'relative', marginBottom: 10, padding: '4px 6px', display: 'flex', justifyContent: 'center' }}
    >
      <button
        type="button"
        className="lifecycle-radar-help-btn"
        style={{ top: 8, right: 8 }}
        aria-label="Giải thích cách tính các quy tắc thưởng & phạt"
        title="Giải thích cách tính các quy tắc thưởng & phạt"
        onClick={onOpenHelp}
      >
        ?
      </button>
      <svg
        className="personality-radar-svg"
        viewBox="-30 0 420 276"
        role="img"
        aria-label="Biểu đồ radar điểm thưởng theo quy tắc"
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
          const iconSize = 12;
          const textW = Math.round(a.label.length * 6.5);
          const pillW = Math.max(70, Math.round(iconSize + 4.5 + textW + 16));
          const pillH = 23;
          const isCenter = Math.abs(lbl.x - cx) < 16;
          const boxX = isCenter ? lbl.x - pillW / 2 : lbl.x > cx ? lbl.x + 1 : lbl.x - pillW - 1;
          const boxY = lbl.y - pillH / 2;
          const iconX = boxX + 7;
          const textX = iconX + iconSize + 4.5;
          return (
            <g key={a.id}>
              <line
                x1={cx}
                y1={cy}
                x2={end.x}
                y2={end.y}
                stroke="rgba(255,255,255,0.1)"
                strokeWidth="0.8"
              />
              <g style={{ cursor: 'pointer', color: a.color }} onClick={() => onSelectRule(a.id)}>
                <title>{`${a.label}: +${a.displayVal}`}</title>
                <rect
                  x={boxX}
                  y={boxY}
                  width={pillW}
                  height={pillH}
                  rx={6}
                  fill={a.color}
                  fillOpacity={0.14}
                  stroke={a.color}
                  strokeOpacity={0.55}
                  strokeWidth="0.9"
                />
                <g transform={`translate(${iconX.toFixed(1)}, ${(lbl.y - iconSize / 2).toFixed(1)})`}>
                  <BonusRuleIcon ruleId={a.id} size={iconSize} />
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
          const p = pointFor(i, ratioFor(a.val));
          return (
            <circle
              key={`dot-${a.id}`}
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

export function BonusDashboardView({
  c,
  initialTrackId,
  initialTrackTitle,
  inline = false,
  onClose,
  resolveTrackArtwork,
}: {
  c: Ctx;
  initialTrackId?: string;
  initialTrackTitle?: string;
  inline?: boolean;
  onClose?: () => void;
  resolveTrackArtwork?: (trackId: string) => { img?: string; rank?: number; change?: number; comparison?: string } | undefined;
}) {
  const today = useMemo(() => vnToday(), []);
  const [preset, setPreset] = useState<Preset>('30d');
  const [customFrom, setCustomFrom] = useState(() => shiftDay(today, -29));
  const [customTo, setCustomTo] = useState(today);
  const [metric, setMetric] = useState<Metric>('plays');
  const [viewTab, setViewTab] = useState<ViewTab>('overview');
  const [trackId, setTrackId] = useState(initialTrackId || '');
  const [trackLabel, setTrackLabel] = useState(initialTrackTitle || '');
  useEffect(() => {
    setTrackId(initialTrackId || '');
    setTrackLabel(initialTrackTitle || '');
  }, [initialTrackId, initialTrackTitle]);
  const [ruleFilter, setRuleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<LedgerStatus>('effective');
  const [affectedTab, setAffectedTab] = useState<AffectedTab>('mostRewarded');
  const [affectedLimit, setAffectedLimit] = useState(10);
  const [boardTab, setBoardTab] = useState<BoardTab>('songs');
  const [bucketFilter, setBucketFilter] = useState('');
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [confirmRevoke, setConfirmRevoke] = useState<any>(null);
  const [revoking, setRevoking] = useState(false);
  const [togglingRule, setTogglingRule] = useState('');
  const [rulesHelpOpen, setRulesHelpOpen] = useState(false);
  const [openSections, setOpenSections] = useState<{ overview: boolean; timeline: boolean }>({
    overview: false,
    timeline: false,
  });
  const toggleSection = (key: 'overview' | 'timeline') =>
    setOpenSections(prev => ({ ...prev, [key]: !prev[key] }));

  const range = useMemo(
    () => presetRange(preset, today, customFrom, customTo),
    [preset, today, customFrom, customTo],
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await loadBonusDashboard({
        from: range.from,
        to: range.to,
        trackId: trackId || undefined,
        rule: ruleFilter || undefined,
        status: statusFilter,
        metric,
      });
      setData(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Chưa tải được dữ liệu phân tích thưởng/phạt.');
    } finally {
      setLoading(false);
    }
  }, [range.from, range.to, trackId, ruleFilter, statusFilter, metric]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (inline || !onClose) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [inline, onClose]);

  const doRevoke = async () => {
    if (!confirmRevoke || revoking) return;
    setRevoking(true);
    try {
      await revokeBonus(confirmRevoke.eventId);
      c.ptoast(confirmRevoke.rule === 'sleep' || confirmRevoke.rule === 'read' || confirmRevoke.rule === 'work'
        ? 'Đã thu hồi toàn phiên ngủ / đọc / làm việc.'
        : 'Đã thu hồi sự kiện thưởng/trừ.');
      setConfirmRevoke(null);
      await load();
    } catch (e) {
      c.ptoast(e instanceof Error ? e.message : 'Chưa thu hồi được.');
    } finally {
      setRevoking(false);
    }
  };

  const summary = data?.summary;
  const rawZero = summary && (metric === 'duration' ? summary.rawDurationMs <= 0 : summary.rawMilli <= 0);
  const affectedRows: any[] = data?.affectedTracks?.[affectedTab] || [];
  const boardData = data?.rankImpact?.[boardTab];
  const timeline: any[] = useMemo(() => {
    const raw: any[] = data?.timeline || [];
    if (data?.period?.granularity === 'month') {
      return raw.filter(row => (metric === 'duration' ? row.bonusDurationMs : row.bonusMilli) > 0);
    }
    return raw;
  }, [data?.timeline, data?.period?.granularity, metric]);
  const maxTimelineVal = useMemo(() => {
    let m = 1;
    for (const row of timeline) {
      const b = metric === 'duration' ? row.bonusDurationMs : row.bonusMilli;
      const p = metric === 'duration' ? row.penaltyDurationMs : row.penaltyMilli;
      if (b > m) m = b;
      if (p > m) m = p;
    }
    return m;
  }, [timeline, metric]);

  const visibleLedger = useMemo(() => {
    const rows: any[] = data?.ledger || [];
    if (!bucketFilter) return rows;
    return rows.filter(r => String(r.date || '').startsWith(bucketFilter));
  }, [data?.ledger, bucketFilter]);

  const content = (
    <div className={`bpd-shell${inline ? ' is-inline' : ''}`}>
      {!inline && (
        <header className="bpd-head">
          <div>
            <div className="bpd-kicker">Xếp hạng · Đối soát sổ cái</div>
            <h2 className="bpd-title">Phân tích Thưởng & Phạt</h2>
            <div className="bpd-sub">
              {range.from} → {range.to} · Ngày VN: {data?.period?.todayVn || today}
              {data?.period?.syncedAt ? ` · Cập nhật ${new Date(data.period.syncedAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}` : ''}
            </div>
          </div>
          <button type="button" className="bpd-close" onClick={onClose} aria-label="Đóng">✕</button>
        </header>
      )}

      <div className="bpd-controls">
        <div className="bpd-controls-bar">
          <div className="bpd-pills is-single-row bpd-ctrl-periods" role="group" aria-label="Kỳ phân tích">
            {([['all', 'All'], ['7d', '7d'], ['15d', '15d'], ['30d', '30d'], ['month', 'Tháng này']] as const).map(([id, label]) => (
              <button key={id} type="button" className={preset === id ? 'on' : ''} onClick={() => { setPreset(id); setBucketFilter(''); }}>{label}</button>
            ))}
          </div>
          <div className="artist-source-switch bpd-metric-switch bpd-ctrl-metric" role="tablist" aria-label="Chế độ xem Bonus">
            <button
              type="button"
              role="tab"
              aria-label="Tổng quan"
              title="Tổng quan"
              aria-selected={viewTab === 'overview'}
              aria-pressed={viewTab === 'overview'}
              onClick={() => setViewTab('overview')}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 19h16M7 16V9m5 7V5m5 11v-4" /></svg>
            </button>
            <button
              type="button"
              role="tab"
              aria-label={data ? `Nhật ký (${data.ledgerTotal})` : 'Nhật ký'}
              title={data ? `Nhật ký (${data.ledgerTotal})` : 'Nhật ký'}
              aria-selected={viewTab === 'ledger'}
              aria-pressed={viewTab === 'ledger'}
              onClick={() => setViewTab('ledger')}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" /></svg>
            </button>
          </div>
        </div>
          {preset === 'custom' && (
            <div className="bpd-custom-range">
              <input type="date" value={customFrom} onChange={e => setCustomFrom(e.target.value)} aria-label="Từ ngày" />
              <span>→</span>
              <input type="date" value={customTo} onChange={e => setCustomTo(e.target.value)} aria-label="Đến ngày" />
            </div>
          )}
          {(trackId || ruleFilter || bucketFilter) && (
            <div className="bpd-active-filters">
              {trackId && <button type="button" className="bpd-chip" onClick={() => { setTrackId(''); setTrackLabel(''); c.set(() => ({ bonusTrackId: undefined, bonusTrackTitle: undefined })); }}>Bài: {trackLabel || trackId} ✕</button>}
              {ruleFilter && <button type="button" className="bpd-chip" onClick={() => setRuleFilter('')}>Rule: {RULE_NAME[ruleFilter] || ruleFilter} ✕</button>}
              {bucketFilter && <button type="button" className="bpd-chip" onClick={() => setBucketFilter('')}>Mốc: {bucketFilter} ✕</button>}
            </div>
          )}
        </div>

        <div className="bpd-body">
          {loading && !data && <div className="bpd-empty">Đang tổng hợp sổ cái thưởng/phạt…</div>}
          {error && <div className="bpd-error">{error}</div>}

          {data && viewTab === 'overview' && (
            <>
              {/* Block 1: Tổng quan KPI */}
              <section className="bpd-section">
                <button
                  type="button"
                  className={`bpd-collapse-toggle${openSections.overview ? '' : ' is-collapsed'}`}
                  aria-expanded={openSections.overview}
                  onClick={() => toggleSection('overview')}
                >
                  <span>Tổng quan ({metric === 'duration' ? 'Thời lượng' : 'Lượt nghe'})</span>
                  <span className="bpd-collapse-chevron" aria-hidden="true">▸</span>
                </button>
                {openSections.overview && (
                  <>
                    <div className="bpd-kpi-grid">
                      <div className="bpd-kpi"><span>Gốc (R)</span><strong>{fmtUnsignedAmount(summary.rawMilli, summary.rawDurationMs, metric)}</strong></div>
                      <div className="bpd-kpi is-up"><span>Thưởng (B)</span><strong>+{fmtUnsignedAmount(summary.bonusMilli, summary.bonusDurationMs, metric)}</strong><small>{fmtPct(metric === 'duration' ? summary.bonusInflationDurPct : summary.bonusInflationPlaysPct)}</small></div>
                      <div className="bpd-kpi is-down"><span>Phạt (I)</span><strong>−{fmtUnsignedAmount(summary.penaltyMilli, summary.penaltyDurationMs, metric)}</strong><small>{fmtPct(metric === 'duration' ? summary.penaltyRatioDurPct : summary.penaltyRatioPlaysPct)}</small></div>
                      <div className={`bpd-kpi ${summary.netMilli >= 0 ? 'is-up' : 'is-down'}`}><span>Ròng (B−I)</span><strong>{fmtSignedAmount(summary.netMilli, summary.netDurationMs, metric)}</strong><small>{fmtPct(metric === 'duration' ? summary.netAdjustmentDurPct : summary.netAdjustmentPlaysPct, true)}</small></div>
                      <div className="bpd-kpi"><span>Hiệu dụng (E)</span><strong>{fmtUnsignedAmount(summary.effectiveNetMilli, summary.effectiveNetDurationMs, metric)}</strong><small>Giảm hệ số: Ngủ −{fmtUnsignedAmount(summary.sleepMilli, summary.sleepDurationMs, metric)} · Đọc −{fmtUnsignedAmount(summary.readMilli, summary.readDurationMs, metric)} · Work −{fmtUnsignedAmount(summary.workMilli || 0, summary.workDurationMs || 0, metric)}</small></div>
                      <div className="bpd-kpi is-note">
                        <span>Đối soát trọng số</span>
                        <small>R, B, S, L tính trước trọng số; Inactivity (I) tính sau trọng số theo projection thật.{summary.missingDurationCount > 0 ? ` Thiếu thời lượng: ${summary.missingDurationCount}.` : ''}</small>
                      </div>
                    </div>
                    {rawZero && <div className="bpd-note">Không có lượt gốc (R = 0) trong kỳ nên để trống các tỷ lệ %. Khoản Inactivity vẫn có thể phát sinh trong kỳ không nghe.</div>}
                  </>
                )}
              </section>

              {/* Block 2: Theo quy tắc */}
              <section className="bpd-section">
                <h3>Theo quy tắc</h3>
                <BonusRulesRadar
                  rows={data.byRule || []}
                  metric={metric}
                  onSelectRule={ruleId => {
                    setRuleFilter(ruleId);
                    setViewTab('ledger');
                  }}
                  onOpenHelp={() => setRulesHelpOpen(true)}
                />
                <div className="bpd-table-wrap">
                  <table className="bpd-table">
                    <thead>
                      <tr>
                        <th>Quy tắc</th>
                        <th>Trạng thái</th>
                        <th className="num">Sự kiện</th>
                        <th className="num">Bài</th>
                        <th className="num">{metric === 'duration' ? 'Thời lượng' : 'Lượt'}</th>
                        <th className="num">Tỷ trọng</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...(data.byRule || [])].sort((a: any, b: any) => {
                        const ia = RULE_ORDER.indexOf(a.id);
                        const ib = RULE_ORDER.indexOf(b.id);
                        return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
                      }).map((r: any) => {
                        const settingId = toSettingRuleId(String(r.id));
                        const isBusy = !!togglingRule && togglingRule === settingId;
                        const color = BONUS_RULE_COLOR[r.id];
                        return (
                          <tr key={r.id} className="is-clickable" onClick={() => { setRuleFilter(r.id); setViewTab('ledger'); }}>
                            <td>
                              <strong className="bpd-rule-name" style={color ? { color } : undefined}>
                                <BonusRuleIcon ruleId={String(r.id)} size={13} />
                                <span>{RULE_NAME[r.id] || bonusRuleLabel(r.id)}</span>
                              </strong>
                            </td>
                            <td>
                              <button
                                type="button"
                                className={`bpd-tag bpd-tag-btn ${r.enabled ? 'is-on' : 'is-off'}`}
                                disabled={!settingId || !!togglingRule}
                                aria-pressed={!!r.enabled}
                                title={r.enabled ? 'Nhấn để tắt quy tắc này' : 'Nhấn để bật quy tắc này'}
                                onClick={async e => {
                                  e.stopPropagation();
                                  if (!settingId || togglingRule) return;
                                  setTogglingRule(settingId);
                                  try {
                                    await saveBonusSetting(settingId, !r.enabled);
                                    await load();
                                  } catch (err) {
                                    setError(err instanceof Error ? err.message : 'Chưa lưu được cài đặt quy tắc.');
                                  } finally {
                                    setTogglingRule('');
                                  }
                                }}
                              >
                                {isBusy ? '…' : r.enabled ? 'Bật' : 'Tắt'}
                              </button>
                            </td>
                            <td className="num">{r.events}</td>
                            <td className="num">{r.distinctTracks}</td>
                            <td className={`num ${r.kind === 'bonus' ? 'is-up' : r.kind === 'coefficient' ? 'is-coeff' : 'is-down'}`}>
                              {r.milli > 0 ? (r.kind === 'bonus' ? '+' : '−') : ''}{fmtUnsignedAmount(r.milli, r.durationMs, metric)}
                            </td>
                            <td className="num">{fmtPct(metric === 'duration' ? r.shareDurPct : r.sharePlaysPct)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* Block 3: Diễn biến */}
              <section className="bpd-section">
                <button
                  type="button"
                  className={`bpd-collapse-toggle${openSections.timeline ? '' : ' is-collapsed'}`}
                  aria-expanded={openSections.timeline}
                  onClick={() => toggleSection('timeline')}
                >
                  <span>Diễn biến ({data.period.granularity === 'day' ? 'theo ngày' : 'theo tháng'})</span>
                  <span className="bpd-collapse-chevron" aria-hidden="true">▸</span>
                </button>
                {openSections.timeline && (
                  timeline.length === 0 ? (
                    <div className="bpd-empty">Chưa có sự kiện thưởng hoặc phạt trong kỳ này.</div>
                  ) : (
                    <div className="bpd-chart">
                      {timeline.map((row: any) => {
                        const bVal = metric === 'duration' ? row.bonusDurationMs : row.bonusMilli;
                        const pVal = metric === 'duration' ? row.penaltyDurationMs : row.penaltyMilli;
                        const bH = Math.round((bVal / maxTimelineVal) * 56);
                        const pH = Math.round((pVal / maxTimelineVal) * 56);
                        return (
                          <button
                            key={row.bucket}
                            type="button"
                            className="bpd-bar-col"
                            title={`${row.bucket}: Thưởng +${fmtUnsignedAmount(row.bonusMilli, row.bonusDurationMs, metric)} · Phạt −${fmtUnsignedAmount(row.penaltyMilli, row.penaltyDurationMs, metric)}`}
                            onClick={() => { setBucketFilter(row.bucket); setViewTab('ledger'); }}
                          >
                            <span className="bpd-bar-slot is-pos"><span className="bpd-bar-pos" style={{ height: `${bH}px` }} /></span>
                            <span className="bpd-bar-axis" />
                            <span className="bpd-bar-slot is-neg"><span className="bpd-bar-neg" style={{ height: `${pH}px` }} /></span>
                            <small>{data.period.granularity === 'month' ? `${row.bucket.slice(5, 7)}/${row.bucket.slice(2, 4)}` : `${row.bucket.slice(8, 10)}/${row.bucket.slice(5, 7)}`}</small>
                          </button>
                        );
                      })}
                    </div>
                  )
                )}
              </section>

              {/* Block 4: Bài bị ảnh hưởng */}
              <section className="bpd-section">
                <div className="bpd-sec-head">
                  <h3>Bài bị ảnh hưởng</h3>
                  <div className="bpd-pills is-compact">
                    {([['mostRewarded', 'Thưởng nhiều'], ['mostPenalized', 'Trừ nhiều'], ['topNetGain', 'Tăng ròng'], ['topNetDrop', 'Giảm ròng']] as const).map(([id, label]) => (
                      <button key={id} type="button" className={affectedTab === id ? 'on' : ''} onClick={() => { setAffectedTab(id); setAffectedLimit(10); }}>{label}</button>
                    ))}
                  </div>
                </div>
                {affectedRows.length === 0 ? (
                  <div className="bpd-empty">Không có bài nào trong nhóm này.</div>
                ) : (
                  <>
                    <div className="bpd-list">
                      {affectedRows.slice(0, affectedLimit).map((t: any) => {
                        const art = resolveTrackArtwork?.(String(t.trackId));
                        const rules: string[] = Array.isArray(t.rules) ? t.rules : [];
                        return (
                          <button key={t.trackId} type="button" className="bpd-row is-affected" onClick={() => { onClose?.(); c.go('song', t.trackId); }}>
                            <span className="bpd-art">
                              {art?.img ? <img src={art.img} alt="" loading="lazy" /> : <span className="bpd-art-ini">{(t.title || '?').slice(0, 2).toUpperCase()}</span>}
                              <ArtworkRank rank={art?.rank} change={art?.change} comparison={art?.comparison} />
                            </span>
                            <span className="bpd-row-main">
                              <span className="bpd-mover-title-line">
                                <strong>{t.title}</strong>
                                {t.artist && <span className="bpd-mover-artist">{t.artist}</span>}
                              </span>
                              <small className="bpd-ledger-meta">
                                {rules.map(r => (
                                  <span
                                    key={r}
                                    className="bpd-ledger-rule is-icon-only"
                                    data-rule={r}
                                    title={RULE_NAME[r] || bonusRuleLabel(r)}
                                    aria-label={RULE_NAME[r] || bonusRuleLabel(r)}
                                  >
                                    <BonusRuleIcon ruleId={r} size={11} />
                                  </span>
                                ))}
                              </small>
                            </span>
                            <span className="bpd-row-vals is-song-right">
                              <span className="bpd-mover-metrics is-song-top">
                                <b className="is-primary">{fmtSignedAmount(t.netMilli, t.netDurationMs, metric)}</b>
                                {Number.isFinite(t.deltaRank) && t.deltaRank !== 0 && (
                                  <b className={t.deltaRank > 0 ? 'is-up' : 'is-down'}>{t.deltaRank > 0 ? `▲${Math.abs(t.deltaRank)}` : `▼${Math.abs(t.deltaRank)}`}</b>
                                )}
                              </span>
                              <small className="bpd-split-detail">
                                <span className="is-gold">+{fmtUnsignedAmount(t.bonusMilli, t.bonusDurationMs, metric)}</span>
                                <span className="is-soft-red">−{fmtUnsignedAmount(t.penaltyMilli, t.penaltyDurationMs, metric)}</span>
                                {Number(t.coeffReductionMilli) > 0 && (
                                  <span className="is-coeff">−{fmtUnsignedAmount(t.coeffReductionMilli, t.coeffReductionDurationMs, metric)}</span>
                                )}
                              </small>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    {affectedRows.length > affectedLimit && (
                      <button type="button" className="bpd-more" onClick={() => setAffectedLimit(v => v + 10)}>Xem thêm ({affectedRows.length - affectedLimit} bài)</button>
                    )}
                  </>
                )}
              </section>

              {/* Block 5: Tác động thứ hạng */}
              {data.rankImpact && (
                <section className="bpd-section">
                  <div className="bpd-sec-head">
                    <h3>Tác động thứ hạng</h3>
                    <div className="bpd-pills is-compact">
                      {([['songs', 'Top 100 Bài'], ['artists', 'Top 24 Nghệ sĩ'], ['albums', 'Top 21 Album']] as const).map(([id, label]) => (
                        <button key={id} type="button" className={boardTab === id ? 'on' : ''} onClick={() => setBoardTab(id)}>{label}</button>
                      ))}
                    </div>
                  </div>
                  {(boardData?.movers || []).length === 0 ? (
                    <div className="bpd-empty">Chưa có biến động thứ hạng trong bảng này.</div>
                  ) : (
                    <div className="bpd-list">
                      {(boardData.movers || []).slice(0, 15).map((m: any) => {
                        const scoreDiff = Number(m.effectiveScore || 0) - Number(m.rawScore || 0);
                        const diffLabel = fmtSignedAmount(scoreDiff, scoreDiff, metric);
                        return (
                          <div key={m.id} className="bpd-row is-static">
                            <span className="bpd-rank">#{m.effectiveRank}</span>
                            <span className="bpd-row-main">
                              <span className="bpd-mover-title-line">
                                <strong>{m.title}</strong>
                                {m.subtitle && <span className="bpd-mover-artist">{m.subtitle}</span>}
                              </span>
                              <small>Gốc #{m.rawRank} → Hiệu dụng #{m.effectiveRank}</small>
                            </span>
                            <span className="bpd-row-vals">
                              <span className="bpd-mover-metrics">
                                <small className={scoreDiff >= 0 ? 'is-up' : 'is-down'}>{diffLabel}</small>
                                <b className={m.deltaRank > 0 ? 'is-up' : 'is-down'}>{m.deltaRank > 0 ? `▲${Math.abs(m.deltaRank)}` : `▼${Math.abs(m.deltaRank)}`}</b>
                              </span>
                              {m.topChange && <small className={`bpd-tag ${m.topChange === 'entered' ? 'is-on' : 'is-off'}`}>{m.topChange === 'entered' ? 'Vào Top' : 'Ra Top'}</small>}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              )}

              {/* Block 6: Theo độ dài */}
              <section className="bpd-section">
                <h3>Phân bổ theo độ dài bài</h3>
                <div className="bpd-table-wrap">
                  <table className="bpd-table">
                    <thead><tr><th>Độ dài</th><th className="num">Bài</th><th className="num">Gốc (R)</th><th className="num">B/R</th><th className="num">P/R</th></tr></thead>
                    <tbody>
                      {(data.byDuration || []).map((b: any) => (
                        <tr key={b.key}>
                          <td>{b.label}</td>
                          <td className="num">{b.trackCount}</td>
                          <td className="num">{fmtUnsignedAmount(b.rawMilli, b.rawDurationMs, metric)}</td>
                          <td className="num is-up">{fmtPct(metric === 'duration' ? b.bonusInflationDurPct : b.bonusInflationPlaysPct)}</td>
                          <td className="num is-down">{fmtPct(metric === 'duration' ? b.penaltyRatioDurPct : b.penaltyRatioPlaysPct)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}

          {/* Block 7: Nhật ký */}
          {data && viewTab === 'ledger' && (
            <section className="bpd-section">
              <div className="bpd-ledger-filters">
                <select value={ruleFilter} onChange={e => setRuleFilter(e.target.value)} aria-label="Lọc theo quy tắc">
                  <option value="">Tất cả quy tắc</option>
                  {Object.entries(RULE_NAME).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
                <select value={statusFilter} onChange={e => setStatusFilter(e.target.value as LedgerStatus)} aria-label="Lọc theo trạng thái">
                  <option value="effective">Đang hiệu lực</option>
                  <option value="all">Tất cả trạng thái</option>
                  <option value="revoked">Đã thu hồi</option>
                  <option value="excluded">Bị loại trùng</option>
                  <option value="disabled">Rule đang tắt</option>
                </select>
              </div>
              {visibleLedger.length === 0 ? (
                <div className="bpd-empty">Không có sự kiện nào khớp bộ lọc.</div>
              ) : (
                <div className="bpd-list is-ledger-list">
                  {visibleLedger.map((ev: any) => {
                    const evidenceLine = formatBonusEvidenceSummary(ev.rule, ev.evidenceJson);
                    const canRevoke = ev.status === 'effective' || ev.status === 'disabled';
                    return (
                      <div key={ev.eventId} className={`bpd-row is-ledger${ev.status === 'revoked' ? ' is-revoked' : ''}`}>
                        <button type="button" className="bpd-row-main is-btn" onClick={() => { onClose?.(); c.go('song', ev.trackId); }}>
                          <span className="bpd-mover-title-line">
                            <strong>{ev.title}</strong>
                            {ev.artist && <span className="bpd-mover-artist">{ev.artist}</span>}
                          </span>
                          <small className="bpd-ledger-meta">
                            <span className="bpd-ledger-rule" data-rule={ev.rule}>
                              {RULE_NAME[ev.rule] || bonusRuleLabel(ev.rule)}{ev.level ? ` · Lv${ev.level}` : ''}{ev.sessionPosition ? ` · Bài ${ev.sessionPosition}` : ''}
                            </span>
                            <span>{ev.date}</span>
                          </small>
                          {evidenceLine && <small className="bpd-evidence">{evidenceLine}</small>}
                        </button>
                        <div className="bpd-row-vals is-ledger-vals">
                          <b className={ev.kind === 'bonus' ? 'is-up' : ev.kind === 'coefficient' ? 'is-coeff' : 'is-down'}>
                            {ev.kind === 'coefficient'
                              ? `+${fmtUnsignedAmount(ev.milli, ev.durationMs, metric)}`
                              : fmtSignedAmount(ev.milli, ev.durationMs, metric)}
                          </b>
                          {ev.status !== 'effective' && (
                            <small>{STATUS_LABEL[ev.status] || ev.status}{ev.reason ? ` (${ev.reason})` : ''}</small>
                          )}
                          {canRevoke && (
                            <button type="button" className="bpd-revoke-icon" aria-label="Thu hồi" title="Thu hồi" onClick={() => setConfirmRevoke(ev)}>
                              <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}
        </div>

        {rulesHelpOpen && createPortal(
          <div
            className="emotion-modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="Cách tính các quy tắc Thưởng & Phạt"
            onClick={() => setRulesHelpOpen(false)}
          >
            <div className="emotion-modal lifecycle-legend-modal" onClick={e => e.stopPropagation()}>
              <div className="emotion-modal-head">
                <div>
                  <strong>Cách tính các quy tắc Thưởng &amp; Phạt</strong>
                  <div className="emotion-modal-sub">Công thức áp dụng cho từng quy tắc thưởng, giảm hệ số và trừ điểm</div>
                </div>
                <button type="button" className="emotion-modal-close" onClick={() => setRulesHelpOpen(false)} aria-label="Đóng">
                  ✕
                </button>
              </div>
              <div className="lifecycle-legend-list">
                {[...BONUS_RULES].sort((a, b) => {
                  const order = [
                    'discovery_streak',
                    'intentional_start',
                    'consecutive_replay',
                    'daily_replay',
                    'daily_loyalty',
                    'sustained_loyalty',
                    'track_rediscovery',
                    'era_journey',
                    'sleep',
                    'read',
                    'work',
                    'inactivity',
                  ];
                  const ia = order.indexOf(a.id);
                  const ib = order.indexOf(b.id);
                  return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
                }).map(rule => {
                  const color = BONUS_RULE_COLOR[rule.id] || '#cbd5e1';
                  const rowMatch = (data?.byRule || []).find((r: any) => r.id === rule.id);
                  const isOn = rowMatch ? !!rowMatch.enabled : undefined;
                  return (
                    <div key={rule.id} className="lifecycle-legend-row">
                      <span
                        className="lifecycle-legend-icon"
                        style={{ ['--lc-color' as any]: color, color }}
                        aria-hidden="true"
                      >
                        <BonusRuleIcon ruleId={rule.id} size={14} />
                      </span>
                      <div className="lifecycle-legend-copy">
                        <div className="bpd-help-rule-head">
                          <strong style={{ color }}>{rule.label}</strong>
                          {isOn !== undefined && (
                            <span className={`bpd-tag ${isOn ? 'is-on' : 'is-off'}`}>{isOn ? 'Bật' : 'Tắt'}</span>
                          )}
                        </div>
                        <span>{rule.description}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="bpd-help-footnote">
                Tắt quy tắc thưởng giữ lịch sử, loại đóng góp khỏi tổng và dừng thưởng mới; bật lại không truy thưởng. Quy tắc trừ bật/tắt ảnh hưởng xếp hạng và giữ các khoản đã thu hồi.
              </div>
            </div>
          </div>,
          document.body,
        )}

        {confirmRevoke && (
          <div className="bpd-confirm-backdrop" role="alertdialog" aria-modal="true">
            <div className="bpd-confirm">
              <strong>Thu hồi {RULE_NAME[confirmRevoke.rule] || confirmRevoke.rule}?</strong>
              <p>
                {confirmRevoke.rule === 'sleep' || confirmRevoke.rule === 'read' || confirmRevoke.rule === 'work'
                  ? 'Lưu ý: Thu hồi giảm hệ số Nghe ngủ / Read / Work sẽ trả đủ 1.0x cho toàn bộ phiên (session) chứa lượt nghe này.'
                  : 'Sự kiện đã thu hồi sẽ giữ nguyên lịch sử audit và không bị tự động tính lại khi đồng bộ.'}
              </p>
              <div className="bpd-confirm-actions">
                <button type="button" onClick={() => setConfirmRevoke(null)} disabled={revoking}>Hủy</button>
                <button type="button" className="is-danger" onClick={() => void doRevoke()} disabled={revoking}>{revoking ? 'Đang thu hồi…' : 'Xác nhận thu hồi'}</button>
              </div>
            </div>
          </div>
        )}
      </div>
  );

  if (inline) return content;

  return createPortal(
    <div className="bpd-backdrop" role="dialog" aria-modal="true" aria-label="Phân tích Thưởng & Phạt" onClick={e => { if (e.target === e.currentTarget) onClose?.(); }}>
      {content}
    </div>,
    document.body,
  );
}

export function BonusDashboardModal(props: {
  c: Ctx;
  initialTrackId?: string;
  initialTrackTitle?: string;
  onClose: () => void;
}) {
  return <BonusDashboardView {...props} inline={false} />;
}
