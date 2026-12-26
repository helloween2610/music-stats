import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { getSavedData } from '@/lib/api';
import { albumFavoritesSnapshot, isAlbumFavorite, subscribeAlbumFavorites } from '@/lib/album-favorites';
import { loadBonusEvents } from '@/lib/bonus';
import { vn, vnToday } from '@/lib/fmt';
import { playSectionFromHereInNativeApp, type NativeQueueItem } from '@/lib/ios-bridge';
import { trackMetadata } from '@/lib/metadata';
import { nativePlayerSnapshot, subscribeNativePlayer } from '@/lib/native-player';
import { isArchivedSong, isDislikedSong, persistentIdKey, songVisibilityRules } from '@/lib/song-visibility';
import {
  buildSecondListenQueue,
  computeSecondListenCandidates,
  getCachedSecondListen,
  type SecondListenCandidate,
  type SecondListenTrackInput,
} from '@/lib/second-listen';
import { SongListRow } from '@/screens/main';
import { SecondChanceView } from '@/components/second-chance-view';
import { MAC_DESKTOP } from '@/config';
import type { Ctx, VM } from '@/vm';

const DURATION_CAP_OPTIONS = [20, 30, 45, 60] as const;

function parseDateMs(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value > 1e12 ? value : value * 1000;
  }
  if (typeof value === 'string' && value.trim()) {
    const raw = value.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
      const ms = Date.parse(`${raw}T00:00:00+07:00`);
      return Number.isFinite(ms) ? ms : null;
    }
    const ms = Date.parse(raw);
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

