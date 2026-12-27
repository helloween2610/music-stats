import { useState } from 'react';
import { EmotionalMemoriesView } from '@/components/emotional-tags-view';
import { MemoryAnchorsView } from '@/components/memory-anchors-view';
import { VALID_EMOTIONAL_TAG_KEYS, type EmotionalTagKey } from '../../../../shared/emotional-tags';
import type { Ctx, VM } from '@/vm';

type MemoriesTab = 'anchors' | 'emotions';

export function MemoriesScreen({ vm, c }: { vm: VM; c: Ctx }) {
  const initialTag =
    typeof c.id === 'string' && VALID_EMOTIONAL_TAG_KEYS.has(c.id)
      ? (c.id as EmotionalTagKey)
      : undefined;

  const [tab, setTab] = useState<MemoriesTab>(() =>
    initialTag || c.id === 'emotions' ? 'emotions' : 'anchors',
  );

  return (
    <div className="day-replay-screen memories-screen">
      <div className="settings-tabs memories-settings-tabs" role="tablist" aria-label="Khu vực Memories">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'anchors'}
          aria-pressed={tab === 'anchors'}
          className={tab === 'anchors' ? 'on' : ''}
          onClick={() => setTab('anchors')}
        >
          Ký ức
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'emotions'}
          aria-pressed={tab === 'emotions'}
          className={tab === 'emotions' ? 'on' : ''}
          onClick={() => setTab('emotions')}
        >
          Cảm xúc
        </button>
      </div>

      {tab === 'anchors' ? (
        <MemoryAnchorsView vm={vm} c={c} />
      ) : (
        <EmotionalMemoriesView vm={vm} c={c} initialTag={initialTag} />
      )}
    </div>
  );
}

export default MemoriesScreen;
