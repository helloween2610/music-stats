import { useEffect, useMemo, useState } from 'react';
import {
  buildMusicalJourneyPreview,
  buildShuffledJourneyPlaybackQueue,
  type JourneyBucket,
  type JourneyOptions,
} from '@/lib/era-journey';
import { catalogQueueItems } from '@/components/shortcuts';
import { eraJourneyBonusIntent } from '@/lib/bonus';
import { playSectionFromHereInNativeApp } from '@/lib/ios-bridge';
import type { LegacyEraRecord } from '@/lib/era-personal-store';
import type { EraWeekInput, MusicalErasResult } from '@/lib/musical-eras';
import type { Ctx } from '@/vm';

const ALL_BUCKETS: JourneyBucket[] = ['2000_2020', '2020_0324', '0324_now'];

export function EraJourneySheet({
  result,
  allWeeks,
  legacyEras,
  library,
  c,
  onClose,
}: {
  result: MusicalErasResult;
  allWeeks: EraWeekInput[];
  legacyEras: readonly LegacyEraRecord[];
  library: readonly any[];
  c: Ctx;
  onClose: () => void;
}) {
  const [selectedBuckets, setSelectedBuckets] = useState<JourneyBucket[]>(['0324_now']);
  const [customMode, setCustomMode] = useState(false);
  const [fromYearStr, setFromYearStr] = useState('2024');
  const [toYearStr, setToYearStr] = useState('2026');
  const [songsPerEra, setSongsPerEra] = useState<1 | 2 | 3>(1);
  const [includeOngoing, setIncludeOngoing] = useState(true);
  const [manualOverrides, setManualOverrides] = useState<Record<string, string[]>>({});
  const [legacyPickSeed] = useState<number>(() => Math.floor(Math.random() * 997));
  const [playingMins, setPlayingMins] = useState<number | null>(null);

  const isAllSelected = !customMode && ALL_BUCKETS.every(b => selectedBuckets.includes(b));

  const toggleBucket = (bucket: JourneyBucket) => {
    setCustomMode(false);
    setSelectedBuckets(prev => {
      if (prev.includes(bucket)) {
        return prev.length > 1 ? prev.filter(b => b !== bucket) : prev;
      }
      return [...prev, bucket];
    });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const options: JourneyOptions = useMemo(() => {
    if (customMode) {
      const f = Number(fromYearStr);
      const t = Number(toYearStr);
      return {
        fromYear: Number.isFinite(f) && f >= 1950 ? f : undefined,
        toYear: Number.isFinite(t) && t >= 1950 ? t : undefined,
        songsPerEra,
        includeOngoing,
        manualOverrides,
        legacyPickSeed,
        maxMinutes: 60,
      };
    }
    return {
      buckets: selectedBuckets,
      songsPerEra,
      includeOngoing,
      manualOverrides,
      legacyPickSeed,
      maxMinutes: 60,
    };
  }, [customMode, selectedBuckets, fromYearStr, toYearStr, songsPerEra, includeOngoing, manualOverrides, legacyPickSeed]);

  const preview = useMemo(
    () => buildMusicalJourneyPreview(result, allWeeks, legacyEras, library, options),
    [result, allWeeks, legacyEras, library, options],
  );

  const swapTrack = (eraId: string, oldKey: string, newKey: string, currentSelectedKeys: string[]) => {
    if (!newKey || newKey === oldKey) return;
    const nextKeys = currentSelectedKeys.map(k => (k === oldKey ? newKey : k));
    setManualOverrides(prev => ({ ...prev, [eraId]: nextKeys }));
  };

  const handlePlay = async (minutes: 45 | 60 | 90) => {
    if (playingMins !== null || preview.orderedQueue.length === 0) return;
    setPlayingMins(minutes);
    try {
      const shuffled = buildShuffledJourneyPlaybackQueue(preview.orderedQueue, minutes, Date.now());
      const totalMins = Math.max(1, Math.round(shuffled.reduce((s, t) => s + (Number(t.duration) || 0), 0) / 60));
      const resolved = await catalogQueueItems(shuffled);
      const ok = await playSectionFromHereInNativeApp(
        resolved,
        0,
        'play',
        eraJourneyBonusIntent(resolved),
        true,
        undefined,
        false,
        undefined,
        `Hành trình âm nhạc · ${minutes === 45 ? '45p' : minutes === 60 ? '1h' : '1h30p'}`,
      );
      if (ok) {
        c.ptoast(`Đang phát Hành trình âm nhạc (${resolved.length} bài · ~${totalMins} phút · +0.5x thưởng).`);
      } else {
        c.ptoast(`Đã dựng Hành trình (${resolved.length} bài · ~${totalMins} phút).`);
      }
      onClose();
    } catch {
      c.ptoast('Chưa phát được Hành trình âm nhạc.');
    } finally {
      setPlayingMins(null);
    }
  };

  return (
    <div className="era-sheet-backdrop" role="dialog" aria-modal="true" aria-label="Hành trình âm nhạc" onClick={onClose}>
      <div className="era-sheet is-wide" onClick={e => e.stopPropagation()}>
        <div className="era-sheet-head">
          <div className="era-sheet-title-wrap">
            <span className="era-sheet-kicker">Nghe theo dòng thời gian</span>
            <h3 className="era-sheet-title">Hành trình âm nhạc</h3>
          </div>
          <button type="button" className="era-sheet-close" onClick={onClose} aria-label="Đóng">
            ✕
          </button>
        </div>

        <div className="era-journey-controls">
          <div className="era-journey-row">
            <span className="lbl">Phạm vi</span>
            <div className="eras-detail-tab-group">
              <button
                type="button"
                className={`eras-detail-tab${isAllSelected ? ' is-active' : ''}`}
                onClick={() => {
                  setCustomMode(false);
                  setSelectedBuckets([...ALL_BUCKETS]);
                }}
              >
                All
              </button>
              {(
                [
                  ['2000_2020', '2000–20'],
                  ['2020_0324', '2020–03/24'],
                  ['0324_now', '03/24–Nay'],
                ] as const
              ).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={!customMode && selectedBuckets.includes(k)}
                  className={`eras-detail-tab${!customMode && selectedBuckets.includes(k) ? ' is-active' : ''}`}
                  onClick={() => toggleBucket(k)}
                >
                  {lbl}
                </button>
              ))}
              <button
                type="button"
                className={`eras-detail-tab${customMode ? ' is-active' : ''}`}
                onClick={() => setCustomMode(true)}
              >
                Tùy chọn
              </button>
            </div>
          </div>

          {customMode && (
            <div className="era-form-2col">
              <label className="era-field">
                <span className="lbl">Từ năm</span>
                <input type="text" value={fromYearStr} onChange={e => setFromYearStr(e.target.value)} />
              </label>
              <label className="era-field">
                <span className="lbl">Đến năm</span>
                <input type="text" value={toYearStr} onChange={e => setToYearStr(e.target.value)} />
              </label>
            </div>
          )}

          <div className="era-journey-row">
            <div className="era-journey-inline">
              <span className="lbl">Bài / Era</span>
              <div className="eras-detail-tab-group">
                {([1, 2, 3] as const).map(n => (
                  <button
                    key={n}
                    type="button"
                    className={`eras-detail-tab${songsPerEra === n ? ' is-active' : ''}`}
                    onClick={() => setSongsPerEra(n)}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>
            <label className="era-journey-check">
              <input
                type="checkbox"
                checked={includeOngoing}
                onChange={e => setIncludeOngoing(e.target.checked)}
              />
              <span>Bao gồm Era hiện tại</span>
            </label>
          </div>
        </div>

        <div className="era-journey-summary">
          <strong className="num">{preview.summaryLabel}</strong>
          <div className="era-memory-actions">
            {([
              [45, '45p'],
              [60, '1h'],
              [90, '1h30p'],
            ] as const).map(([mins, lbl]) => (
              <button
                key={mins}
                type="button"
                className="eras-replay-pill"
                disabled={playingMins !== null || preview.totalSongs === 0}
                onClick={() => void handlePlay(mins)}
              >
                <svg viewBox="0 0 24 24" width="11" height="11" fill="currentColor" aria-hidden="true">
                  <path d="M8 5.5v13l11-6.5Z" />
                </svg>
                <span>{playingMins === mins ? '…' : lbl}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="era-sheet-body">
          <div className="era-loyalty-list">
            {preview.groups.map(group => {
              const selectedKeys = group.selected.map(s => s.canonicalKey);
              const playableAlts = group.candidates.filter(cand => cand.playable);
              return (
                <div key={group.eraId} className="era-loyalty-card">
                  <div className="era-loyalty-head">
                    <div className="era-loyalty-copy">
                      <strong>{group.eraLabel}</strong>
                      <span className="t3 num">{group.periodLabel}</span>
                    </div>
                    <span className="t3 num" style={{ fontSize: '11px' }}>
                      {group.selected.length > 0
                        ? `${group.selected.length} bài`
                        : group.skippedReason || 'Bỏ qua'}
                    </span>
                  </div>

                  {group.selected.length > 0 && (
                    <div className="era-songs-list">
                      {group.selected.map(s => (
                        <div key={s.canonicalKey} className="era-journey-track">
                          {playableAlts.length > 1 ? (
                            <select
                              className="era-journey-swap is-full"
                              aria-label={`Đổi bài ${s.title}`}
                              value={s.canonicalKey}
                              onChange={e => swapTrack(group.eraId, s.canonicalKey, e.target.value, selectedKeys)}
                            >
                              {playableAlts.map(alt => (
                                <option key={alt.canonicalKey} value={alt.canonicalKey}>
                                  {alt.title} · {alt.artist} ({alt.sourceLabel})
                                </option>
                              ))}
                            </select>
                          ) : (
                            <div className="era-song-copy">
                              <div className="era-song-title-line">
                                <strong className="ell">{s.title}</strong>
                                <span className="t3 ell">· {s.artist}</span>
                              </div>
                              <span className="era-song-reason t3">{s.sourceLabel}</span>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
