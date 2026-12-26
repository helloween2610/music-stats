import { useEffect, useMemo, useState } from 'react';
import {
  buildMusicWorldMap,
  countryMetricValue,
  WORLD_COUNTRY_BY_CODE,
  type WorldMapArtistInput,
  type WorldMapCountryBucket,
  type WorldMapMetric,
} from '../../../../shared/music-world-map';
import {
  autoFillArtistCountries,
  mergeRemoteArtistCountries,
  useArtistCountriesStore,
} from '@/lib/artist-country-store';
import { ArtistCountryPickerModal } from '@/components/artist-country-picker';
import { getFresh } from '@/lib/api';
import { vn, vnToday } from '@/lib/fmt';
import { shiftDateYmd } from '@/lib/day-replay';
import {
  WORLD_MAP_ATTRIBUTION,
  WORLD_MAP_SHAPES,
} from '@/lib/world-map-geo';
import type { Ctx, VM } from '@/vm';

type MapPeriod = 'all' | '30d' | '90d' | 'year';

const METRIC_OPTIONS: Array<{ key: WorldMapMetric; label: string }> = [
  { key: 'plays', label: 'Lượt' },
  { key: 'artists', label: 'Nghệ sĩ' },
  { key: 'tracks', label: 'Số bài' },
  { key: 'duration', label: 'Thời lượng' },
  { key: 'fiveStar', label: '5★ hiện tại' },
  { key: 'affinity', label: 'Yêu thích' },
];

const PERIOD_OPTIONS: Array<{ key: MapPeriod; label: string }> = [
  { key: 'all', label: 'Toàn bộ' },
  { key: '30d', label: '30 ngày' },
  { key: '90d', label: '90 ngày' },
  { key: 'year', label: 'Năm nay' },
];

function fmtDurCompact(seconds: number): string {
  const h = Math.round(seconds / 3600);
  if (h >= 24) {
    const d = Math.floor(h / 24);
    const remH = h % 24;
    return remH > 0 ? `${d}d ${remH}h` : `${d}d`;
  }
  if (h >= 1) return `${h}h`;
  return `${Math.max(0, Math.round(seconds / 60))}m`;
}

function fmtMetricVal(b: WorldMapCountryBucket, metric: WorldMapMetric): string {
  switch (metric) {
    case 'plays':
      return `${vn(b.plays)}x`;
    case 'artists':
      return `${vn(b.artistCount)}`;
    case 'tracks':
      return `${vn(b.trackCount)}`;
    case 'duration':
      return fmtDurCompact(b.durationSeconds);
    case 'fiveStar':
      return `${vn(b.fiveStarCount)}★`;
    case 'affinity':
      return b.avgAffinity !== null ? `${b.avgAffinity.toFixed(1)} (${b.affinitySampleCount})` : '—';
  }
}

function heatFill(ratio: number, selected: boolean): string {
  if (selected) return '#ffbe00';
  if (!(ratio > 0)) return 'rgba(255, 255, 255, 0.08)';
  if (ratio >= 0.75) return '#f5c451';
  if (ratio >= 0.45) return '#8ecae6';
  if (ratio >= 0.2) return '#5fa8d3';
  return '#3b6e8c';
}

