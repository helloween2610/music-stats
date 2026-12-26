import { useEffect, useMemo, useState } from 'react';
import type {
  PersonalRecordHolder,
  PersonalRecordItem,
  PersonalRecordKey,
  PersonalRecordsResult,
} from '../../../../shared/personal-records';
import { Thumb } from '@/components/ui';
import { getFresh } from '@/lib/api';
import { ini, vn } from '@/lib/fmt';
import type { Ctx, VM } from '@/vm';

function fmtPeriodLabel(ym: string | null): string {
  if (!ym) return '—';
  const m = /^(\d{4})-(\d{2})$/.exec(ym);
  return m ? `T${m[2]}/${m[1].slice(2)}` : ym;
}

interface RecordGroup {
  id: 'rhythm' | 'songs' | 'catalog' | 'movers';
  title: string;
  shortTitle: string;
  accent: string;
  keys: PersonalRecordKey[];
}

const RECORD_GROUPS: RecordGroup[] = [
  {
    id: 'rhythm',
    title: 'Nhịp nghe & Chuỗi',
    shortTitle: 'Nhịp nghe',
    accent: '#c4b5fd',
    keys: [
      'busiestMonth',
      'busiestDay',
      'longestSession',
      'longestListeningStreak',
      'mostSingleDaySongPlays',
      'longestSongDayStreak',
    ],
  },
  {
    id: 'songs',
    title: 'Kỷ lục Bài hát',
    shortTitle: 'Bài hát',
    accent: '#f2d88f',
    keys: [
      'mostMonthsAtNo1',
      'longestTop10Streak',
      'highestDebutRank',
      'fastestToTop100',
      'longestWaitToNo1',
      'oldestNo1Track',
      'longestTop10Track',
    ],
  },
  {
    id: 'catalog',
    title: 'Nghệ sĩ & Album',
    shortTitle: 'Nghệ sĩ',
    accent: '#86cfe0',
    keys: [
      'mostArtistNo1Months',
      'mostArtistTop10Songs',
      'mostTop100ByArtistInPeriod',
      'mostArtistPlaysInMonth',
      'mostArtistPlaysInDay',
      'longestArtistDayStreak',
      'mostAlbumTop100InPeriod',
      'highestAlbumTop100Rate',
      'mostAlbumPlaysInDay',
    ],
  },
  {
    id: 'movers',
    title: 'Biến động BXH',
    shortTitle: 'BXH',
    accent: '#9fd0a8',
    keys: [
      'biggestMonthlyJump',
      'biggestMonthlyDrop',
      'longestRankClimbStreak',
      'longestComebackMonths',
      'mostReEntries',
      'mostMonthsInTop100',
      'mostVolatileChartPeriod',
    ],
  },
];

function RecordCard({
  rec,
  accent,
  vm,
  onOpenHolder,
}: {
  rec: PersonalRecordItem;
  accent: string;
  vm: VM;
  onOpenHolder: (h: PersonalRecordHolder) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [showNote, setShowNote] = useState(false);

  const visibleHolders = expanded ? rec.holders : rec.holders.slice(0, 1);
  const hiddenCount = Math.max(0, rec.holders.length - visibleHolders.length);

  const resolveThumb = (h: PersonalRecordHolder): string | undefined => {
    const art = (vm as any)?.artwork;
    if (!art) return undefined;
    if (h.entityKind === 'song') {
      return art.tracks?.[h.entityId] || (h.subtitle ? art.artists?.[h.subtitle] : undefined);
    }
    if (h.entityKind === 'artist') {
      return art.artists?.[h.entityId] || art.artists?.[h.title];
    }
    if (h.entityKind === 'album') {
      return (
        art.albums?.[h.entityId] ||
        (h.subtitle ? art.albums?.[`${h.subtitle}\u001f${h.title}`] : undefined) ||
        (h.subtitle ? art.artists?.[h.subtitle] : undefined)
      );
    }
    return undefined;
  };

  const primaryHolder = rec.holders[0] || null;

  return (
    <article
      className={'record-card record-bento-card' + (expanded ? ' is-expanded' : '')}
      style={{ ['--rec-accent' as any]: accent }}
    >
      <div className="record-bento-top">
        <strong className="record-card-value num">{rec.valueLabel}</strong>
        <div className="record-bento-badges">
          {primaryHolder && (
            <span className="record-holder-period num">{fmtPeriodLabel(primaryHolder.period)}</span>
          )}
          {rec.basisNote && (
            <button
              type="button"
              className="record-info-btn"
              aria-label="Cơ sở tính kỷ lục"
              title={rec.basisNote}
              onClick={() => setShowNote(v => !v)}
            >
              ?
            </button>
          )}
        </div>
      </div>

      <div className="record-card-title">{rec.title}</div>

      {showNote && rec.basisNote && (
        <div className="record-basis-note">{rec.basisNote}</div>
      )}

      {rec.holders.length === 0 ? (
        <div className="record-empty">Chưa đủ dữ liệu</div>
      ) : (
        <div className="record-holders">
          {visibleHolders.map((h, idx) => {
            const showThumb = h.entityKind === 'song' || h.entityKind === 'artist' || h.entityKind === 'album';
            const img = showThumb ? resolveThumb(h) : undefined;
            return (
              <button
                key={`${h.entityKind}-${h.entityId}-${h.period}-${idx}`}
                type="button"
                className="record-holder-row"
                onClick={() => onOpenHolder(h)}
              >
                {showThumb && (
                  <Thumb
                    ini={ini(h.title || h.subtitle || '?')}
                    img={img}
                    round={h.entityKind === 'artist'}
                    size={26}
                  />
                )}
                <div className="record-holder-main">
                  <strong className="record-bento-entity">{h.title}</strong>
                  <div className="record-holder-meta">
                    {h.subtitle ? `${h.subtitle} · ` : ''}
                    {h.evidence}
                  </div>
                </div>
              </button>
            );
          })}
          {hiddenCount > 0 && (
            <button
              type="button"
              className="record-more-btn"
              onClick={() => setExpanded(true)}
            >
              +{vn(hiddenCount)} đồng kỷ lục ▾
            </button>
          )}
          {expanded && rec.holders.length > 1 && (
            <button
              type="button"
              className="record-more-btn"
              onClick={() => setExpanded(false)}
            >
              Thu gọn ▴
            </button>
          )}
        </div>
      )}
    </article>
  );
}

function RecordGroupIcon({ id, color }: { id: RecordGroup['id']; color: string }) {
  const size = id === 'rhythm' ? 15 : 14;
  const common = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: color,
    strokeWidth: 2,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    className: 'record-group-svg',
    'aria-hidden': true as const,
  };
  if (id === 'rhythm') {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="9.5" />
        <polyline points="12 6.8 12 12 15.8 14.2" />
      </svg>
    );
  }
  if (id === 'songs') {
    return (
      <svg {...common}>
        <path d="M9 18V5l12-2v13" />
        <circle cx="6" cy="18" r="3" />
        <circle cx="18" cy="16" r="3" />
      </svg>
    );
  }
  if (id === 'catalog') {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="9" />
        <circle cx="12" cy="12" r="2.5" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <polyline points="22 7 13.5 15.5 8.5 10.5 2 17" />
      <polyline points="16 7 22 7 22 13" />
    </svg>
  );
}

