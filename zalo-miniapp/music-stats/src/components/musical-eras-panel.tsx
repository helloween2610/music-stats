import { Fragment, useEffect, useMemo, useState } from 'react';
import { MAC_DESKTOP } from '@/config';
import { getSavedData } from '@/lib/api';
import { ini, per, vn } from '@/lib/fmt';
import { type EraSegment } from '@/lib/musical-eras';
import { useSharedMusicalEras } from '@/lib/eras-index-store';
import { ErasGanttChart } from './eras-gantt-chart';
import { EraLifecycleChart, EraTransitionSheet, NextEraRadarCard } from './era-lifecycle-panel';
import { EraRecordsSheet } from './era-records-sheet';
import { EraSongsPanel } from './era-songs-panel';
import { EraMemoriesPanel } from './era-memories-panel';
import { EraLegacyEditorSheet } from './era-legacy-editor-sheet';
import { EraJourneySheet } from './era-journey-sheet';
import { computeNextEraRadar, findPreviousComparableEra } from '@/lib/era-analytics';
import {
  formatLegacyPeriod,
  readEraMemoriesState,
  readLegacyEditorState,
  resolveEffectiveLegacyEras,
  resolveEraMemories,
  type EraMemoryStoreState,
  type LegacyEditorStoreState,
} from '@/lib/era-personal-store';
import { albumId } from '@/lib/albums';
import { canonicalAlbum } from '@/lib/album-groups';
import { fixedAlbumCover } from '@/lib/album-cover-artwork';
import { Thumb } from '@/components/ui';
import { ArtworkRank } from '@/components/artwork-rank';
import { buildEraTimeCapsuleQueue } from '@/lib/era-time-capsule';
import { playSectionFromHereInNativeApp, setNativeLandscapePresentation } from '@/lib/ios-bridge';
import { catalogQueueItems } from '@/components/shortcuts';
import type { Ctx, VM } from '@/vm';

function formatEraSpan(seg: EraSegment): string {
  if (seg.startDate && seg.endDate) {
    const startMs = Date.parse(`${seg.startDate}T00:00:00Z`);
    const endMs = Date.parse(`${seg.endDate}T00:00:00Z`);
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs) {
      const spanDays = Math.round((endMs - startMs) / 86400000) + 1;
      if (spanDays >= 60) {
        const monthsApprox = Math.round(spanDays / 30);
        return `~${monthsApprox} tháng`;
      }
      if (spanDays >= 14) {
        const weeksApprox = Math.round(spanDays / 7);
        return `${weeksApprox} tuần`;
      }
      return `${spanDays} ngày`;
    }
  }
  return seg.monthCount === 1 ? '1 tháng' : `${seg.monthCount} tháng`;
}

function fmtCompactEraHours(seconds: number): string {
  if (!(seconds > 0)) return '0h';
  const totalHours = Math.round(seconds / 3600);
  if (totalHours < 1) return `${Math.max(1, Math.round(seconds / 60))}m`;
  if (totalHours >= 24) {
    const d = Math.floor(totalHours / 24);
    const h = totalHours % 24;
    return h > 0 ? `${d}d ${h}h` : `${d}d`;
  }
  return `${totalHours}h`;
}

function formatDailyAvg(seconds: number): string {
  const mins = Math.max(1, Math.round(seconds / 60));
  if (mins < 60) return `~${mins}m/ngày`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `~${h}h ${m}m/ngày` : `~${h}h/ngày`;
}

