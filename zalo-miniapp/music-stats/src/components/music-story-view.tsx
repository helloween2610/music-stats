import { useEffect, useMemo, useState } from 'react';
import type {
  MusicStoryResult,
  SavedMusicStory,
  StoryFact,
  StoryPeriodKind,
} from '../../../../shared/music-story';
import { getFresh } from '@/lib/api';
import { vn, vnToday } from '@/lib/fmt';
import {
  deleteSavedStory,
  restoreSavedStory,
  saveMusicStorySnapshot,
  useSavedStoriesStore,
} from '@/lib/saved-stories-store';
import type { Ctx, VM } from '@/vm';

function defaultKeyFor(kind: StoryPeriodKind, today: string): string {
  if (kind === 'month') return today.slice(0, 7);
  if (kind === 'quarter') {
    const q = Math.ceil(Number(today.slice(5, 7)) / 3);
    return `${today.slice(0, 4)}-Q${q}`;
  }
  return today.slice(0, 4);
}

function stepPeriodKey(kind: StoryPeriodKind, key: string, delta: number): string {
  if (kind === 'month') {
    const [y, m] = key.split('-').map(Number);
    const d = new Date(Date.UTC(y || 2026, (m || 1) - 1 + delta, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  }
  if (kind === 'quarter') {
    const m = /^(\d{4})-Q([1-4])$/.exec(key);
    const y = Number(m?.[1] || 2026);
    const q = Number(m?.[2] || 1);
    const idx = y * 4 + (q - 1) + delta;
    const ny = Math.floor(idx / 4);
    const nq = ((idx % 4) + 4) % 4 + 1;
    return `${ny}-Q${nq}`;
  }
  return String((Number(key) || 2026) + delta);
}

function fmtShort(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  return m ? `${Number(m[3])}/${Number(m[2])}/${m[1]}` : ymd;
}

export function MusicStoryView({
  vm,
  c,
  embeddedKind,
  embeddedKey,
}: {
  vm: VM;
  c: Ctx;
  embeddedKind?: StoryPeriodKind;
  embeddedKey?: string;
}) {
  const isEmbedded = Boolean(embeddedKind && embeddedKey);
  const today = vnToday();
  const [kind, setKind] = useState<StoryPeriodKind>(embeddedKind || 'month');
  const [periodKey, setPeriodKey] = useState<string>(() => embeddedKey || defaultKeyFor(embeddedKind || 'month', today));
  const [story, setStory] = useState<MusicStoryResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [noteDraft, setNoteDraft] = useState('');
  const [justSaved, setJustSaved] = useState(false);
  const [undoStory, setUndoStory] = useState<SavedMusicStory | null>(null);

  const effectiveKind = embeddedKind || kind;
  const effectiveKey = embeddedKey || periodKey;

  const { state: savedState, pendingSync } = useSavedStoriesStore();

  const maxKey = useMemo(() => defaultKeyFor(effectiveKind, today), [effectiveKind, today]);
  const canStepForward = effectiveKey < maxKey;

  useEffect(() => {
    let active = true;
    setLoading(true);
    setJustSaved(false);
    void getFresh(`/memories/story?kind=${effectiveKind}&key=${encodeURIComponent(effectiveKey)}`)
      .then((res: any) => {
        if (active && res?.paragraphs) setStory(res as MusicStoryResult);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [effectiveKind, effectiveKey]);

  const savedList = useMemo(
    () =>
      Object.values(savedState.byId || {})
        .filter(s => s && !s.deletedAt)
        .sort((a, b) => b.savedAt.localeCompare(a.savedAt)),
    [savedState.byId],
  );

  const factById = useMemo(() => {
    const map = new Map<string, StoryFact>();
    for (const f of story?.facts || []) map.set(f.id, f);
    return map;
  }, [story]);

  const openFact = (fact: StoryFact) => {
    const { page, id } = fact.sourceRoute;
    if (page === 'artist' && id) c.go('artist', id);
    else if (page === 'song' && id) c.go('song', id);
    else if (page === 'dayReplay') c.go('dayReplay', id || 'calendar');
  };

  const handleSave = () => {
    if (!story) return;
    saveMusicStorySnapshot(story, noteDraft);
    setNoteDraft('');
    setJustSaved(true);
  };

  return (
    <div className={'story-view' + (isEmbedded ? ' is-embedded' : '')}>
      {/* Period kind & stepper (hidden when embedded in Overview Month/Year) */}
      {!isEmbedded && (
        <div className="story-toolbar">
        <div className="world-map-pill-row" role="tablist" aria-label="Loại kỳ tổng kết">
          {(
            [
              ['month', 'Tháng'],
              ['quarter', 'Quý'],
              ['year', 'Năm'],
            ] as Array<[StoryPeriodKind, string]>
          ).map(([k, lbl]) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={kind === k}
              className={'memory-filter-pill' + (kind === k ? ' is-active' : '')}
              onClick={() => {
                setKind(k);
                setPeriodKey(defaultKeyFor(k, today));
              }}
            >
              {lbl}
            </button>
          ))}
        </div>

        <div className="story-stepper">
          <button
            type="button"
            aria-label="Kỳ trước"
            onClick={() => setPeriodKey(prev => stepPeriodKey(kind, prev, -1))}
          >
            ‹
          </button>
          <strong className="num">{periodKey}</strong>
          <button
            type="button"
            aria-label="Kỳ sau"
            disabled={!canStepForward}
            onClick={() => canStepForward && setPeriodKey(prev => stepPeriodKey(kind, prev, 1))}
          >
            ›
          </button>
        </div>
      </div>
      )}

      {loading && !story ? (
        <div className="world-map-empty">Đang tổng hợp câu chuyện âm nhạc…</div>
      ) : !story ? (
        <div className="world-map-empty">Chưa có dữ liệu cho kỳ này.</div>
      ) : (
        <article className="story-card">
          <div className="story-card-head">
            <div>
              <h3 className="story-title">{story.title}</h3>
              <div className="story-range-meta num">
                {fmtShort(story.from)} – {fmtShort(story.to)}
                {story.compareFrom && story.compareTo
                  ? ` · So với ${fmtShort(story.compareFrom)} – ${fmtShort(story.compareTo)}`
                  : ''}
              </div>
            </div>
            {story.isProvisional && <span className="story-prov-badge">Tạm tính</span>}
          </div>

          <div className="story-paragraphs">
            {story.paragraphs.map((p, idx) => (
              <div key={idx} className="story-para-block">
                <p>{p.text}</p>
                <div className="story-fact-chips">
                  {p.factIds.map(fid => {
                    const f = factById.get(fid);
                    if (!f) return null;
                    return (
                      <button
                        key={fid}
                        type="button"
                        className="story-fact-chip"
                        onClick={() => openFact(f)}
                        title={`Mở nguồn dữ liệu (${f.id})`}
                      >
                        {f.label} ›
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          <div className="story-save-box">
            <input
              type="text"
              className="memory-search-input"
              value={noteDraft}
              onChange={e => setNoteDraft(e.target.value)}
              placeholder="Thêm ghi chú cá nhân cho bản tổng kết này (tùy chọn)..."
            />
            <button type="button" className="memory-create-btn" onClick={handleSave}>
              {justSaved ? '✓ Đã lưu' : 'Lưu vào Memories'}
            </button>
          </div>
        </article>
      )}

      {pendingSync && (
        <div className="memory-sync-hint">Đang đồng bộ bản tổng kết lên Cloud…</div>
      )}

      {undoStory && (
        <div className="emotion-undo-bar memory-undo-bar">
          <span>Đã xóa bản lưu “{undoStory.title}”</span>
          <button
            type="button"
            onClick={() => {
              restoreSavedStory(undoStory);
              setUndoStory(null);
            }}
          >
            Hoàn tác
          </button>
        </div>
      )}

      {!isEmbedded && savedList.length > 0 && (
        <section className="story-saved-section">
          <div className="story-sub-heading">
            Bản tổng kết đã lưu ({vn(savedList.length)}) · Bất biến theo thời điểm lưu
          </div>
          <div className="story-saved-list">
            {savedList.map(item => (
              <article key={item.id} className="memory-anchor-card">
                <div className="memory-anchor-head">
                  <div className="memory-anchor-title-col">
                    <strong className="memory-anchor-title">{item.title}</strong>
                    <span className="memory-anchor-date num">
                      Lưu {fmtShort(item.savedAt.slice(0, 10))} · {item.templateVersion}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="memory-icon-btn danger"
                    aria-label={`Xóa ${item.title}`}
                    onClick={() => {
                      const prev = deleteSavedStory(item.id);
                      if (prev) setUndoStory(prev);
                    }}
                  >
                    ✕
                  </button>
                </div>
                {item.note && <div className="story-saved-note">“{item.note}”</div>}
                {item.paragraphs.map((p, idx) => (
                  <p key={idx} className="memory-anchor-body">
                    {p.text}
                  </p>
                ))}
              </article>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
