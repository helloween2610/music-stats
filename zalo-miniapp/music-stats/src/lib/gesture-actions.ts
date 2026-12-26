// Pure action definitions shared with Mac trackpad; no storage or startup effects.
export type GestureAction =
  | 'none'
  | 'today'
  | 'player'
  | 'back'
  | 'next'
  | 'previous'
  | 'playpause'
  | 'repeat'
  | 'shuffle'
  | 'lyrics'
  | 'search'
  | 'notifications'
  | 'page-switcher'
  | 'gesture-summary'
  | 'refresh-server'
  | 'current-artist'
  | 'current-album'
  | 'current-playlists'
  | 'loved-playlists'
  | 'best-albums'
  | 'settings'
  | `page:${GesturePage}`;

export type GestureItemAction =
  | 'item-none'
  | 'item-play-next'
  | 'item-play-after'
  | 'item-play-last'
  | 'item-play-from-here'
  | 'item-open-menu'
  | 'item-go-artist'
  | 'item-go-album'
  | 'item-view-playlists'
  | 'item-open-music'
  | 'item-delete-queue'
  | 'item-clear-queue';

export type GesturePage =
  | 'today' | 'recent' | 'trend' | 'overview' | 'releases' | 'playlists' | 'settings'
  | 'top-playlists' | 'top100' | 'artists' | 'release-years' | 'saved-releases'
  | 'trend-month' | 'trend-year' | 'last-month' | 'this-month' | 'this-year' | 'all-time'
  | 'library' | 'unmatched' | 'rules' | 'rising' | 'notifications' | 'search' | 'player';

export type GestureId =
  | 'short_diagonal_swipe'
  | 'draw_c'
  | 'draw_o'
  | 'draw_s'
  | 'draw_p'
  | 'draw_z'
  | 'draw_b'
  | 'rotate_cw'
  | 'rotate_ccw'
  | 'two_finger_pinch'
  | 'two_finger_spread'
  | `two_finger_swipe_${'north' | 'south' | 'east' | 'west' | 'northeast' | 'northwest' | 'southeast' | 'southwest'}`
  | `multiswipe_${'east_west' | 'west_east' | 'east_north' | 'east_south' | 'west_north' | 'west_south' | 'north_east' | 'north_west' | 'north_south' | 'south_east' | 'south_west' | 'south_north' | 'north_east_north'}`;

export type GestureDefinition = {
  id: GestureId;
  group: 'special' | 'two-finger' | 'draw' | 'multiswipe-global' | 'multiswipe-item';
  label: string;
  hint: string;
  scope?: 'global' | 'item';
};

export const GESTURE_ACTIONS: { value: GestureAction; label: string }[] = [
  { value: 'none', label: 'Không dùng' },
  { value: 'today', label: 'Về Hôm nay' },
  { value: 'player', label: 'Mở Now Playing' },
  { value: 'back', label: 'Quay lại' },
  { value: 'next', label: 'Bài tiếp theo' },
  { value: 'previous', label: 'Bài trước' },
  { value: 'playpause', label: 'Phát / tạm dừng' },
  { value: 'repeat', label: 'Đổi chế độ lặp' },
  { value: 'shuffle', label: 'Đổi phát ngẫu nhiên' },
  { value: 'lyrics', label: 'Hiện / ẩn lyrics' },
  { value: 'search', label: 'Mở tìm kiếm' },
  { value: 'notifications', label: 'Mở thông báo' },
  { value: 'page-switcher', label: 'Mở danh sách trang' },
  { value: 'gesture-summary', label: 'Xem gesture đã gán' },
  { value: 'refresh-server', label: 'Cập nhật dữ liệu từ server' },
  { value: 'current-artist', label: 'Mở nghệ sĩ đang phát' },
  { value: 'current-album', label: 'Mở album đang phát' },
  { value: 'current-playlists', label: 'Playlist chứa bài đang phát' },
  { value: 'loved-playlists', label: 'Mở danh sách Loved playlist' },
  { value: 'best-albums', label: 'Mở danh sách Best album' },
  { value: 'settings', label: 'Mở Cài đặt' },
  ...([
    ['today', 'Hôm nay'], ['recent', 'Vừa nghe'], ['trend', 'Diễn biến'], ['overview', 'All time'],
    ['releases', 'Sắp ra mắt'], ['playlists', 'Playlist'], ['top-playlists', 'Top Playlist'],
    ['top100', 'Top 100 Song'], ['artists', 'Top Artist'], ['release-years', 'Năm phát hành'],
    ['saved-releases', 'Saved'], ['trend-month', 'Trend tháng'], ['trend-year', 'Trend năm'],
    ['last-month', 'All time tháng trước'], ['this-month', 'All time tháng này'],
    ['this-year', 'All time năm nay'], ['all-time', 'All time tổng'], ['library', 'Thư viện'],
    ['unmatched', 'Bài chưa khớp'], ['rules', 'Quy tắc thay thế'], ['rising', 'Bài đang lên hạng'],
    ['notifications', 'Thông báo'], ['search', 'Tìm kiếm'], ['player', 'Now Playing'],
  ] as [GesturePage, string][]).map(([page, label]) => ({ value: `page:${page}` as const, label: `Mở ${label}` })),
];

