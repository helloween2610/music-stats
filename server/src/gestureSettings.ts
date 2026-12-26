export type GestureSettings = {
  preferences: Record<string, string>;
  updatedAt?: string;
};

export const GESTURE_SETTINGS_KEY = "gesture_preferences_v1";

const GLOBAL_ACTIONS = new Set([
  "none", "today", "player", "back", "next", "previous", "playpause", "repeat", "shuffle", "lyrics",
  "search", "notifications", "page-switcher", "gesture-summary", "refresh-server", "current-artist",
  "current-album", "current-playlists", "loved-playlists", "best-albums", "settings",
  ...[
    "today", "recent", "trend", "overview", "releases", "playlists", "settings", "top-playlists", "top100",
    "artists", "release-years", "saved-releases", "trend-month", "trend-year", "last-month", "this-month",
    "this-year", "all-time", "library", "unmatched", "rules", "rising", "notifications", "search", "player",
  ].map((page) => `page:${page}`),
]);

const ITEM_ACTIONS = new Set([
  "item-none", "item-play-next", "item-play-after", "item-play-last", "item-play-from-here", "item-open-menu",
  "item-go-artist", "item-go-album", "item-view-playlists", "item-open-music", "item-delete-queue", "item-clear-queue",
]);

const GLOBAL_IDS = new Set([
  "short_diagonal_swipe", "draw_b", "draw_c", "draw_o", "draw_p", "draw_s", "draw_z", "rotate_cw", "rotate_ccw",
  "two_finger_pinch", "two_finger_spread", "two_finger_swipe_north", "two_finger_swipe_south",
  "two_finger_swipe_east", "two_finger_swipe_west", "two_finger_swipe_northeast",
  "two_finger_swipe_northwest", "two_finger_swipe_southeast", "two_finger_swipe_southwest",
  "multiswipe_east_west", "multiswipe_west_east", "multiswipe_north_south", "multiswipe_south_north",
]);

const ITEM_IDS = new Set([
  "multiswipe_east_north", "multiswipe_east_south", "multiswipe_west_north", "multiswipe_west_south",
  "multiswipe_north_east", "multiswipe_north_east_north", "multiswipe_north_west",
  "multiswipe_south_east", "multiswipe_south_west",
]);

export function normalizeGestureSettings(value: unknown): GestureSettings | null {
  if (!value || typeof value !== "object") return null;
  const body = value as Record<string, unknown>;
  const source = body.preferences && typeof body.preferences === "object"
    ? body.preferences as Record<string, unknown>
    : body;
  const preferences: Record<string, string> = {};
  for (const [id, action] of Object.entries(source)) {
    if (typeof action !== "string") continue;
    if (GLOBAL_IDS.has(id) && GLOBAL_ACTIONS.has(action)) preferences[id] = action;
    if (ITEM_IDS.has(id) && ITEM_ACTIONS.has(action)) preferences[id] = action;
  }
  return {
    preferences,
    updatedAt: typeof body.updatedAt === "string" ? body.updatedAt : undefined,
  };
}

export async function getGestureSettings(db: D1Database): Promise<GestureSettings | null> {
  const row = await db.prepare("SELECT value FROM settings WHERE key=?1")
    .bind(GESTURE_SETTINGS_KEY).first<{ value: string }>();
  if (!row?.value) return null;
  try {
    return normalizeGestureSettings(JSON.parse(row.value));
  } catch {
    return null;
  }
}

export async function saveGestureSettings(db: D1Database, input: unknown): Promise<GestureSettings> {
  const normalized = normalizeGestureSettings(input) || { preferences: {} };
  const settings: GestureSettings = {
    preferences: normalized.preferences,
    updatedAt: new Date().toISOString(),
  };
  await db.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES(?1,?2)")
    .bind(GESTURE_SETTINGS_KEY, JSON.stringify(settings)).run();
  return settings;
}
