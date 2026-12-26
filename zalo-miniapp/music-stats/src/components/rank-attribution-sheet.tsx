import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { getSavedData } from '@/lib/api';
import { BONUS_RULES, loadBonusTrack } from '@/lib/bonus';
import { vn } from '@/lib/fmt';
import { lockTextSelection } from '@/lib/selection-lock';
import {
  computeRankAttribution,
  getCachedRankAttribution,
  periodDisplayLabel,
  periodToYm,
  type MonthlyListeningPoint,
  type RankAttributionBonusEvent,
  type RankAttributionEntityType,
  type RankAttributionMetric,
  type RankAttributionPreset,
  type RankSnapshotPeerRow,
} from '@/lib/rank-attribution';
import { usePanePortalTarget } from './pane-portal';
import { useSheetMotion, useSheetSwipeDismiss } from './shortcut-sheet-controls';
import type { Ctx } from '@/vm';

export interface RankAttributionTarget {
  entityType: RankAttributionEntityType;
  entityId: string;
  title: string;
  subtitle?: string;
  artist?: string;
  album?: string;
  currentRank?: number | null;
  metric?: RankAttributionMetric;
  onOpenBonusHistory?: () => void;
}

const RankAttributionContext = createContext<((target: RankAttributionTarget) => void) | null>(null);

export function useRankAttribution() {
  return useContext(RankAttributionContext);
}

export function RankAttributionProvider({
  screenKey,
  c,
  children,
}: {
  screenKey: string;
  c: Ctx;
  children: ReactNode;
}) {
  const [target, setTarget] = useState<RankAttributionTarget | null>(null);
  useEffect(() => setTarget(null), [screenKey]);
  return (
    <RankAttributionContext.Provider value={setTarget}>
      {children}
      {target && <RankAttributionSheet target={target} c={c} close={() => setTarget(null)} />}
    </RankAttributionContext.Provider>
  );
}

const BONUS_RULE_LABELS: Record<string, string> = {
  ...Object.fromEntries(BONUS_RULES.map(r => [r.id, r.label])),
  sleep: 'Giảm hệ số nghe ngủ',
  read: 'Giảm hệ số nghe đọc',
  work: 'Giảm hệ số làm việc',
};

function fmtSignedPlays(value: number) {
  const abs = Math.abs(value).toLocaleString('vi-VN', { maximumFractionDigits: 2 });
  return value > 0 ? `+${abs}` : value < 0 ? `−${abs}` : '0';
}

function fmtDuration(minutes: number) {
  if (!(minutes > 0)) return '0 phút';
  if (minutes >= 60) return `${(minutes / 60).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} giờ`;
  return `${Math.round(minutes).toLocaleString('vi-VN')} phút`;
}

function normalizeHistoryPoints(raw: any): Array<{ period: string; rank: number }> {
  if (!Array.isArray(raw)) return [];
  const out: Array<{ period: string; rank: number }> = [];
  for (const item of raw) {
    const period = String(item?.period || item?.month || '').trim();
    const rank = Number(item?.rank);
    if (period && Number.isInteger(rank) && rank > 0) out.push({ period, rank });
  }
  return out;
}

function normalizeBonusList(raw: any): RankAttributionBonusEvent[] {
  const list = Array.isArray(raw?.events) ? raw.events : Array.isArray(raw?.rows) ? raw.rows : [];
  return list.map((item: any, idx: number) => ({
    id: String(item?.id || item?.event_id || `ev:${idx}`),
    rule: String(item?.rule || item?.rule_type || 'other'),
    label: item?.description && /đọc|read/i.test(String(item.description)) ? 'Giảm hệ số nghe đọc' : undefined,
    awardedAt: item?.awardedAt || item?.award_completed_at || undefined,
    localDate: item?.localDate || item?.award_local_date || undefined,
    bonusMilliPlays: Number(item?.bonusMilliPlays ?? item?.bonus_milli_plays ?? 0),
    bonusDurationMs: Number(item?.bonusDurationMs ?? item?.bonus_duration_ms ?? 0),
    revokedAt: item?.revokedAt ?? item?.revoked_at ?? null,
    enabledContribution: item?.enabledContribution,
  }));
}

