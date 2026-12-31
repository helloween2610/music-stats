import { useState, useSyncExternalStore } from 'react';
import { playSectionFromHereInNativeApp } from '@/lib/ios-bridge';
import { nativePlayerSnapshot } from '@/lib/native-player';
import { runQueueReplacement } from '@/lib/queue-replacement';
import {
  deleteSavedQueue,
  savedQueuesSnapshot,
  subscribeSavedQueues,
  toNativeQueueItems,
  type SavedQueueSnapshot,
} from '@/lib/saved-queues';
import { vn } from '@/lib/fmt';

function formatSavedTime(ts: number): string {
  try {
    const d = new Date(ts);
    const now = new Date();
    const hm = d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false });
    if (d.toDateString() === now.toDateString()) return hm;
    return `${d.getDate()}/${d.getMonth() + 1} · ${hm}`;
  } catch {
    return '';
  }
}

export function SavedQueuesSection() {
  const queues = useSyncExternalStore(subscribeSavedQueues, savedQueuesSnapshot, savedQueuesSnapshot);
  const [open, setOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  if (queues.length === 0) return null;

  const resumeQueue = async (sq: SavedQueueSnapshot) => {
    if (busyId) return;
    const totalSec = sq.items.reduce((sum, it) => sum + Math.max(0, Number(it.duration || 0)), 0);
    await runQueueReplacement(nativePlayerSnapshot().state, () => {
      setBusyId(sq.id);
      void playSectionFromHereInNativeApp(
        toNativeQueueItems(sq),
        0,
        'play',
        undefined,
        false,
        undefined,
        false,
        undefined,
        sq.title,
      ).then(ok => {
        if (ok) deleteSavedQueue(sq.id);
      }).finally(() => setBusyId(null));
    }, {
      title: sq.title || 'Queue cũ',
      trackCount: sq.items.length,
      durationSec: totalSec || undefined,
      previewTracks: sq.items.length > 1
        ? sq.items.slice(0, 5).map(it => ({ title: it.title, artist: it.artist }))
        : undefined,
    });
  };

  return (
    <div className="saved-queues-section">
      <button
        type="button"
        className="saved-queues-head"
        aria-expanded={open}
        onClick={() => setOpen(v => !v)}
      >
        <span>Queue cũ <small className="num">({vn(queues[0].items.length)} bài)</small></span>
        <span className={'saved-queues-chevron' + (open ? ' is-open' : '')} aria-hidden="true">⌄</span>
      </button>
      {open && (
        <div className="saved-queues-list">
          {queues.map(sq => {
            const first = sq.items[0];
            return (
              <div key={sq.id} className="saved-queue-row">
                <div className="saved-queue-copy">
                  <strong className="ell">{sq.title}</strong>
                  <span className="t3 num ell">
                    {vn(sq.items.length)} bài · {formatSavedTime(sq.savedAt)}
                    {first ? ` · ${first.title}` : ''}
                  </span>
                </div>
                <div className="saved-queue-actions">
                  <button
                    type="button"
                    className="saved-queue-play"
                    disabled={busyId === sq.id}
                    aria-label={`Phát lại ${sq.title}`}
                    title="Phát lại queue này"
                    onClick={() => void resumeQueue(sq)}
                  >
                    ▶
                  </button>
                  <button
                    type="button"
                    className="saved-queue-del"
                    aria-label={`Xóa ${sq.title}`}
                    title="Xóa"
                    onClick={() => deleteSavedQueue(sq.id)}
                  >
                    ×
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