export const GESTURE_ITEM_ACTIONS: { value: GestureItemAction; label: string }[] = [
  { value: 'item-none', label: 'Không dùng' },
  { value: 'item-play-next', label: 'Phát kế tiếp' },
  { value: 'item-play-after', label: 'Phát sau các bài đã thêm' },
  { value: 'item-play-last', label: 'Phát cuối hàng chờ' },
  { value: 'item-play-from-here', label: 'Phát từ bài này' },
  { value: 'item-open-menu', label: 'Mở menu của bài / item' },
  { value: 'item-go-artist', label: 'Mở nghệ sĩ' },
  { value: 'item-go-album', label: 'Mở album' },
  { value: 'item-view-playlists', label: 'Xem playlist chứa bài' },
  { value: 'item-open-music', label: 'Open in Music' },
  { value: 'item-delete-queue', label: 'Xóa bài này khỏi queue' },
  { value: 'item-clear-queue', label: 'Xóa các bài sắp tới khỏi queue' },
];

export const GESTURE_DEFINITIONS: GestureDefinition[] = [
  { id: 'short_diagonal_swipe', group: 'special', label: 'Vuốt chéo ngắn', hint: 'Một ngón, quãng ngắn theo đường chéo' },
  { id: 'rotate_cw', group: 'two-finger', label: '↻', hint: 'Đặt hai ngón lên màn hình rồi xoay theo chiều kim đồng hồ' },
  { id: 'rotate_ccw', group: 'two-finger', label: '↺', hint: 'Đặt hai ngón lên màn hình rồi xoay ngược chiều kim đồng hồ' },
  { id: 'two_finger_swipe_north', group: 'two-finger', label: '↑↑', hint: 'Vuốt hai ngón từ dưới lên' },
  { id: 'two_finger_swipe_south', group: 'two-finger', label: '↓↓', hint: 'Vuốt hai ngón từ trên xuống' },
  { id: 'two_finger_swipe_west', group: 'two-finger', label: '←←', hint: 'Vuốt hai ngón sang trái' },
  { id: 'two_finger_swipe_east', group: 'two-finger', label: '→→', hint: 'Vuốt hai ngón sang phải' },
  { id: 'two_finger_swipe_northeast', group: 'two-finger', label: '↗↗', hint: 'Vuốt hai ngón chéo lên phải' },
  { id: 'two_finger_swipe_northwest', group: 'two-finger', label: '↖↖', hint: 'Vuốt hai ngón chéo lên trái' },
  { id: 'two_finger_swipe_southeast', group: 'two-finger', label: '↘↘', hint: 'Vuốt hai ngón chéo xuống phải' },
  { id: 'two_finger_swipe_southwest', group: 'two-finger', label: '↙↙', hint: 'Vuốt hai ngón chéo xuống trái' },
  { id: 'two_finger_pinch', group: 'two-finger', label: '→←', hint: 'Chụm hai ngón lại gần nhau' },
  { id: 'two_finger_spread', group: 'two-finger', label: '←→', hint: 'Tách hai ngón ra xa nhau' },
  { id: 'draw_b', group: 'draw', label: 'B', hint: 'Nhấn giữ rồi vẽ chữ B bằng một nét' },
  { id: 'draw_c', group: 'draw', label: 'C', hint: 'Nhấn giữ rồi vẽ chữ C liên tục' },
  { id: 'draw_o', group: 'draw', label: 'O', hint: 'Nhấn giữ rồi vẽ một vòng kín' },
  { id: 'draw_p', group: 'draw', label: 'P', hint: 'Nhấn giữ rồi vẽ chữ P bằng một nét' },
  { id: 'draw_s', group: 'draw', label: 'S', hint: 'Nhấn giữ rồi vẽ chữ S liên tục' },
  { id: 'draw_z', group: 'draw', label: 'Z', hint: 'Nhấn giữ rồi vẽ chữ Z bằng một nét' },
  { id: 'multiswipe_east_west', group: 'multiswipe-global', label: '→ ←', hint: 'Nhấn giữ rồi vuốt liên tục trên toàn app', scope: 'global' },
  { id: 'multiswipe_west_east', group: 'multiswipe-global', label: '← →', hint: 'Nhấn giữ rồi vuốt liên tục trên toàn app', scope: 'global' },
  { id: 'multiswipe_north_south', group: 'multiswipe-global', label: '↑ ↓', hint: 'Nhấn giữ rồi vuốt liên tục trên toàn app', scope: 'global' },
  { id: 'multiswipe_south_north', group: 'multiswipe-global', label: '↓ ↑', hint: 'Nhấn giữ rồi vuốt liên tục trên toàn app', scope: 'global' },
  { id: 'multiswipe_east_north', group: 'multiswipe-item', label: '→ ↑', hint: 'Nhấn giữ rồi vuốt liên tục trên item bắt đầu', scope: 'item' },
  { id: 'multiswipe_east_south', group: 'multiswipe-item', label: '→ ↓', hint: 'Nhấn giữ rồi vuốt liên tục trên item bắt đầu', scope: 'item' },
  { id: 'multiswipe_west_north', group: 'multiswipe-item', label: '← ↑', hint: 'Nhấn giữ rồi vuốt liên tục trên item bắt đầu', scope: 'item' },
  { id: 'multiswipe_west_south', group: 'multiswipe-item', label: '← ↓', hint: 'Nhấn giữ rồi vuốt liên tục trên item bắt đầu', scope: 'item' },
  { id: 'multiswipe_north_east', group: 'multiswipe-item', label: '↑ →', hint: 'Nhấn giữ rồi vuốt liên tục trên item bắt đầu', scope: 'item' },
  { id: 'multiswipe_north_east_north', group: 'multiswipe-item', label: '↑ → ↑', hint: 'Nhấn giữ rồi vuốt liên tục trên item bắt đầu', scope: 'item' },
  { id: 'multiswipe_north_west', group: 'multiswipe-item', label: '↑ ←', hint: 'Nhấn giữ rồi vuốt liên tục trên item bắt đầu', scope: 'item' },
  { id: 'multiswipe_south_east', group: 'multiswipe-item', label: '↓ →', hint: 'Nhấn giữ rồi vuốt liên tục trên item bắt đầu', scope: 'item' },
  { id: 'multiswipe_south_west', group: 'multiswipe-item', label: '↓ ←', hint: 'Nhấn giữ rồi vuốt liên tục trên item bắt đầu', scope: 'item' },
];