export function MusicWorldMapView({ c }: { vm: VM; c: Ctx }) {
  const { state: countryState, pendingSync } = useArtistCountriesStore();
  const [period, setPeriod] = useState<MapPeriod>('all');
  const [metric, setMetric] = useState<WorldMapMetric>('plays');
  const [search, setSearch] = useState('');
  const [selectedCode, setSelectedCode] = useState<string | 'UNKNOWN' | null>(null);
  const [editingArtist, setEditingArtist] = useState<string | null>(null);
  const [autoBusy, setAutoBusy] = useState(false);
  const [autoMsg, setAutoMsg] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [rawArtists, setRawArtists] = useState<WorldMapArtistInput[]>([]);
  const [loading, setLoading] = useState(true);
  const [affinityByArtist, setAffinityByArtist] = useState<
    Map<string, { sum: number; count: number }>
  >(new Map());

  const today = vnToday();

  useEffect(() => {
    let active = true;
    setLoading(true);
    let qs = '';
    if (period === '30d') {
      qs = `?from=${shiftDateYmd(today, -29)}&to=${today}`;
    } else if (period === '90d') {
      qs = `?from=${shiftDateYmd(today, -89)}&to=${today}`;
    } else if (period === 'year') {
      qs = `?from=${today.slice(0, 4)}-01-01&to=${today}`;
    }
    void getFresh(`/insights/world-map${qs}`)
      .then((res: any) => {
        if (!active) return;
        if (Array.isArray(res?.artists)) {
          setRawArtists(res.artists);
        }
        if (res?.countryState?.byArtist) {
          mergeRemoteArtistCountries(res.countryState);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [period, today]);

  // Load F56 Current Affinity snapshot when user selects the 'affinity' metric
  useEffect(() => {
    if (metric !== 'affinity') return;
    let active = true;
    void getFresh(`/insights/current-affinity?days=15&asOf=${today}`)
      .then((res: any) => {
        if (!active || !Array.isArray(res?.ranked)) return;
        const acc = new Map<string, { sum: number; count: number }>();
        for (const item of res.ranked) {
          const ar = String(item.artist || '').trim().toLocaleLowerCase();
          const score = Number(item.score);
          if (!ar || !Number.isFinite(score)) continue;
          const prev = acc.get(ar) || { sum: 0, count: 0 };
          prev.sum += score;
          prev.count += 1;
          acc.set(ar, prev);
        }
        setAffinityByArtist(acc);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [metric, today]);

  const enrichedArtists = useMemo<WorldMapArtistInput[]>(() => {
    if (metric !== 'affinity' || affinityByArtist.size === 0) return rawArtists;
    return rawArtists.map(a => {
      const aff = affinityByArtist.get(a.artist.trim().toLocaleLowerCase());
      return aff
        ? { ...a, affinitySum: aff.sum, affinitySampleCount: aff.count }
        : a;
    });
  }, [rawArtists, metric, affinityByArtist]);

  const mapData = useMemo(
    () => buildMusicWorldMap(enrichedArtists, countryState, metric),
    [enrichedArtists, countryState, metric],
  );

  const bucketByCode = useMemo(
    () => new Map(mapData.countries.map(b => [b.code, b])),
    [mapData.countries],
  );

  const filteredCountries = useMemo(() => {
    const q = search.trim().toLocaleLowerCase();
    if (!q) return mapData.countries;
    return mapData.countries.filter(
      b =>
        b.nameVi.toLocaleLowerCase().includes(q) ||
        b.nameEn.toLocaleLowerCase().includes(q) ||
        b.code.toLocaleLowerCase().includes(q) ||
        b.artists.some(a => a.artist.toLocaleLowerCase().includes(q)),
    );
  }, [mapData.countries, search]);

  const selectedBucket =
    selectedCode && selectedCode !== 'UNKNOWN'
      ? bucketByCode.get(selectedCode) || null
      : null;

  const zoomViewBox = useMemo(() => {
    const w = 1000 / zoom;
    const h = 480 / zoom;
    const x = Math.max(0, Math.min(1000 - w, (1000 - w) / 2 - pan.x));
    const y = Math.max(0, Math.min(480 - h, (480 - h) / 2 - pan.y));
    return `${x} ${y} ${w} ${h}`;
  }, [zoom, pan]);

  const focusEurope = () => {
    setZoom(3.1);
    setPan({ x: -32, y: 120 });
  };

  const resetView = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const currentEditingCode = useMemo(() => {
    if (!editingArtist) return null;
    const rec = countryState.byArtist[editingArtist.trim().toLocaleLowerCase()];
    return rec?.countryCode || null;
  }, [editingArtist, countryState]);

  return (
    <div className="world-map-view">
      {/* Coverage & Summary strip */}
      <div className="world-map-kpi-strip">
        <div className="world-map-kpi">
          <span className="world-map-kpi-label">Độ phủ quốc gia</span>
          <strong className="world-map-kpi-val num">{mapData.coveragePct}%</strong>
          <span className="world-map-kpi-sub num">
            {vn(mapData.knownPlays)}/{vn(mapData.totalPlays)} lượt
          </span>
        </div>
        <div className="world-map-kpi">
          <span className="world-map-kpi-label">Quốc gia</span>
          <strong className="world-map-kpi-val num">{vn(mapData.countries.length)}</strong>
          <span className="world-map-kpi-sub num">{vn(mapData.knownArtists)} nghệ sĩ</span>
        </div>
        <button
          type="button"
          className={'world-map-kpi clickable' + (selectedCode === 'UNKNOWN' ? ' is-active' : '')}
          onClick={() =>
            setSelectedCode(prev => (prev === 'UNKNOWN' ? null : 'UNKNOWN'))
          }
        >
          <span className="world-map-kpi-label">Chưa xác định</span>
          <strong className="world-map-kpi-val num">{vn(mapData.unknownArtists)}</strong>
          <span className="world-map-kpi-sub num">{vn(mapData.unknownPlays)} lượt ›</span>
        </button>
      </div>

      {/* Period & Metric controls */}
      <div className="world-map-controls">
        <div className="world-map-pill-row" role="tablist" aria-label="Chọn kỳ thống kê bản đồ">
          {PERIOD_OPTIONS.map(p => (
            <button
              key={p.key}
              type="button"
              role="tab"
              aria-selected={period === p.key}
              className={'memory-filter-pill' + (period === p.key ? ' is-active' : '')}
              onClick={() => setPeriod(p.key)}
            >
              {p.label}
            </button>
          ))}
        </div>
        <div className="world-map-pill-row" role="tablist" aria-label="Chọn chỉ số bản đồ">
          {METRIC_OPTIONS.map(m => (
            <button
              key={m.key}
              type="button"
              role="tab"
              aria-selected={metric === m.key}
              className={'memory-filter-pill' + (metric === m.key ? ' is-active' : '')}
              onClick={() => setMetric(m.key)}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      {pendingSync && (
        <div className="memory-sync-hint">Đang đồng bộ quốc gia nghệ sĩ lên Cloud…</div>
      )}

      {/* Side-by-side on Mac, stacked on iPhone */}
      <div className="world-map-layout">
        {/* Vector World Map */}
        <div className="world-map-canvas-card">
          <div className="world-map-zoom-bar">
            <button type="button" onClick={focusEurope} title="Phóng to Châu Âu">
              Châu Âu
            </button>
            <button
              type="button"
              onClick={() => setZoom(z => Math.min(4, Math.round((z + 0.6) * 10) / 10))}
              aria-label="Phóng to"
            >
              +
            </button>
            <button
              type="button"
              onClick={() => setZoom(z => Math.max(1, Math.round((z - 0.6) * 10) / 10))}
              aria-label="Thu nhỏ"
            >
              −
            </button>
            {zoom > 1 && (
              <button type="button" onClick={resetView}>
                Reset
              </button>
            )}
          </div>

          <svg
            className="world-map-svg"
            viewBox={zoomViewBox}
            role="img"
            aria-label="Bản đồ âm nhạc theo quốc gia xuất xứ nghệ sĩ"
          >
            <rect x="0" y="0" width="1000" height="480" fill="rgba(8, 12, 18, 0.55)" />
            {WORLD_MAP_SHAPES.map(shape => {
              const bucket = bucketByCode.get(shape.code);
              const val = bucket ? countryMetricValue(bucket, metric) : 0;
              const ratio = mapData.maxMetricValue > 0 ? val / mapData.maxMetricValue : 0;
              const isSel = selectedCode === shape.code;
              const meta = WORLD_COUNTRY_BY_CODE[shape.code];
              return (
                <path
                  key={shape.code}
                  d={shape.d}
                  fill={heatFill(ratio, isSel)}
                  stroke={isSel ? '#fff' : 'rgba(255, 255, 255, 0.22)'}
                  strokeWidth={isSel ? 1.4 / zoom : 0.6 / zoom}
                  className={'world-map-country-path' + (bucket ? ' has-data' : '')}
                  onClick={() =>
                    setSelectedCode(prev => (prev === shape.code ? null : shape.code))
                  }
                >
                  <title>
                    {meta ? `${meta.flag} ${meta.nameVi}` : shape.code}
                    {bucket ? `: ${fmtMetricVal(bucket, metric)}` : ': 0'}
                  </title>
                </path>
              );
            })}
          </svg>
          <div className="world-map-attribution">{WORLD_MAP_ATTRIBUTION}</div>
        </div>

        {/* Country Table + Drill-down */}
        <div className="world-map-table-col">
          <input
            type="search"
            className="memory-search-input"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Tìm nước hoặc nghệ sĩ..."
            aria-label="Tìm quốc gia trên bản đồ âm nhạc"
          />

          {selectedCode === 'UNKNOWN' ? (
            <div className="world-map-detail-panel">
              <div className="world-map-detail-head">
                <strong>Chưa xác định ({vn(mapData.unknownArtists)} nghệ sĩ)</strong>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  {mapData.unknown.artists.length > 0 && (
                    <button
                      type="button"
                      className="world-map-assign-btn"
                      disabled={autoBusy}
                      onClick={async () => {
                        setAutoBusy(true);
                        setAutoMsg(null);
                        try {
                          const batch = mapData.unknown.artists.slice(0, 12).map(a => a.artist);
                          const res = await autoFillArtistCountries(batch);
                          setAutoMsg(
                            res.matched.length > 0
                              ? `Đã gắn tự động ${res.matched.length}/${batch.length} nghệ sĩ từ MusicBrainz.`
                              : 'Không tìm thấy mã quốc gia xác thực cho nhóm nghệ sĩ này.',
                          );
                        } catch {
                          setAutoMsg('Không kết nối được MusicBrainz.');
                        } finally {
                          setAutoBusy(false);
                        }
                      }}
                    >
                      {autoBusy ? 'Đang tìm…' : 'Tự tìm (12)'}
                    </button>
                  )}
                  <button type="button" onClick={() => setSelectedCode(null)}>
                    Đóng
                  </button>
                </div>
              </div>
              <p className="world-map-detail-sub">
                {autoMsg || 'Chạm Tự tìm để tra cứu MusicBrainz, hoặc chọn thủ công ISO alpha-2 bên cạnh từng nghệ sĩ.'}
              </p>
              <div className="world-map-artist-list">
                {mapData.unknown.artists.slice(0, 60).map(a => (
                  <div key={a.artist} className="world-map-artist-row">
                    <button
                      type="button"
                      className="world-map-artist-name"
                      onClick={() => c.go('artist', a.artist)}
                    >
                      <strong>{a.artist}</strong>
                      <span className="num">
                        {vn(a.plays)}x · {vn(a.trackCount)} bài
                      </span>
                    </button>
                    <button
                      type="button"
                      className="world-map-assign-btn"
                      onClick={() => setEditingArtist(a.artist)}
                    >
                      + Quốc gia
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ) : selectedBucket ? (
            <div className="world-map-detail-panel">
              <div className="world-map-detail-head">
                <strong>
                  {selectedBucket.flag} {selectedBucket.nameVi} ·{' '}
                  {fmtMetricVal(selectedBucket, metric)}
                </strong>
                <button type="button" onClick={() => setSelectedCode(null)}>
                  Đóng
                </button>
              </div>
              <div className="world-map-artist-list">
                {selectedBucket.artists.map(a => (
                  <div key={a.artist} className="world-map-artist-row">
                    <button
                      type="button"
                      className="world-map-artist-name"
                      onClick={() => c.go('artist', a.artist)}
                    >
                      <strong>{a.artist}</strong>
                      <span className="num">
                        {vn(a.plays)}x · {fmtDurCompact(a.durationSeconds)} · {vn(a.trackCount)} bài
                      </span>
                    </button>
                    <button
                      type="button"
                      className="world-map-assign-btn"
                      onClick={() => setEditingArtist(a.artist)}
                    >
                      Đổi
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {loading && rawArtists.length === 0 ? (
            <div className="world-map-empty">Đang tải dữ liệu nghệ sĩ…</div>
          ) : filteredCountries.length === 0 ? (
            <div className="world-map-empty">
              Chưa có nghệ sĩ nào được gắn quốc gia. Chạm thẻ <strong>Chưa xác định</strong> ở trên để bắt đầu gắn quốc gia cho các nghệ sĩ hàng đầu của bạn.
            </div>
          ) : (
            <div className="world-map-country-rows">
              {filteredCountries.map((b, idx) => (
                <button
                  key={b.code}
                  type="button"
                  className={
                    'world-map-country-row' + (selectedCode === b.code ? ' is-active' : '')
                  }
                  onClick={() =>
                    setSelectedCode(prev => (prev === b.code ? null : b.code))
                  }
                >
                  <span className="world-map-rank num">{idx + 1}</span>
                  <span className="world-map-flag">{b.flag}</span>
                  <div className="world-map-name-col">
                    <strong>{b.nameVi}</strong>
                    <span className="num">
                      {vn(b.artistCount)} nghệ sĩ · {vn(b.trackCount)} bài
                    </span>
                  </div>
                  <strong className="world-map-metric-val num">
                    {fmtMetricVal(b, metric)}
                  </strong>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {editingArtist && (
        <ArtistCountryPickerModal
          artist={editingArtist}
          currentCode={currentEditingCode}
          onClose={() => setEditingArtist(null)}
        />
      )}
    </div>
  );
}
