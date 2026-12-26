import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { getSavedData } from '@/lib/api';
import { vn } from '@/lib/fmt';
import {
  PLAYLIST_MOOD_LABELS,
  readMoodSchedule,
  resetMoodSchedule,
  saveMoodSchedule,
  setMoodHoursInSchedule,
  type MoodBiorhythmStats,
} from '@/lib/playlist-mood';

let cachedTrackHours: Map<string, number[]> | null = null;
let inflightTrackHours: Promise<Map<string, number[]>> | null = null;

export function useMoodTrackHours(enabled: boolean): Map<string, number[]> | null {
  const [map, setMap] = useState<Map<string, number[]> | null>(() => cachedTrackHours);
  useEffect(() => {
    if (!enabled || cachedTrackHours) return;
    let active = true;
    if (!inflightTrackHours) {
      inflightTrackHours = getSavedData('/history/track-hours')
        .then((res: any) => {
          const next = new Map<string, number[]>();
          const rows = Array.isArray(res?.rows) ? res.rows : [];
          for (const row of rows) {
            if (!Array.isArray(row) || row.length < 3) continue;
            const tid = String(row[0] || '');
            const hour = Number(row[1]);
            const plays = Number(row[2]) || 0;
            if (!tid || !Number.isInteger(hour) || hour < 0 || hour > 23 || plays <= 0) continue;
            let arr = next.get(tid);
            if (!arr) {
              arr = new Array<number>(24).fill(0);
              next.set(tid, arr);
            }
            arr[hour] += plays;
          }
          cachedTrackHours = next;
          return next;
        })
        .catch(() => new Map<string, number[]>())
        .finally(() => {
          inflightTrackHours = null;
        });
    }
    void inflightTrackHours.then(result => {
      if (active) setMap(result);
    });
    return () => { active = false; };
  }, [enabled]);
  return map;
}

export function MoodBiorhythmSheet({
  stats,
  schedule,
  onClose,
}: {
  stats: MoodBiorhythmStats;
  schedule: readonly string[];
  onClose: () => void;
}) {
  const [selectedHours, setSelectedHours] = useState<number[]>(() =>
    stats.assignedHours.filter(h => h >= 8 && h < 22),
  );
  const maxHourly = Math.max(1, ...stats.hourly);
  const selectedSet = new Set(selectedHours);

  // Live preview of drift % with the user's tentative hour selection
  const previewInWindow = stats.hourly.reduce((sum, count, h) => {
    const active = (h >= 8 && h < 22) ? selectedSet.has(h) : schedule[h] === stats.mood;
    return sum + (active ? count : 0);
  }, 0);
  const previewDrift = stats.totalPlays >= 10
    ? Math.round(((stats.totalPlays - previewInWindow) / stats.totalPlays) * 100)
    : null;

  const toggleHour = (hour: number) => {
    setSelectedHours(prev =>
      prev.includes(hour) ? prev.filter(h => h !== hour) : [...prev, hour].sort((a, b) => a - b),
    );
  };

  const applyPeak = () => {
    const next: number[] = [];
    for (let h = stats.peakStart; h < stats.peakEnd; h++) {
      if (h >= 8 && h < 22) next.push(h);
    }
    if (next.length) setSelectedHours(next);
  };

  const save = () => {
    const updated = setMoodHoursInSchedule(readMoodSchedule(), stats.mood, selectedHours);
    saveMoodSchedule(updated);
    onClose();
  };

  return createPortal(
    <div className="shortcut-backdrop" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <section
        className="shortcut-sheet mood-biorhythm-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={`Nhịp sinh học · ${PLAYLIST_MOOD_LABELS[stats.mood] || stats.mood}`}
      >
        <div className="mood-bio-head">
          <div>
            <h3>{PLAYLIST_MOOD_LABELS[stats.mood] || stats.mood}</h3>
            <p className="t3 num">
              {stats.totalPlays >= 10
                ? `Độ lệch ${previewDrift ?? stats.driftPct}% · Cao điểm ${stats.peakStart}–${stats.peakEnd}h (${stats.peakPct}%) · ${vn(stats.totalPlays)} lượt`
                : `Chưa đủ dữ liệu giờ nghe (${vn(stats.totalPlays)} lượt)`}
            </p>
          </div>
          <button type="button" className="mood-bio-close" aria-label="Đóng" onClick={onClose}>×</button>
        </div>

        <div className="mood-bio-chart" aria-label="Phân bố lượt nghe theo 24 giờ">
          {stats.hourly.map((count, h) => {
            const pct = Math.max(count > 0 ? 6 : 2, Math.round((count / maxHourly) * 100));
            const inAssigned = (h >= 8 && h < 22) ? selectedSet.has(h) : schedule[h] === stats.mood;
            const inPeak = h >= stats.peakStart && h < stats.peakEnd && stats.totalPlays >= 10;
            return (
              <div
                key={h}
                className={`mood-bio-col${inAssigned ? ' is-assigned' : ''}${inPeak ? ' is-peak' : ''}`}
                title={`${h}:00 · ${vn(count)} lượt`}
              >
                <div className="mood-bio-bar-track">
                  <div className="mood-bio-bar" style={{ height: `${pct}%` }} />
                </div>
                {h % 4 === 0 && <span className="mood-bio-tick num">{h}</span>}
              </div>
            );
          })}
        </div>

        <div className="mood-bio-editor">
          <div className="mood-bio-editor-head">
            <span className="t2">Đổi khung giờ Mood (08:00–21:00)</span>
            {stats.totalPlays >= 10 && (
              <button type="button" className="mood-bio-suggest" onClick={applyPeak}>
                Dùng {stats.peakStart}–{stats.peakEnd}h
              </button>
            )}
          </div>
          <div className="mood-bio-hours-grid">
            {Array.from({ length: 14 }, (_, i) => i + 8).map(hour => {
              const active = selectedSet.has(hour);
              return (
                <button
                  key={hour}
                  type="button"
                  className={`mood-bio-hour-chip num${active ? ' is-active' : ''}`}
                  aria-pressed={active}
                  onClick={() => toggleHour(hour)}
                >
                  {hour}:00
                </button>
              );
            })}
          </div>
        </div>

        <div className="mood-bio-actions">
          <button
            type="button"
            className="mood-bio-reset"
            onClick={() => { resetMoodSchedule(); onClose(); }}
          >
            Mặc định
          </button>
          <button type="button" className="mood-bio-save" onClick={save}>
            Lưu giờ
          </button>
        </div>
      </section>
    </div>,
    document.body,
  );
}