export type GesturePreferences = Record<GestureId, GestureAction | GestureItemAction>;

// Runtime kill switch. Keep saved assignments intact so they can be restored
// later without asking the user to configure every gesture again.
export const CONFIGURABLE_GESTURES_ENABLED = false;

export const DEFAULT_GESTURE_PREFERENCES: GesturePreferences = {
  short_diagonal_swipe: 'none',
  draw_c: 'none',
  draw_o: 'none',
  draw_s: 'none',
  draw_p: 'none',
  draw_z: 'none',
  draw_b: 'none',
  rotate_cw: 'none',
  rotate_ccw: 'none',
  two_finger_pinch: 'none',
  two_finger_spread: 'none',
  two_finger_swipe_north: 'none',
  two_finger_swipe_south: 'none',
  two_finger_swipe_west: 'none',
  two_finger_swipe_east: 'none',
  two_finger_swipe_northeast: 'none',
  two_finger_swipe_northwest: 'none',
  two_finger_swipe_southeast: 'none',
  two_finger_swipe_southwest: 'none',
  multiswipe_east_west: 'none',
  multiswipe_west_east: 'none',
  multiswipe_east_north: 'item-none',
  multiswipe_east_south: 'item-none',
  multiswipe_west_north: 'item-none',
  multiswipe_west_south: 'item-none',
  multiswipe_north_east: 'item-none',
  multiswipe_north_west: 'item-none',
  multiswipe_north_south: 'none',
  multiswipe_south_east: 'item-none',
  multiswipe_south_west: 'item-none',
  multiswipe_south_north: 'none',
  multiswipe_north_east_north: 'item-none',
};

