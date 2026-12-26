import { useEffect, useMemo, useState } from 'react';
import { ini, vn } from '@/lib/fmt';
import {
  computeEraLoyalty,
  computeEraRecords,
  type LoyaltyBadge,
} from '@/lib/era-records';
import type { MusicalErasResult } from '@/lib/musical-eras';
import { Thumb } from './ui';
import type { VM } from '@/vm';

const LOYALTY_BADGE_VI: Record<LoyaltyBadge, string> = {
  'Ever-present': 'Luôn hiện diện',
  'Frequent Companion': 'Đồng hành thường xuyên',
  'Recurring Headliner': 'Dẫn dắt nhiều lần',
  'One-Era Wonder': 'Tỏa sáng 1 kỷ nguyên',
};

export function EraRecordsSheet({
  result,
  vm,
  initialTab = 'records',
  onClose,
  onSelectEra,
  onOpenArtist,
}: {
  result: MusicalErasResult;
  vm: VM;
  initialTab?: 'records' | 'loyalty';
  onClose: () => void;
  onSelectEra: (eraId: string) => void;
  onOpenArtist: (artist: string) => void;
}) {
  const [tab, setTab] = useState<'records' | 'loyalty'>(initialTab);
  const loyalty = useMemo(() => computeEraLoyalty(result), [result]);
  const records = useMemo(() => computeEraRecords(result, loyalty), [result, loyalty]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="era-sheet-backdrop" role="dialog" aria-modal="true" aria-label="Kỷ lục và Nghệ sĩ đồng hành" onClick={onClose}>
      <div className="era-sheet is-wide" onClick={e => e.stopPropagation()}>
        <div className="era-sheet-head">
          <div className="era-sheet-title-wrap">
            <span className="era-sheet-kicker">Kỷ nguyên âm nhạc</span>
            <h3 className="era-sheet-title">Kỷ lục &amp; Nghệ sĩ đồng hành</h3>
          </div>
          <button type="button" className="era-sheet-close" onClick={onClose} aria-label="Đóng">
            ✕
          </button>
        </div>

        <div className="eras-detail-tabs" role="tablist" style={{ marginBottom: 0 }}>
          <div className="eras-detail-tab-group">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'records'}
              className={`eras-detail-tab${tab === 'records' ? ' is-active' : ''}`}
              onClick={() => setTab('records')}
            >
              Kỷ lục ({records.records.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'loyalty'}
              className={`eras-detail-tab${tab === 'loyalty' ? ' is-active' : ''}`}
              onClick={() => setTab('loyalty')}
            >
              Nghệ sĩ đồng hành ({loyalty.artists.length})
            </button>
          </div>
          <span className="t3 num" style={{ fontSize: '11px' }}>
            {vn(records.totalFinalizedEras)} Era đã chốt
            {loyalty.missingDataEras > 0 ? ` · ${vn(loyalty.missingDataEras)} thiếu dữ liệu` : ''}
          </span>
        </div>

        <div className="era-sheet-body">
          {tab === 'records' ? (
            <>
              <div className="era-records-grid">
                {records.records.map(rec => (
                  <div key={rec.key} className="era-record-card">
                    <div className="era-record-top">
                      <span className="era-record-title">{rec.title}</span>
                      <span className="era-record-count t3 num">
                        {rec.note || `${vn(rec.candidateCount)} Era`}
                      </span>
                    </div>
                    <strong className="era-record-value num">{rec.valueLabel}</strong>
                    <div className="era-record-winners">
                      {rec.winners.map((w, idx) => (
                        <button
                          key={`${w.eraId}-${idx}`}
                          type="button"
                          className="era-record-winner-btn"
                          onClick={() => {
                            if (w.eraId) onSelectEra(w.eraId);
                          }}
                        >
                          {w.eraNumber > 0 && <span className="era-record-num num">#{w.eraNumber}</span>}
                          <span className="ell">{w.extraLabel || w.artist}</span>
                          <span className="t3 num">{w.period}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>

              {records.legacyHighlights.length > 0 && (
                <div className="era-transition-box">
                  <span className="lbl">Giai đoạn Legacy (số liệu tái dựng riêng, không gộp kỷ lục tự động)</span>
                  <div className="era-intervening-list">
                    {records.legacyHighlights.map(l => (
                      <div key={l.eraId} className="era-intervening-item num">
                        <span>
                          <strong>#{l.eraNumber} {l.artist}</strong>{' '}
                          <span className="t3">({l.period})</span>
                        </span>
                        <span className="t3">{l.metricLabel}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="era-loyalty-list">
              {loyalty.artists.slice(0, 30).map(a => (
                <div key={a.artist} className="era-loyalty-card">
                  <div className="era-loyalty-head">
                    <button
                      type="button"
                      className="era-loyalty-artist-btn"
                      onClick={() => onOpenArtist(a.artist)}
                    >
                      <Thumb ini={ini(a.artist)} img={vm?.artwork?.artists?.[a.artist]} round size={28} />
                      <div className="era-loyalty-copy">
                        <strong className="ell">{a.artist}</strong>
                        <span className="t3 num">
                          Top 10 trong {a.top10Count}/{a.totalFinalizedEras} Era
                          {a.ledCount > 0 ? ` · Dẫn dắt ${a.ledCount}` : ''}
                          {a.longestStreak >= 2 ? ` · Chuỗi ${a.longestStreak}` : ''}
                        </span>
                      </div>
                    </button>
                    {a.badges.length > 0 && (
                      <div className="era-loyalty-badges">
                        {a.badges.map(b => (
                          <span key={b} className={`era-phase-pill${b === 'Ever-present' || b === 'Recurring Headliner' ? ' is-accent' : ''}`}>
                            {LOYALTY_BADGE_VI[b]}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="era-loyalty-eras">
                    {a.eras.map(e => (
                      <button
                        key={e.eraId}
                        type="button"
                        className={`era-loyalty-chip num${e.role !== 'top10' ? ' is-lead' : ''}`}
                        title={`${e.period}${e.role === 'headliner' ? ' · Dẫn dắt' : e.role === 'co-headliner' ? ' · Đồng dẫn dắt' : ''}`}
                        onClick={() => onSelectEra(e.eraId)}
                      >
                        #{e.eraNumber}
                      </button>
                    ))}
                    {a.inOngoingEra && a.ongoingEraId && a.ongoingEraNumber && (
                      <button
                        type="button"
                        className="era-loyalty-chip is-ongoing num"
                        title="Đang góp mặt trong Kỷ nguyên hiện tại (Nay)"
                        onClick={() => onSelectEra(a.ongoingEraId!)}
                      >
                        #{a.ongoingEraNumber} Nay
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
