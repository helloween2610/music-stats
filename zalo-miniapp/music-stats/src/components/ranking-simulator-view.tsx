import { useEffect, useMemo, useState } from 'react';
import {
  DEFAULT_SIMULATOR_FORMULA,
  OFFICIAL_SIMULATOR_SCENARIO,
  runRankingSimulation,
  type SimulatorFormula,
  type SimulatorRowResult,
  type SimulatorScenario,
  type SimulatorTrackInput,
} from '../../../../shared/ranking-simulator';
import { getFresh } from '@/lib/api';
import { bonusRuleLabel } from '@/lib/bonus';
import { vn } from '@/lib/fmt';
import type { Ctx, VM } from '@/vm';

type SimMode = 'at' | 'ft0424';
type SimFilter = 'all' | 'entered' | 'exited' | 'up' | 'down';

interface SimPayload {
  mode: SimMode;
  asOf: string;
  revision: string;
  formula: SimulatorFormula;
  availableRules: string[];
  tracks: SimulatorTrackInput[];
}

function fmt1(n: number): string {
  return (Math.round(n * 10) / 10).toLocaleString('vi-VN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 1,
  });
}

export function RankingSimulatorView({ c }: { vm: VM; c: Ctx }) {
  const [mode, setMode] = useState<SimMode>('at');
  const [payload, setPayload] = useState<SimPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloadTick, setReloadTick] = useState(0);
  const [scenario, setScenario] = useState<SimulatorScenario>(OFFICIAL_SIMULATOR_SCENARIO);
  const [filter, setFilter] = useState<SimFilter>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void getFresh(`/insights/simulator-input?mode=${mode}&t=${reloadTick}`)
      .then((res: any) => {
        if (active && Array.isArray(res?.tracks)) {
          setPayload(res as SimPayload);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [mode, reloadTick]);

  const result = useMemo(() => {
    if (!payload) return null;
    return runRankingSimulation(
      payload.tracks,
      scenario,
      payload.formula || DEFAULT_SIMULATOR_FORMULA,
    );
  }, [payload, scenario]);

  const visibleRows = useMemo<SimulatorRowResult[]>(() => {
    if (!result) return [];
    const list = result.rows.filter(r => {
      if (filter === 'entered') return r.enteredTop100;
      if (filter === 'exited') return r.exitedTop100;
      if (filter === 'up') return r.delta > 0 && r.newRank <= 100;
      if (filter === 'down') return r.delta < 0 && (r.oldRank <= 100 || r.newRank <= 100);
      return r.newRank <= 100 || r.exitedTop100;
    });
    return list.slice(0, 120);
  }, [result, filter]);

  const toggleRule = (ruleId: string) => {
    setScenario(prev => {
      const has = prev.disabledBonusRules.includes(ruleId);
      return {
        ...prev,
        rawOnly: false,
        disableAllBonus: false,
        disabledBonusRules: has
          ? prev.disabledBonusRules.filter(r => r !== ruleId)
          : [...prev.disabledBonusRules, ruleId],
      };
    });
  };

  const applyPreset = (preset: 'official' | 'raw' | 'noBonus' | 'noInactivity') => {
    if (preset === 'official') {
      setScenario(OFFICIAL_SIMULATOR_SCENARIO);
    } else if (preset === 'raw') {
      setScenario({ ...OFFICIAL_SIMULATOR_SCENARIO, rawOnly: true });
    } else if (preset === 'noBonus') {
      setScenario({ ...OFFICIAL_SIMULATOR_SCENARIO, disableAllBonus: true });
    } else if (preset === 'noInactivity') {
      setScenario({ ...OFFICIAL_SIMULATOR_SCENARIO, disableInactivity: true });
    }
  };

  return (
    <div className="sim-view">
      <div className="sim-readonly-banner">
        <span>
          <strong>Giả lập thuần đọc</strong> · Không lưu, không sửa cài đặt hay BXH chính thức.
        </span>
        <button
          type="button"
          className="sim-reset-btn"
          onClick={() => setScenario(OFFICIAL_SIMULATOR_SCENARIO)}
        >
          Đặt lại
        </button>
      </div>

      {/* Mode & Quick presets */}
      <div className="world-map-controls">
        <div className="world-map-pill-row" role="tablist" aria-label="Chế độ BXH giả lập">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'at'}
            className={'memory-filter-pill' + (mode === 'at' ? ' is-active' : '')}
            onClick={() => setMode('at')}
          >
            All-time
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'ft0424'}
            className={'memory-filter-pill' + (mode === 'ft0424' ? ' is-active' : '')}
            onClick={() => setMode('ft0424')}
          >
            Từ 04/2024
          </button>
          <button
            type="button"
            className={'memory-filter-pill' + (scenario.rawOnly ? ' is-active' : '')}
            onClick={() => applyPreset('raw')}
          >
            Raw (Chỉ R)
          </button>
          <button
            type="button"
            className={'memory-filter-pill' + (!scenario.rawOnly && scenario.disableAllBonus ? ' is-active' : '')}
            onClick={() => applyPreset('noBonus')}
          >
            Tắt Thưởng
          </button>
          <button
            type="button"
            className={'memory-filter-pill' + (!scenario.rawOnly && scenario.disableInactivity ? ' is-active' : '')}
            onClick={() => applyPreset('noInactivity')}
          >
            Tắt Phạt
          </button>
        </div>
      </div>

      {/* Fine-grained controls */}
      <div className="sim-controls-card">
        <div className="sim-toggle-row">
          <label className="sim-check">
            <input
              type="checkbox"
              checked={scenario.disableInactivity || scenario.rawOnly}
              onChange={e =>
                setScenario(p => ({ ...p, rawOnly: false, disableInactivity: e.target.checked }))
              }
            />
            <span>Tắt Phạt ngưng nghe (Inactivity)</span>
          </label>
          <label className="sim-check">
            <input
              type="checkbox"
              checked={scenario.ignoreRankWeight || scenario.rawOnly}
              onChange={e =>
                setScenario(p => ({ ...p, rawOnly: false, ignoreRankWeight: e.target.checked }))
              }
            />
            <span>Bỏ Nghe kèm (rank_weight = 1)</span>
          </label>
        </div>

        <div className="sim-sliders-grid">
          <label className="sim-slider">
            <div>
              <span>Trần thưởng (Cap)</span>
              <strong className="num">{scenario.rawOnly || scenario.disableAllBonus ? '0%' : `${scenario.bonusCapPct}%`}</strong>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={scenario.rawOnly || scenario.disableAllBonus ? 0 : scenario.bonusCapPct}
              onChange={e =>
                setScenario(p => ({
                  ...p,
                  rawOnly: false,
                  disableAllBonus: false,
                  bonusCapPct: Number(e.target.value),
                }))
              }
            />
          </label>
          <label className="sim-slider">
            <div>
              <span>Mức giảm Sleep/Work/Read</span>
              <strong className="num">
                {scenario.rawOnly ? '0%' : `${Math.round(scenario.sleepReductionScale * 100)}%`}
              </strong>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={10}
              value={scenario.rawOnly ? 0 : Math.round(scenario.sleepReductionScale * 100)}
              onChange={e =>
                setScenario(p => ({
                  ...p,
                  rawOnly: false,
                  sleepReductionScale: Number(e.target.value) / 100,
                }))
              }
            />
          </label>
        </div>

        {payload && payload.availableRules.length > 0 && (
          <div className="sim-rules-block">
            <span className="sim-rules-label">Tắt riêng từng quy tắc thưởng đã cấp:</span>
            <div className="sim-rule-chips">
              {payload.availableRules.map(ruleId => {
                const disabled =
                  scenario.rawOnly ||
                  scenario.disableAllBonus ||
                  scenario.disabledBonusRules.includes(ruleId);
                return (
                  <button
                    key={ruleId}
                    type="button"
                    aria-pressed={disabled}
                    className={'sim-rule-chip' + (disabled ? ' is-off' : '')}
                    onClick={() => toggleRule(ruleId)}
                  >
                    {disabled ? '✕ ' : '✓ '}
                    {bonusRuleLabel(ruleId)}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {loading && !result ? (
        <div className="world-map-empty">Đang tải toàn tập BXH để giả lập…</div>
      ) : !result ? (
        <div className="world-map-empty">Không tải được dữ liệu giả lập.</div>
      ) : (
        <>
          {/* KPI impact strip */}
          <div className="world-map-kpi-strip">
            <div className="world-map-kpi">
              <span className="world-map-kpi-label">Thay đổi hạng</span>
              <strong className="world-map-kpi-val num">{vn(result.movedCount)}</strong>
              <span className="world-map-kpi-sub num">/ {vn(result.totalTracks)} bài</span>
            </div>
            <div className="world-map-kpi">
              <span className="world-map-kpi-label">Vào / Rời Top 100</span>
              <strong className="world-map-kpi-val num">
                +{vn(result.enteredTop100Count)} / −{vn(result.exitedTop100Count)}
              </strong>
              <span className="world-map-kpi-sub">
                &gt;600s: {result.longFormAvgDelta !== null ? `${result.longFormAvgDelta > 0 ? '+' : ''}${result.longFormAvgDelta}` : '—'}
              </span>
            </div>
            <div className="world-map-kpi">
              <span className="world-map-kpi-label">Tổng E (Xếp hạng)</span>
              <strong className="world-map-kpi-val num">{fmt1(result.totalsAfter.E)}</strong>
              <span className="world-map-kpi-sub num">
                g≥180: {result.dormantAvgDelta !== null ? `${result.dormantAvgDelta > 0 ? '+' : ''}${result.dormantAvgDelta}` : '—'}
              </span>
            </div>
          </div>

          {/* 5-column delta bar */}
          <div className="sim-five-cols">
            {(['R', 'B', 'I', 'C', 'E'] as const).map(k => {
              const before = result.totalsBefore[k];
              const after = result.totalsAfter[k];
              const diff = after - before;
              return (
                <div key={k} className="sim-col-cell">
                  <span className="sim-col-key">{k}</span>
                  <strong className="num">{fmt1(after)}</strong>
                  <span className={'sim-col-diff num ' + (diff > 0.05 ? 'up' : diff < -0.05 ? 'down' : 'flat')}>
                    {Math.abs(diff) < 0.05 ? '0' : `${diff > 0 ? '+' : ''}${fmt1(diff)}`}
                  </span>
                </div>
              );
            })}
          </div>

          {/* Filter pills */}
          <div className="world-map-pill-row" role="tablist" aria-label="Lọc kết quả giả lập">
            {(
              [
                ['all', 'Top 100'],
                ['entered', `Vào Top (${result.enteredTop100Count})`],
                ['exited', `Rời Top (${result.exitedTop100Count})`],
                ['up', 'Tăng hạng'],
                ['down', 'Giảm hạng'],
              ] as Array<[SimFilter, string]>
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={filter === k}
                className={'memory-filter-pill' + (filter === k ? ' is-active' : '')}
                onClick={() => setFilter(k)}
              >
                {lbl}
              </button>
            ))}
            <button
              type="button"
              className="memory-filter-pill"
              onClick={() => setReloadTick(t => t + 1)}
              title="Tải lại snapshot mới nhất"
            >
              ↻ Làm mới
            </button>
          </div>

          {/* Simulated chart rows */}
          <div className="sim-rows">
            {visibleRows.length === 0 ? (
              <div className="world-map-empty">Không có bài hát nào khớp bộ lọc này.</div>
            ) : (
              visibleRows.map(row => {
                const isExp = expandedId === row.trackId;
                return (
                  <div
                    key={row.trackId}
                    className={
                      'sim-row' +
                      (row.enteredTop100 ? ' is-entered' : row.exitedTop100 ? ' is-exited' : '')
                    }
                  >
                    <button
                      type="button"
                      className="sim-row-main"
                      onClick={() => setExpandedId(prev => (prev === row.trackId ? null : row.trackId))}
                    >
                      <span className="sim-rank-new num">#{row.newRank}</span>
                      <div className="sim-song-info">
                        <strong>{row.title}</strong>
                        <span>
                          {row.artist} · Cũ #{row.oldRank}
                        </span>
                      </div>
                      <div className="sim-delta-col">
                        {row.enteredTop100 && <span className="sim-badge in">Vào Top</span>}
                        {row.exitedTop100 && <span className="sim-badge out">Rời Top</span>}
                        <strong
                          className={
                            'sim-delta num ' +
                            (row.delta > 0 ? 'up' : row.delta < 0 ? 'down' : 'flat')
                          }
                        >
                          {row.delta > 0 ? `+${row.delta}` : row.delta < 0 ? `${row.delta}` : '—'}
                        </strong>
                      </div>
                    </button>

                    {isExp && (
                      <div className="sim-row-explain">
                        <div className="sim-explain-grid">
                          {(['R', 'B', 'I', 'C', 'E'] as const).map(k => (
                            <div key={k} className="sim-explain-cell">
                              <span>{k}</span>
                              <strong className="num">
                                {fmt1(row.before[k])} → {fmt1(row.after[k])}
                              </strong>
                            </div>
                          ))}
                        </div>
                        <button
                          type="button"
                          className="sim-open-song-btn"
                          onClick={() => c.go('song', row.trackId)}
                        >
                          Mở chi tiết bài hát ›
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </>
      )}
    </div>
  );
}
