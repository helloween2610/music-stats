import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  addDaysYmd,
  buildSecondChance,
  type SecondChanceItem,
  type SecondChanceUserState,
} from '../../../../shared/second-chance';
import { API_BASE, API_TOKEN, IOS_APP, MAC_APP } from '@/config';
import { getFresh, getSavedData } from '@/lib/api';
import { vn, vnToday } from '@/lib/fmt';
import { playSectionFromHereInNativeApp } from '@/lib/ios-bridge';
import { addListeningPlanItems } from '@/lib/listening-plan';
import { trackMetadata } from '@/lib/metadata';
import { isArchivedSong, isDislikedSong } from '@/lib/song-visibility';
import { SongListRow } from '@/screens/main';
import type { Ctx, VM } from '@/vm';

const LOCAL_STATE_KEY = 'music_stats_second_chance_state_v1';

function readLocalState(): SecondChanceUserState {
  try {
    const raw = localStorage.getItem(LOCAL_STATE_KEY);
    if (!raw) return { hiddenTrackIds: [], snoozedUntilByTrackId: {} };
    const parsed = JSON.parse(raw);
    return {
      hiddenTrackIds: Array.isArray(parsed?.hiddenTrackIds) ? parsed.hiddenTrackIds.map(String) : [],
      snoozedUntilByTrackId:
        parsed?.snoozedUntilByTrackId && typeof parsed.snoozedUntilByTrackId === 'object'
          ? parsed.snoozedUntilByTrackId
          : {},
    };
  } catch {
    return { hiddenTrackIds: [], snoozedUntilByTrackId: {} };
  }
}

function writeLocalState(state: SecondChanceUserState) {
  try {
    localStorage.setItem(LOCAL_STATE_KEY, JSON.stringify(state));
  } catch {}
}

function mergeStates(a: SecondChanceUserState, b: SecondChanceUserState): SecondChanceUserState {
  const hidden = Array.from(new Set([...(a.hiddenTrackIds || []), ...(b.hiddenTrackIds || [])]));
  const snoozed: Record<string, string> = { ...(a.snoozedUntilByTrackId || {}) };
  for (const [k, v] of Object.entries(b.snoozedUntilByTrackId || {})) {
    if (!snoozed[k] || v > snoozed[k]) snoozed[k] = v;
  }
  return { hiddenTrackIds: hidden, snoozedUntilByTrackId: snoozed };
}

function fmtShortDate(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return ymd;
  return `${Number(m[3])}/${Number(m[2])}/${m[1].slice(2)}`;
}

