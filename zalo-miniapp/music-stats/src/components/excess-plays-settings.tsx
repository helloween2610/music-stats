import { useEffect, useState } from 'react';
import { getFresh, postJson, refreshServerData } from '@/lib/api';
import type { Ctx } from '@/vm';

export interface ExcessPlayRow {
  trackId: string;
  direction?: 'higher' | 'lower';
  title: string;
  artist: string;
  album: string;
  base24: number;
  playsSince: number;
  appRaw: number;
  applePlays: number;
  diff: number;
  countSyncRows: number;
  lastPlayDate: string | null;
}

export function ExcessPlaysSettings({
  c,
  notify,
  embedded = false,
}: {
  c: Ctx;
  notify: (msg: string) => void;
  embedded?: boolean;
}) {
  const [rows, setRows] = useState<ExcessPlayRow[] | null>(null);
  const [error, setError] = useState(false);
  const [open, setOpen] = useState(true);
  const [query, setQuery] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [amounts, setAmounts] = useState<Record<string, number>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setError(false);
    getFresh('/settings/excess-plays')
      .then((result) => {
        if (!Array.isArray(result?.rows)) throw new Error('invalid excess plays');
        if (active) setRows(result.rows);
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, [attempt]);

  const getAmount = (r: ExcessPlayRow) => {
    const raw = amounts[r.trackId];
    if (!Number.isInteger(raw) || raw < 1) return r.diff;
    return Math.min(r.diff, Math.max(1, raw));
  };

  const setTrackAmount = (r: ExcessPlayRow, next: number) => {
    const clamped = Math.min(r.diff, Math.max(1, Math.round(next)));
    setAmounts((prev) => ({ ...prev, [r.trackId]: clamped }));
  };

  const handleAdjust = async (r: ExcessPlayRow) => {
    if (busyId) return;
    const isLower = r.direction === 'lower';
    const amount = getAmount(r);
    setBusyId(r.trackId);
    try {
      const endpoint = isLower ? '/settings/excess-plays/add' : '/settings/excess-plays/reduce';
      const res = await postJson(endpoint, {
        trackId: r.trackId,
        amount,
      });
      const data = res?.data;
      if (!data?.ok) throw new Error(data?.error || 'adjust_failed');
      setRows((prev) =>
        (prev || [])
          .map((item) =>
            item.trackId === r.trackId
              ? {
                  ...item,
                  appRaw: Number(data.appRawAfter ?? (isLower ? item.appRaw + amount : item.appRaw - amount)),
                  playsSince: isLower ? item.playsSince : Math.max(0, item.playsSince - amount),
                  diff: Number(data.diffAfter ?? Math.max(0, item.diff - amount)),
                }
              : item,
          )
          .filter((item) => item.diff > 0),
      );
      setAmounts((prev) => {
        const next = { ...prev };
        delete next[r.trackId];
        return next;
      });
      notify(
        isLower
          ? `Đã cộng ${data.added} lượt nền cho "${r.title}"`
          : `Đã giảm ${data.reduced} lượt gốc của "${r.title}"`,
      );
      void refreshServerData();
    } catch (e: any) {
      notify(`Không điều chỉnh được lượt phát: ${e?.message || 'Lỗi mạng'}`);
    } finally {
      setBusyId(null);
    }
  };

  const handleIgnore = async (r: ExcessPlayRow) => {
    if (busyId) return;
    setBusyId(r.trackId);
    try {
      const res = await postJson('/settings/excess-plays/ignore', {
        trackId: r.trackId,
        ignored: true,
      });
      if (!res?.data?.ok) throw new Error(res?.data?.error || 'ignore_failed');
      setRows((prev) => (prev || []).filter((item) => item.trackId !== r.trackId));
      notify(`Đã bỏ qua "${r.title}" khỏi danh sách`);
    } catch (e: any) {
      notify(`Không bỏ qua được: ${e?.message || 'Lỗi mạng'}`);
    } finally {
      setBusyId(null);
    }
  };

  const needle = query.trim().normalize('NFC').toLocaleLowerCase('vi');
  const visible = (rows || []).filter((r) =>
    [r.title, r.artist, r.album]
      .join(' ')
      .normalize('NFC')
      .toLocaleLowerCase('vi')
      .includes(needle),
  );

  const body = (
    <>
      {error && (
        <div className="song-merge-status sub13" role="status">
          Chưa tải được danh sách.{' '}
          <button type="button" className="discovery-action" onClick={() => setAttempt((n) => n + 1)}>
            Thử lại
          </button>
        </div>
      )}
      {open && (
        <>
          {!rows && !error && (
            <div className="song-merge-status sub13" role="status">
              Đang tải…
            </div>
          )}
          {!!rows?.length && (
            <input
              className="song-merge-search"
              aria-label="Tìm bài lệch lượt phát với Apple Music"
              placeholder="Tìm bài hát, nghệ sĩ"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          )}
          {rows && visible.length === 0 && (
            <div className="song-merge-status sub13">
              {rows.length ? 'Không tìm thấy bài phù hợp.' : 'Tất cả bài đều đang khớp với Apple Music.'}
            </div>
          )}
          {visible.map((r) => {
            const isLower = r.direction === 'lower';
            const amount = getAmount(r);
            const isBusy = busyId === r.trackId;
            return (
              <div key={`${r.direction || 'higher'}:${r.trackId}`} className="excess-play-row">
                <button
                  type="button"
                  className="excess-play-info"
                  onClick={() => c.go('song', r.trackId)}
                  aria-label={`Mở bài hát: ${r.title} · ${r.artist}`}
                >
                  <strong className="excess-play-title">{r.title}</strong>
                  <small className="t3">{[r.artist, r.album].filter(Boolean).join(' · ')}</small>
                  <div className="excess-play-stats num">
                    <span className={isLower ? 't3' : 'excess-play-higher-side'}>
                      App {isLower ? r.appRaw : r.playsSince}x
                    </span>
                    <span className="excess-play-op" aria-hidden="true">{isLower ? '<' : '>'}</span>
                    <span className={isLower ? 'excess-play-lower-side' : 't3'}>
                      Apple {r.applePlays}x
                    </span>
                    <span className={`excess-play-diff${isLower ? ' is-lower' : ''}`}>
                      {isLower ? `Apple +${r.diff}` : `App +${r.diff}`}
                    </span>
                  </div>
                </button>
                <div className="excess-play-actions">
                  <div className="excess-play-stepper" role="group" aria-label={`Số lượt muốn ${isLower ? 'cộng' : 'giảm'} cho ${r.title}`}>
                    <button
                      type="button"
                      disabled={isBusy || amount <= 1}
                      onClick={() => setTrackAmount(r, amount - 1)}
                      aria-label="Giảm 1"
                    >
                      −
                    </button>
                    <input
                      type="number"
                      className="num"
                      min={1}
                      max={r.diff}
                      value={amount}
                      disabled={isBusy}
                      aria-label={`Số lượt cần ${isLower ? 'cộng' : 'giảm'}`}
                      onChange={(e) => {
                        const v = parseInt(e.target.value, 10);
                        if (Number.isFinite(v)) setTrackAmount(r, v);
                      }}
                    />
                    <button
                      type="button"
                      disabled={isBusy || amount >= r.diff}
                      onClick={() => setTrackAmount(r, amount + 1)}
                      aria-label="Tăng 1"
                    >
                      +
                    </button>
                  </div>
                  <div className="excess-play-btns">
                    <button
                      type="button"
                      className="excess-play-ignore"
                      disabled={isBusy || !!busyId}
                      onClick={() => handleIgnore(r)}
                    >
                      Bỏ qua
                    </button>
                    <button
                      type="button"
                      className={`excess-play-apply${isLower ? ' is-add' : ''}`}
                      disabled={isBusy || !!busyId}
                      onClick={() => handleAdjust(r)}
                    >
                      {isBusy ? 'Đang xử lý…' : isLower ? `Cộng ${amount}` : `Giảm ${amount}`}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </>
      )}
    </>
  );

  if (embedded) {
    return (
      <div className="data-sub-section">
        <button
          type="button"
          className="data-sub-toggle"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <span>Lệch lượt phát với Apple Music</span>
          <b className="num">{rows?.length ?? '—'}</b>
          <i aria-hidden="true">{open ? '⌃' : '⌄'}</i>
        </button>
        {body}
      </div>
    );
  }

  return (
    <>
      <button
        type="button"
        className="cap song-merge-heading"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span>Lệch lượt phát với Apple Music</span>
        <b>{rows?.length ?? '—'}</b>
        <i aria-hidden="true">{open ? '⌃' : '⌄'}</i>
      </button>
      <div className="group song-merge-settings">{body}</div>
    </>
  );
}
