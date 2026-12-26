import { useMemo } from 'react';
import {
  findAlbumEraBadges,
  findArtistEraBadges,
  useSharedMusicalEras,
} from '@/lib/eras-index-store';
import { computeEraLoyalty } from '@/lib/era-records';
import type { ExtraMilestoneItem } from './listening-milestones';
import type { Ctx } from '@/vm';

export function useArtistEraMilestones(artist: string | undefined, c: Ctx): ExtraMilestoneItem[] {
  const { data } = useSharedMusicalEras();
  return useMemo(() => {
    const items: ExtraMilestoneItem[] = [];
    const badges = findArtistEraBadges(data, artist);
    if (badges.length) {
      const latest = badges[badges.length - 1];
      const nums = badges.map(b => `#${b.eraNumber}`).join(', ');
      const title =
        badges.length === 1
          ? (latest.isCoHeadliner ? `Đồng dẫn dắt Kỷ nguyên #${latest.eraNumber}` : `Dẫn dắt Kỷ nguyên #${latest.eraNumber}`)
          : `Dẫn dắt ${badges.length} Kỷ nguyên (${nums})`;
      items.push({
        key: `era:artist:${artist}`,
        title,
        subtitle: latest.ongoing ? 'Kỷ nguyên đang diễn ra · Chạm để xem' : 'Kỷ nguyên âm nhạc · Chạm để xem',
        dateLabel: latest.period,
        onClick: () => c.go('insights', null, { focusEraId: latest.id }),
      });
    }

    // F36 · Era Loyalty summary on Artist Detail
    if (data?.result && artist) {
      const loyalty = computeEraLoyalty(data.result);
      const entry = loyalty.byArtistKey.get(artist.trim().toLowerCase());
      if (entry && entry.top10Count >= 2) {
        const latestEra = entry.eras[entry.eras.length - 1];
        const parts = [`Top 10 trong ${entry.top10Count}/${entry.totalFinalizedEras} Era`];
        if (entry.ledCount > 0) parts.push(`Dẫn dắt ${entry.ledCount}`);
        if (entry.longestStreak >= 2) parts.push(`Chuỗi ${entry.longestStreak}`);
        items.push({
          key: `era:loyalty:${artist}`,
          title: parts.join(' · '),
          subtitle: entry.badges.length
            ? `${entry.badges.join(' · ')} · Chạm để xem`
            : 'Nghệ sĩ đồng hành qua các kỷ nguyên · Chạm để xem',
          dateLabel: entry.eras.map(e => `#${e.eraNumber}`).join(', '),
          onClick: () =>
            c.go('insights', null, {
              focusEraId: latestEra?.eraId || '',
            }),
        });
      }
    }

    return items;
  }, [data, artist, c]);
}

export function useAlbumEraMilestones(artist: string | undefined, album: string | undefined, c: Ctx): ExtraMilestoneItem[] {
  const { data } = useSharedMusicalEras();
  return useMemo(() => {
    const badges = findAlbumEraBadges(data, artist, album);
    if (!badges.length) return [];
    const latest = badges[badges.length - 1];
    const nums = badges.map(b => `#${b.eraNumber}`).join(', ');
    const title =
      badges.length === 1
        ? `Album chủ đạo Kỷ nguyên #${latest.eraNumber}`
        : `Album chủ đạo ${badges.length} Kỷ nguyên (${nums})`;
    return [{
      key: `era:album:${artist}:${album}`,
      title,
      subtitle: latest.ongoing ? 'Kỷ nguyên đang diễn ra · Chạm để xem' : 'Kỷ nguyên âm nhạc · Chạm để xem',
      dateLabel: latest.period,
      onClick: () => c.go('trend', '', { trendFocus: 'Eras', focusEraId: latest.id }),
    }];
  }, [data, artist, album, c]);
}