export function MusicalErasPanel({ vm, c }: { vm: VM; c: Ctx }) {
  const { data: sharedEras, loading } = useSharedMusicalEras();
  const weeks = sharedEras?.weeks || [];
  const months = sharedEras?.months || [];
  const usedFallback = !!sharedEras?.usedFallback;
  const result = sharedEras?.result || {
    algorithmVersion: '',
    segments: [],
    eraCount: 0,
    totalMonths: 0,
    eligibleMonths: 0,
    metricLabel: '',
  };
  const [expandedId, setExpandedId] = useState<string | null>(() => (typeof c.p?.focusEraId === 'string' && c.p.focusEraId) || null);
  const [showAllMap, setShowAllMap] = useState<Record<string, boolean>>({});
  const [detailTabMap, setDetailTabMap] = useState<Record<string, 'overview' | 'lifecycle' | 'songs' | 'memories'>>({});
  const [transitionPair, setTransitionPair] = useState<{ prev: EraSegment; next: EraSegment } | null>(null);
  const [recordsOpen, setRecordsOpen] = useState<'records' | 'loyalty' | null>(null);
  const [legacyEditId, setLegacyEditId] = useState<string | null>(null);
  const [journeyOpen, setJourneyOpen] = useState(() => !!c.p?.openJourney);

  useEffect(() => {
    if (c.p?.openJourney) setJourneyOpen(true);
  }, [c.p?.openJourney]);
  const [memoryState, setMemoryState] = useState<EraMemoryStoreState>(() => readEraMemoriesState());
  const [legacyState, setLegacyState] = useState<LegacyEditorStoreState>(() => readLegacyEditorState());
  const [playingEraId, setPlayingEraId] = useState<string | null>(null);
  const [artistRanks, setArtistRanks] = useState<Map<string, { rank: number; change?: number; comparison?: string }>>(() => new Map());

  useEffect(() => {
    const targetId = typeof c.p?.focusEraId === 'string' ? c.p.focusEraId : '';
    if (!targetId || loading) return;
    setExpandedId(targetId);
    const timer = window.setTimeout(() => {
      const el = document.querySelector(`[data-era-id="${CSS.escape(targetId)}"]`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [c.p?.focusEraId, loading]);

  const [mobileView, setMobileView] = useState<'list' | 'gantt'>('list');
  const isMobileGantt = !MAC_DESKTOP && mobileView === 'gantt';
  const showGantt = MAC_DESKTOP || isMobileGantt;

  useEffect(() => {
    if (MAC_DESKTOP) return;
    document.body.classList.toggle('eras-gantt-landscape', isMobileGantt);
    void setNativeLandscapePresentation(isMobileGantt);
    return () => {
      document.body.classList.remove('eras-gantt-landscape');
      document.body.classList.remove('eras-gantt-no-detail');
      void setNativeLandscapePresentation(false);
    };
  }, [isMobileGantt]);

  useEffect(() => {
    if (MAC_DESKTOP) return;
    const noDetail = isMobileGantt && !expandedId;
    document.body.classList.toggle('eras-gantt-no-detail', noDetail);
    if (noDetail) {
      document.querySelector<HTMLElement>('.screen-trend')?.scrollTo({ top: 0 });
      window.scrollTo({ top: 0 });
    }
    return () => {
      document.body.classList.remove('eras-gantt-no-detail');
    };
  }, [isMobileGantt, expandedId]);

  const switchMobileView = (next: 'list' | 'gantt') => {
    setMobileView(next);
    setExpandedId(null);
  };

  // In Mac Gantt view, keep the latest Era selected by default so the detail panel below is immediately useful
  useEffect(() => {
    if (!MAC_DESKTOP || expandedId || loading) return;
    const latestEra = [...result.segments].reverse().find(s => s.kind === 'era');
    if (latestEra) setExpandedId(latestEra.id);
  }, [expandedId, loading, result.segments]);

  const eraLibrary = useMemo(
    () => (vm?.nowPlayingLibrary?.length ? vm.nowPlayingLibrary : vm?.playlistLibrary || []),
    [vm?.nowPlayingLibrary, vm?.playlistLibrary],
  );

  const replayEra = async (
    id: string,
    title: string,
    segment: Pick<EraSegment, 'topSongs' | 'topArtists' | 'topAlbums'>,
  ) => {
    if (playingEraId) return;
    setPlayingEraId(id);
    try {
      const rawQueue = buildEraTimeCapsuleQueue(segment, eraLibrary, { targetMinutes: 45 });
      if (!rawQueue.length) {
        c.ptoast(`Không tìm thấy bài trong thư viện cho kỷ nguyên ${title}.`);
        return;
      }
      const totalMins = Math.max(1, Math.round(rawQueue.reduce((s, item) => s + (Number(item.duration) || 0), 0) / 60));
      const resolved = await catalogQueueItems(rawQueue);
      const ok = await playSectionFromHereInNativeApp(
        resolved,
        0,
        'play',
        undefined,
        true,
        undefined,
        false,
        undefined,
        `Kỷ nguyên · ${title}`,
      );
      if (ok) {
        c.ptoast(`Đang sống lại kỷ nguyên ${title} (${resolved.length} bài · ~${totalMins} phút).`);
      } else {
        c.ptoast(`Đã tạo hộp thời gian ${title} (${resolved.length} bài · ~${totalMins} phút).`);
      }
    } catch {
      c.ptoast(`Chưa phát được kỷ nguyên ${title}.`);
    } finally {
      setPlayingEraId(null);
    }
  };

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      getSavedData('/charts/artists?window=at&limit=300').catch(() => null),
      getSavedData('/history/artists?top=300&months=60').catch(() => null),
    ]).then(([chartsRes, histRes]: [any, any]) => {
      if (cancelled) return;
      const rankByName = new Map<string, number>();
      if (Array.isArray(chartsRes?.rows)) {
        for (const row of chartsRes.rows) {
          const name = String(row?.artist || '').trim().toLowerCase();
          const rank = Number(row?.rank);
          if (name && Number.isInteger(rank) && rank >= 1 && !rankByName.has(name)) rankByName.set(name, rank);
        }
      }
      const badgePoints = new Map<string, Array<{ rank: number; period: string }>>();
      if (Array.isArray(histRes?.rows)) {
        for (const row of histRes.rows) {
          const name = String(row?.artist || '').trim().toLowerCase();
          if (!name) continue;
          if (!rankByName.has(name) && Number.isInteger(row?.rank) && row.rank >= 1) rankByName.set(name, row.rank);
          const candidates = [row?.best, ...(Array.isArray(row?.history) ? row.history : [])]
            .filter((pt: any) => pt && Number.isInteger(pt.rank) && pt.rank > 0 && typeof pt.period === 'string' && pt.period);
          if (candidates.length) {
            badgePoints.set(name, candidates.map((pt: any) => ({ rank: pt.rank, period: per(pt.period) })));
          }
        }
      }
      const map = new Map<string, { rank: number; change?: number; comparison?: string }>();
      for (const [name, rank] of rankByName) {
        const best = (badgePoints.get(name) || [])
          .filter(pt => pt.rank !== rank)
          .reduce((acc, pt) => (!acc || pt.rank < acc.rank ? pt : acc), undefined as { rank: number; period: string } | undefined);
        const change = best && best.rank !== rank ? best.rank - rank : undefined;
        map.set(name, { rank, change, comparison: change == null ? undefined : best?.period });
      }
      setArtistRanks(map);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const artistRankOf = (name?: string) => (name ? artistRanks.get(name.trim().toLowerCase()) : undefined);

  const trackImageById = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of vm?.nowPlayingLibrary || []) {
      const id = String(row?.id || row?.tid || '');
      if (id && row?.image) map.set(id, row.image);
    }
    return map;
  }, [vm?.nowPlayingLibrary]);

  // Show most recent first in the timeline list for quick scanning
  const displaySegments = useMemo(
    () =>
      [...result.segments]
        .filter(
          s =>
            !(
              s.kind === 'transition' &&
              s.topArtists[0]?.artist?.trim().toLowerCase() === 'sopor aeternus' &&
              s.activeDays <= 5
            ),
        )
        .reverse(),
    [result.segments],
  );

  const LEGACY_ROOTS_ARTISTS = [
    'Stratovarius',
    'Helloween',
    'Rhapsody',
    'Kamelot',
    'Skid Row',
    "Guns N' Roses",
    'Savatage',
    'Sentenced',
    'TCS',
  ];
  const LEGACY_GENESIS_ARTISTS = [
    'Led Zeppelin',
    'Pink Floyd',
    'Queen',
    'Buc Tuong',
    'Ozzy Osbourne',
    'Estatic Fear',
    'Haggard',
    'Ensiferum',
    'Wintersun',
  ];
  const LEGACY_ORIGIN_ARTISTS = [
    'Sopor Aeternus',
    'Metallica',
    'Helloween',
    'Buckethead',
    'Scorpions',
    'A.A.WILLIAMS',
  ];

  // Count how many segments (eras + transitions/provisional) each lead artist owns
  // (including legacy #1–#4 cards) so repeated artists show their top album.
  const leadEraCounts = useMemo(() => {
    const counts = new Map<string, number>();
    counts.set('mono', 1);
    for (const a of [...LEGACY_ROOTS_ARTISTS, ...LEGACY_GENESIS_ARTISTS, ...LEGACY_ORIGIN_ARTISTS]) {
      counts.set(a.toLowerCase(), (counts.get(a.toLowerCase()) || 0) + 1);
    }
    for (const seg of displaySegments) {
      if (seg.kind === 'gap') continue;
      const lead = seg.topArtists[0]?.artist?.trim().toLowerCase();
      if (lead) counts.set(lead, (counts.get(lead) || 0) + 1);
    }
    return counts;
  }, [displaySegments]);

  const topAlbumForLead = (seg: EraSegment, artist?: string) => {
    const key = artist?.trim().toLowerCase() || '';
    if (!key || (leadEraCounts.get(key) || 0) <= 1) return undefined;
    if (key === 'aephanemer' && (seg.startDate || seg.startMonth || '').startsWith('2025-08')) {
      const targetAlbum = 'A Dream of Wilderness';
      const canon = canonicalAlbum('Aephanemer', targetAlbum);
      const img =
        fixedAlbumCover('Aephanemer', canon) ||
        vm?.artwork?.albums?.[albumId('Aephanemer', canon)] ||
        vm?.artwork?.albums?.[albumId('Aephanemer', targetAlbum)] ||
        (vm?.nowPlayingLibrary || []).find(
          (t: any) =>
            t?.image &&
            String(t?.album || '').trim().toLowerCase() === targetAlbum.toLowerCase() &&
            String(t?.album_artist || t?.artist || '').trim().toLowerCase() === 'aephanemer',
        )?.image;
      return { album: targetAlbum, img };
    }
    if (key === 'wintersun') {
      const targetAlbum = 'TIME';
      const canon = canonicalAlbum('Wintersun', targetAlbum);
      const img =
        fixedAlbumCover('Wintersun', canon) ||
        vm?.artwork?.albums?.[albumId('Wintersun', canon)] ||
        vm?.artwork?.albums?.[albumId('Wintersun', targetAlbum)] ||
        (vm?.nowPlayingLibrary || []).find(
          (t: any) =>
            t?.image &&
            String(t?.album || '').trim().toLowerCase() === targetAlbum.toLowerCase() &&
            String(t?.album_artist || t?.artist || '').trim().toLowerCase() === 'wintersun',
        )?.image;
      return { album: targetAlbum, img };
    }
    if (key === 'metallica') {
      const targetNames = ['Ride the Lightning', 'Ride the Lightning (Remastered)'];
      const canon = canonicalAlbum('Metallica', 'Ride the Lightning (Remastered)');
      const img =
        fixedAlbumCover('Metallica', canon) ||
        vm?.artwork?.albums?.[albumId('Metallica', canon)] ||
        vm?.artwork?.albums?.[albumId('Metallica', 'Ride the Lightning (Remastered)')] ||
        vm?.artwork?.albums?.[albumId('Metallica', 'Ride the Lightning')] ||
        (vm?.nowPlayingLibrary || []).find(
          (t: any) =>
            t?.image &&
            targetNames.some(n => String(t?.album || '').trim().toLowerCase() === n.toLowerCase()) &&
            String(t?.album_artist || t?.artist || '').trim().toLowerCase() === 'metallica',
        )?.image;
      return { album: 'Ride the Lightning', img };
    }
    const al = seg.topAlbums
      .filter(a => a.artist?.trim().toLowerCase() === key && a.album?.trim())
      .sort((a, b) => (b.plays - a.plays) || (b.durationSeconds - a.durationSeconds))[0];
    if (!al) return undefined;
    const canon = canonicalAlbum(al.artist, al.album);
    const ak = albumId(al.artist, canon);
    const img =
      fixedAlbumCover(al.artist, canon) ||
      vm?.artwork?.albums?.[ak] ||
      vm?.artwork?.albums?.[albumId(al.artist, al.album)] ||
      (vm?.nowPlayingLibrary || []).find(
        (t: any) =>
          t?.image &&
          String(t?.album || '').trim().toLowerCase() === al.album.trim().toLowerCase() &&
          String(t?.album_artist || t?.artist || '').trim().toLowerCase() === key,
      )?.image;
    return { album: al.album, img };
  };

  if (loading) {
    return <div className="eras-empty t3">Đang phân tích các kỷ nguyên âm nhạc…</div>;
  }

  if (result.segments.length === 0) {
    return (
      <div className="eras-empty t3">
        Chưa đủ dữ liệu lịch sử theo tháng (cần ít nhất 2 tháng liên tiếp có từ 20 lượt nghe và 5 ngày nghe thực tế).
      </div>
    );
  }

  const radarData = useMemo(
    () => (weeks.length > 0 && result.segments.length > 0 ? computeNextEraRadar(result, weeks) : null),
    [result, weeks],
  );

  const monoImg = vm?.artwork?.artists?.['MONO'] || vm?.artwork?.artists?.['Mono'];
  const hasPre2024Data = (weeks[0]?.startDate || months[0]?.month || '2024-12') < '2024-06';
  const effectiveLegacy = useMemo(
    () => resolveEffectiveLegacyEras(legacyState, hasPre2024Data),
    [legacyState, hasPre2024Data],
  );
  const resolvedMemories = useMemo(
    () => resolveEraMemories(memoryState.memories, result.segments, effectiveLegacy),
    [memoryState.memories, result.segments, effectiveLegacy],
  );
  const visibleSegments = showGantt
    ? displaySegments.filter(seg => seg.id === expandedId)
    : displaySegments;
  const showLegacyCard = !showGantt;
  const showRadarStandalone = showGantt && expandedId === 'era-next-radar';
  const showAyreonStandalone = showGantt && expandedId === 'era-transition-ayreon-2024';
  const showAetherStandalone = showGantt && expandedId === 'era-transition-aether-2024';
  const showTherionStandalone = showGantt && expandedId === 'era-transition-therion-2024';
  const showMpeStandalone = showGantt && expandedId === 'era-transition-mpe-2025';

  const mobileViewSwitch = !MAC_DESKTOP ? (
    <div className="artist-source-switch" role="group" aria-label="Chế độ xem Kỷ nguyên">
      <button
        type="button"
        aria-label="Danh sách"
        title="Danh sách"
        aria-pressed={mobileView === 'list'}
        onClick={() => switchMobileView('list')}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" />
        </svg>
      </button>
      <button
        type="button"
        aria-label="Biểu đồ Gantt"
        title="Biểu đồ Gantt"
        aria-pressed={mobileView === 'gantt'}
        onClick={() => switchMobileView('gantt')}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <rect x="3" y="5" width="9" height="3" rx="1.2" />
          <rect x="9" y="10.5" width="12" height="3" rx="1.2" />
          <rect x="5" y="16" width="8" height="3" rx="1.2" />
        </svg>
      </button>
    </div>
  ) : null;

  return (
    <div className="eras-panel">
      <div className="eras-view-toolbar">
        <div className="eras-toolbar-actions">
          <button
            type="button"
            className="eras-toolbar-btn is-icon-only"
            title="Kỷ lục kỷ nguyên"
            aria-label="Kỷ lục kỷ nguyên"
            onClick={() => setRecordsOpen('records')}
          >
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6" />
              <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18" />
              <path d="M4 22h16" />
              <path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22" />
              <path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22" />
              <path d="M18 2H6v7a6 6 0 0 0 12 0V2Z" />
            </svg>
          </button>
          <button
            type="button"
            className="eras-toolbar-btn is-icon-only"
            title="Nghệ sĩ đồng hành"
            aria-label="Nghệ sĩ đồng hành"
            onClick={() => setRecordsOpen('loyalty')}
          >
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
              <circle cx="9" cy="7" r="4" />
              <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
              <path d="M16 3.13a4 4 0 0 1 0 7.75" />
            </svg>
          </button>
          <button
            type="button"
            className="eras-toolbar-btn is-icon-only"
            title="Hành trình âm nhạc"
            aria-label="Hành trình âm nhạc"
            onClick={() => setJourneyOpen(true)}
          >
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="6" cy="19" r="3" />
              <path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15" />
              <circle cx="18" cy="5" r="3" />
            </svg>
          </button>
        </div>
        {!isMobileGantt && mobileViewSwitch}
      </div>

      {usedFallback && (
        <div className="eras-summary-bar">
          <div className="eras-fallback-note t3">
            Preview đang dựng từ lịch sử nghệ sĩ theo tháng; khi deploy server sẽ có thêm Top Album &amp; Top Bài hát của từng kỷ nguyên.
          </div>
        </div>
      )}

      {showGantt && (
        <ErasGanttChart
          segments={result.segments}
          selectedId={expandedId}
          onSelect={id => setExpandedId(id)}
          onOpenArtist={name => c.go('artist', name)}
          topAlbumForLead={topAlbumForLead}
          artistRankOf={artistRankOf}
          vm={vm}
          hasPre2024Data={hasPre2024Data}
          radar={radarData}
          legacyItems={effectiveLegacy}
          onEditLegacy={id => setLegacyEditId(id)}
          headerEndAccessory={isMobileGantt ? mobileViewSwitch : undefined}
        />
      )}

      <div className="eras-timeline">
        {showRadarStandalone && (
          <NextEraRadarCard
            result={result}
            allWeeks={weeks}
            vm={vm}
            onOpenArtist={name => c.go('artist', name)}
            defaultExpanded
          />
        )}
        {showTherionStandalone && (
          <div key="era-transition-therion-2024" className="eras-marker is-transition">
            <div className="eras-marker-head">
              <Thumb ini={ini('Therion')} img={vm?.artwork?.artists?.['Therion']} round size={24} />
              <strong className="eras-marker-title ell">Therion</strong>
              <span className="eras-marker-period num">1/10–30/10/24</span>
            </div>
            <div className="eras-marker-meta t3 num">
              <span className="eras-marker-badge is-icon" title="Chuyển tiếp" aria-label="Chuyển tiếp">
                <svg viewBox="0 0 16 16" width="13" height="12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M2 8h2M6.5 8h7M10.5 5l3 3-3 3" />
                </svg>
              </span>
              <span>247x</span>
              <span>21 ngày nghe</span>
            </div>
          </div>
        )}
        {showAyreonStandalone && (
          <div key="era-transition-ayreon-2024" className="eras-marker is-transition">
            <div className="eras-marker-head">
              <Thumb ini={ini('Ayreon')} img={vm?.artwork?.artists?.['Ayreon']} round size={24} />
              <strong className="eras-marker-title ell">Ayreon</strong>
              <span className="eras-marker-period num">1/5–26/5/24</span>
            </div>
            <div className="eras-marker-meta t3 num">
              <span className="eras-marker-badge is-icon" title="Chuyển tiếp" aria-label="Chuyển tiếp">
                <svg viewBox="0 0 16 16" width="13" height="12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M2 8h2M6.5 8h7M10.5 5l3 3-3 3" />
                </svg>
              </span>
              <span>77x</span>
              <span>20 ngày nghe</span>
            </div>
          </div>
        )}
        {showAetherStandalone && (
          <div key="era-transition-aether-2024" className="eras-marker is-transition">
            <div className="eras-marker-head">
              <Thumb ini={ini('Aether')} img={vm?.artwork?.artists?.['Aether']} round size={24} />
              <strong className="eras-marker-title ell">Aether</strong>
              <span className="eras-marker-period num">1/7–29/8/24</span>
            </div>
            <div className="eras-marker-meta t3 num">
              <span className="eras-marker-badge is-icon" title="Chuyển tiếp" aria-label="Chuyển tiếp">
                <svg viewBox="0 0 16 16" width="13" height="12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M2 8h2M6.5 8h7M10.5 5l3 3-3 3" />
                </svg>
              </span>
              <span>131x</span>
              <span>19 ngày nghe</span>
            </div>
          </div>
        )}
        {showMpeStandalone && (
          <div key="era-transition-mpe-2025" className="eras-marker is-transition">
            <div className="eras-marker-head">
              <Thumb ini={ini('Mors Principium Est')} img={vm?.artwork?.artists?.['Mors Principium Est']} round size={24} />
              <strong className="eras-marker-title ell">Mors Principium Est</strong>
              <span className="eras-marker-period num">27/9–25/10/25</span>
            </div>
            <div className="eras-marker-meta t3 num">
              <span className="eras-marker-badge is-icon" title="Chuyển tiếp" aria-label="Chuyển tiếp">
                <svg viewBox="0 0 16 16" width="13" height="12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M2 8h2M6.5 8h7M10.5 5l3 3-3 3" />
                </svg>
              </span>
              <span>189x</span>
              <span>18 ngày nghe</span>
            </div>
          </div>
        )}
        {visibleSegments.map(seg => {
          const isEra = seg.kind === 'era';
          const isExpanded = expandedId === seg.id;
          const label = seg.defaultLabel;
          const hoursText = seg.totalDurationSeconds > 0 ? fmtCompactEraHours(seg.totalDurationSeconds) : null;

          if (!isEra) {
            const markerLead = seg.topArtists[0]?.artist;
            const markerImg = markerLead ? vm?.artwork?.artists?.[markerLead] : undefined;
            const markerAlbum = topAlbumForLead(seg, markerLead);
            const markerPeriod = label.includes(' · ') ? label.split(' · ').slice(1).join(' · ') : '';
            const markerMain = markerLead && markerPeriod ? markerLead : label;
            const markerPlays = Math.round(seg.topArtists[0]?.plays || seg.totalPlays);
            return (
              <div key={seg.id} className={`eras-marker is-${seg.kind}`}>
                <div className="eras-marker-head">
                  {markerLead && (
                    markerAlbum ? (
                      <span className="eras-marker-thumbs">
                        <Thumb ini={ini(markerLead)} img={markerImg} round size={24} />
                        <Thumb ini={ini(markerAlbum.album)} img={markerAlbum.img} size={22} />
                      </span>
                    ) : (
                      <Thumb ini={ini(markerLead)} img={markerImg} round size={24} />
                    )
                  )}
                  <strong className="eras-marker-title ell">{markerMain}</strong>
                  {markerAlbum && <span className="eras-marker-album ell">· {markerAlbum.album}</span>}
                  {markerPeriod && <span className="eras-marker-period num">{markerPeriod}</span>}
                </div>
                <div className="eras-marker-meta t3 num">
                  <span
                    className={`eras-marker-badge${seg.kind === 'transition' || seg.kind === 'provisional' ? ' is-icon' : ''}`}
                    title={seg.kind === 'provisional' ? 'Đang diễn ra' : seg.kind === 'transition' ? 'Chuyển tiếp' : 'Thiếu dữ liệu'}
                    aria-label={seg.kind === 'provisional' ? 'Đang diễn ra' : seg.kind === 'transition' ? 'Chuyển tiếp' : 'Thiếu dữ liệu'}
                  >
                    {seg.kind === 'provisional' ? (
                      <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <circle cx="8" cy="8" r="5.5" />
                        <path d="M8 5v3.2l2 1.2" />
                      </svg>
                    ) : seg.kind === 'transition' ? (
                      <svg viewBox="0 0 16 16" width="13" height="12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M2 8h2M6.5 8h7M10.5 5l3 3-3 3" />
                      </svg>
                    ) : 'Thiếu dữ liệu'}
                  </span>
                  <span>{vn(markerPlays)}x</span>
                  <span>{vn(seg.activeDays)} ngày nghe</span>
                </div>
              </div>
            );
          }

          const leadArtist = seg.topArtists[0]?.artist;
          const leadTopAlbum = topAlbumForLead(seg, leadArtist);
          const secondArtist = seg.topArtists[1];
          const coHeadliner =
            leadArtist &&
            secondArtist?.artist &&
            (seg.topArtists[0]?.durationSeconds || 0) > 0 &&
            (secondArtist.durationSeconds || 0) > 0 &&
            Math.abs((seg.topArtists[0].durationSeconds || 0) - (secondArtist.durationSeconds || 0)) <= 3 * 3600
              ? secondArtist.artist
              : undefined;
          const leadPlays = coHeadliner
            ? Math.round((seg.topArtists[0]?.plays || 0) + (secondArtist?.plays || 0))
            : Math.round(seg.topArtists[0]?.plays || seg.totalPlays);
          const leadImg = leadArtist ? vm?.artwork?.artists?.[leadArtist] : undefined;
          const coImg = coHeadliner ? vm?.artwork?.artists?.[coHeadliner] : undefined;
          const periodText = seg.defaultLabel.includes(' · ') ? seg.defaultLabel.split(' · ').slice(1).join(' · ') : '';
          const titleMain = leadArtist || seg.defaultLabel;
          const eraMemory = resolvedMemories.byEraId.get(seg.id)?.[0];

          const isEpica2024 =
            leadArtist?.trim().toLowerCase() === 'epica' &&
            (seg.startDate || seg.startMonth || '').startsWith('2024-04');
          const tyrImg = isEpica2024 ? vm?.artwork?.artists?.['Týr'] : undefined;
          const ayreonImg = isEpica2024 ? vm?.artwork?.artists?.['Ayreon'] : undefined;
          const isWintersun2024 =
            leadArtist?.trim().toLowerCase() === 'wintersun' &&
            (seg.startDate || seg.startMonth || '').startsWith('2024-08');
          const therionImg = isWintersun2024 ? vm?.artwork?.artists?.['Therion'] : undefined;
          const aetherImg = isWintersun2024 ? vm?.artwork?.artists?.['Aether'] : undefined;
          const isAephanemerUtopie =
            leadArtist?.trim().toLowerCase() === 'aephanemer' &&
            (seg.startDate || seg.startMonth || '').startsWith('2025-09');
          const mpeImg = isAephanemerUtopie ? vm?.artwork?.artists?.['Mors Principium Est'] : undefined;

          return (
            <Fragment key={seg.id}>
            <article data-era-id={seg.id} className={'eras-card' + (isExpanded ? ' is-open' : '') + (seg.ongoing ? ' is-ongoing' : '')}>
              {leadImg && <img className="eras-card-ambient" src={leadImg} alt="" aria-hidden="true" loading="lazy" decoding="async" />}
              <div className="eras-card-head">
                <button
                  type="button"
                  className={`eras-card-toggle${coHeadliner || leadTopAlbum ? ' is-dual' : ''}`}
                  aria-expanded={isExpanded}
                  onClick={() => setExpandedId(prev => prev === seg.id ? null : seg.id)}
                >
                  {coHeadliner ? (
                    <span className="eras-lead-avatar eras-dual-avatars">
                      <span className="eras-dual-primary ranked-thumb artist-rank-avatar">
                        <Thumb ini={ini(titleMain)} img={leadImg} round size={40} />
                        {(() => { const info = artistRankOf(leadArtist); return <ArtworkRank rank={info?.rank} change={info?.change} comparison={info?.comparison} />; })()}
                      </span>
                      <span className="eras-dual-secondary ranked-thumb artist-rank-avatar">
                        <Thumb ini={ini(coHeadliner)} img={coImg} round size={40} />
                        {(() => { const info = artistRankOf(coHeadliner); return <ArtworkRank rank={info?.rank} change={info?.change} comparison={info?.comparison} />; })()}
                      </span>
                    </span>
                  ) : leadTopAlbum ? (
                    <span className="eras-lead-avatar eras-dual-avatars">
                      <span className="eras-dual-primary ranked-thumb artist-rank-avatar">
                        <Thumb ini={ini(titleMain)} img={leadImg} round size={40} />
                        {(() => { const info = artistRankOf(leadArtist); return <ArtworkRank rank={info?.rank} change={info?.change} comparison={info?.comparison} />; })()}
                      </span>
                      <span className="eras-dual-secondary eras-dual-album">
                        <Thumb ini={ini(leadTopAlbum.album)} img={leadTopAlbum.img} size={36} />
                      </span>
                    </span>
                  ) : (
                    <span className="eras-lead-avatar ranked-thumb artist-rank-avatar">
                      <Thumb ini={ini(titleMain)} img={leadImg} round size={46} />
                      {(() => { const info = artistRankOf(leadArtist); return <ArtworkRank rank={info?.rank} change={info?.change} comparison={info?.comparison} />; })()}
                    </span>
                  )}
                  <div className="eras-card-copy">
                    <div className="eras-card-title-row">
                      <strong className="eras-title ell">{titleMain}</strong>
                      {periodText && (
                        <span className="eras-period num">
                          {periodText.endsWith('–Nay') ? (
                            <>
                              {periodText.slice(0, -3)}
                              <span className="eras-period-now">Nay</span>
                            </>
                          ) : (
                            periodText
                          )}
                        </span>
                      )}
                    </div>
                    {coHeadliner && (
                      <div className="eras-coheadliner ell">&amp; {coHeadliner}</div>
                    )}
                    {leadTopAlbum && (
                      <div className="eras-lead-album ell">{leadTopAlbum.album}</div>
                    )}
                    {eraMemory?.title && (
                      <div className="eras-memory-subtitle ell">“{eraMemory.title}”</div>
                    )}
                    <div className="eras-card-meta num t3">
                      <span>{formatEraSpan(seg)}</span>
                      <span>{vn(leadPlays)}x</span>
                      {hoursText && <span title="Quy đổi theo độ dài bài hát">~{hoursText}</span>}
                      <span>{vn(seg.activeDays)} ngày</span>
                    </div>
                  </div>
                  <span className="eras-index num">#{(seg.eraNumber || 0) + 6}</span>
                </button>
              </div>

              {isExpanded && (
                <div className="eras-detail">
                  {(() => {
                    const showAll = !!showAllMap[seg.id];
                    const rowLimit = showAll ? 10 : 3;
                    const highlightRows = [
                      ...seg.newArtists.map(name => ({ name, tag: 'Mới', isNew: true })),
                      ...seg.returningArtists.map(name => ({ name, tag: '↺', isNew: false })),
                    ];
                    const hasMore = seg.topArtists.length > 3 || seg.topAlbums.length > 3 || seg.topSongs.length > 3 || highlightRows.length > 3;
                    const hasWeeklyData = !!(seg.rawWeeks && seg.rawWeeks.length > 0);
                    const activeTab = detailTabMap[seg.id] || 'overview';
                    const prevComparable = hasWeeklyData ? findPreviousComparableEra(seg, result.segments) : undefined;
                    return (
                      <>
                        {hasWeeklyData && (
                          <div className="eras-detail-tabs" role="tablist" aria-label="Chi tiết kỷ nguyên">
                            <div className="eras-detail-tab-group">
                              <button
                                type="button"
                                role="tab"
                                aria-selected={activeTab === 'overview'}
                                className={`eras-detail-tab${activeTab === 'overview' ? ' is-active' : ''}`}
                                onClick={() => setDetailTabMap(prev => ({ ...prev, [seg.id]: 'overview' }))}
                              >
                                Tổng quan
                              </button>
                              <button
                                type="button"
                                role="tab"
                                aria-selected={activeTab === 'lifecycle'}
                                className={`eras-detail-tab${activeTab === 'lifecycle' ? ' is-active' : ''}`}
                                onClick={() => setDetailTabMap(prev => ({ ...prev, [seg.id]: 'lifecycle' }))}
                              >
                                Diễn biến
                              </button>
                              <button
                                type="button"
                                role="tab"
                                aria-selected={activeTab === 'songs'}
                                className={`eras-detail-tab${activeTab === 'songs' ? ' is-active' : ''}`}
                                onClick={() => setDetailTabMap(prev => ({ ...prev, [seg.id]: 'songs' }))}
                              >
                                Bài hát
                              </button>
                              <button
                                type="button"
                                role="tab"
                                aria-selected={activeTab === 'memories'}
                                className={`eras-detail-tab${activeTab === 'memories' ? ' is-active' : ''}`}
                                onClick={() => setDetailTabMap(prev => ({ ...prev, [seg.id]: 'memories' }))}
                              >
                                Ký ức{eraMemory ? ' •' : ''}
                              </button>
                            </div>
                            {prevComparable && (
                              <button
                                type="button"
                                className="eras-compare-btn"
                                title="So với Era trước"
                                onClick={() => setTransitionPair({ prev: prevComparable, next: seg })}
                              >
                                So sánh
                              </button>
                            )}
                          </div>
                        )}
                        {activeTab === 'lifecycle' && hasWeeklyData ? (
                          <EraLifecycleChart
                            segment={seg}
                            allWeeks={weeks}
                            coHeadliner={coHeadliner}
                          />
                        ) : activeTab === 'songs' && hasWeeklyData ? (
                          <EraSongsPanel
                            segment={seg}
                            allWeeks={weeks}
                            library={eraLibrary}
                            trackImageById={trackImageById}
                            vm={vm}
                            c={c}
                          />
                        ) : activeTab === 'memories' ? (
                          <EraMemoriesPanel
                            segment={seg}
                            memoryState={memoryState}
                            resolved={resolvedMemories}
                            onChangeState={setMemoryState}
                          />
                        ) : (
                          <>
                        {seg.dna && (
                          <div className="eras-dna-row num" aria-label="Chữ ký thói quen kỷ nguyên">
                            <span className="eras-dna-pill" title="Tỷ trọng nghệ sĩ dẫn đầu trong kỷ nguyên">
                              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="4" /></svg>
                              <span>{seg.dna.focusLabel} · {seg.dna.top1SharePct}%</span>
                            </span>
                            {seg.dna.dailyAvgSeconds > 0 && (
                              <span className="eras-dna-pill" title="Thời lượng nghe trung bình mỗi ngày có nghe">
                                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 12h4l3-7 4 14 3-7h4" /></svg>
                                <span>{formatDailyAvg(seg.dna.dailyAvgSeconds)}</span>
                              </span>
                            )}
                            {seg.dna.longestStreakDays >= 2 && (
                              <span className="eras-dna-pill" title="Chuỗi ngày nghe liên tiếp dài nhất trong kỷ nguyên">
                                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3c.5 3.5-2.5 5-2.5 8a3.5 3.5 0 0 0 7 0c0-2-1-3.5-2-4.8 2.8 1.2 4.5 3.8 4.5 6.8a7 7 0 1 1-14 0c0-4 3-7 7-10Z" /></svg>
                                <span>Chuỗi {vn(seg.dna.longestStreakDays)} ngày</span>
                              </span>
                            )}
                          </div>
                        )}
                        <div className="month-summary-grid eras-summary-grid">
                          <div className="month-summary-block eras-summary-block">
                            <span className="lbl">Top {vn(seg.topArtists.length)} Artist</span>
                            <div className="month-summary-people">
                              {seg.topArtists.slice(0, rowLimit).map(a => (
                                <button
                                  key={a.artist}
                                  type="button"
                                  className="month-summary-person eras-summary-item"
                                  onClick={() => c.go('artist', a.artist)}
                                >
                                  <span className="ranked-thumb month-summary-thumb month-summary-thumb-artist artist-rank-avatar">
                                    <Thumb ini={ini(a.artist)} img={vm?.artwork?.artists?.[a.artist]} round size={26} />
                                  </span>
                                  <span className="ell">{a.artist}</span>
                                  <span className="eras-item-metrics num">
                                    <small className="t3">{a.sharePct}%</small>
                                    <b className="month-summary-metric">
                                      {a.durationSeconds > 0 ? fmtCompactEraHours(a.durationSeconds) : `${vn(Math.round(a.plays))}x`}
                                    </b>
                                  </span>
                                </button>
                              ))}
                            </div>
                          </div>

                          <div className="month-summary-block eras-summary-block">
                            <span className="lbl">Mới &amp; Quay lại{highlightRows.length ? ` · ${vn(highlightRows.length)}` : ''}</span>
                            <div className="month-summary-people">
                              {highlightRows.slice(0, rowLimit).map(h => (
                                <button
                                  key={`${h.isNew ? 'n' : 'r'}:${h.name}`}
                                  type="button"
                                  className="month-summary-person eras-summary-item"
                                  onClick={() => c.go('artist', h.name)}
                                >
                                  <span className="ranked-thumb month-summary-thumb month-summary-thumb-artist artist-rank-avatar">
                                    <Thumb ini={ini(h.name)} img={vm?.artwork?.artists?.[h.name]} round size={26} />
                                  </span>
                                  <span className="ell">{h.name}</span>
                                  <b className={`num${h.isNew ? '' : ' month-summary-metric'}`}>{h.tag}</b>
                                </button>
                              ))}
                            </div>
                          </div>

                          {seg.topAlbums.length > 0 && (
                            <div className="month-summary-block eras-summary-block">
                              <span className="lbl">Top {vn(seg.topAlbums.length)} Albums</span>
                              <div className="month-summary-people">
                                {seg.topAlbums.slice(0, rowLimit).map(al => {
                                  const canon = canonicalAlbum(al.artist, al.album);
                                  const ak = albumId(al.artist, canon);
                                  const img = fixedAlbumCover(al.artist, canon) || vm?.artwork?.albums?.[ak] || vm?.artwork?.albums?.[albumId(al.artist, al.album)];
                                  return (
                                    <button
                                      key={`${al.artist}:${al.album}`}
                                      type="button"
                                      className="month-summary-person eras-summary-item"
                                      onClick={() => c.go('album', ak)}
                                    >
                                      <span className="ranked-thumb month-summary-thumb">
                                        <Thumb ini={ini(al.album)} img={img} size={24} />
                                      </span>
                                      <span className="ell">{al.album}</span>
                                      <b className="num month-summary-metric">
                                        {al.durationSeconds > 0 ? fmtCompactEraHours(al.durationSeconds) : `${vn(Math.round(al.plays))}x`}
                                      </b>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          )}

                          {seg.topSongs.length > 0 && (
                            <div className="month-summary-block eras-summary-block">
                              <span className="lbl">Top {vn(seg.topSongs.length)} Song</span>
                              <div className="month-summary-people">
                                {seg.topSongs.slice(0, rowLimit).map(s => {
                                  const img = (s.trackId ? vm?.artwork?.tracks?.[s.trackId] || trackImageById.get(s.trackId) : undefined);
                                  return (
                                    <button
                                      key={s.trackId || `${s.artist}:${s.title}`}
                                      type="button"
                                      className="month-summary-person eras-summary-item"
                                      onClick={() => { if (s.trackId) c.go('song', s.trackId); }}
                                    >
                                      <span className="ranked-thumb month-summary-thumb">
                                        <Thumb ini={ini(s.title)} img={img} size={24} />
                                      </span>
                                      <span className="ell">{s.title}</span>
                                      <b className="num month-summary-metric">{vn(Math.round(s.plays))}x</b>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                        </div>
                        <div className="eras-detail-footer">
                          {hasMore ? (
                            <button
                              type="button"
                              className="eras-more-btn"
                              onClick={() => setShowAllMap(prev => ({ ...prev, [seg.id]: !prev[seg.id] }))}
                            >
                              {showAll ? 'Thu gọn Top 3' : 'Xem thêm Top 10'}
                            </button>
                          ) : <span />}
                          <button
                            type="button"
                            className="eras-replay-pill"
                            disabled={!!playingEraId}
                            onClick={() => void replayEra(seg.id, titleMain, seg)}
                          >
                            <svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden="true">
                              <path d="M8 5.5v13l11-6.5Z" />
                            </svg>
                            <span>{playingEraId === seg.id ? 'Đang tạo…' : 'Sống lại kỷ nguyên'}</span>
                          </button>
                        </div>
                          </>
                        )}
                      </>
                    );
                  })()}
                </div>
              )}
            </article>
            {seg.ongoing && !showGantt && (
              <NextEraRadarCard
                result={result}
                allWeeks={weeks}
                vm={vm}
                onOpenArtist={name => c.go('artist', name)}
              />
            )}
            {isEpica2024 && !showGantt && (
              <div key="era-transition-ayreon-2024" className="eras-marker is-transition">
                <div className="eras-marker-head">
                  <Thumb ini={ini('Ayreon')} img={ayreonImg} round size={24} />
                  <strong className="eras-marker-title ell">Ayreon</strong>
                  <span className="eras-marker-period num">1/5–26/5/24</span>
                </div>
                <div className="eras-marker-meta t3 num">
                  <span className="eras-marker-badge is-icon" title="Chuyển tiếp" aria-label="Chuyển tiếp">
                    <svg viewBox="0 0 16 16" width="13" height="12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M2 8h2M6.5 8h7M10.5 5l3 3-3 3" />
                    </svg>
                  </span>
                  <span>77x</span>
                  <span>20 ngày nghe</span>
                </div>
              </div>
            )}
            {isWintersun2024 && !showGantt && (
              <>
                <div key="era-transition-therion-2024" className="eras-marker is-transition">
                  <div className="eras-marker-head">
                    <Thumb ini={ini('Therion')} img={therionImg} round size={24} />
                    <strong className="eras-marker-title ell">Therion</strong>
                    <span className="eras-marker-period num">1/10–30/10/24</span>
                  </div>
                  <div className="eras-marker-meta t3 num">
                    <span className="eras-marker-badge is-icon" title="Chuyển tiếp" aria-label="Chuyển tiếp">
                      <svg viewBox="0 0 16 16" width="13" height="12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M2 8h2M6.5 8h7M10.5 5l3 3-3 3" />
                      </svg>
                    </span>
                    <span>247x</span>
                    <span>21 ngày nghe</span>
                  </div>
                </div>
                <div key="era-transition-aether-2024" className="eras-marker is-transition">
                  <div className="eras-marker-head">
                    <Thumb ini={ini('Aether')} img={aetherImg} round size={24} />
                    <strong className="eras-marker-title ell">Aether</strong>
                    <span className="eras-marker-period num">1/7–29/8/24</span>
                  </div>
                  <div className="eras-marker-meta t3 num">
                    <span className="eras-marker-badge is-icon" title="Chuyển tiếp" aria-label="Chuyển tiếp">
                      <svg viewBox="0 0 16 16" width="13" height="12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M2 8h2M6.5 8h7M10.5 5l3 3-3 3" />
                      </svg>
                    </span>
                    <span>131x</span>
                    <span>19 ngày nghe</span>
                  </div>
                </div>
              </>
            )}
            {isAephanemerUtopie && !showGantt && (
              <div key="era-transition-mpe-2025" className="eras-marker is-transition">
                <div className="eras-marker-head">
                  <Thumb ini={ini('Mors Principium Est')} img={mpeImg} round size={24} />
                  <strong className="eras-marker-title ell">Mors Principium Est</strong>
                  <span className="eras-marker-period num">27/9–25/10/25</span>
                </div>
                <div className="eras-marker-meta t3 num">
                  <span className="eras-marker-badge is-icon" title="Chuyển tiếp" aria-label="Chuyển tiếp">
                    <svg viewBox="0 0 16 16" width="13" height="12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M2 8h2M6.5 8h7M10.5 5l3 3-3 3" />
                    </svg>
                  </span>
                  <span>189x</span>
                  <span>18 ngày nghe</span>
                </div>
              </div>
            )}
            </Fragment>
          );
        })}

        {showLegacyCard && [...effectiveLegacy].reverse().map(rec => {
          const period = formatLegacyPeriod(rec);
          if (rec.headliner) {
            const leadImg = rec.headliner === 'MONO' ? monoImg : vm?.artwork?.artists?.[rec.headliner];
            const coImg = rec.coHeadliner ? vm?.artwork?.artists?.[rec.coHeadliner] : undefined;
            return (
              <article key={rec.legacyId} data-era-id={rec.legacyId} className="eras-card">
                {leadImg && (
                  <img className="eras-card-ambient" src={leadImg} alt="" aria-hidden="true" loading="lazy" decoding="async" />
                )}
                <div className="eras-card-head">
                  <div className={`eras-card-toggle is-static${rec.coHeadliner ? ' is-dual' : ''}`}>
                    {rec.coHeadliner ? (
                      <span className="eras-lead-avatar eras-dual-avatars">
                        <span className="eras-dual-primary ranked-thumb artist-rank-avatar">
                          <Thumb ini={ini(rec.headliner)} img={leadImg} round size={40} />
                          {(() => { const info = artistRankOf(rec.headliner); return <ArtworkRank rank={info?.rank} change={info?.change} comparison={info?.comparison} />; })()}
                        </span>
                        <span className="eras-dual-secondary ranked-thumb artist-rank-avatar">
                          <Thumb ini={ini(rec.coHeadliner)} img={coImg} round size={40} />
                          {(() => { const info = artistRankOf(rec.coHeadliner); return <ArtworkRank rank={info?.rank} change={info?.change} comparison={info?.comparison} />; })()}
                        </span>
                      </span>
                    ) : (
                      <span className="eras-lead-avatar ranked-thumb artist-rank-avatar">
                        <Thumb ini={ini(rec.headliner)} img={leadImg} round size={46} />
                        {(() => { const info = artistRankOf(rec.headliner); return <ArtworkRank rank={info?.rank} change={info?.change} comparison={info?.comparison} />; })()}
                      </span>
                    )}
                    <div className="eras-card-copy">
                      <div className="eras-card-title-row">
                        <button
                          type="button"
                          className="eras-title-link ell"
                          onClick={() => c.go('artist', rec.headliner!)}
                        >
                          {rec.headliner}
                        </button>
                        <span className="eras-period num">{period}</span>
                      </div>
                      {rec.coHeadliner && (
                        <button
                          type="button"
                          className="eras-coheadliner-link ell"
                          onClick={() => c.go('artist', rec.coHeadliner!)}
                        >
                          &amp; {rec.coHeadliner}
                        </button>
                      )}
                      <div className="eras-card-meta num t3">
                        {rec.spanLabel && <span>{rec.spanLabel}</span>}
                        {rec.plays ? <span>{vn(rec.plays)}x</span> : null}
                        {rec.hoursLabel && <span title="Quy đổi theo độ dài bài hát">~{rec.hoursLabel}</span>}
                      </div>
                    </div>
                    <span className="eras-legacy-right-tools">
                      <button
                        type="button"
                        className="eras-legacy-edit-btn"
                        title="Sửa giai đoạn"
                        aria-label={`Sửa ${rec.headliner}`}
                        onClick={() => setLegacyEditId(rec.legacyId)}
                      >
                        ✎
                      </button>
                      {rec.displayNumberLabel && <span className="eras-index num">{rec.displayNumberLabel}</span>}
                    </span>
                  </div>
                </div>
              </article>
            );
          }

          const firstArt = rec.artists[0];
          const ambientImg = firstArt ? vm?.artwork?.artists?.[firstArt] : undefined;
          return (
            <article key={rec.legacyId} data-era-id={rec.legacyId} className="eras-card eras-origin-card">
              {ambientImg && (
                <img className="eras-card-ambient" src={ambientImg} alt="" aria-hidden="true" loading="lazy" decoding="async" />
              )}
              <div className="eras-origin-card-body">
                <div className="eras-origin-card-head">
                  <span className="eras-origin-avatars is-lg">
                    {rec.artists.map(name => (
                      <Thumb key={name} ini={ini(name)} img={vm?.artwork?.artists?.[name]} round size={30} />
                    ))}
                  </span>
                  <span className="eras-period num">{period}</span>
                  <span className="eras-legacy-right-tools">
                    <button
                      type="button"
                      className="eras-legacy-edit-btn"
                      title="Sửa giai đoạn"
                      aria-label={`Sửa ${rec.displayNumberLabel || period}`}
                      onClick={() => setLegacyEditId(rec.legacyId)}
                    >
                      ✎
                    </button>
                    {rec.displayNumberLabel && <span className="eras-index num">{rec.displayNumberLabel}</span>}
                  </span>
                </div>
                <div className="eras-origin-chips">
                  {rec.artists.map(name => (
                    <button
                      key={name}
                      type="button"
                      className="eras-origin-chip"
                      onClick={() => c.go('artist', name)}
                    >
                      <Thumb ini={ini(name)} img={vm?.artwork?.artists?.[name]} round size={18} />
                      <span>{name}</span>
                    </button>
                  ))}
                </div>
              </div>
            </article>
          );
        })}
      </div>

      {legacyEditId && (
        <EraLegacyEditorSheet
          state={legacyState}
          hasPre2024Data={hasPre2024Data}
          initialEditId={legacyEditId}
          onChangeState={setLegacyState}
          onClose={() => setLegacyEditId(null)}
        />
      )}

      {journeyOpen && (
        <EraJourneySheet
          result={result}
          allWeeks={weeks}
          legacyEras={effectiveLegacy}
          library={eraLibrary}
          c={c}
          onClose={() => setJourneyOpen(false)}
        />
      )}

      {transitionPair && (
        <EraTransitionSheet
          prevEra={transitionPair.prev}
          nextEra={transitionPair.next}
          allSegments={result.segments}
          vm={vm}
          onClose={() => setTransitionPair(null)}
          onOpenArtist={name => {
            setTransitionPair(null);
            c.go('artist', name);
          }}
        />
      )}

      {recordsOpen && (
        <EraRecordsSheet
          result={result}
          vm={vm}
          initialTab={recordsOpen}
          onClose={() => setRecordsOpen(null)}
          onSelectEra={eraId => {
            setRecordsOpen(null);
            setExpandedId(eraId);
            window.setTimeout(() => {
              const el = document.querySelector(`[data-era-id="${CSS.escape(eraId)}"]`);
              el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }, 60);
          }}
          onOpenArtist={name => {
            setRecordsOpen(null);
            c.go('artist', name);
          }}
        />
      )}
    </div>
  );
}
