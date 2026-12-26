export interface FeatureFlags {
  insights: boolean;
  memories: boolean;
}

const STORAGE_KEY = 'music-stats:feature-flags:v1';

const DEFAULT_FLAGS: FeatureFlags = {
  insights: true,
  memories: true,
};

let cachedFlags: FeatureFlags = DEFAULT_FLAGS;
let cachedRaw: string | null = null;
const listeners = new Set<() => void>();

export function readFeatureFlags(): FeatureFlags {
  if (typeof window === 'undefined') return DEFAULT_FLAGS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === cachedRaw) return cachedFlags;
    cachedRaw = raw;
    if (!raw) {
      cachedFlags = DEFAULT_FLAGS;
      return cachedFlags;
    }
    const parsed = JSON.parse(raw);
    cachedFlags = {
      insights: parsed?.insights !== false,
      memories: parsed?.memories !== false,
    };
    return cachedFlags;
  } catch {
    return DEFAULT_FLAGS;
  }
}

export function setFeatureFlags(patch: Partial<FeatureFlags>): FeatureFlags {
  const next: FeatureFlags = { ...readFeatureFlags(), ...patch };
  cachedFlags = next;
  if (typeof window !== 'undefined') {
    try {
      const raw = JSON.stringify(next);
      cachedRaw = raw;
      window.localStorage.setItem(STORAGE_KEY, raw);
    } catch {}
  }
  listeners.forEach(fn => fn());
  return next;
}

export function subscribeFeatureFlags(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