export function SecondChanceView({ c, vm }: { c: Ctx; vm?: VM }) {
  const today = vnToday();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [usedCache, setUsedCache] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [rawItems, setRawItems] = useState<SecondChanceItem[]>([]);
  const [rawHidden, setRawHidden] = useState<SecondChanceItem[]>([]);
  const [userState, setUserState] = useState<SecondChanceUserState>(() => readLocalState());
  const [showHidden, setShowHidden] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const library = useMemo(
    () => (vm?.nowPlayingLibrary?.length ? vm.nowPlayingLibrary : vm?.playlistLibrary || []),
    [vm?.nowPlayingLibrary, vm?.playlistLibrary],
  );

  const trackById = useMemo(() => {
    const map = new Map<string, any>();
    for (const row of library) {
      const id = String(row?.id || row?.tid || row?.track_id || '').trim();
      if (id) map.set(id, row);
    }
    return map;
  }, [library]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setUsedCache(false);

    const apiPath = `/discovery/second-chance?asOf=${encodeURIComponent(today)}`;
    const applyPayload = (res: any) => {
      const serverItems: SecondChanceItem[] = Array.isArray(res?.items) ? res.items : [];
      const serverHidden: SecondChanceItem[] = Array.isArray(res?.hiddenItems) ? res.hiddenItems : [];
      const serverState: SecondChanceUserState = res?.state || { hiddenTrackIds: [], snoozedUntilByTrackId: {} };
      const merged = mergeStates(readLocalState(), serverState);
      writeLocalState(merged);
      setUserState(merged);
      setRawItems(serverItems);
      setRawHidden(serverHidden);
    };

    const load = async () => {
      try {
        const res = await getFresh(apiPath);
        if (cancelled) return;
        applyPayload(res);
        setLoading(false);
      } catch {
        const cached = await getSavedData(apiPath).catch(() => null);
        if (cancelled) return;
        if (cached && Array.isArray(cached.items)) {
          applyPayload(cached);
          setUsedCache(true);
          setLoading(false);
        } else {
          setError('Chưa tải được danh sách Cơ hội thứ hai.');
          setLoading(false);
        }
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [today, reloadTick]);

  const persistState = useCallback(async (next: SecondChanceUserState) => {
    setUserState(next);
    writeLocalState(next);
    try {
      await fetch(`${API_BASE}/discovery/second-chance/state`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${API_TOKEN}`,
        },
        body: JSON.stringify(next),
      });
    } catch {
      // Kept safely in localStorage; will stay hidden even across reloads
    }
  }, []);

  const computed = useMemo(() => {
    const combined = [...rawItems, ...rawHidden];
    const inputs = combined.map(it => {
      const lib = trackById.get(it.trackId);
      const disliked = lib ? isDislikedSong(lib) : false;
      const archived = lib ? isArchivedSong(lib) : false;
      return {
        trackId: it.trackId,
        title: lib?.title || it.title,
        artist: lib?.artist || it.artist,
        album: lib?.album || it.album,
        persistentId: it.persistentId || lib?.apple_pid || lib?.applePid || lib?.persistentId,
        inLibrary: lib ? lib.in_library !== 0 : true,
        disliked,
        archived,
        durationSeconds: it.durationSeconds || Number(lib?.duration_s || 0),
        canonicalPlayCount: 1,
        baselinePlays: 0,
        onlyPlayDate: it.onlyPlayDate,
        firstPlayContext: it.firstPlayContext,
        albumFiveStarOthersCount: it.allReasons.some(r => r.key === 'album_five_star') ? 2 : 0,
        artistInTop20_90d: it.allReasons.some(r => r.key === 'artist_top20_90d'),
        hasVerifiedVocalistMatch: it.allReasons.some(r => r.key === 'verified_vocalist'),
        hasIncompleteOlderHistory: Boolean(it.historyNote),
      };
    });
    return buildSecondChance(today, inputs, userState, { limit: 10, maxPerArtist: 2 });
  }, [rawItems, rawHidden, trackById, today, userState]);

  const handlePlayOne = async (item: SecondChanceItem) => {
    if (busyId) return;
    if (!IOS_APP && !MAC_APP) {
      c.ptoast('Nghe thử qua trình phát chỉ hỗ trợ trên ứng dụng Mac / iPhone.');
      return;
    }
    setBusyId(item.trackId);
    try {
      const ok = await playSectionFromHereInNativeApp(
        [{ persistentId: item.persistentId, title: item.title, artist: item.artist, album: item.album }],
        0,
        'play',
      );
      c.ptoast(ok ? `Đang nghe thử: ${item.title}` : 'Chưa gửi được bài sang trình phát.');
    } catch {
      c.ptoast('Chưa phát được bài này.');
    } finally {
      setBusyId(null);
    }
  };

  const handleAddPlan = (item: SecondChanceItem) => {
    const lib = trackById.get(item.trackId);
    addListeningPlanItems([
      {
        kind: 'song',
        id: item.trackId,
        applePid: item.persistentId,
        title: item.title,
        artist: item.artist,
        album: item.album,
        image: vm?.artwork?.tracks?.[item.trackId] || lib?.img || lib?.image,
      },
    ]);
    c.ptoast(`Đã thêm "${item.title}" vào Muốn nghe.`);
  };

  const handleSnooze = (item: SecondChanceItem) => {
    const until = addDaysYmd(today, 30);
    const next: SecondChanceUserState = {
      hiddenTrackIds: userState.hiddenTrackIds,
      snoozedUntilByTrackId: { ...userState.snoozedUntilByTrackId, [item.trackId]: until },
    };
    void persistState(next);
    c.ptoast(`Sẽ nhắc lại "${item.title}" sau 30 ngày (${fmtShortDate(until)}).`);
  };

  const handleHide = (item: SecondChanceItem) => {
    const next: SecondChanceUserState = {
      hiddenTrackIds: Array.from(new Set([...userState.hiddenTrackIds, item.trackId])),
      snoozedUntilByTrackId: userState.snoozedUntilByTrackId,
    };
    void persistState(next);
    c.ptoast(`Đã ẩn "${item.title}" khỏi Cơ hội thứ hai.`);
  };

  const handleUnhide = (trackId: string, title: string) => {
    const next: SecondChanceUserState = {
      hiddenTrackIds: userState.hiddenTrackIds.filter(id => id !== trackId),
      snoozedUntilByTrackId: userState.snoozedUntilByTrackId,
    };
    void persistState(next);
    c.ptoast(`Đã bỏ ẩn "${title}".`);
  };

  return (
    <div className="second-chance-wrap">
      {usedCache && (
        <div className="second-chance-meta t3">
          <span className="insights-cache-pill">Bản lưu</span>
        </div>
      )}

      {loading ? (
        <div className="second-listen-empty t3">Đang tìm bài mới nghe 1 lần (≥30 ngày)…</div>
      ) : error ? (
        <div className="insights-state-box is-error" role="alert">
          <p>{error}</p>
          <button type="button" className="insights-retry-btn" onClick={() => setReloadTick(t => t + 1)}>
            Thử lại
          </button>
        </div>
      ) : computed.items.length === 0 ? (
        <div className="second-listen-empty t3">Chưa có bài 1 lượt phù hợp (≥30 ngày) lúc này.</div>
      ) : (
        <div className="card song-list listening-plan-song-list second-listen-list second-chance-list">
          {computed.items.map(item => {
            const raw = trackById.get(item.trackId) || {};
            const row = {
              ...raw,
              id: item.trackId,
              tid: item.trackId,
              title: item.title,
              artist: item.artist,
              album: item.album,
              trackNumber: undefined,
              applePid: item.persistentId,
              duration_s: item.durationSeconds || raw.duration_s,
              plays: 1,
              last_played: `${item.onlyPlayDate}T12:00:00+07:00`,
              allTimeRank: vm?.currentSongRanks?.[item.trackId],
              img: vm?.artwork?.tracks?.[item.trackId] || raw.img,
              onTap: () => c.go('song', item.trackId),
            };
            const reasonLine = [
              ...item.reasons.map(r => r.label),
              ...(item.historyNote ? [item.historyNote] : []),
            ].join(' · ');

            return (
              <div key={item.trackId} className="second-chance-row">
                <SongListRow
                  r={{ ...row, metadata: trackMetadata(row, today) }}
                  twoLine
                  overrideRight
                  right={
                    <div className="second-chance-actions" onClick={e => e.stopPropagation()}>
                      <button
                        type="button"
                        className="sc-icon-btn is-play"
                        aria-label={`Nghe thử ${item.title}`}
                        title="Nghe thử"
                        disabled={busyId === item.trackId}
                        onClick={() => void handlePlayOne(item)}
                      >
                        ▶
                      </button>
                      <button
                        type="button"
                        className="sc-icon-btn"
                        aria-label={`Thêm ${item.title} vào Muốn nghe`}
                        title="Thêm vào Muốn nghe"
                        onClick={() => handleAddPlan(item)}
                      >
                        +
                      </button>
                      <button
                        type="button"
                        className="sc-icon-btn"
                        aria-label={`Nhắc lại ${item.title} sau 30 ngày`}
                        title="Nhắc lại sau 30 ngày"
                        onClick={() => handleSnooze(item)}
                      >
                        ◷
                      </button>
                      <button
                        type="button"
                        className="sc-icon-btn"
                        aria-label={`Ẩn ${item.title}`}
                        title="Ẩn khỏi danh sách"
                        onClick={() => handleHide(item)}
                      >
                        ✕
                      </button>
                    </div>
                  }
                />
                {reasonLine && (
                  <div className="second-chance-reasons t3">
                    <span>{reasonLine}</span>
                    <span className="num">1x · {fmtShortDate(item.onlyPlayDate)}</span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {(computed.hiddenItems.length > 0 || computed.snoozedCount > 0) && (
        <div className="second-chance-footer t3">
          {computed.hiddenItems.length > 0 && (
            <button
              type="button"
              className="second-chance-toggle-hidden"
              onClick={() => setShowHidden(v => !v)}
            >
              {showHidden ? 'Ẩn danh sách đã ẩn' : `Đã ẩn (${vn(computed.hiddenItems.length)})`}
            </button>
          )}
          {computed.snoozedCount > 0 && (
            <span className="num">Đang tạm nhắc sau 30 ngày: {vn(computed.snoozedCount)}</span>
          )}
        </div>
      )}

      {showHidden && computed.hiddenItems.length > 0 && (
        <div className="second-chance-hidden-list">
          {computed.hiddenItems.map(item => (
            <div key={`hid:${item.trackId}`} className="second-chance-hidden-row">
              <div className="second-chance-hidden-copy">
                <strong>{item.title}</strong>
                <span className="t3">{item.artist} · {fmtShortDate(item.onlyPlayDate)}</span>
              </div>
              <button
                type="button"
                className="insights-action-btn"
                onClick={() => handleUnhide(item.trackId, item.title)}
              >
                Bỏ ẩn
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