function RankAttributionSheet({
  target,
  c,
  close: onDismiss,
}: {
  target: RankAttributionTarget;
  c: Ctx;
  close: () => void;
}) {
  const portalTarget = usePanePortalTarget();
  const { close, motionProps } = useSheetMotion(onDismiss);
  const swipeDismiss = useSheetSwipeDismiss(close);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  const [preset, setPreset] = useState<RankAttributionPreset>('1m');
  const [customStart, setCustomStart] = useState<string | null>(null);
  const [customEnd, setCustomEnd] = useState<string | null>(null);
  const [showAllHolders, setShowAllHolders] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadedData, setLoadedData] = useState<{
    currentRank: number | null;
    entityHistory: Array<{ period: string; rank: number }>;
    peers: RankSnapshotPeerRow[];
    monthlyListening: MonthlyListeningPoint[];
    bonusEvents: RankAttributionBonusEvent[];
    rankScopeLimit: number;
    revision: string;
  } | null>(null);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const unlockSelection = lockTextSelection();
    closeBtnRef.current?.focus({ preventScroll: true });
    return () => {
      unlockSelection();
      document.body.style.overflow = overflow;
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const load = async () => {
      const waitEntry = (path: string) => getSavedData(path).catch(() => null);

      if (target.entityType === 'song') {
        const [histData, detailData, bonusData] = await Promise.all([
          waitEntry('/history/songs?top=300&months=36'),
          waitEntry(`/song/${encodeURIComponent(target.entityId)}`),
          loadBonusTrack(target.entityId).catch(() => null),
        ]);
        if (cancelled) return;
        const rows = Array.isArray(histData?.rows) ? histData.rows : [];
        const peers: RankSnapshotPeerRow[] = rows.map((r: any) => ({
          id: String(r.track_id || ''),
          title: String(r.title || ''),
          subtitle: String(r.artist || ''),
          currentRank: Number.isInteger(Number(r.rank)) && Number(r.rank) > 0 ? Number(r.rank) : null,
          history: normalizeHistoryPoints(r.history),
        })).filter((p: RankSnapshotPeerRow) => !!p.id);
        const selfRow = peers.find(p => p.id === target.entityId);
        const detailHistory = normalizeHistoryPoints(detailData?.rankHistory);
        const entityHistory = selfRow?.history.length ? selfRow.history : detailHistory;
        const chart: MonthlyListeningPoint[] = (Array.isArray(detailData?.chart) ? detailData.chart : []).map((row: any) => ({
          month: String(row?.month || ''),
          plays: Number(row?.plays ?? row?.rawPlays ?? 0),
          minutes: Number(row?.minutes ?? (Number(row?.rawDurationMs ?? row?.durationMs ?? 0) / 60000)),
        }));
        const bonusEvents = normalizeBonusList(bonusData);
        setLoadedData({
          currentRank: target.currentRank ?? selfRow?.currentRank ?? null,
          entityHistory,
          peers,
          monthlyListening: chart,
          bonusEvents,
          rankScopeLimit: 300,
          revision: `${rows.length}:${entityHistory.length}:${chart.length}:${bonusEvents.length}`,
        });
      } else if (target.entityType === 'artist') {
        const [histData, detailData] = await Promise.all([
          waitEntry('/history/artists?top=300&months=36'),
          waitEntry(`/artist/${encodeURIComponent(target.entityId)}`),
        ]);
        if (cancelled) return;
        const rows = Array.isArray(histData?.rows) ? histData.rows : [];
        const peers: RankSnapshotPeerRow[] = rows.map((r: any) => ({
          id: String(r.artist || ''),
          title: String(r.artist || ''),
          currentRank: Number.isInteger(Number(r.rank)) && Number(r.rank) > 0 ? Number(r.rank) : null,
          history: normalizeHistoryPoints(r.history),
        })).filter((p: RankSnapshotPeerRow) => !!p.id);
        const selfKey = target.entityId.toLocaleLowerCase();
        const selfRaw = rows.find((r: any) => String(r.artist || '').toLocaleLowerCase() === selfKey);
        const selfPeer = peers.find(p => p.id.toLocaleLowerCase() === selfKey);
        const entityHistory = selfPeer?.history.length ? selfPeer.history : normalizeHistoryPoints(detailData?.rankHistory);
        const chart: MonthlyListeningPoint[] = Array.isArray(selfRaw?.history)
          ? selfRaw.history.flatMap((h: any) => {
              const ym = periodToYm(String(h?.period || ''));
              if (!ym) return [];
              return [{ month: ym, plays: Number(h?.monthPlays ?? h?.rawPlays ?? 0), minutes: Number(h?.monthHours ?? 0) * 60 }];
            })
          : (Array.isArray(detailData?.chart) ? detailData.chart : []).map((row: any) => ({
              month: String(row?.month || ''),
              plays: Number(row?.plays ?? 0),
              minutes: Number(row?.minutes ?? (Number(row?.hours ?? 0) * 60)),
            }));
        setLoadedData({
          currentRank: target.currentRank ?? selfPeer?.currentRank ?? null,
          entityHistory,
          peers,
          monthlyListening: chart,
          bonusEvents: [],
          rankScopeLimit: 300,
          revision: `${rows.length}:${entityHistory.length}:${chart.length}`,
        });
      } else {
        const artist = target.artist || target.subtitle || '';
        const album = target.album || target.title || '';
        const histData = artist && album
          ? await waitEntry(`/history/albums?artist=${encodeURIComponent(artist)}&album=${encodeURIComponent(album)}&months=60`)
          : null;
        if (cancelled) return;
        const rawPoints = Array.isArray(histData?.points) ? histData.points : Array.isArray(histData?.history) ? histData.history : [];
        const entityHistory = normalizeHistoryPoints(rawPoints);
        const chart: MonthlyListeningPoint[] = rawPoints.flatMap((pt: any) => {
          const ym = periodToYm(String(pt?.period || pt?.month || ''));
          if (!ym) return [];
          return [{ month: ym, plays: Number(pt?.plays ?? pt?.monthPlays ?? 0), minutes: Number(pt?.minutes ?? (Number(pt?.hours ?? pt?.monthHours ?? 0) * 60)) }];
        });
        setLoadedData({
          currentRank: target.currentRank ?? (Number.isInteger(Number(histData?.rank)) ? Number(histData.rank) : null),
          entityHistory,
          peers: [],
          monthlyListening: chart,
          bonusEvents: [],
          rankScopeLimit: 500,
          revision: `${entityHistory.length}:${chart.length}`,
        });
      }
      if (!cancelled) setLoading(false);
    };
    void load();
    return () => { cancelled = true; };
  }, [target.entityType, target.entityId, target.artist, target.album, target.title, target.subtitle, target.currentRank]);

  const metric: RankAttributionMetric = target.metric ?? (target.entityType === 'song' ? 'points' : 'hours');

  const result = useMemo(() => {
    if (!loadedData) return null;
    const key = `${target.entityType}|${target.entityId}|${metric}|${preset}|${customStart || ''}|${customEnd || ''}|${loadedData.revision}`;
    return getCachedRankAttribution(key, () => computeRankAttribution({
      entityType: target.entityType,
      entityId: target.entityId,
      title: target.title,
      subtitle: target.subtitle,
      metric,
      preset,
      customStartPeriod: customStart,
      customEndPeriod: customEnd,
      currentRank: loadedData.currentRank,
      entityHistory: loadedData.entityHistory,
      peers: loadedData.peers,
      monthlyListening: loadedData.monthlyListening,
      bonusEvents: loadedData.bonusEvents,
      bonusRuleLabels: BONUS_RULE_LABELS,
      rankScopeLimit: loadedData.rankScopeLimit,
    }));
  }, [loadedData, target.entityType, target.entityId, target.title, target.subtitle, metric, preset, customStart, customEnd]);

  const openPeer = (peerId: string) => {
    close();
    if (target.entityType === 'song') c.go('song', peerId);
    else if (target.entityType === 'artist') c.go('artist', peerId);
  };

  const renderRankTransition = () => {
    if (!result) return null;
    const fmtRank = (rank: number | null) => rank !== null ? `#${rank}` : `Ngoài Top ${result.rankScopeLimit}`;
    return (
      <div className="rank-attr-hero">
        <div className="rank-attr-movement num">
          <span>{fmtRank(result.startRank)}</span>
          <span className="rank-attr-arrow" aria-hidden="true">→</span>
          <span>{fmtRank(result.endRank)}</span>
          {result.rankDelta !== null && result.rankDelta !== 0 && (
            <span className={'rank-attr-delta ' + (result.rankDelta > 0 ? 'is-up' : 'is-down')}>
              {result.rankDelta > 0 ? `▲${result.rankDelta}` : `▼${Math.abs(result.rankDelta)}`}
            </span>
          )}
          {result.rankDelta === 0 && <span className="rank-attr-delta is-same">· Không đổi</span>}
        </div>
        <div className="rank-attr-meta t3">
          <span>{result.startDateLabel} → {result.endDateLabel}</span>
          <span>·</span>
          <span>{result.metricLabel}</span>
        </div>
      </div>
    );
  };

  return createPortal(
    <div {...motionProps} className="shortcut-backdrop rank-attr-backdrop" onClick={e => { if (e.currentTarget === e.target) close(); }}>
      <div
        {...swipeDismiss}
        className="shortcut-sheet rank-attr-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={`Biến động thứ hạng: ${target.title}`}
        onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); close(); } }}
      >
        <div className="shortcut-handle" />
        <div className="rank-attr-header">
          <div className="rank-attr-title-copy">
            <strong className="ell">{target.title}</strong>
            {target.subtitle && <span className="t3 ell">{target.subtitle}</span>}
          </div>
          <button ref={closeBtnRef} type="button" className="rank-attr-close-btn" onClick={close} aria-label="Đóng">✕</button>
        </div>

        <div className="rank-attr-presets" role="group" aria-label="Khoảng thời gian so sánh">
          {([
            ['1m', '1 tháng'],
            ['3m', '3 tháng'],
            ['6m', '6 tháng'],
            ['custom', 'Tùy chọn'],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={preset === id}
              onClick={() => {
                setPreset(id);
                if (id === 'custom' && result && result.availablePeriods.length >= 2) {
                  setCustomStart(cur => cur || result.startPeriod);
                  setCustomEnd(cur => cur || result.endPeriod);
                }
              }}
            >
              {label}
            </button>
          ))}
        </div>

        {preset === 'custom' && result && result.availablePeriods.length >= 2 && (
          <div className="rank-attr-custom-pickers">
            <label>
              <span className="t3">Từ mốc</span>
              <select value={result.startPeriod || ''} onChange={e => setCustomStart(e.target.value)}>
                {result.availablePeriods.map(p => <option key={p} value={p}>{periodDisplayLabel(p)}</option>)}
              </select>
            </label>
            <label>
              <span className="t3">Đến mốc</span>
              <select value={result.endPeriod || ''} onChange={e => setCustomEnd(e.target.value)}>
                {result.availablePeriods.map(p => <option key={p} value={p}>{periodDisplayLabel(p)}</option>)}
              </select>
            </label>
          </div>
        )}

        <div className="rank-attr-body">
          {loading && !result ? (
            <div className="rank-attr-loading t3">Đang tải dữ liệu đối chiếu cục bộ…</div>
          ) : result ? (
            <>
              {renderRankTransition()}
              <p className="rank-attr-summary">{result.summaryNote}</p>

              {!result.insufficientSnapshots && !result.sameSnapshot && (
                <>
                  <div className="rank-attr-section">
                    <div className="rank-attr-sec-title">Hoạt động nghe trong kỳ</div>
                    {result.listeningInRange.hasData ? (
                      <div className="rank-attr-stats-row num">
                        <div className="rank-attr-stat">
                          <strong>{vn(Math.round(result.listeningInRange.plays))}</strong>
                          <span className="t3">lượt nghe (canonical)</span>
                        </div>
                        <div className="rank-attr-stat">
                          <strong>{fmtDuration(result.listeningInRange.minutes)}</strong>
                          <span className="t3">thời lượng nghe</span>
                        </div>
                      </div>
                    ) : (
                      <div className="rank-attr-empty t3">Chưa có lượt nghe mới ghi nhận trong các tháng thuộc khoảng này.</div>
                    )}
                  </div>

                  {(result.bonusSummary.categories.length > 0 || target.onOpenBonusHistory) && (
                    <div className="rank-attr-section">
                      <div className="rank-attr-sec-head">
                        <div className="rank-attr-sec-title">
                          {result.bonusAppliesToMetric ? 'Thưởng / Trừ trong kỳ' : 'Thông tin bổ sung (thưởng/trừ)'}
                        </div>
                        {target.onOpenBonusHistory && (
                          <button
                            type="button"
                            className="rank-attr-link-btn"
                            onClick={() => { close(); target.onOpenBonusHistory?.(); }}
                          >
                            Xem lịch sử →
                          </button>
                        )}
                      </div>
                      {result.bonusSummary.categories.length > 0 ? (
                        <div className="rank-attr-bonus-list">
                          {result.bonusSummary.categories.map(cat => (
                            <div key={cat.rule} className="rank-attr-bonus-row">
                              <span className="rank-attr-bonus-label">{cat.label}</span>
                              <span className="rank-attr-bonus-val num">
                                {cat.activeCount > 0 && (
                                  <strong className={cat.activePlays < 0 ? 'is-down' : 'is-up'}>
                                    {fmtSignedPlays(cat.activePlays)} ({cat.activeCount} lần)
                                  </strong>
                                )}
                                {cat.revokedCount > 0 && (
                                  <span className="rank-attr-revoked t3">
                                    {cat.revokedCount} đã thu hồi
                                  </span>
                                )}
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="rank-attr-empty t3">Không có sự kiện thưởng/trừ nào trong khoảng thời gian này.</div>
                      )}
                    </div>
                  )}

                  {(result.crossovers.passedTotal > 0 || result.crossovers.passedByTotal > 0) && (
                    <div className="rank-attr-section">
                      <div className="rank-attr-sec-head">
                        <div className="rank-attr-sec-title">Đối thủ biến động</div>
                        <span className="t3 rank-attr-scope-tag">{result.crossovers.peerScopeNote}</span>
                      </div>
                      {result.crossovers.passedTotal > 0 && (
                        <div className="rank-attr-peer-group">
                          <div className="rank-attr-peer-heading is-up">Đã vượt qua ({vn(result.crossovers.passedTotal)})</div>
                          {result.crossovers.passed.map(peer => (
                            <button key={peer.id} type="button" className="rank-attr-peer-row" onClick={() => openPeer(peer.id)}>
                              <span className="ell">{peer.title}{peer.subtitle ? <small className="t3"> · {peer.subtitle}</small> : null}</span>
                              <span className="num t2">
                                {peer.startRank ? `#${peer.startRank}` : 'Ngoài'} → {peer.endRank ? `#${peer.endRank}` : 'Ngoài'}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                      {result.crossovers.passedByTotal > 0 && (
                        <div className="rank-attr-peer-group">
                          <div className="rank-attr-peer-heading is-down">Bị vượt qua ({vn(result.crossovers.passedByTotal)})</div>
                          {result.crossovers.passedBy.map(peer => (
                            <button key={peer.id} type="button" className="rank-attr-peer-row" onClick={() => openPeer(peer.id)}>
                              <span className="ell">{peer.title}{peer.subtitle ? <small className="t3"> · {peer.subtitle}</small> : null}</span>
                              <span className="num t2">
                                {peer.startRank ? `#${peer.startRank}` : 'Ngoài'} → {peer.endRank ? `#${peer.endRank}` : 'Ngoài'}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}

              {result.holdersAtEndRank && result.holdersAtEndRank.total > 0 && (
                <div className="rank-attr-section">
                  <div className="rank-attr-sec-head">
                    <div className="rank-attr-sec-title">
                      {vn(result.holdersAtEndRank.total)} {target.entityType === 'song' ? 'bài' : 'nghệ sĩ'} từng ở hạng #{result.holdersAtEndRank.rank}
                    </div>
                  </div>
                  <div className="rank-attr-holder-list">
                    {(showAllHolders ? result.holdersAtEndRank.items : result.holdersAtEndRank.items.slice(0, 8)).map(holder => {
                      const isSelf = holder.id === target.entityId;
                      return (
                        <button
                          key={holder.id}
                          type="button"
                          className={'rank-attr-holder-row' + (isSelf ? ' is-self' : '')}
                          onClick={() => openPeer(holder.id)}
                        >
                          <span className="rank-attr-holder-copy">
                            <span className="rank-attr-holder-title ell">
                              {holder.title}
                              {holder.subtitle ? <small className="t3"> · {holder.subtitle}</small> : null}
                            </span>
                            <span className="rank-attr-holder-period num">{holder.periodRange}</span>
                          </span>
                          <span className="rank-attr-holder-rank num">
                            {holder.currentRank !== null ? `#${holder.currentRank}` : '—'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  {result.holdersAtEndRank.items.length > 8 && !showAllHolders && (
                    <button type="button" className="playlist-overlap-more" onClick={() => setShowAllHolders(true)}>
                      Xem thêm {vn(result.holdersAtEndRank.items.length - 8)} {target.entityType === 'song' ? 'bài' : 'nghệ sĩ'}
                    </button>
                  )}
                </div>
              )}

              <div className="rank-attr-notes t3">
                {result.evidenceLimitations.map((note, idx) => <p key={idx}>{note}</p>)}
              </div>
            </>
          ) : (
            <div className="rank-attr-empty t3">Chưa có dữ liệu snapshot cho đối tượng này.</div>
          )}
        </div>
      </div>
    </div>,
    portalTarget,
  );
}
