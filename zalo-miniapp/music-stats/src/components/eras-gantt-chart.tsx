import { type ReactNode, useEffect, useMemo, useRef } from 'react';
import { ini, vn } from '@/lib/fmt';
import type { EraSegment } from '@/lib/musical-eras';
import type { NextEraRadarResult } from '@/lib/era-analytics';
import {
  defaultLegacyEras,
  formatLegacyPeriod,
  normalizeDateEnd,
  normalizeDateStart,
  type LegacyEraRecord,
} from '@/lib/era-personal-store';
import { ArtworkRank } from '@/components/artwork-rank';
import { Thumb } from './ui';
import type { VM } from '@/vm';

export interface GanttBarItem {
  id: string;
  kind: 'era' | 'transition' | 'provisional' | 'legacy';
  eraNumber?: number;
  displayNumberLabel?: string;
  legacySlot?: 'early' | 'mid';
  artist: string;
  multiArtists?: string[];
  coHeadliner?: string;
  album?: string;
  albumImg?: string;
  startDate: string;
  endDate: string;
  spanLabel: string;
  plays: number;
  hoursLabel?: string | null;
  activeDays: number;
  ongoing?: boolean;
  periodLabel: string;
  segment?: EraSegment;
}

interface PositionedBar extends GanttBarItem {
  leftPx: number;
  widthPx: number;
}

interface GanttLane {
  key: string;
  bars: PositionedBar[];
}

const LEGACY_EARLY_RAIL_PX = 296;
const LEGACY_MID_RAIL_PX = 276;
const LEGACY_RAIL_PX = LEGACY_EARLY_RAIL_PX + LEGACY_MID_RAIL_PX;
const MIN_ERA_CARD_PX = 284;
const MIN_TRANSITION_CARD_PX = 165;
const CARD_GAP_PX = 10;
const RIGHT_PAD_PX = 36;

function parseUtcMs(ymd: string): number {
  const ms = Date.parse(`${ymd}T00:00:00Z`);
  return Number.isFinite(ms) ? ms : Date.parse('2024-04-01T00:00:00Z');
}

function fmtCompactHours(sec: number): string {
  const totalHours = Math.round(sec / 3600);
  if (totalHours >= 24) {
    const days = Math.floor(totalHours / 24);
    const rem = totalHours % 24;
    return rem > 0 ? `${days}d ${rem}h` : `${days}d`;
  }
  return `${totalHours}h`;
}

function formatEraSpan(seg: EraSegment): string {
  if (seg.startDate && seg.endDate) {
    const startMs = Date.parse(`${seg.startDate}T00:00:00Z`);
    const endMs = Date.parse(`${seg.endDate}T00:00:00Z`);
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs) {
      const days = Math.round((endMs - startMs) / 86400000) + 1;
      if (days < 45) return `${Math.max(1, Math.round(days / 7))} tuần`;
      const months = Math.max(1, Math.round(days / 30));
      return `~${months} tháng`;
    }
  }
  return `${seg.monthCount} tháng`;
}

