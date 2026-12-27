import { useEffect, useRef, useState } from 'react';
import { API_BASE, API_TOKEN } from '@/config';
import {
  evaluateIntegrityReport,
  type IntegrityGroup,
  type IntegrityIssue,
  type IntegrityRawInput,
  type IntegrityReport,
  type IntegrityWindow,
} from '@/lib/data-integrity';
import { vn, vnToday } from '@/lib/fmt';

const GROUP_META: Array<{ id: IntegrityGroup; label: string; tone: string }> = [
  { id: 'pending', label: 'Đang chờ', tone: 'gold' },
  { id: 'review', label: 'Cần xem lại', tone: 'red' },
  { id: 'missing', label: 'Thiếu thông tin', tone: 'gray' },
];

const PAGE_SIZE = 20;

function addDays(day: string, delta: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + delta * 86400000).toISOString().slice(0, 10);
}

function formatSyncTime(iso: string | null): string {
  if (!iso) return 'Chưa rõ';
  try {
    return new Date(iso).toLocaleString('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  } catch {
    return iso;
  }
}

type IntegrityInvariants = {
  duplicateSourceEvents: number;
  bonusSlotDuplicates: number;
  revokedReawarded: number;
  orphanActiveBonus: number;
  negativeRanking: number;
  inactivityOverCap: number;
};

const INVARIANT_META: Array<{ key: keyof IntegrityInvariants; label: string }> = [
  { key: 'duplicateSourceEvents', label: 'Nguồn trùng' },
  { key: 'bonusSlotDuplicates', label: 'Bonus trùng slot' },
  { key: 'revokedReawarded', label: 'Thu hồi cấp lại' },
  { key: 'orphanActiveBonus', label: 'Bonus mồ côi' },
  { key: 'negativeRanking', label: 'Điểm hạng âm' },
  { key: 'inactivityOverCap', label: 'Inactivity >10%' },
];

export function DataIntegrityPanel() {
  const [open, setOpen] = useState(false);
  const [windowMode, setWindowMode] = useState<IntegrityWindow>('30');
  const [report, setReport] = useState<IntegrityReport | null>(null);
  const [invariants, setInvariants] = useState<IntegrityInvariants | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [openGroup, setOpenGroup] = useState<IntegrityGroup | null>(null);
  const [page, setPage] = useState(1);
  const [selectedIssue, setSelectedIssue] = useState<IntegrityIssue | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const runScan = async (targetWindow: IntegrityWindow) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    setError('');
    try {
      let raw: IntegrityRawInput | null = null;
      try {
        const res = await fetch(`${API_BASE}/integrity/report?days=${targetWindow}`, {
          headers: { Authorization: `Bearer ${API_TOKEN}` },
          signal: controller.signal,
        });
        if (res.ok) {
          const data = await res.json();
          if (data && Array.isArray(data.plays)) raw = data;
          if (data && data.invariants && typeof data.invariants === 'object') {
            setInvariants(data.invariants as IntegrityInvariants);
          } else {
            setInvariants(null);
          }
        }
      } catch (e: any) {
        if (e?.name === 'AbortError') return;
      }

      if (controller.signal.aborted) return;

      // Fallback to existing read-only endpoints if backend route isn't deployed yet
      if (!raw) {
        const asOf = vnToday();
        const from = targetWindow === '30' ? addDays(asOf, -29) : targetWindow === '90' ? addDays(asOf, -89) : '2024-12-02';
        const [recentRes, pendingRes] = await Promise.all([
          fetch(`${API_BASE}/recent?limit=200`, {
            headers: { Authorization: `Bearer ${API_TOKEN}` },
            signal: controller.signal,
          }).then(r => (r.ok ? r.json() : { rows: [] })).catch(() => ({ rows: [] })),
          fetch(`${API_BASE}/plays/reconciliation?limit=100`, {
            headers: { Authorization: `Bearer ${API_TOKEN}` },
            signal: controller.signal,
          }).then(r => (r.ok ? r.json() : { rows: [] })).catch(() => ({ rows: [] })),
        ]);
        if (controller.signal.aborted) return;
        const recentRows = Array.isArray(recentRes) ? recentRes : (recentRes?.rows || []);
        const pendingRows = Array.isArray(pendingRes) ? pendingRes : (pendingRes?.rows || []);
        const merged = [...recentRows, ...pendingRows].filter((r: any) => {
          const d = String(r?.play_date || '');
          return !d || (d >= from && d <= asOf);
        });
        let lastSyncAt: string | null = null;
        try {
          const diag = JSON.parse(localStorage.getItem('music-stats:local-sync-diagnostic:v1') || 'null');
          if (diag?.recordedAt) lastSyncAt = diag.recordedAt;
        } catch {}
        raw = {
          window: targetWindow,
          range: { from, to: asOf },
          computedAt: new Date().toISOString(),
          lastSyncAt,
          plays: merged,
        };
      }

      if (controller.signal.aborted) return;
      const evaluated = evaluateIntegrityReport(raw);
      setReport(evaluated);
      setOpenGroup(null);
      setPage(1);
      setSelectedIssue(null);
    } catch (e: any) {
      if (e?.name === 'AbortError') return;
      setError(e instanceof Error ? e.message : 'Chưa kiểm tra được độ tin cậy dữ liệu.');
    } finally {
      if (abortRef.current === controller) {
        setBusy(false);
        abortRef.current = null;
      }
    }
  };

  const cancelScan = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setBusy(false);
  };

  useEffect(() => {
    if (open && !report && !busy) {
      void runScan(windowMode);
    }
  }, [open]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const selectWindow = (next: IntegrityWindow) => {
    setWindowMode(next);
    if (next !== 'all') void runScan(next);
  };

  const activeGroupItems = openGroup && report ? report.groups[openGroup] : [];
  const visibleItems = activeGroupItems.slice(0, page * PAGE_SIZE);

  return (
    <div className="data-integrity-panel data-sub-section">
      <button
        type="button"
        className="data-sub-toggle"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span>Độ tin cậy dữ liệu (chỉ đọc)</span>
        <i aria-hidden="true">{open ? '⌃' : '⌄'}</i>
      </button>
      {open && <div className="card pad di-card">
        <div className="di-controls">
          <div className="di-window-tabs" role="tablist" aria-label="Phạm vi kiểm tra">
            {([['30', '30 ngày'], ['90', '90 ngày'], ['all', 'Toàn bộ']] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={windowMode === id}
                className={windowMode === id ? 'on' : ''}
                onClick={() => selectWindow(id)}
              >
                {label}
              </button>
            ))}
          </div>
          {busy ? (
            <button type="button" className="pill-outline di-action" onClick={cancelScan}>Hủy</button>
          ) : (
            <button type="button" className="pill-outline di-action" onClick={() => void runScan(windowMode)}>
              {windowMode === 'all' && report?.window !== 'all' ? 'Quét toàn bộ' : 'Quét lại'}
            </button>
          )}
        </div>

        {error && <div className="di-error" role="alert">{error}</div>}
        {busy && <div className="t3 di-status" role="status">Đang kiểm tra lịch sử nghe…</div>}

        {report && (
          <>
            <div className="di-meta t3 num">
              <span>Phạm vi: {report.range.from} → {report.range.to}</span>
              <span>Đồng bộ gần nhất: {formatSyncTime(report.lastSyncAt)}</span>
            </div>

            {report.canonicalPlays === 0 ? (
              <div className="di-empty t2">Không có lượt trong kỳ</div>
            ) : (
              <>
                <div className="di-summary-top">
                  <strong className="num">{vn(report.canonicalPlays)}</strong>
                  <span className="t2">lượt canonical trong kỳ</span>
                  {report.totals.issueCount > 0 && (
                    <span className="t3 num">
                      · {vn(report.totals.issueCount)} mục ({vn(report.totals.affectedPlayCount)} lượt)
                    </span>
                  )}
                </div>

                <div className="di-ratios">
                  {([
                    ['Có giờ xác minh', report.ratios.verifiedHour],
                    ['Biết ý định', report.ratios.knownIntent],
                    ['Biết ngữ cảnh', report.ratios.knownContext],
                  ] as const).map(([label, r]) => (
                    <div key={label} className="di-ratio-card">
                      <div className="di-ratio-label t3">{label}</div>
                      <div className="di-ratio-val num">{r.pct === null ? '—' : `${r.pct}%`}</div>
                      <div className="di-ratio-frac t3 num">{vn(r.num)}/{vn(r.den)}</div>
                    </div>
                  ))}
                </div>
              </>
            )}

            {(report.baselineTotal > 0 || report.undatedPlays > 0) && (
              <div className="di-outside t3 num">
                Ngoài mẫu kỳ: {report.baselineTotal > 0 ? `Baseline trước 02/12/2024: ${vn(report.baselineTotal)} lượt` : ''}
                {report.baselineTotal > 0 && report.undatedPlays > 0 ? ' · ' : ''}
                {report.undatedPlays > 0 ? `Không có ngày: ${vn(report.undatedPlays)} lượt` : ''}
              </div>
            )}

            {invariants && (
              <div className="di-invariants" role="region" aria-label="Kiểm tra bất biến dữ liệu">
                <div className="di-invariants-title t3">Kiểm tra bất biến hệ thống</div>
                <div className="di-invariants-grid">
                  {INVARIANT_META.map(item => {
                    const count = Number(invariants[item.key] ?? 0);
                    const ok = count === 0;
                    return (
                      <div key={item.key} className={`di-ratio-card di-invariant-card${ok ? ' is-ok' : ' is-warn'}`}>
                        <div className="di-ratio-label t3">{item.label}</div>
                        <div className="di-ratio-val num">{vn(count)}</div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="di-groups">
              {GROUP_META.map(g => {
                const count = report.groups[g.id].length;
                const isOpen = openGroup === g.id;
                return (
                  <button
                    key={g.id}
                    type="button"
                    className={'di-group-btn' + (isOpen ? ' is-open' : '')}
                    aria-expanded={isOpen}
                    onClick={() => {
                      setOpenGroup(isOpen ? null : g.id);
                      setPage(1);
                      setSelectedIssue(null);
                    }}
                  >
                    <span>{g.label}</span>
                    <strong className={`num tone-${count > 0 ? g.tone : 'gray'}`}>{vn(count)}</strong>
                  </button>
                );
              })}
            </div>

            {openGroup && (
              <div className="di-issue-list">
                {activeGroupItems.length === 0 ? (
                  <div className="t3 di-empty-group">Không có mục nào trong nhóm này.</div>
                ) : (
                  <>
                    {visibleItems.map(issue => (
                      <button
                        key={issue.key}
                        type="button"
                        className={'di-issue-row' + (selectedIssue?.key === issue.key ? ' is-selected' : '')}
                        onClick={() => setSelectedIssue(selectedIssue?.key === issue.key ? null : issue)}
                      >
                        <div className="di-issue-main">
                          <strong className="ell">{issue.title}</strong>
                          <span className="t3 ell">{issue.artist} · {issue.playDate} · {issue.source}</span>
                        </div>
                        <span className="di-issue-code num">{issue.code}</span>
                      </button>
                    ))}
                    {visibleItems.length < activeGroupItems.length && (
                      <button type="button" className="di-more-btn" onClick={() => setPage(p => p + 1)}>
                        Xem thêm ({vn(activeGroupItems.length - visibleItems.length)} mục)
                      </button>
                    )}
                  </>
                )}
              </div>
            )}

            {selectedIssue && (
              <div className="di-evidence-box">
                <div className="di-evidence-head">
                  <strong>{selectedIssue.title}</strong>
                  <span className="t3 num">ID: {selectedIssue.shortId}</span>
                </div>
                <div className="t2 di-evidence-reason">{selectedIssue.reason}</div>
                <div className="t3 di-evidence-rule">Quy tắc: {selectedIssue.rule} · Ngày: {selectedIssue.playDate} · Nguồn: {selectedIssue.source}</div>
                <ul className="di-evidence-obs t3">
                  {selectedIssue.observations.map((obs, idx) => <li key={idx}>{obs}</li>)}
                </ul>
              </div>
            )}

            {report.uncheckableRules.length > 0 && (
              <div className="di-uncheckable t3">
                {report.uncheckableRules.map(u => (
                  <div key={u.code}>• {u.label}: {u.note}</div>
                ))}
              </div>
            )}
          </>
        )}
      </div>}
    </div>
  );
}