export function PersonalRecordsView({ vm, c }: { vm: VM; c: Ctx }) {
  const [data, setData] = useState<PersonalRecordsResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeGroup, setActiveGroup] = useState<RecordGroup['id']>('rhythm');

  useEffect(() => {
    let active = true;
    setLoading(true);
    void getFresh('/insights/personal-records?v=5')
      .then((res: any) => {
        if (active && res?.records) setData(res as PersonalRecordsResult);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const byKey = useMemo(() => {
    const map = new Map<PersonalRecordKey, PersonalRecordItem>();
    for (const r of data?.records || []) map.set(r.key, r);
    return map;
  }, [data]);

  const openHolder = (h: PersonalRecordHolder) => {
    if (h.entityKind === 'song') {
      c.go('song', h.entityId);
    } else if (h.entityKind === 'artist') {
      c.go('artist', h.entityId);
    } else if (h.entityKind === 'album') {
      c.go('album', h.entityId);
    } else if (h.entityKind === 'day') {
      c.go('dayReplay', h.entityId);
    } else if (h.entityKind === 'month') {
      c.go('dayReplay', `calendar:${h.entityId}`);
    }
  };

  if (loading && !data) {
    return <div className="world-map-empty">Đang tổng hợp kỷ lục từ các kỳ BXH đã chốt…</div>;
  }
  if (!data || !data.records.length) {
    return <div className="world-map-empty">Chưa có đủ kỳ BXH đóng sổ để lập kỷ lục.</div>;
  }

  const currentGroup = RECORD_GROUPS.find(g => g.id === activeGroup) || RECORD_GROUPS[0];
  const currentItems = currentGroup.keys
    .map(k => byKey.get(k))
    .filter((x): x is PersonalRecordItem => Boolean(x));

  return (
    <div className="records-view">
      <div className="records-filter-row" role="tablist" aria-label="Nhóm kỷ lục">
        {RECORD_GROUPS.map(g => {
          const isActive = g.id === activeGroup;
          const cnt = g.keys.filter(k => byKey.has(k)).length;
          return (
            <button
              key={g.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              className={'memory-filter-pill' + (isActive ? ' is-active' : '')}
              onClick={() => setActiveGroup(g.id)}
            >
              <RecordGroupIcon id={g.id} color={isActive ? '#f2d88f' : g.accent} />
              <span>{g.shortTitle}</span>
              <span className="num" style={{ opacity: 0.72 }}>{cnt}</span>
            </button>
          );
        })}
      </div>

      <section className="records-section">
        <div className="records-grid">
          {currentItems.map(rec => (
            <RecordCard
              key={rec.key}
              rec={rec}
              accent={currentGroup.accent}
              vm={vm}
              onOpenHolder={openHolder}
            />
          ))}
        </div>
      </section>
    </div>
  );
}
