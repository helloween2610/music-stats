import { useEffect, useMemo, useState } from 'react';
import { getSavedData } from '@/lib/api';
import { albumId } from '@/lib/albums';
import { canonicalAlbum } from '@/lib/album-groups';
import { fixedAlbumCover } from '@/lib/album-cover-artwork';
import { ini } from '@/lib/fmt';
import {
  buildArtistThroneTimeline,
  buildSongThroneTimeline,
  computeCloseRaces,
  type CloseRacePair,
  type ThroneReign,
} from '@/lib/throne-and-races';
import {
  playAlbumInNativeApp,
  playSectionFromHereInNativeApp,
  playTrackInNativeApp,
} from '@/lib/ios-bridge';
import { isDislikedSong } from '@/lib/song-visibility';
import { Thumb } from '@/components/ui';
import type { Ctx, VM } from '@/vm';

function fold(v: unknown): string {
  return String(v || '').normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('vi').trim();
}

export function ThroneAndRacesPanel({ vm, c }: { vm: VM; c: Ctx }) {
  const [throneKind, setThroneKind] = useState<'song' | 'artist'>('song');
  const [raceKind, setRaceKind] = useState<'song' | 'artist' | 'album'>('song');
  const [artistHistoryRows, setArtistHistoryRows] = useState<any[]>([]);
  const [songChartRows, setSongChartRows] = useState<any[]>([]);
  const [artistChartRows, setArtistChartRows] = useState<any[]>([]);
  const [albumChartRows, setAlbumChartRows] = useState<any[]>([]);
  const [playingRaceId, setPlayingRaceId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void Promise.all([
      getSavedData('/history/artists?top=30&months=60').catch(() => null),
      getSavedData('/charts/songs?window=at&limit=100').catch(() => null),
      getSavedData('/charts/artists?window=at&limit=30').catch(() => null),
      getSavedData('/charts/albums?limit=30').catch(() => null),
    ]).then(([artistHist, songsRes, artistsRes, albumsRes]: [any, any, any, any]) => {
      if (!active) return;
      if (Array.isArray(artistHist?.rows)) setArtistHistoryRows(artistHist.rows);
      if (Array.isArray(songsRes?.rows)) setSongChartRows(songsRes.rows);
      if (Array.isArray(artistsRes?.rows)) setArtistChartRows(artistsRes.rows);
      if (Array.isArray(albumsRes?.rows)) setAlbumChartRows(albumsRes.rows);
    });
    return () => { active = false; };
  }, []);

  const songThrone = useMemo<ThroneReign[]>(
    () => buildSongThroneTimeline(vm.rankAnalytics?.holdersByRank?.['1'] || []),
    [vm.rankAnalytics?.holdersByRank],
  );
  const artistThrone = useMemo<ThroneReign[]>(
    () => buildArtistThroneTimeline(artistHistoryRows),
    [artistHistoryRows],
  );
  const activeThrone = throneKind === 'song' ? songThrone : artistThrone;

  const songRaces = useMemo(() => computeCloseRaces('song', songChartRows, { limit: 5, topScope: 100 }), [songChartRows]);
  const artistRaces = useMemo(() => computeCloseRaces('artist', artistChartRows, { limit: 5, topScope: 24 }), [artistChartRows]);
  const albumRaces = useMemo(() => computeCloseRaces('album', albumChartRows, { limit: 5, topScope: 21 }), [albumChartRows]);
  const activeRaces = raceKind === 'song' ? songRaces : raceKind === 'artist' ? artistRaces : albumRaces;

  const library = useMemo(
    () => (vm?.nowPlayingLibrary?.length ? vm.nowPlayingLibrary : vm?.playlistLibrary || []),
    [vm?.nowPlayingLibrary, vm?.playlistLibrary],
  );

  const trackById = useMemo(() => {
    const map = new Map<string, any>();
    for (const row of library) {
      const id = String(row?.id || row?.tid || '');
      if (id && !map.has(id)) map.set(id, row);
    }
    return map;
  }, [library]);

  const playChallenger = async (race: CloseRacePair) => {
    if (playingRaceId) return;
    setPlayingRaceId(race.id);
    try {
      let ok = false;
      if (race.kind === 'song') {
        const lib = trackById.get(race.challengerId);
        const pid = String(lib?.persistentId || lib?.apple_pid || lib?.applePid || '');
        ok = await playTrackInNativeApp(pid, 'play', {
          artist: race.challengerArtist,
          title: race.challengerName,
          album: race.challengerAlbum || lib?.album,
        });
      } else if (race.kind === 'album' && race.challengerAlbum) {
        ok = await playAlbumInNativeApp(race.challengerArtist, race.challengerAlbum, 'play');
      } else if (race.kind === 'artist') {
        const target = fold(race.challengerArtist);
        const artistTracks = library
          .filter((row: any) => !isDislikedSong(row) && (fold(row?.albumArtist || row?.album_artist || row?.artist) === target || fold(row?.artist) === target))
          .slice(0, 20)
          .map((row: any) => ({
            persistentId: String(row?.persistentId || row?.apple_pid || row?.applePid || '') || undefined,
            artist: String(row?.artist || row?.albumArtist || race.challengerArtist),
            title: String(row?.title || ''),
            album: String(row?.album || '') || undefined,
            duration: Number(row?.duration ?? row?.duration_s) || undefined,
          }))
          .filter((t: any) => t.title);
        if (artistTracks.length) {
          ok = await playSectionFromHereInNativeApp(artistTracks, 0, 'shuffle', undefined, true, undefined, false, undefined, race.challengerArtist);
        }
      }
      c.ptoast(ok ? `Đang phát ${race.challengerName} để đẩy hạng #${race.challengerRank} → #${race.defenderRank}.` : `Mở trên Mac/iPhone để phát ${race.challengerName}.`);
    } catch {
      c.ptoast(`Chưa phát được ${race.challengerName}.`);
    } finally {
      setPlayingRaceId(null);
    }
  };

  const openRaceChallenger = (race: CloseRacePair) => {
    if (race.kind === 'song') c.go('song', race.challengerId);
    else if (race.kind === 'artist') c.go('artist', race.challengerArtist);
    else if (race.kind === 'album' && race.challengerAlbum) {
      const canon = canonicalAlbum(race.challengerArtist, race.challengerAlbum);
      c.go('album', albumId(race.challengerArtist, canon));
    }
  };

  const raceThumb = (race: CloseRacePair) => {
    if (race.kind === 'song') {
      const img = vm.artwork?.tracks?.[race.challengerId] || trackById.get(race.challengerId)?.image;
      return <Thumb ini={ini(race.challengerName)} img={img} size={32} />;
    }
    if (race.kind === 'artist') {
      return <Thumb ini={ini(race.challengerName)} img={vm.artwork?.artists?.[race.challengerName]} round size={32} />;
    }
    const canon = canonicalAlbum(race.challengerArtist, race.challengerAlbum || race.challengerName);
    const ak = albumId(race.challengerArtist, canon);
    const img = fixedAlbumCover(race.challengerArtist, canon) || vm.artwork?.albums?.[ak] || vm.artwork?.albums?.[albumId(race.challengerArtist, race.challengerAlbum || '')];
    return <Thumb ini={ini(race.challengerName)} img={img} size={32} />;
  };

  const throneThumb = (reign: ThroneReign) => {
    if (reign.kind === 'song') {
      const img = vm.artwork?.tracks?.[reign.id] || trackById.get(reign.id)?.image;
      return <Thumb ini={ini(reign.title)} img={img} size={30} />;
    }
    return <Thumb ini={ini(reign.title)} img={vm.artwork?.artists?.[reign.title]} round size={30} />;
  };

  return (
    <div className="throne-races-wrap">
      <section className="throne-races-card" aria-label="Ngôi Vương qua thời gian">
        <div className="throne-races-head">
          <div className="throne-races-title">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 18h18M4 15l2-9 6 4 6-4 2 9Z" />
            </svg>
            <strong>Ngôi Vương #1</strong>
          </div>
          <div className="throne-races-tabs" role="tablist" aria-label="Loại bảng Ngôi Vương">
            <button type="button" role="tab" aria-selected={throneKind === 'song'} className={throneKind === 'song' ? 'is-active' : ''} onClick={() => setThroneKind('song')}>Bài hát</button>
            <button type="button" role="tab" aria-selected={throneKind === 'artist'} className={throneKind === 'artist' ? 'is-active' : ''} onClick={() => setThroneKind('artist')}>Nghệ sĩ</button>
          </div>
        </div>
        {activeThrone.length === 0 ? (
          <div className="throne-races-empty t3">Chưa đủ kỳ lịch sử #1.</div>
        ) : (
          <div className="throne-list">
            {activeThrone.slice(0, 8).map((reign, idx) => (
              <button
                key={`${reign.kind}:${reign.id}:${reign.startPeriod}:${idx}`}
                type="button"
                className={`throne-row${reign.isCurrent ? ' is-current' : ''}`}
                onClick={() => reign.kind === 'song' ? c.go('song', reign.id) : c.go('artist', reign.title)}
              >
                {throneThumb(reign)}
                <div className="throne-row-copy">
                  <strong className="ell">{reign.title}</strong>
                  <span className="t3 ell">
                    {reign.subtitle ? `${reign.subtitle} · ` : ''}
                    {reign.startPeriod === reign.endPeriod ? reign.startPeriod : `${reign.startPeriod} → ${reign.endPeriod}`}
                  </span>
                </div>
                <span className={`throne-row-badge num${reign.isCurrent ? ' is-current' : ''}`}>
                  {reign.isCurrent ? 'Đương kim' : `${reign.periodCount} kỳ`}
                </span>
              </button>
            ))}
          </div>
        )}
      </section>

      <section className="throne-races-card" aria-label="Sát nút đổi ngôi">
        <div className="throne-races-head">
          <div className="throne-races-title">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M13 2 3 14h8l-1 8 10-12h-8l1-8Z" />
            </svg>
            <strong>Sát nút đổi ngôi</strong>
          </div>
          <div className="throne-races-tabs" role="tablist" aria-label="Loại bảng Sát nút">
            <button type="button" role="tab" aria-selected={raceKind === 'song'} className={raceKind === 'song' ? 'is-active' : ''} onClick={() => setRaceKind('song')}>Bài hát</button>
            <button type="button" role="tab" aria-selected={raceKind === 'artist'} className={raceKind === 'artist' ? 'is-active' : ''} onClick={() => setRaceKind('artist')}>Nghệ sĩ</button>
            <button type="button" role="tab" aria-selected={raceKind === 'album'} className={raceKind === 'album' ? 'is-active' : ''} onClick={() => setRaceKind('album')}>Album</button>
          </div>
        </div>
        {activeRaces.length === 0 ? (
          <div className="throne-races-empty t3">Hiện không có cặp nào sát nút đổi hạng.</div>
        ) : (
          <div className="race-list">
            {activeRaces.map(race => (
              <div key={race.id} className="race-row">
                <button type="button" className="race-row-main" onClick={() => openRaceChallenger(race)}>
                  {raceThumb(race)}
                  <div className="race-row-copy">
                    <div className="race-row-title">
                      <span className="race-rank num">#{race.challengerRank}</span>
                      <strong className="ell">{race.challengerName}</strong>
                    </div>
                    <span className="t3 ell">
                      sát #{race.defenderRank} · {race.defenderName}
                    </span>
                  </div>
                </button>
                <span className="race-gap num">{race.gapLabel}</span>
                <button
                  type="button"
                  className="race-play-btn"
                  disabled={!!playingRaceId}
                  aria-label={`Phát ${race.challengerName} để vượt hạng #${race.defenderRank}`}
                  title={`Phát ${race.challengerName}`}
                  onClick={() => void playChallenger(race)}
                >
                  <svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden="true">
                    <path d="M8 5.5v13l11-6.5Z" />
                  </svg>
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