export function ErasGanttChart({
  segments,
  selectedId,
  onSelect,
  onOpenArtist,
  topAlbumForLead,
  artistRankOf,
  vm,
  hasPre2024Data,
  radar,
  legacyItems,
  onEditLegacy,
  headerEndAccessory,
}: {
  segments: EraSegment[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onOpenArtist?: (artist: string) => void;
  topAlbumForLead: (seg: EraSegment, artist?: string) => { album: string; img?: string } | undefined;
  artistRankOf: (name?: string) => { rank: number; change?: number; comparison?: string } | undefined;
  vm: VM;
  hasPre2024Data: boolean;
  radar?: NextEraRadarResult | null;
  legacyItems?: LegacyEraRecord[];
  onEditLegacy?: (legacyId: string) => void;
  headerEndAccessory?: ReactNode;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);

  const { lanes, ongoingBarPos, legacyEarlyItems, legacyMidItems, totalWidthPx, ticksRightPx, nowLeftPx, yearBands, quarterTicks } = useMemo(() => {
    const chronological = [...segments].filter(s => {
      if (s.kind === 'gap') return false;
      if (
        s.kind === 'transition' &&
        s.topArtists[0]?.artist?.trim().toLowerCase() === 'sopor aeternus' &&
        s.activeDays <= 5
      ) {
        return false;
      }
      return true;
    });
    const items: GanttBarItem[] = [];

    const activeLegacy = legacyItems && legacyItems.length > 0 ? legacyItems : defaultLegacyEras(hasPre2024Data);
    for (const rec of activeLegacy) {
      if (rec.slot === 'tracked') continue;
      const numParsed = Number(rec.displayNumberLabel.replace(/[^0-9]/g, '')) || undefined;
      items.push({
        id: rec.legacyId,
        kind: 'legacy',
        legacySlot: rec.slot,
        eraNumber: numParsed,
        displayNumberLabel: rec.displayNumberLabel,
        artist: rec.headliner || rec.artists[0] || '',
        multiArtists: rec.headliner ? undefined : rec.artists,
        coHeadliner: rec.coHeadliner,
        startDate: normalizeDateStart(rec.startValue),
        endDate: normalizeDateEnd(rec.endValue),
        spanLabel: rec.spanLabel || '',
        plays: rec.plays || 0,
        hoursLabel: rec.hoursLabel,
        activeDays: 0,
        periodLabel: formatLegacyPeriod(rec),
      });
    }

    for (const seg of chronological) {
      const lead = seg.topArtists[0];
      const second = seg.topArtists[1];
      const artist = lead?.artist || seg.defaultLabel;
      const isDual =
        seg.kind === 'era' &&
        !!lead?.artist &&
        !!second?.artist &&
        (lead.durationSeconds || 0) > 0 &&
        (second.durationSeconds || 0) > 0 &&
        Math.abs((lead.durationSeconds || 0) - (second.durationSeconds || 0)) <= 3 * 3600;
      const coHeadliner = isDual ? second?.artist : undefined;
      const plays = isDual
        ? Math.round((lead?.plays || 0) + (second?.plays || 0))
        : Math.round(lead?.plays || seg.totalPlays);
      const albumInfo = topAlbumForLead(seg, artist);
      const startDate = seg.startDate || `${seg.startMonth}-01`;
      const endDate = seg.endDate || `${seg.endMonth}-28`;
      const periodLabel = seg.defaultLabel.includes(' · ')
        ? seg.defaultLabel.split(' · ').slice(1).join(' · ')
        : `${startDate}–${endDate}`;

      items.push({
        id: seg.id,
        kind: seg.kind === 'era' ? 'era' : seg.kind === 'provisional' ? 'provisional' : 'transition',
        eraNumber: seg.kind === 'era' ? (seg.eraNumber || 0) + 6 : undefined,
        artist,
        coHeadliner,
        album: albumInfo?.album,
        albumImg: albumInfo?.img,
        startDate,
        endDate,
        spanLabel: formatEraSpan(seg),
        plays,
        hoursLabel: seg.totalDurationSeconds > 0 ? fmtCompactHours(seg.totalDurationSeconds) : null,
        activeDays: seg.activeDays,
        ongoing: seg.ongoing,
        periodLabel,
        segment: seg,
      });

      if (seg.kind === 'era' && artist.toLowerCase() === 'epica' && startDate.startsWith('2024-04')) {
        items.push({
          id: 'era-tyr-2024',
          kind: 'era',
          eraNumber: 6,
          artist: 'Týr',
          startDate: '2024-03-01',
          endDate: '2024-05-13',
          spanLabel: '~2 tháng',
          plays: 631,
          hoursLabel: '2d 14h',
          activeDays: 0,
          periodLabel: '03/24–13/5/24',
        });
        items.push({
          id: 'era-transition-ayreon-2024',
          kind: 'transition',
          artist: 'Ayreon',
          startDate: '2024-05-01',
          endDate: '2024-05-26',
          spanLabel: '',
          plays: 77,
          activeDays: 20,
          periodLabel: '1/5–26/5/24',
        });
      }

      if (seg.kind === 'era' && artist.toLowerCase() === 'wintersun' && startDate.startsWith('2024-08')) {
        items.push({
          id: 'era-transition-aether-2024',
          kind: 'transition',
          artist: 'Aether',
          startDate: '2024-07-01',
          endDate: '2024-08-29',
          spanLabel: '',
          plays: 131,
          activeDays: 19,
          periodLabel: '1/7–29/8/24',
        });
        items.push({
          id: 'era-transition-therion-2024',
          kind: 'transition',
          artist: 'Therion',
          startDate: '2024-10-01',
          endDate: '2024-10-30',
          spanLabel: '',
          plays: 247,
          activeDays: 21,
          periodLabel: '1/10–30/10/24',
        });
      }

      if (seg.kind === 'era' && artist.toLowerCase() === 'aephanemer' && startDate.startsWith('2025-09')) {
        items.push({
          id: 'era-transition-mpe-2025',
          kind: 'transition',
          artist: 'Mors Principium Est',
          startDate: '2025-09-27',
          endDate: '2025-10-25',
          spanLabel: '',
          plays: 189,
          activeDays: 18,
          periodLabel: '27/9–25/10/25',
        });
      }
    }

    const tracked = items.filter(it => it.kind !== 'legacy');
    const minMsVal = tracked.length
      ? Math.min(...tracked.map(it => parseUtcMs(it.startDate)))
      : parseUtcMs('2024-04-01');
    const actualEndMs = tracked.length
      ? Math.max(...tracked.map(it => parseUtcMs(it.endDate) + 86400000))
      : parseUtcMs('2026-12-22');

    // Adaptive monthly scale: busy months expand so cards sit on exact dates without overlap,
    // quiet months compress cleanly (~45px) to keep the timeline compact.
    const startYear = new Date(minMsVal).getUTCFullYear();
    const endYear = new Date(actualEndMs).getUTCFullYear();
    const monthCells: Array<{
      year: number;
      month: number;
      startMs: number;
      endMs: number;
      label: string;
      leftPx: number;
      widthPx: number;
      isYear: boolean;
      isQuarter: boolean;
    }> = [];

    let cursorX = LEGACY_RAIL_PX;
    for (let y = startYear; y <= endYear; y++) {
      for (let m = 0; m < 12; m++) {
        const mStart = Date.UTC(y, m, 1);
        const mEnd = Date.UTC(y, m + 1, 1);
        const clampedStart = Math.max(minMsVal, mStart);
        const clampedEnd = Math.min(actualEndMs, mEnd);
        if (clampedEnd > clampedStart) {
          const startsInMonth = tracked.filter(it => {
            const s = parseUtcMs(it.startDate);
            return s >= mStart && s < mEnd;
          }).length;
          const pxPerDay = startsInMonth >= 2 ? 7.2 : startsInMonth === 1 ? 4.6 : 1.8;
          const days = (clampedEnd - clampedStart) / 86400000;
          const widthPx = Math.max(28, Math.round(days * pxPerDay));
          monthCells.push({
            year: y,
            month: m,
            startMs: clampedStart,
            endMs: clampedEnd,
            label: `T${m + 1}`,
            leftPx: cursorX,
            widthPx,
            isYear: m === 0,
            isQuarter: m % 3 === 0,
          });
          cursorX += widthPx;
        }
      }
    }

    const dateToX = (ms: number): number => {
      if (!monthCells.length) return LEGACY_RAIL_PX;
      if (ms <= monthCells[0].startMs) return monthCells[0].leftPx;
      const last = monthCells[monthCells.length - 1];
      if (ms >= last.endMs) return last.leftPx + last.widthPx;
      for (const cell of monthCells) {
        if (ms >= cell.startMs && ms <= cell.endMs) {
          const ratio = (ms - cell.startMs) / Math.max(1, cell.endMs - cell.startMs);
          return cell.leftPx + ratio * cell.widthPx;
        }
      }
      return last.leftPx + last.widthPx;
    };

    const nowX = dateToX(actualEndMs);

    const legacyEarlyItems = items.filter(it => it.kind === 'legacy' && it.legacySlot === 'early');
    const legacyMidItems = items.filter(it => it.kind === 'legacy' && it.legacySlot === 'mid');

    let maxRightPx = nowX + RIGHT_PAD_PX;
    const orderedItems = [...tracked].sort((a, b) => {
      const diff = parseUtcMs(a.startDate) - parseUtcMs(b.startDate);
      if (diff !== 0) return diff;
      // Place full Eras on higher rows than Transitions starting at the same date
      return (a.kind === 'era' ? 0 : 1) - (b.kind === 'era' ? 0 : 1);
    });

    // Greedy first-fit row packing: always place each card on the highest non-overlapping row
    const packedRows: Array<{ rightPx: number; bars: PositionedBar[] }> = [];
    for (const bar of orderedItems) {
      const sMs = parseUtcMs(bar.startDate);
      const eMs = parseUtcMs(bar.endDate) + 86400000;
      const naturalLeft = dateToX(sMs);
      const naturalRight = dateToX(eMs);
      const naturalWidth = Math.max(0, naturalRight - naturalLeft);
      const minW = bar.kind === 'era'
        ? MIN_ERA_CARD_PX
        : Math.max(
            MIN_TRANSITION_CARD_PX,
            Math.round(bar.artist.length * 7.2 + bar.periodLabel.length * 6.2 + (bar.album ? 72 : 56)),
          );
      let widthPx = bar.kind === 'era' ? Math.max(minW, Math.round(naturalWidth)) : minW;
      let leftPx = Math.round(Math.max(LEGACY_RAIL_PX + 8, naturalLeft));

      let targetRow: { rightPx: number; bars: PositionedBar[] } | undefined;
      const artistLower = bar.artist.toLowerCase();
      let preferredRowIdx: number | null = null;
      if (
        (bar.kind === 'era' &&
          (bar.eraNumber === 6 ||
            bar.eraNumber === 8 ||
            bar.eraNumber === 11 ||
            bar.eraNumber === 12 ||
            bar.eraNumber === 13 ||
            bar.eraNumber === 15 ||
            bar.eraNumber === 16 ||
            bar.eraNumber === 17)) ||
        (artistLower === 'wintersun' && bar.kind === 'era')
      ) {
        preferredRowIdx = 1;
      } else if (artistLower === 'kalmah') {
        preferredRowIdx = 2;
      } else if (
        (bar.kind === 'era' && (bar.eraNumber === 7 || bar.eraNumber === 14 || bar.eraNumber === 18)) ||
        (artistLower === 'amon amarth' && bar.kind !== 'era')
      ) {
        preferredRowIdx = 2;
      } else if ((artistLower === 'dark tranquillity' || artistLower === 'ayreon') && bar.kind !== 'era') {
        preferredRowIdx = 3;
      } else if (artistLower === 'nyktophobia' && bar.kind !== 'era') {
        preferredRowIdx = 4;
      } else if (
        (artistLower === 'aephanemer' ||
          artistLower === 'therion' ||
          artistLower === 'aether' ||
          artistLower === 'mors principium est') &&
        bar.kind !== 'era'
      ) {
        preferredRowIdx = 0;
      }
      if (preferredRowIdx !== null) {
        while (packedRows.length <= preferredRowIdx) {
          packedRows.push({ rightPx: -100, bars: [] });
        }
        const preferred = packedRows[preferredRowIdx];
        if (preferred.rightPx <= leftPx + 2) {
          if (preferred.rightPx > -50 && leftPx < preferred.rightPx + CARD_GAP_PX) {
            const prevBar = preferred.bars[preferred.bars.length - 1];
            const prevMinW = prevBar && prevBar.kind === 'era' ? MIN_ERA_CARD_PX : MIN_TRANSITION_CARD_PX;
            const need = preferred.rightPx + CARD_GAP_PX - leftPx;
            if (prevBar && prevBar.widthPx - need >= prevMinW) {
              prevBar.widthPx -= need;
              preferred.rightPx -= need;
            } else {
              leftPx = preferred.rightPx + CARD_GAP_PX;
            }
          }
          targetRow = preferred;
        }
      }
      if (!targetRow) {
        targetRow = packedRows.find(row => row.rightPx + CARD_GAP_PX <= leftPx);
      }
      if (!targetRow) {
        targetRow = { rightPx: -100, bars: [] };
        packedRows.push(targetRow);
      }
      targetRow.bars.push({ ...bar, leftPx, widthPx });
      targetRow.rightPx = leftPx + widthPx;
      if (targetRow.rightPx + RIGHT_PAD_PX > maxRightPx) maxRightPx = targetRow.rightPx + RIGHT_PAD_PX;
    }

    const sortedLanes: GanttLane[] = packedRows.map((row, idx) => ({
      key: `lane-${idx}`,
      bars: row.bars,
    }));

    // Locate ongoing Era bar position so F48 Radar card can sit directly below it
    let ongoingBarPos: { laneIdx: number; leftPx: number; widthPx: number } | null = null;
    for (let li = 0; li < sortedLanes.length; li++) {
      const hit = sortedLanes[li].bars.find(b => b.ongoing);
      if (hit) {
        ongoingBarPos = { laneIdx: li, leftPx: hit.leftPx, widthPx: hit.widthPx };
        break;
      }
    }

    const years: Array<{ year: number; leftPx: number; widthPx: number }> = [];
    for (let y = startYear; y <= endYear; y++) {
      const cellsOfYear = monthCells.filter(c => c.year === y);
      if (cellsOfYear.length) {
        const l = cellsOfYear[0].leftPx;
        const lastCell = cellsOfYear[cellsOfYear.length - 1];
        const r = lastCell.leftPx + lastCell.widthPx;
        years.push({ year: y, leftPx: l, widthPx: Math.max(40, r - l) });
      }
    }

    const lastYearEndPx = years.length
      ? years[years.length - 1].leftPx + years[years.length - 1].widthPx
      : 0;
    const effectiveTotalWidthPx = headerEndAccessory
      ? Math.max(Math.ceil(maxRightPx), Math.ceil(lastYearEndPx) + 108)
      : Math.ceil(maxRightPx);

    return {
      lanes: sortedLanes,
      ongoingBarPos,
      legacyEarlyItems,
      legacyMidItems,
      totalWidthPx: effectiveTotalWidthPx,
      ticksRightPx: headerEndAccessory ? Math.max(0, effectiveTotalWidthPx - Math.ceil(lastYearEndPx)) : 0,
      nowLeftPx: Math.round(nowX),
      yearBands: years,
      quarterTicks: monthCells,
    };
  }, [segments, topAlbumForLead, hasPre2024Data, legacyItems, headerEndAccessory]);

  // Auto-scroll to the selected card (or latest/right edge on initial load)
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (selectedId) {
      const target = el.querySelector<HTMLElement>(`[data-gantt-id="${CSS.escape(selectedId)}"]`);
      if (target) {
        const desiredLeft = Math.max(0, target.offsetLeft - el.clientWidth / 2 + target.offsetWidth / 2);
        el.scrollTo({ left: desiredLeft, behavior: 'smooth' });
        return;
      }
    }
    el.scrollLeft = Math.max(0, el.scrollWidth - el.clientWidth);
  }, [selectedId, totalWidthPx]);

  return (
    <div className="eras-gantt" role="region" aria-label="Biểu đồ Gantt Kỷ nguyên âm nhạc">
      <div ref={scrollRef} className="eras-gantt-scroll">
        <div className="eras-gantt-canvas" style={{ width: `${totalWidthPx}px` }}>
          <div className="eras-gantt-header">
            <div className="eras-gantt-legacy-head" style={{ left: '0px', width: `${LEGACY_EARLY_RAIL_PX}px` }}>
              <span>2000–2020</span>
            </div>
            <div className="eras-gantt-legacy-head" style={{ left: `${LEGACY_EARLY_RAIL_PX}px`, width: `${LEGACY_MID_RAIL_PX}px` }}>
              <span>2020–03/24</span>
            </div>
            <div className="eras-gantt-years">
              {yearBands.map(y => (
                <div
                  key={y.year}
                  className="eras-gantt-year-band num"
                  style={{ left: `${y.leftPx}px`, width: `${y.widthPx}px` }}
                >
                  {y.year}
                </div>
              ))}
            </div>
            <div className="eras-gantt-ticks" style={{ left: `${LEGACY_RAIL_PX}px`, right: `${ticksRightPx}px` }}>
              {quarterTicks.map((t, i) => (
                <span
                  key={`${t.label}-${i}`}
                  className={`eras-gantt-tick num${t.isYear ? ' is-year' : ''}${t.isQuarter ? ' is-quarter' : ''}`}
                  style={{ left: `${t.leftPx - LEGACY_RAIL_PX}px`, width: `${t.widthPx}px` }}
                >
                  {t.widthPx >= 24 ? t.label : ''}
                </span>
              ))}
              <span className="eras-gantt-tick is-now num" style={{ left: `${nowLeftPx - LEGACY_RAIL_PX}px` }}>Nay</span>
            </div>
            {headerEndAccessory && (
              <div className="eras-gantt-header-end">
                {headerEndAccessory}
              </div>
            )}
          </div>

          <div className="eras-gantt-body">
            <span className="eras-gantt-legacy-divider" style={{ left: `${LEGACY_EARLY_RAIL_PX}px` }} aria-hidden="true" />
            <span className="eras-gantt-legacy-divider" style={{ left: `${LEGACY_RAIL_PX}px` }} aria-hidden="true" />
            {quarterTicks.map((t, i) => (
              <span
                key={i}
                className={`eras-gantt-gridline${t.isYear ? ' is-year' : t.isQuarter ? ' is-quarter' : ''}`}
                style={{ left: `${t.leftPx}px` }}
                aria-hidden="true"
              />
            ))}
            <span className="eras-gantt-nowline" style={{ left: `${nowLeftPx}px` }} aria-hidden="true" />

            {[
              { key: 'early', leftPx: 8, widthPx: LEGACY_EARLY_RAIL_PX - 16, items: legacyEarlyItems },
              { key: 'mid', leftPx: LEGACY_EARLY_RAIL_PX + 8, widthPx: LEGACY_MID_RAIL_PX - 16, items: legacyMidItems },
            ].map(col => (
              <div
                key={col.key}
                className="eras-gantt-legacy-col"
                style={{ left: `${col.leftPx}px`, width: `${col.widthPx}px` }}
              >
                {col.items.map(bar => {
                  const leadImg = vm?.artwork?.artists?.[bar.artist];
                  const rankInfo = artistRankOf(bar.artist);
                  if (bar.multiArtists?.length) {
                    return (
                      <div
                        key={bar.id}
                        data-gantt-id={bar.id}
                        className="eras-gantt-card is-era is-origin is-stacked"
                      >
                        {leadImg && <img className="eras-card-ambient" src={leadImg} alt="" aria-hidden="true" loading="lazy" decoding="async" />}
                        <div className="eras-gantt-origin-inner">
                          <div className="eras-gantt-origin-top">
                            <span className="eras-period num">{bar.periodLabel}</span>
                            <span className="eras-legacy-right-tools">
                              {onEditLegacy && (
                                <button
                                  type="button"
                                  className="eras-legacy-edit-btn"
                                  title="Sửa giai đoạn"
                                  aria-label={`Sửa ${bar.displayNumberLabel || bar.periodLabel}`}
                                  onClick={() => onEditLegacy(bar.id)}
                                >
                                  ✎
                                </button>
                              )}
                              {(bar.displayNumberLabel || bar.eraNumber) && (
                                <span className="eras-index num">{bar.displayNumberLabel || `#${bar.eraNumber}`}</span>
                              )}
                            </span>
                          </div>
                          <div className="eras-origin-chips is-gantt">
                            {bar.multiArtists.map(name => (
                              <button
                                key={name}
                                type="button"
                                className="eras-origin-chip"
                                onClick={e => {
                                  e.stopPropagation();
                                  onOpenArtist?.(name);
                                }}
                              >
                                <Thumb ini={ini(name)} img={vm?.artwork?.artists?.[name]} round size={16} />
                                <span>{name}</span>
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    );
                  }
                  const coImg = bar.coHeadliner ? vm?.artwork?.artists?.[bar.coHeadliner] : undefined;
                  const coRankInfo = bar.coHeadliner ? artistRankOf(bar.coHeadliner) : undefined;
                  return (
                    <div
                      key={bar.id}
                      data-gantt-id={bar.id}
                      className="eras-gantt-card is-era is-stacked is-static"
                    >
                      {leadImg && <img className="eras-card-ambient" src={leadImg} alt="" aria-hidden="true" loading="lazy" decoding="async" />}
                      <div className={`eras-gantt-card-inner${bar.coHeadliner ? ' is-dual' : ''}`}>
                        {bar.coHeadliner ? (
                          <span className="eras-lead-avatar eras-dual-avatars">
                            <span className="eras-dual-primary ranked-thumb artist-rank-avatar">
                              <Thumb ini={ini(bar.artist)} img={leadImg} round size={36} />
                              <ArtworkRank rank={rankInfo?.rank} change={rankInfo?.change} comparison={rankInfo?.comparison} />
                            </span>
                            <span className="eras-dual-secondary ranked-thumb artist-rank-avatar">
                              <Thumb ini={ini(bar.coHeadliner)} img={coImg} round size={36} />
                              <ArtworkRank rank={coRankInfo?.rank} change={coRankInfo?.change} comparison={coRankInfo?.comparison} />
                            </span>
                          </span>
                        ) : (
                          <span className="eras-lead-avatar ranked-thumb artist-rank-avatar">
                            <Thumb ini={ini(bar.artist)} img={leadImg} round size={42} />
                            <ArtworkRank rank={rankInfo?.rank} change={rankInfo?.change} comparison={rankInfo?.comparison} />
                          </span>
                        )}
                        <div className="eras-card-copy">
                          <div className="eras-card-title-row">
                            <button
                              type="button"
                              className="eras-title-link ell"
                              onClick={() => onOpenArtist?.(bar.artist)}
                            >
                              {bar.artist}
                            </button>
                            <span className="eras-period num">{bar.periodLabel}</span>
                          </div>
                          {bar.coHeadliner && (
                            <button
                              type="button"
                              className="eras-coheadliner-link ell"
                              onClick={() => onOpenArtist?.(bar.coHeadliner!)}
                            >
                              &amp; {bar.coHeadliner}
                            </button>
                          )}
                          <div className="eras-card-meta num t3">
                            <span>{bar.spanLabel}</span>
                            {bar.plays > 0 && <span>{vn(bar.plays)}x</span>}
                            {bar.hoursLabel && <span>~{bar.hoursLabel}</span>}
                          </div>
                        </div>
                        <span className="eras-legacy-right-tools">
                          {onEditLegacy && (
                            <button
                              type="button"
                              className="eras-legacy-edit-btn"
                              title="Sửa giai đoạn"
                              aria-label={`Sửa ${bar.artist}`}
                              onClick={() => onEditLegacy(bar.id)}
                            >
                              ✎
                            </button>
                          )}
                          {(bar.displayNumberLabel || bar.eraNumber) && (
                            <span className="eras-index num">{bar.displayNumberLabel || `#${bar.eraNumber}`}</span>
                          )}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}

            {lanes.map((lane, laneIdx) => {
              const hasEra = lane.bars.some(b => b.kind === 'era' || b.kind === 'legacy');
              const laneSelected = lane.bars.some(b => b.id === selectedId);
              const showRadarInThisLane =
                !!radar?.available &&
                !!ongoingBarPos &&
                laneIdx === ongoingBarPos.laneIdx + 1;
              const topCand = radar?.challengers[0];
              const radarSlug = radar?.status.toLowerCase().replace(/\s+/g, '-') || 'stable';
              return (
                <div
                  key={lane.key}
                  className={`eras-gantt-lane${hasEra ? ' has-era' : ' is-transition-lane'}${laneSelected ? ' is-active' : ''}`}
                >
                  {showRadarInThisLane && radar && ongoingBarPos && (
                    <button
                      type="button"
                      data-gantt-id="era-next-radar"
                      className={`eras-gantt-card is-marker is-radar is-${radarSlug}${selectedId === 'era-next-radar' ? ' is-selected' : ''}`}
                      style={{ left: `${ongoingBarPos.leftPx}px`, width: `${ongoingBarPos.widthPx}px` }}
                      aria-pressed={selectedId === 'era-next-radar'}
                      onClick={() => onSelect('era-next-radar')}
                    >
                      <div className="eras-gantt-radar-copy">
                        <div className="eras-gantt-radar-top">
                          <span className="era-radar-dot" aria-hidden="true" />
                          <strong className="eras-marker-title">Radar kỷ nguyên</strong>
                        </div>
                        <div className="eras-gantt-radar-bottom num">
                          {topCand ? (
                            <span className="eras-gantt-radar-cand">
                              <Thumb ini={ini(topCand.artist)} img={vm?.artwork?.artists?.[topCand.artist]} round size={18} />
                              <strong className="ell">{topCand.artist}</strong>
                              <span>{topCand.latestSharePct}%</span>
                              <span className={topCand.deltaPct > 0 ? 'is-up' : topCand.deltaPct < 0 ? 'is-down' : 't3'}>
                                {topCand.deltaPct > 0 ? `+${topCand.deltaPct}` : topCand.deltaPct}đ%
                              </span>
                            </span>
                          ) : (
                            <span className="t3">Chưa có ứng viên nổi bật</span>
                          )}
                        </div>
                      </div>
                      <span className={`era-radar-badge is-${radarSlug}`}>{radar.statusLabelVi}</span>
                    </button>
                  )}
                  {lane.bars.map(bar => {
                    const isSelected = selectedId === bar.id;
                    const leadImg = vm?.artwork?.artists?.[bar.artist];
                    const coImg = bar.coHeadliner ? vm?.artwork?.artists?.[bar.coHeadliner] : undefined;
                    const rankInfo = artistRankOf(bar.artist);
                    const coRankInfo = bar.coHeadliner ? artistRankOf(bar.coHeadliner) : undefined;

                    if (bar.kind === 'transition' || bar.kind === 'provisional') {
                      return (
                        <button
                          key={bar.id}
                          type="button"
                          data-gantt-id={bar.id}
                          className={`eras-gantt-card is-marker${isSelected ? ' is-selected' : ''}`}
                          style={{ left: `${bar.leftPx}px`, width: 'max-content' }}
                          aria-pressed={isSelected}
                          onClick={() => onSelect(bar.id)}
                        >
                          <div className="eras-marker-head">
                            {bar.album ? (
                              <span className="eras-marker-thumbs">
                                <Thumb ini={ini(bar.artist)} img={leadImg} round size={22} />
                                <Thumb ini={ini(bar.album)} img={bar.albumImg} size={20} />
                              </span>
                            ) : (
                              <Thumb ini={ini(bar.artist)} img={leadImg} round size={22} />
                            )}
                            <strong className="eras-marker-title ell">{bar.artist}</strong>
                            <span className="eras-marker-period num">{bar.periodLabel}</span>
                          </div>
                          <div className="eras-marker-meta t3 num">
                            <span
                              className="eras-marker-badge is-icon"
                              title={bar.kind === 'provisional' ? 'Đang diễn ra' : 'Chuyển tiếp'}
                              aria-label={bar.kind === 'provisional' ? 'Đang diễn ra' : 'Chuyển tiếp'}
                            >
                              {bar.kind === 'provisional' ? (
                                <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                  <circle cx="8" cy="8" r="5.5" />
                                  <path d="M8 5v3.2l2 1.2" />
                                </svg>
                              ) : (
                                <svg viewBox="0 0 16 16" width="13" height="12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                  <path d="M2 8h2M6.5 8h7M10.5 5l3 3-3 3" />
                                </svg>
                              )}
                            </span>
                            <span>{vn(bar.plays)}x</span>
                            <span>{vn(bar.activeDays)} ngày nghe</span>
                          </div>
                        </button>
                      );
                    }

                    const isDual = !!bar.coHeadliner || !!bar.album;
                    if (bar.multiArtists?.length) {
                      return (
                        <div
                          key={bar.id}
                          data-gantt-id={bar.id}
                          className={`eras-gantt-card is-era is-origin${isSelected ? ' is-selected' : ''}`}
                          style={{ left: `${bar.leftPx}px`, width: `${bar.widthPx}px` }}
                        >
                          {leadImg && <img className="eras-card-ambient" src={leadImg} alt="" aria-hidden="true" loading="lazy" decoding="async" />}
                          <div className="eras-gantt-origin-inner">
                            <div className="eras-gantt-origin-top">
                              <span className="eras-period num">{bar.periodLabel}</span>
                              {(bar.displayNumberLabel || bar.eraNumber) && (
                          <span className="eras-index num">{bar.displayNumberLabel || `#${bar.eraNumber}`}</span>
                        )}
                            </div>
                            <div className="eras-origin-chips is-gantt">
                              {bar.multiArtists.map(name => (
                                <button
                                  key={name}
                                  type="button"
                                  className="eras-origin-chip"
                                  onClick={e => {
                                    e.stopPropagation();
                                    onOpenArtist?.(name);
                                  }}
                                >
                                  <Thumb ini={ini(name)} img={vm?.artwork?.artists?.[name]} round size={16} />
                                  <span>{name}</span>
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>
                      );
                    }

                    const isManualStatic = bar.kind === 'legacy' || (bar.kind === 'era' && !bar.segment);
                    if (isManualStatic) {
                      return (
                        <div
                          key={bar.id}
                          data-gantt-id={bar.id}
                          className="eras-gantt-card is-era is-static"
                          style={{ left: `${bar.leftPx}px`, width: `${bar.widthPx}px` }}
                        >
                          {leadImg && <img className="eras-card-ambient" src={leadImg} alt="" aria-hidden="true" loading="lazy" decoding="async" />}
                          <div className={`eras-gantt-card-inner${isDual ? ' is-dual' : ''}`}>
                            <span className="eras-lead-avatar ranked-thumb artist-rank-avatar">
                              <Thumb ini={ini(bar.artist)} img={leadImg} round size={42} />
                              <ArtworkRank rank={rankInfo?.rank} change={rankInfo?.change} comparison={rankInfo?.comparison} />
                            </span>
                            <div className="eras-card-copy">
                              <div className="eras-card-title-row">
                                <button
                                  type="button"
                                  className="eras-title-link ell"
                                  onClick={() => onOpenArtist?.(bar.artist)}
                                >
                                  {bar.artist}
                                </button>
                                <span className="eras-period num">{bar.periodLabel}</span>
                              </div>
                              <div className="eras-card-meta num t3">
                                <span>{bar.spanLabel}</span>
                                {bar.plays > 0 && <span>{vn(bar.plays)}x</span>}
                                {bar.hoursLabel && <span>~{bar.hoursLabel}</span>}
                              </div>
                            </div>
                            <span className="eras-legacy-right-tools">
                              {onEditLegacy && (
                                <button
                                  type="button"
                                  className="eras-legacy-edit-btn"
                                  title="Sửa giai đoạn"
                                  aria-label={`Sửa ${bar.artist}`}
                                  onClick={() => onEditLegacy(bar.id)}
                                >
                                  ✎
                                </button>
                              )}
                              {(bar.displayNumberLabel || bar.eraNumber) && (
                                <span className="eras-index num">{bar.displayNumberLabel || `#${bar.eraNumber}`}</span>
                              )}
                            </span>
                          </div>
                        </div>
                      );
                    }

                    return (
                      <button
                        key={bar.id}
                        type="button"
                        data-gantt-id={bar.id}
                        className={
                          'eras-gantt-card is-era' +
                          (bar.ongoing ? ' is-ongoing' : '') +
                          (isSelected ? ' is-selected' : '')
                        }
                        style={{ left: `${bar.leftPx}px`, width: `${bar.widthPx}px` }}
                        aria-pressed={isSelected}
                        onClick={() => onSelect(bar.id)}
                      >
                        {leadImg && <img className="eras-card-ambient" src={leadImg} alt="" aria-hidden="true" loading="lazy" decoding="async" />}
                        <div className={`eras-gantt-card-inner${isDual ? ' is-dual' : ''}`}>
                          {bar.coHeadliner ? (
                            <span className="eras-lead-avatar eras-dual-avatars">
                              <span className="eras-dual-primary ranked-thumb artist-rank-avatar">
                                <Thumb ini={ini(bar.artist)} img={leadImg} round size={36} />
                                <ArtworkRank rank={rankInfo?.rank} change={rankInfo?.change} comparison={rankInfo?.comparison} />
                              </span>
                              <span className="eras-dual-secondary ranked-thumb artist-rank-avatar">
                                <Thumb ini={ini(bar.coHeadliner)} img={coImg} round size={36} />
                                <ArtworkRank rank={coRankInfo?.rank} change={coRankInfo?.change} comparison={coRankInfo?.comparison} />
                              </span>
                            </span>
                          ) : bar.album ? (
                            <span className="eras-lead-avatar eras-dual-avatars">
                              <span className="eras-dual-primary ranked-thumb artist-rank-avatar">
                                <Thumb ini={ini(bar.artist)} img={leadImg} round size={36} />
                                <ArtworkRank rank={rankInfo?.rank} change={rankInfo?.change} comparison={rankInfo?.comparison} />
                              </span>
                              <span className="eras-dual-secondary eras-dual-album">
                                <Thumb ini={ini(bar.album)} img={bar.albumImg} size={32} />
                              </span>
                            </span>
                          ) : (
                            <span className="eras-lead-avatar ranked-thumb artist-rank-avatar">
                              <Thumb ini={ini(bar.artist)} img={leadImg} round size={42} />
                              <ArtworkRank rank={rankInfo?.rank} change={rankInfo?.change} comparison={rankInfo?.comparison} />
                            </span>
                          )}

                          <div className="eras-card-copy">
                            <div className="eras-card-title-row">
                              <strong className="eras-title ell">{bar.artist}</strong>
                              <span className="eras-period num">
                                {bar.periodLabel.endsWith('–Nay') ? (
                                  <>
                                    {bar.periodLabel.slice(0, -3)}
                                    <span className="eras-period-now">Nay</span>
                                  </>
                                ) : (
                                  bar.periodLabel
                                )}
                              </span>
                            </div>
                            {bar.coHeadliner && <div className="eras-coheadliner ell">&amp; {bar.coHeadliner}</div>}
                            {bar.album && <div className="eras-lead-album ell">{bar.album}</div>}
                            <div className="eras-card-meta num t3">
                              <span>{bar.spanLabel}</span>
                              {bar.kind !== 'legacy' && <span>{vn(bar.plays)}x</span>}
                              {bar.hoursLabel && <span>~{bar.hoursLabel}</span>}
                              {bar.activeDays > 0 && <span>{vn(bar.activeDays)} ngày</span>}
                            </div>
                          </div>

                          {(bar.displayNumberLabel || bar.eraNumber) && (
                          <span className="eras-index num">{bar.displayNumberLabel || `#${bar.eraNumber}`}</span>
                        )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