export function SecondListenSection({ c, vm }: { c: Ctx; vm?: VM }) {
  const favorites = useSyncExternalStore(subscribeAlbumFavorites, albumFavoritesSnapshot, albumFavoritesSnapshot);
  const nativeState = useSyncExternalStore(subscribeNativePlayer, nativePlayerSnapshot, nativePlayerSnapshot);
  const [mode, setMode] = useState<'chance' | 'classic'>('chance');
  const [seed, setSeed] = useState(0);
  const [showAll, setShowAll] = useState(false);
  const [capMenuOpen, setCapMenuOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [auxData, setAuxData] = useState<{
    canonicalByTrackId: Map<string, { plays: number; lastPlayedMs: number | null }>;
    artistHours: Map<string, number>;
    intentionalCounts: Map<string, number>;
    sleepCounts: Map<string, number>;
    loaded: boolean;
    revision: string;
  }>({
    canonicalByTrackId: new Map(),
    artistHours: new Map(),
    intentionalCounts: new Map(),
    sleepCounts: new Map(),
    loaded: false,
    revision: 'init',
  });

  const pressTimer = useRef<number | null>(null);
  const didLongPress = useRef(false);

  const library = useMemo(
    () => (vm?.nowPlayingLibrary?.length ? vm.nowPlayingLibrary : vm?.playlistLibrary || []),
    [vm?.nowPlayingLibrary, vm?.playlistLibrary],
  );

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const [chartsData, artistsData, bonusData] = await Promise.all([
        getSavedData('/charts/songs?window=at&limit=5000').catch(() => null),
        getSavedData('/artists/alltime?sort=hours&limit=300').catch(() => null),
        loadBonusEvents({ limit: 500 }).catch(() => null),
      ]);
      if (cancelled) return;

      const canonicalByTrackId = new Map<string, { plays: number; lastPlayedMs: number | null }>();
      const chartRows = Array.isArray(chartsData?.rows) ? chartsData.rows : Array.isArray(chartsData) ? chartsData : [];
      for (const row of chartRows) {
        const id = String(row?.track_id || row?.id || '').trim();
        if (!id) continue;
        const plays = Number(row?.rawPlays ?? row?.plays ?? row?.effectivePlays);
        if (!Number.isFinite(plays)) continue;
        canonicalByTrackId.set(id, {
          plays,
          lastPlayedMs: parseDateMs(row?.lastPlayedAt ?? row?.last_played),
        });
      }

      const artistHours = new Map<string, number>();
      const artistRows = Array.isArray(artistsData?.rows) ? artistsData.rows : Array.isArray(artistsData) ? artistsData : [];
      for (const row of artistRows) {
        const name = String(row?.artist || row?.name || '').trim().toLocaleLowerCase();
        const hours = Number(row?.hours ?? row?.rawHours);
        if (name && Number.isFinite(hours)) artistHours.set(name, hours);
      }

      const intentionalCounts = new Map<string, number>();
      const sleepCounts = new Map<string, number>();
      const bonusRows = Array.isArray(bonusData?.events) ? bonusData.events : Array.isArray(bonusData?.rows) ? bonusData.rows : [];
      for (const ev of bonusRows) {
        if (ev?.revokedAt || ev?.revoked_at) continue;
        const tid = String(ev?.trackId || ev?.track_id || '').trim();
        if (!tid) continue;
        const rule = String(ev?.rule || ev?.rule_type || '');
        if (rule === 'intentional_start') {
          intentionalCounts.set(tid, (intentionalCounts.get(tid) || 0) + 1);
        } else if (rule === 'sleep' || rule === 'read') {
          sleepCounts.set(tid, (sleepCounts.get(tid) || 0) + 1);
        }
      }

      setAuxData({
        canonicalByTrackId,
        artistHours,
        intentionalCounts,
        sleepCounts,
        loaded: true,
        revision: `${chartRows.length}:${artistRows.length}:${bonusRows.length}`,
      });
    };
    void load();
    return () => { cancelled = true; };
  }, []);

  const currentPlayingPid = persistentIdKey(nativeState.state?.nowPlaying?.persistentID);
  const trackById = useMemo(() => {
    const map = new Map<string, any>();
    for (const row of library) {
      const id = String(row?.id || row?.tid || row?.track_id || '').trim();
      if (id) map.set(id, row);
    }
    return map;
  }, [library]);

  const result = useMemo(() => {
    if (!library.length || !auxData.loaded) return { candidates: [] as SecondListenCandidate[], totalEligible: 0 };
    const rules = songVisibilityRules();
    const todayKey = vnToday();
    const favCount = favorites.filter(f => f.value).length;
    const cacheKey = `${todayKey}|${library.length}|${auxData.revision}|${favCount}|${currentPlayingPid}|${seed}`;

    return getCachedSecondListen(cacheKey, () => {
      const inputs: SecondListenTrackInput[] = [];
      for (const row of library) {
        const id = String(row?.id || row?.tid || row?.track_id || '').trim();
        if (!id) continue;
        const pid = persistentIdKey(row?.apple_pid || row?.applePid || row?.persistentId);
        const canonical = auxData.canonicalByTrackId.get(id);
        const baseline = row?.plays_to_12_2024 != null && Number.isFinite(Number(row.plays_to_12_2024)) ? Number(row.plays_to_12_2024) : 0;
        const totalPlays = canonical ? canonical.plays : null;
        const sleepOrRead = auxData.sleepCounts.get(id) || 0;
        // Proven non-sleep completed plays: canonical total minus confirmed sleep/read plays
        const nonSleepCompleted = totalPlays != null ? Math.max(0, totalPlays - sleepOrRead) : null;
        const artistName = String(row?.album_artist || row?.artist || '').trim();
        const albumName = String(row?.album || '').trim();
        const lastPlayedMs = canonical?.lastPlayedMs ?? parseDateMs(row?.last_played ?? row?.lastPlayedAt);
        const dateAddedMs = parseDateMs(row?.date_added ?? row?.dateAdded);

        inputs.push({
          id,
          canonicalId: id,
          title: String(row?.title || ''),
          artist: String(row?.artist || artistName),
          album: albumName || undefined,
          persistentId: String(row?.apple_pid || row?.applePid || row?.persistentId || '') || undefined,
          durationSeconds: Number(row?.duration_s ?? row?.duration) || 0,
          dateAddedMs,
          lastPlayedMs,
          inLibrary: row?.in_library !== 0,
          disliked: isDislikedSong(row, rules),
          archived: isArchivedSong(row),
          noRating: !!row?.no_rating,
          stopRating: !!row?.stop_rating_at,
          baselinePlays: baseline,
          totalCanonicalPlays: totalPlays,
          nonSleepCompletedPlays: nonSleepCompleted,
          sleepOrReadPlays: sleepOrRead,
          intentionalStartCount: auxData.intentionalCounts.has(id) ? auxData.intentionalCounts.get(id)! : null,
          inActiveQueue: !!currentPlayingPid && !!pid && pid === currentPlayingPid,
          albumFavorite: !!(artistName && albumName && isAlbumFavorite(artistName, albumName)),
          artistHours90d: auxData.artistHours.get(artistName.toLocaleLowerCase()) ?? null,
        });
      }
      return computeSecondListenCandidates(inputs, { seed });
    });
  }, [library, auxData, favorites, currentPlayingPid, seed]);

  const playQueue = async (minutes?: number) => {
    if (busy || !result.candidates.length) return;
    setCapMenuOpen(false);
    const chosen = buildSecondListenQueue(result.candidates, minutes ? { minutes } : { count: 5 });
    const playable: NativeQueueItem[] = chosen
      .filter(item => !!item.persistentId)
      .map(item => ({
        persistentId: item.persistentId,
        title: item.title,
        artist: item.artist,
        album: item.album,
        durationSeconds: item.durationSeconds > 0 ? item.durationSeconds : undefined,
      }));
    if (!playable.length) {
      c.ptoast('Chưa có bài khả dụng trong thư viện để phát.');
      return;
    }
    setBusy(true);
    try {
      const ok = await playSectionFromHereInNativeApp(playable, 0, 'play', undefined, false, minutes);
      if (ok) {
        const skipped = chosen.length - playable.length;
        const msg = minutes
          ? `Đang phát Second Listen (${playable.length} bài · tối đa ${minutes} phút)`
          : `Đang phát Second Listen (${playable.length} bài)`;
        c.ptoast(skipped > 0 ? `${msg} · bỏ qua ${skipped} bài không khả dụng` : msg);
      } else {
        c.ptoast('Phát hàng chờ chỉ hỗ trợ trên ứng dụng Mac / iPhone.');
      }
    } catch {
      c.ptoast('Chưa phát được hàng chờ Second Listen.');
    } finally {
      setBusy(false);
    }
  };

  const visible = showAll ? result.candidates : result.candidates.slice(0, 8);
  const today = vnToday();

  return (
    <section className="second-listen-section" aria-label="Cơ hội thứ hai & Second Listen">
      <div className="second-listen-head">
        <div className="affinity-tabs" role="tablist" aria-label="Chế độ nghe lại">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'chance'}
            className={mode === 'chance' ? 'is-active' : ''}
            onClick={() => setMode('chance')}
          >
            Cơ hội thứ hai (1x)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'classic'}
            className={mode === 'classic' ? 'is-active' : ''}
            onClick={() => setMode('classic')}
          >
            Second Listen {result.totalEligible > 0 && <span className="num">({vn(result.totalEligible)})</span>}
          </button>
        </div>
        {mode === 'classic' && (
          <div className="second-listen-actions">
            {result.candidates.length > 0 && (
              <div className="second-listen-play-wrap">
                <button
                  type="button"
                  className="second-listen-play-btn"
                  disabled={busy}
                  title="Nhấn để phát 5 bài · Giữ lâu hoặc chuột phải để chọn giới hạn thời gian"
                  onPointerDown={() => {
                    didLongPress.current = false;
                    if (MAC_DESKTOP) return;
                    pressTimer.current = window.setTimeout(() => {
                      didLongPress.current = true;
                      setCapMenuOpen(v => !v);
                    }, 500);
                  }}
                  onPointerUp={() => {
                    if (pressTimer.current != null) { window.clearTimeout(pressTimer.current); pressTimer.current = null; }
                  }}
                  onPointerCancel={() => {
                    if (pressTimer.current != null) { window.clearTimeout(pressTimer.current); pressTimer.current = null; }
                  }}
                  onContextMenu={e => {
                    e.preventDefault();
                    setCapMenuOpen(v => !v);
                  }}
                  onClick={() => {
                    if (didLongPress.current) { didLongPress.current = false; return; }
                    void playQueue();
                  }}
                >
                  ▶ Phát {Math.min(5, result.candidates.length)} bài
                </button>
                {capMenuOpen && (
                  <div className="second-listen-cap-menu" role="menu" aria-label="Giới hạn thời lượng Second Listen">
                    <button type="button" role="menuitem" onClick={() => void playQueue()}>5 bài mặc định</button>
                    {DURATION_CAP_OPTIONS.map(mins => (
                      <button key={mins} type="button" role="menuitem" onClick={() => void playQueue(mins)}>
                        Tối đa {mins} phút
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            <button
              type="button"
              className="second-listen-refresh-btn"
              aria-label="Làm mới gợi ý Second Listen"
              title="Làm mới gợi ý"
              onClick={() => {
                setCapMenuOpen(false);
                setSeed(s => s + 1);
              }}
            >
              ↻
            </button>
          </div>
        )}
      </div>

      {mode === 'chance' ? (
        <SecondChanceView c={c} vm={vm} />
      ) : !auxData.loaded ? (
        <div className="second-listen-empty t3">Đang tìm bài phù hợp…</div>
      ) : visible.length === 0 ? (
        <div className="second-listen-empty t3">Chưa có bài phù hợp lúc này.</div>
      ) : (
        <div className="card song-list listening-plan-song-list second-listen-list">
          {visible.map(candidate => {
            const raw = trackById.get(candidate.id) || {};
            const row = {
              ...raw,
              id: candidate.id,
              tid: candidate.id,
              title: candidate.title,
              artist: candidate.artist,
              album: candidate.album,
              trackNumber: undefined,
              applePid: candidate.persistentId,
              duration_s: candidate.durationSeconds || raw.duration_s,
              plays: candidate.lifetimePlays,
              metric: `${vn(candidate.lifetimePlays)}x`,
              last_played: new Date(candidate.lastPlayedMs).toISOString(),
              allTimeRank: vm?.currentSongRanks?.[candidate.id],
              allTimeChange: vm?.currentSongChanges?.[candidate.id],
              allTimeComparison: vm?.currentSongComparisons?.[candidate.id],
              img: vm?.artwork?.tracks?.[candidate.id] || raw.img,
              onTap: () => c.go('song', candidate.id),
            };
            return (
              <SongListRow key={candidate.canonicalId} r={{ ...row, metadata: trackMetadata(row, today) }} twoLine forceTwoLineArtist />
            );
          })}
          {result.candidates.length > 8 && !showAll && (
            <button type="button" className="playlist-overlap-more second-listen-more" onClick={() => setShowAll(true)}>
              Xem thêm {vn(result.candidates.length - 8)} bài
            </button>
          )}
        </div>
      )}
    </section>
  );
}
