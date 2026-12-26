# Sổ Nghe Nhạc (Music Stats V2) — Tài Liệu Đặc Tả Toàn Hệ Thống

> **Phiên bản tài liệu**: 2026-12-24 (đồng bộ đến **Mac 490**, **iPhone 606**, **Backend D1 Migration `0065`**)
> **Mục đích**: Cung cấp toàn bộ bức tranh kỹ thuật và sản phẩm của **Sổ Nghe Nhạc (Music Stats V2)** — gồm kiến trúc, cấu trúc CSDL (D1 + SQLite cục bộ), tất cả quy tắc tính toán/xếp hạng, luồng đọc–ghi–đồng bộ Frontend ↔ Backend ↔ Database, toàn bộ màn hình & tính năng hiện có — để làm đầu vào cho agent phân tích và đề xuất tính năng mới.

---

## 1. Tổng Quan Hệ Thống & Nền Tảng

**Sổ Nghe Nhạc (Music Stats V2)** là ứng dụng thống kê nghe nhạc cá nhân kết hợp trình điều khiển phát nhạc chuyên sâu cho hệ sinh thái **Apple Music**, thiết kế theo triết lý **Local-First + Cloud Sync**.

### 1.1. Các nền tảng đang vận hành
| Thành phần | Công nghệ & Thư mục | Vai trò chính |
|---|---|---|
| **Frontend UI** | React 18 + TypeScript + Vite 5 + ZaUI + SCSS (`zalo-miniapp/music-stats/src/`) | 1 codebase dùng chung cho Mac, iPhone, iPad và Web Preview (`dev:web` cổng `4174`, `dev:ios` cổng `4175`). |
| **macOS App (`StatsMac`)** | Swift + AppKit + WKWebView (Universal `x86_64 + arm64`, `zalo-miniapp/music-stats/macos/StatsMac/`) | Giao tiếp trực tiếp `Music.app` (AppleScript/JXA + `ITLibrary`), chạy local HTTP server loopback, giữ bản sao SQLite cục bộ (`CloudPlayStore.swift`), đọc file lossless NAS trích xuất waveform/VU/spectrum. |
| **iOS App (`App` + `StatsWidget`)** | Capacitor 8 + Swift + WKWebView + WidgetKit (`zalo-miniapp/music-stats/ios/App/`) | Giao tiếp trực tiếp `MPMusicPlayerController` & `MPMediaLibrary`, chạy bản sao SQLite cục bộ (`CloudPlayStore.swift`), hỗ trợ xoay ngang tự động (`setVUPresentation` & `setLandscapePresentation`), đồng bộ Widget màn hình chính. |
| **Backend API** | Cloudflare Workers + D1 SQLite (`server/src/`, `server/migrations/0001`–`0065`) | Nguồn chân lý đồng bộ đa thiết bị (Mac ↔ iPhone), đối chiếu lượt nghe canonical, lưu cài đặt/cover tuỳ chỉnh, tính BXH/thưởng–phạt/thông báo, cron định kỳ. |
| **Shared Formulas** | TypeScript dùng chung (`shared/`) | Giữ đồng nhất công thức giữa Worker và Frontend: `inactivity-ranking.ts`, `sleep-listening.ts`, `bonus-rediscovery-loyalty.ts`, `bonus-dashboard-math.ts`, `playlist-content-score.ts`, `playlist-usage-score.ts`, `random-playback.ts`, `star-up.ts`, `releases.ts`, `album-favorites.ts`. |

### 1.2. Múi giờ & Quy ước nền tảng
- Mọi tính toán ngày/tuần/tháng/chuỗi đều dùng **múi giờ Việt Nam (`Asia/Ho_Chi_Minh`, UTC+7)**.
- Dữ liệu lịch sử chi tiết từng lượt nghe (`plays`) bắt đầu từ **`2024-04-01`**; trước mốc này có baseline `plays_to_12_2024` (đóng băng số lượt tích luỹ từ Lark/Apple Music đến hết 12/2024) và các `rank_snapshots` lịch sử.
- Đơn vị nội bộ cho điểm thưởng/phạt là **milli-plays** (`1000 = 1.0x`), tránh sai số dấu phẩy động khi cộng/trừ.

---

## 2. Cấu Trúc Cơ Sở Dữ Liệu

Hệ thống dùng **2 tầng SQLite**:
1. **Cloudflare D1 (Server — ~45 bảng, migration `0001`–`0065`)**: lưu dữ liệu tổng thể, đồng bộ đa thiết bị, đối soát và cache đọc nhanh.
2. **SQLite cục bộ trên Mac & iPhone (`CloudPlayStore.swift` — 28 bảng)**: bản sao local-first giúp mở màn hình chỉ mất `0.2–8 ms`, chạy offline hoàn toàn và đẩy ngược thay đổi qua các bảng outbox.

### 2.1. Các bảng cốt lõi trên Cloudflare D1 (`server/migrations/`)

#### A. Thư viện & Lịch sử nghe
| Bảng | Vai trò & Cột chính |
|---|---|
| `tracks` | 1 dòng/bài hát (`id` dạng `TRxxxxx`, `apple_pid`, `title`, `artist`, `album_artist`, `album`, `genre`, `duration_s`, `year`, `date_added`, `comments`, `apple_plays`, `apple_skips`, `my_rating`, `last_played`, `plays_to_12_2024`, `artist_id`, `album_id`, `genre_id`, `in_library`, `is_cloud_item`, `disliked`, `rank_weight`, `no_rating`, `stop_rating_at`, `updated_at`). |
| `plays` | 1 dòng/lượt nghe canonical (`id`, `source` = `lark` \| `lastfm` \| `native` \| `apple_count`, `played_at`, `play_date` `YYYY-MM-DD`, `hour`, `minute`, `title`, `artist`, `album`, `track_id`, `not_in_library`, `lastfm_uts`, `sleep_context` JSON gồm `{mode, queueCount, sessionId, sessionPosition}`, `deleted_at`, `modified_at`). Có partial index trên `(play_date, track_id) WHERE deleted_at IS NULL`. |
| `aliases` | Ánh xạ tên scrobble/native → `track_id` (`key_artist`, `key_title`, `key_album`, `track_id`, `origin`: `lark` \| `manual` \| `auto`). |
| `apple_music_count_slots`, `apple_music_count_windows`, `apple_music_count_revision`, `apple_music_count_deleted`, `apple_music_capture_aliases`, `apple_music_deleted_events` | Cơ chế đối chiếu lượt nghe từ Apple Music Play Count (`AP`) và native observation, chống đếm trùng khi nghe offline/chuyển thiết bị. |
| `native_recovery_evidence`, `play_reconciliation_commands` | Ghi nhận bằng chứng khôi phục lượt nghe nền và lệnh đối soát/gộp/xoá lượt nghe. |

#### B. Xếp hạng, Bảng tổng sắp & Materialized Read Models (CQRS)
| Bảng | Vai trò & Cột chính |
|---|---|
| `track_ranking_snapshot` & `track_ranking_snapshot_meta` (`0064`) | **CQRS Read Model** lưu sẵn BXH All-Time (`mode`: `at` \| `ft0424`, `rank`, `track_id`, `level`, `plays`, `raw_plays`, `bonus_plays`, `effective_plays`, `raw_duration_ms`, `bonus_duration_ms`, `effective_duration_ms`, `minutes`, `rank_weight`, `inactivity_plays`, `inactivity_duration_ms`, `sleep_plays`, `sleep_duration_ms`, `ranking_plays`, `ranking_duration_ms`). Tự rebuild on-demand khi `data_version`, ngày VN `as_of`, hoặc công thức thay đổi. Thời gian đọc: **`~0.22 ms`**. |
| `historical_month_rank_cache` & `historical_month_rank_meta` (`0065`) | **Recalculated History** — cache bền vững hạng All-Time của các **tháng đã khóa sổ** (`period` dạng `T08/26`, `track_id`, `rank`). Không bị vô hiệu hoá bởi lượt nghe hôm nay hay đổi cover/UI; tự invalidate theo `dirty_from_date` (`invalidateHistoricalMonthsFrom`) khi xóa/gộp lượt nghe cũ, thu hồi bonus/inactivity cũ, match bài Unmatched, sửa baseline `plays_to_12_2024`, đổi `rank_weight`/`no_rating`/`stop_rating_at`, hoặc đổi bật/tắt rule & công thức. |
| `rank_snapshots` | **Frozen History** — hạng đóng băng chính thức từng ghi nhận theo tháng (`kind`: `song` \| `artist` \| `album` \| `genre`, `period`, `rank`, `entity_id`, `label`, `source`), dùng cho kỷ niệm/thành tích. |
| `board` & `board_periods` | Dữ liệu bảng xếp hạng định kỳ theo tháng/năm (dùng cho tổng kết kỳ và lịch sử thứ hạng). |

#### C. Hệ thống Thưởng, Phạt & Giảm Hệ Số
| Bảng | Vai trò & Cột chính |
|---|---|
| `bonus_events` | Sổ cái sự kiện thưởng (`event_id`, `rule_id`, `track_id`, `play_id`, `play_date`, `bonus_milli`, `bonus_duration_ms`, `status`: `active` \| `revoked`, `meta_json`, `created_at`). |
| `bonus_rule_settings` | Bật/tắt từng quy tắc thưởng/phạt (`rule_id`, `enabled`, `updated_at`). |
| `bonus_rule_epochs` | Mốc hiệu lực của từng quy tắc theo thời gian. |
| `bonus_event_triggers`, `bonus_award_tombstones`, `bonus_commands` | Trigger ghi nhận thưởng, tombstone bảo vệ slot đã `manual_revoke` khi tính lại, và lệnh thu hồi đồng bộ giữa thiết bị. |

#### D. Playlist, Cover, Khám phá & Hệ thống
| Bảng | Vai trò & Cột chính |
|---|---|
| `playlist_versions`, `playlist_version_items` | Lưu lịch sử phiên bản thành viên của các playlist để theo dõi tiến hóa (Playlist Evolution) và khôi phục. |
| `playlist_rank_device_projections` | Projection điểm xếp hạng playlist (`Content` + `Usage`) đồng bộ giữa các thiết bị. |
| `playlist_custom_covers`, `playlist_cover_roster_names`, `album_cover_images`, `artist_cover_images`, `artwork` | Lưu ảnh bìa tuỳ chỉnh/AI-generated cho playlist, album, nghệ sĩ và ánh xạ artwork URL. |
| `apple_catalog_links`, `apple_catalog_staging`, `discovery_cache`, `spotify_stream_snapshots` | Cache khám phá (Apple Music Catalog, Spotify streams, Last.fm similar/metadata). |
| `notification_events`, `notification_state` | Lưu sự kiện thông báo (vào Top, tăng hạng, chuỗi ngày, phát hành mới) và trạng thái đã đọc. |
| `settings`, `sync_state`, `library_generation` | Cài đặt JSON toàn hệ thống (ranking rules, presentation, gestures, release scan, album groups, song merges, playlist preferences, listening plan, album favorites), `data_version` toàn cục. |
| `local_sync_changes`, `local_sync_manifest_state`, `local_sync_manifest_counts` | Change-log và manifest phục vụ đồng bộ delta tốc độ cao cho SQLite cục bộ trên Mac/iPhone. |
| `api_cache`, `dependency_cache`, `cache_revisions` | Cache tầng Worker có gắn dependency tag (`data_version` + rule fingerprint + ngày VN). |
| `usage_daily`, `usage_route_daily` | Thống kê số lượng request/route sử dụng D1. |

### 2.2. Các bảng SQLite cục bộ trên Mac & iPhone (`CloudPlayStore.swift` — 28 bảng)
- **Bản sao mirror từ D1**: `tracks`, `plays`, `aliases`, `rank_snapshots`, `board_periods`, `board`, `bonus_events`, `bonus_rule_settings`, `notification_events`, `settings`.
- **Materialized Read Model cục bộ**: `track_ranking_snapshot`, `track_ranking_snapshot_meta` — stamp nhanh bằng `sqlite3_total_changes` + `PRAGMA data_version`, đọc Top 100 trong **`~0.20 ms`** (nhanh gấp >500× so với chạy CTE trực tiếp).
- **Ghi nhận phát nhạc & Phiên nghe cục bộ**: `play_events`, `play_observations`, `play_intents`, `native_play_baseline`, `native_play_count_observations`, `native_play_export`, `playlist_usage_sessions`, `playlist_usage_session_members`, `playlist_usage_session_completions`, `local_playlist_roster`.
- **Outbox & Đồng bộ**: `play_intent_outbox`, `bonus_command_outbox`, `playlist_preference_outbox`, `local_sync_state`, `local_snapshot_rows`, `local_snapshot_expected`.

---

## 3. Các Quy Tắc Nghiệp Vụ & Công Thức Tính Toán

### 3.1. Công thức Xếp hạng Bài hát (5 cột cốt lõi)
Mỗi bài hát có 5 thành phần minh bạch (hiển thị trực tiếp trên Chi tiết Bài hát & dùng để xếp Top 100):

$$\text{Lượt xếp hạng (E)} = \max\Big(0,\; \text{Lượt gốc (R)} + \text{Thưởng (B)} - \text{Khoản trừ (I)} - \text{Giảm hệ số (C)}\Big)$$

Tương tự cho **Thời lượng xếp hạng** (tính theo `ms` dựa trên `duration_s` của bài).

1. **Lượt gốc (`R`)** — tách bạch hoàn toàn theo 2 mode, **không giao nhau / không đếm trùng**:
   - **Mode `at` (All-Time)**: `plays_to_12_2024` (baseline đóng băng hết `31/12/2024`) + `COUNT(plays WHERE deleted_at IS NULL AND play_date >= LASTFM_FROM)` với `LASTFM_FROM = '2025-01-01'` (`server/src/alltime.ts` & `CloudPlayStore.swift`).
   - **Mode `ft0424` (From 04/2024)**: **không** cộng `plays_to_12_2024`, chỉ tính toàn bộ `COUNT(plays WHERE deleted_at IS NULL)` (dữ liệu log chi tiết từ `2024-04-01`).
   - *(Lưu ý: `rank_pc` thực tế trong SQL áp `rank_weight` sau khi trừ `sleep/read/work`, rồi mới trừ `inactivity`: `MAX(0, (pc - sleep_plays) * rank_weight - inactivity_plays)`, với `pc = R + B`; trên UI 5 cột, phần bị giảm do `rank_weight` của cả `R` và `B` được gộp hiển thị vào cột `Giảm hệ số (C)` để cột `Thưởng (B)` hiện đủ 100% và cột `Khoản trừ (I)` chỉ chứa Inactivity thuần.)*
2. **Thưởng (`B`)**: Tổng 100% các `bonus_events` có `status = 'active'` của những rule đang bật.
3. **Khoản trừ (`I`)**: **Chỉ** gồm phạt thực sự là **Inactivity Decay v2** (không gộp giảm hệ số vào đây).
4. **Giảm hệ số (`C`)**: Nhóm tách riêng (màu tím nhạt lavender, không tính vào Net `B − I` trên Dashboard), bao gồm:
   - Giảm hệ số theo chế độ phiên nghe: **Sleep**, **Read**, **Work**.
   - Giảm hệ số **Nghe kèm (`rank_weight`)**: áp dụng cho cả lượt gốc lẫn phần thưởng (ví dụ `rank_weight = 0.5` → Thưởng vẫn hiện đủ 100%, phần bị giảm 50% của lượt gốc + 50% của thưởng đều quy vào cột `Giảm hệ số`).

### 3.2. Chi tiết các Quy tắc Thưởng (`Bonus Rules`)
| Rule ID | Tên hiển thị | Mặc định | Điều kiện & Mức thưởng |
|---|---|---|---|
| `intentional_start` | Chủ động | Bật | Chủ động bấm phát bài (không phải tự chuyển bài trong queue). Giới hạn tối đa **3 lần/bài/ngày VN** trên mọi thiết bị (giữ nguyên slot đã `manual_revoke` khi tính lại). |
| `consecutive_replay` | Lặp liên tiếp | Bật | Nghe lại cùng 1 bài ngay kế tiếp trong phiên. |
| `daily_replay` | Lặp trong ngày | Bật | Nghe lặp lại bài nhiều lần trong cùng 1 ngày VN. |
| `era_journey` | Hành trình Eras | Bật | Mọi bài nghe hoàn tất từ queue **Hành trình âm nhạc (Musical Journey)**: **`+0.5x`** (`+500` milli-plays & `+0.5× duration`). |
| `discovery_streak` | Khám phá | Bật | Bài mới thêm vào thư viện **dưới 15 ngày** (`age < 15d`) và đạt chuỗi ngày nghe liên tiếp (`+0.2x`/sự kiện). |
| `daily_loyalty` | Chuỗi ngày | Bật | Bài đã trong thư viện **≥ 15 ngày** và đạt chuỗi ngày nghe liên tiếp (`+0.1x`/sự kiện). |
| `track_rediscovery` | Hồi sinh (B02) | Tắt (tuỳ bật) | Bài đã có **≥ 10 lượt nghe chi tiết trước đó**, im ắng **≥ 180 ngày**, nay được nghe lại hoàn chỉnh: **`+0.5x`**. |
| `sustained_loyalty` | Bền vững (B03 — Option D) | Tắt (tuỳ bật) | Chu kỳ tăng dần không giới hạn mốc `k = 1, 2, 3…` (`30×k` ngày): yêu cầu **≥ `8×k` ngày nghe phân biệt** trong cửa sổ `30×k` ngày **VÀ** điều kiện hoạt động 30 ngày gần nhất (**≥ 6 ngày phân biệt & ≥ 3 tuần ISO** để tránh cộng hưởng dồn). Mức thưởng tăng dần theo mốc: Mốc 1 `+0.5x`, Mốc 2 `+0.6x`, Mốc 3 `+0.7x` (`+0.1x`/mốc, không cộng dồn ngược). |

- **Trọng tài chồng lấn (Overlap Arbitration)**: các rule có thứ tự ưu tiên rõ ràng để 1 lượt nghe không bị thưởng trùng giữa `discovery_streak` vs `daily_loyalty` hoặc giữa các rule cùng nhóm.
- **Thu hồi (Revoke)**: Người dùng có thể thu hồi từng sự kiện thưởng bất kỳ; hệ thống tạo tombstone để không tự cấp lại khi rebuild.

### 3.3. Chi tiết Giảm Hệ Số Phiên Nghe (`shared/sleep-listening.ts`)
Tính theo **vị trí bài trong phiên (`sessionPosition`, 1-based)** (có fallback nếu phát nền/thiếu vị trí):

| Chế độ phiên | Bài 1 | Bài 2 | Bài 3 | Bài 4+ | Fallback | Ghi chú |
|---|---|---|---|---|---|---|
| **Sleep (3 bài)** | `0.5x` (giảm `0.5x`) | `0.3x` (giảm `0.7x`) | `0.1x` (giảm `0.9x`) | `0.1x` | theo cấu hình | Tự tắt lặp, dừng sau 3 bài. |
| **Sleep (5 bài)** | `0.4x` (giảm `0.6x`) | `0.3x` (giảm `0.7x`) | `0.1x` (giảm `0.9x`) | `0.1x` | theo cấu hình | Tự tắt lặp, dừng sau 5 bài. |
| **Read** | `0.7x` (giảm `0.3x`) | `0.6x` (giảm `0.4x`) | `0.5x` (giảm `0.5x`) | `0.5x` | `0.6x` | Chế độ vừa đọc vừa nghe. |
| **Work** | `0.5x` (giảm `0.5x`) | `0.4x` (giảm `0.6x`) | `0.3x` (giảm `0.7x`) | `0.3x` | `0.4x` | Giới hạn tổng thời lượng queue ≤ 45 phút. |

### 3.4. Quy tắc Phạt Inactivity Decay v2 (`shared/inactivity-ranking.ts`)
Áp dụng cho **toàn lịch sử từ `2024-04-01`** trên cả D1 và Swift SQLite (tối ưu O(N) bằng window function + prefix sum `decay_global_prefix`, chạy chỉ `~114 ms` cho toàn thư viện trước khi cache vào `track_ranking_snapshot`):
- **Đối tượng áp dụng**: Bài đạt **Level 5 trở lên** (theo ngưỡng số lượt/thời lượng tích luỹ).
- **Thời gian miễn phạt thích ứng (Adaptive Grace Period `0–3 tháng`)** dựa vào mật độ nghe 30 ngày trước khi ngưng:
  - `≥ 10` lượt trong 30 ngày (đang nghe dày đột ngột dừng): **miễn `0` tháng** (trừ ngay tháng đầu ngưng).
  - `4–9` lượt: **miễn `1` tháng**.
  - `2–3` lượt: **miễn `2` tháng**.
  - `≤ 1` lượt (nghe thưa): **miễn `3` tháng**.
- **Hệ số theo Level (`Lv5–Lv20`)**: mức trừ cơ sở tăng dần từ `100` milli-plays (`Lv5–7`) → `200` (`Lv8`) → `300` (`Lv9`) → `400` (`Lv10`) → `500` (`Lv12`) → `600` (`Lv15`) → `700` (`Lv20`).
- **Giảm dần theo số kỳ ngưng (`T`, `k = 7..36`)**: càng ngưng lâu tốc độ trừ càng chậm lại.
- **Bảo vệ bài dài (`D`)**: bài có thời lượng **> 10 phút** được giảm nhẹ hệ số trừ.
- **Tỷ lệ ngày nghe toàn cục (`A`)**: chỉ tính phạt tỷ lệ với số ngày người dùng thực sự có mở nhạc trong khoảng `[d(k-1), d(k))` (nếu cả tháng không nghe nhạc thì không phạt bài hát).
- **Trần trừ tối đa (Max Decay Cap)**: tổng Inactivity của 1 bài **không bao giờ vượt quá `10%`** số dư gốc của bài đó.

### 3.5. Xếp hạng Sao (`autoStars`), Evergreen, Streaks & Playlist Ranking
- **Sao tự tính (`autoStars`, 1–5★)**: chấm theo nhóm độ dài bài (ngắn/dài) × tuổi bài trong thư viện (mới/trung bình/cũ), có nhóm ngưỡng riêng cho nghệ sĩ đặc biệt (`Wintersun`, `MONO`, `No Clear Mind`). Hỗ trợ gắn cờ `No rating` hoặc `Stop rating` (đóng băng điểm từ mốc thời gian).
- **Huy hiệu Evergreen (`∞`)**: huy hiệu độ bền hiển thị cho các bài duy trì lượt nghe ổn định qua nhiều tháng/năm.
- **Chuỗi nghe liên tiếp (Streaks)**:
  - **Kỷ lục chuỗi dài nhất** (tab *Liên tiếp*): bài hát ≥ 5 ngày, nghệ sĩ/album ≥ 7 ngày; tie-break theo tổng thời gian nghe trong chuỗi; tự loại bài có `rank_weight < 1`.
  - **Streak hiện tại (`Nd`)**: hiện huy hiệu vàng nhạt khi đang duy trì chuỗi hôm nay hoặc hôm qua (bài ≥ 2 ngày, nghệ sĩ/album ≥ 3 ngày).
- **Xếp hạng Playlist (`shared/playlist-content-score.ts`, `playlist-usage-score.ts`)**:
  - Tổng điểm = **Điểm Content** (chất lượng/hạng các bài bên trong × tỷ trọng) + **Điểm Usage** (tần suất và độ hoàn thành các phiên nghe playlist thực tế `playlist_usage_sessions`).
  - Có danh sách từ khoá/playlist loại trừ khỏi BXH và cấu hình chế độ phát mặc định (`Normal`, `Shuffle 🔀`, `Oldest-first ≡↑`, `One-song-per-artist 👤1`) đồng bộ Mac ↔ iPhone.

### 3.6. Thuật toán Kỷ Nguyên Âm Nhạc (Musical Eras v6 — `docs/MUSICAL_ERAS.md`)
- Phân đoạn dòng thời gian theo tuần (`weeks`) thành các **Era** (kỷ nguyên chính thức), **Transition** (giai đoạn chuyển tiếp), **Provisional** (tạm thời) dựa trên tỷ trọng nghệ sĩ dẫn đầu (`headliner` / `coHeadliner`) và phân kỳ phân bố (`TVD`).
- Kết hợp **Legacy Eras (`#1`–`#6`, 2000–03/2024)** có thể chỉnh sửa trực tiếp (`era-legacy-editor-sheet.tsx`) với dữ liệu chi tiết từ `03/2024–Nay`.
- **Next Era Radar (F48)**: dự báo nghệ sĩ thách thức hàng đầu có khả năng mở kỷ nguyên tiếp theo dựa trên xu hướng tuần gần nhất.

---

## 4. Logic Đọc, Ghi & Đồng Bộ Dữ Liệu (Frontend ↔ Backend ↔ Database)

```mermaid
flowchart LR
  subgraph Native["Mac (StatsMac) & iPhone (Capacitor)"]
    UI["React Frontend (WKWebView)"]
    LS["Local Store / ETag Cache / large-cache"]
    BR["Native Bridge (HTTP loopback / Capacitor Plugin)"]
    DB_L[("Local SQLite (28 tables + track_ranking_snapshot)")]
    AM["Apple Music / MediaLibrary"]
  end

  subgraph Cloud["Cloudflare Edge"]
    WK["Cloudflare Worker API"]
    D1[("Cloudflare D1 SQLite (~45 tables)")]
  end

  UI <--> LS
  UI <--> BR
  BR <--> DB_L
  BR <--> AM
  DB_L <-- "Delta Sync (/local-sync/delta, outbox)" --> WK
  UI -. "Fallback / Web Preview / Live Ops" .-> WK
  WK <--> D1
```

### 4.1. Luồng Đọc Dữ Liệu (Read Path)
1. **Trên Mac & iPhone thật (Local-First)**:
   - Frontend gọi `api.ts` → ưu tiên đọc từ **SQLite cục bộ** qua `/local-stats` (`CloudPlayStore.swift`).
   - Có lớp **Conditional ETag WeakRef Cache** (`__conditional=1`, `__ifNoneMatch`): nếu dữ liệu chưa đổi, trả về ngay snapshot đã parse trên RAM (0 JSON parse).
   - Các màn hình All-Time đọc từ `track_ranking_snapshot` (`~0.20 ms`) thay vì tính lại CTE.
   - Màn hình Top 100 tháng cũ (vd `T08/26`) đọc trực tiếp từ `localSongHistory` (tiêm thẳng hạng `asOf` cho tháng đang chọn).
2. **Trên Web / Preview & các truy vấn Cloud**:
   - Frontend gọi Worker API → Worker kiểm tra 2 tầng cache trên D1: `api_cache` & `dependency_cache` (key theo `path + query + vnToday + schemaVersion + data_version`).
   - Khi cache miss:
     - All-Time đọc từ `track_ranking_snapshot` trên D1 (`~0.22 ms`).
     - Tháng cũ đã khóa sổ đọc từ `historical_month_rank_cache` trên D1 (`1.51s` thay vì `6.51s`).
     - `/bonus/dashboard` và `/bonus/track` gom query bằng `env.DB.batch()` + `Promise.all()` (giảm từ 6 round-trips xuống 1–2 round-trips).
3. **Cache phía Client**:
   - `large-cache.ts` (IndexedDB) + `last-good.ts` giúp hiển thị tức thì dữ liệu gần nhất ngay khi mở app trong khi làm mới ngầm.
   - `playlist-cover-store.ts` (IndexedDB) lưu blob ảnh bìa tuỳ chỉnh và tự dựng tile `512×655` (tỉ lệ `1 : 1.28`) có phần chân phản chiếu làm mờ.

### 4.2. Luồng Ghi & Đồng Bộ (Write & Sync Path)
1. **Ghi nhận lượt nghe thực tế**:
   - Khi người dùng nghe hết bài trên Mac hoặc iPhone, native bridge ghi nhận `play_observation` + `play_intent` (kèm ngữ cảnh `sleep` / `read` / `work` / `era_journey` / `intentional_start`) vào SQLite cục bộ và xếp vào `play_intent_outbox`.
   - Đẩy lên Worker qua `POST /plays/native` → Worker đối chiếu với Apple Music Play Count (`POST /plays/apple-counts/reconcile`), tính các sự kiện thưởng vào `bonus_events`, tăng `data_version`, ghi `local_sync_changes` và tạo thông báo nếu có thăng hạng/kỷ lục.
2. **Đồng bộ 2 chiều (Mac ↔ iPhone)**:
   - Thiết bị kia định kỳ (hoặc khi mở/focus app) gọi `GET /data-version` / `GET /local-sync/delta` để tải đúng các dòng thay đổi về SQLite cục bộ.
   - Các lệnh thu hồi thưởng (`bonus_command_outbox`), đổi chế độ phát playlist (`playlist_preference_outbox`), yêu thích album, cài đặt giao diện đều đẩy qua outbox đảm bảo không mất khi offline.
3. **Danh sách nhóm Endpoint chính của Worker (`server/src/index.ts`)**:
   - **Thống kê & BXH**: `/summary`, `/overview`, `/recent`, `/daily`, `/charts/songs`, `/charts/artists`, `/charts/albums`, `/artists/alltime`, `/artists/week`, `/board`, `/milestones`, `/points/artists`.
   - **Lịch sử & Phân tích**: `/history/songs`, `/history/artists`, `/history/albums`, `/history/albums-summary`, `/history/period`, `/history/day`, `/history/longevity-index`, `/history/eras-input`, `/history/track-hours`.
   - **Chi tiết thực thể**: `/song/:id`, `/artist/:name`.
   - **Thưởng & Phạt**: `/bonus/dashboard`, `/bonus/events`, `/bonus/track`, `/bonus/revoke`, `/settings/bonus`.
   - **Thư viện & Đồng bộ**: `/local-sync/manifest`, `/local-sync/snapshot`, `/local-sync/delta`, `/data-version`, `/library`, `/library/playlists`, `/library/metadata`, `/library/tracks`, `/library/search`, `/library/unmatched`, `/library/match`, `/library/native-sync`, `/plays/native`, `/plays/reconcile`, `/plays/reconciliation`.
   - **Khám phá & Cover**: `/discovery/*`, `/artwork`, `/playlist-covers`, `/playlist-covers/generate`, `/album-covers/generate`, `/artist-covers/generate`, `/playlist-versions`.
   - **Cài đặt & Thông báo**: `/settings/rules`, `/settings/artist-ranking`, `/settings/playlist-ranking*`, `/settings/release-scan`, `/notifications`, `/notifications/read`, `/notifications/settings`, `/integrity/report`.

---

## 5. Danh Sách Toàn Bộ Màn Hình & Chi Tiết Tính Năng

### 5.1. Khung Điều Hướng & Tiện Ích Toàn Cục (`layout.tsx`, `desktop-shell.tsx`, `shortcuts.tsx`)
- **Bố cục thích ứng**:
  - **Mac (`StatsMac`)**: 3 cột cố định — Sidebar điều hướng trái (gọn 1 màn hình) + Nội dung chính giữa + Panel **Now Playing & Queue** bên phải (mở rộng được toàn màn hình).
  - **iPad**: Split-view 2 cột.
  - **iPhone**: Dọc tiêu chuẩn có **Page Switcher** nổi góc dưới phải + Mini Player đáy; tự động xoay **Landscape toàn màn hình** ở 2 chế độ chuyên biệt: **VU Meter** và **Biểu đồ Gantt Kỷ nguyên (Eras)**.
- **Tìm kiếm toàn cục (`/search`)**: tìm Bài hát, Album, Nghệ sĩ, Playlist trên cả Thư viện cục bộ lẫn Apple Music Catalog.
- **Thông báo (`/notifications`)**: hiển thị thăng hạng Top 100/Top 25, chuỗi ngày, phát hành mới; hỗ trợ đánh dấu đã đọc và cài đặt lọc thông báo.
- **Menu Phát nhanh (`RandomFavoritePlay`)**: nhấn để mở hoặc **nhấn giữ (long-press)** để phát ngay: Nghệ sĩ lâu chưa nghe (`16 Artists`), Mood theo giờ hiện tại, Day Pick hôm nay, Yêu thích, Muốn nghe, `CLASSIC DAY`, **Eras** (nhấn mở Diễn biến → Eras, nhấn giữ phát 1h Journey `03/24–Nay`), cùng 3 chế độ phiên **Sleep / Read / Work**.
- **Shortcut Menu (nhấn giữ / chuột phải trên mọi bài/album/nghệ sĩ/playlist)**: Phát ngay, Phát tiếp theo, Phát sau cùng, Phát từ đây (kèm chọn Shuffle / Oldest-first / Giới hạn phút), Thêm vào Playlist, Thêm vào Muốn nghe, Yêu thích, Chia sẻ ảnh thống kê (`ShareSheet`), Quy chiếu thứ hạng (`RankAttributionSheet`).
- **Cử chỉ & Âm thanh**: Vuốt quay lại (`swipe-back.ts`), cử chỉ tuỳ chỉnh (`global-gesture-handler.tsx`, `mac-trackpad-handler.tsx`), tiếng bấm nút cơ học cassette (`button-click-sound.ts`).

### 5.2. Màn Hình Chính — Hôm Nay (`today`, `main.tsx`)
- **Tổng quan ngày/tuần**: thẻ KPI lượt nghe & thời lượng hôm nay/tuần này, biểu đồ so sánh tuần này vs tuần trước, thẻ tóm tắt tháng (`month-summary-card.tsx`).
- **Các mục tuỳ chỉnh thứ tự & số lượng (Interface v3)**:
  - **Top Artist tuần này**
  - **Loved Playlists** (lưới cover `1:1.28`, điểm Content & Usage, badge hạng All-time, icon chế độ phát, cover động cho playlist đang phát trên Mac)
  - **Best Albums** (lưới bìa album yêu thích, kệ sách trên Mac)
  - **Top Songs** & **Nghe gần đây (`RecentSongs`)**
- Nhịp sinh học tâm trạng (`mood-biorhythm-sheet.tsx`) & Lịch sử nghe theo ngày (`day-replay.tsx`).

### 5.3. Bảng Xếp Hạng All-Time & Theo Kỳ (`top100`, `artistsAll`, `topPlaylists`, `periodTop`, `overview`)
- **Top 100 Songs (`top100`)**:
  - Chế độ xem: **Danh sách**, **Liên tiếp (Streaks)**, **Tăng hạng**, **Mới vào**, **Lịch sử**.
  - Chọn mốc **tháng lịch sử** (`T08/26`, `T09/26`…) để xem nguyên trạng BXH tại thời điểm cuối tháng đó (tô màu nền xanh/đỏ theo tăng/giảm hạng trên cả Mac & iPhone).
  - Bấm vào badge hạng mở **Rank Attribution Sheet** giải thích chi tiết vì sao tăng/giảm hạng.
- **Top Artists (`artistsAll`)**: xếp theo Giờ nghe / Lượt nghe / Liên tiếp / Lịch sử, kèm số bài đã nghe trên tổng bài trong thư viện (`42/49♪`), tuổi nghệ sĩ, lần nghe cuối, streak hiện tại.
- **Top Albums (`periodTop` scope `all`) & Best Albums (`bestAlbums`)**: xếp hạng album theo giờ/lượt, hỗ trợ gộp bản remaster/deluxe.
- **Top Playlists (`topPlaylists`) & Loved Playlists (`lovedPlaylists`)**: xếp theo điểm Content + Usage, chạy cover động toàn viewport trên Mac.
- **Thống kê theo kỳ (`trendMonth`, `trendYear`, `periodTop`)**: Top Bài/Nghệ sĩ/Album theo Tuần / Tháng / Năm, có biểu đồ cột ngày trong tuần và tóm tắt kỳ.

### 5.4. Màn Hình Diễn Biến (`trend` — 6 tab phân tích sâu)
1. **Artist (`RisingArtistGroups`)**: nghệ sĩ tăng hạng All-Time theo từng tháng.
2. **Song (`RisingSongGroups`)**: bài hát tăng hạng All-Time theo từng tháng *(hiện còn đơn giản — khu vực tiềm năng cao để mở rộng)*.
3. **Rank (`RankAnalyticsPanel` + `ThroneAndRacesPanel` + `ListeningLongevity` + `ListeningMilestones`)**:
   - Tra cứu bài hát từng giữ hạng `#N`, cuộc đua ngôi vương (`Throne & Races`), chỉ số trường tồn (`Longevity Index`), các cột mốc nghe nhạc (`Milestones`).
4. **Star (`StarUpPanel`)**: bài hát vừa lên sao / sắp lên sao theo hệ thống `autoStars`.
5. **Bonus (`BonusDashboardView` — `bonus-dashboard.tsx`)**:
   - Lọc theo kỳ (`All · Năm · Tháng · 30d · Tuần`), đổi đơn vị **Lượt nghe / Thời lượng** (icon switch), lọc theo bài / rule / mốc thời gian.
   - **Tab Tổng quan**:
     - *Tổng quan KPI* (mặc định thu gọn): Gốc `R`, Thưởng `B`, Phạt `I`, Ròng `B−I`, Hiệu dụng `E`, tách riêng Giảm hệ số (`Ngủ / Đọc / Work`).
     - *Theo quy tắc* (mặc định thu gọn): bảng 11 quy tắc theo thứ tự ưu tiên, trạng thái Bật/Tắt, số sự kiện, số bài, tổng mức tác động, tỷ trọng.
     - *Diễn biến theo tháng/ngày* (mặc định thu gọn): biểu đồ cột dương (Thưởng) / âm (Phạt), chỉ hiện tháng có sự kiện (`MM/YY`).
     - *Bài bị ảnh hưởng*: 4 nhóm (*Thưởng nhiều / Trừ nhiều / Tăng ròng / Giảm ròng*), có `<ArtworkRank>`, nhãn rule nhiều màu, delta hạng, tách rõ `+Thưởng / −Phạt / −Hệ số` (2 cột trên Mac).
     - *Tác động thứ hạng*: so sánh hạng Gốc vs Hiệu dụng trên Top 100 Bài / Top 24 Nghệ sĩ / Top 21 Album (2 cột trên Mac).
   - **Tab Nhật ký (Ledger)**: danh sách từng sự kiện có màu riêng theo 11 rule, lọc theo trạng thái (`Hiệu lực / Đã thu hồi / Tất cả`), cho phép **Thu hồi (Revoke)** trực tiếp.
6. **Eras (`MusicalErasPanel` — `musical-eras-panel.tsx`)**:
   - **2 chế độ xem**: **Danh sách (List)** và **Biểu đồ Gantt (`ErasGanttChart`)**.
   - **Chế độ Landscape tự động trên iPhone**: chuyển sang Gantt tự động xoay ngang toàn màn hình, ẩn header/tab/mini-player/nút sửa, neo cụm nút chuyển List/Gantt ở cuối timeline sau năm `2026`, khóa cuộn dọc khi chưa mở card kỷ nguyên nào.
   - **10 tính năng phân tích kỷ nguyên**:
     - *F33 Era Lifecycle*: biểu đồ tỷ trọng theo tuần & pha vòng đời kỷ nguyên.
     - *F35 Signature Songs & F42 Forgotten Gems*: bài hát biểu tượng & bài hay đã lâu chưa nghe (≥ 180 ngày) kèm nút phát nhanh 45p.
     - *F36 Era Loyalty & F41 Era Records*: 10 kỷ lục kỷ nguyên & bảng nghệ sĩ đồng hành bền bỉ (`EraRecordsSheet`).
     - *F37 Transition Analysis*: so sánh trực tiếp 2 kỷ nguyên kế tiếp (`EraTransitionSheet`, tách rõ trace v6 & TVD).
     - *F43 Personal Memories*: lưu ghi chú & ảnh kỷ niệm gắn với từng kỷ nguyên (`EraMemoriesPanel`).
     - *F44 Inline Legacy Editor*: chỉnh sửa/tách/thêm giai đoạn 2000–03/2024 (`EraLegacyEditorSheet`).
     - *F47 Musical Journey*: chọn nhiều giai đoạn (`2000–20`, `2020–03/24`, `03/24–Nay`) + thời lượng (`45p / 1h / 1h30p`) để phát hành trình ngẫu nhiên (được thưởng `+0.5x` `era_journey`).
     - *F48 Next Era Radar*: thẻ dự báo kỷ nguyên kế tiếp ngay dưới `#18` trên Gantt.
     - *Time Capsule*: phát lại 45 phút tái hiện đúng âm thanh của bất kỳ kỷ nguyên nào.

### 5.5. Quản Lý Playlist (`playlists.tsx`)
- **6 chế độ lọc**: `All` (cây thư mục Apple Music, tự nhóm Collections / Playlists / Bands / Archive), `Mood` (timeline khung giờ 08:00–22:00), `Day` (lịch nghe theo thứ `T2`–`CN`), `Loved`, `Sleep`, `Work`, `Read`.
- Mở danh sách bài inline ngay trong thư mục, kiểm tra sức khoẻ playlist (`PlaylistHealthSheet`), phân tích trùng lặp giữa các playlist (`PlaylistOverlap`), lịch sử tiến hoá playlist (`PlaylistEvolutionPanel`), tạo/sửa/xoá/đổi thứ tự bài an toàn trên Mac (`MacPlaylistReorder`).

### 5.6. Trang Chi Tiết (`detail.tsx`, `album.tsx`)
- **Chi tiết Bài hát (`song`)**:
  - Công thức xếp hạng **5 cột** (`Lượt gốc + Thưởng − Khoản trừ − Giảm hệ số = Lượt xếp hạng`), chi tiết từng khoản Inactivity v2 & hệ số Sleep/Read/Work/Nghe kèm, nút nhảy thẳng sang Bonus Dashboard lọc đúng bài.
  - Biểu đồ lịch sử nghe theo tháng (`SongMonthlyHistoryChart`), lịch sử thứ hạng, chọn trọng số `Nghe kèm` (`1/4`, `1/2`, `3/4`, `1x`), `No rating` / `Stop rating`, danh sách playlist chứa bài, bài tương tự (Last.fm), lời bài hát, nút phát & thêm vào playlist.
- **Chi tiết Nghệ sĩ (`artist`, `artistSongs`)**: thông tin & năm thành lập, mốc kỷ nguyên đã đạt (`EraMilestoneFooter`), top bài hát (có lọc/sắp xếp), danh sách album (thư viện + Apple Music Catalog + Spotify discovery), playlist liên quan, lịch sử nghe theo tháng.
- **Chi tiết Album (`album`)**: danh sách track, gộp phiên bản remaster/deluxe, lịch sử nghe & hạng, nút **Yêu thích album**, album tương tự, cover động trên Mac.
- **Chi tiết Playlist (`playlist`)**: ảnh bìa lớn (có cover động trên Mac), điểm Content & Usage, chế độ phát mặc định, danh sách bài hát có sắp xếp, playlist liên quan & độ trùng bài.

### 5.7. Trình Phát Nhạc Native (`native-player.tsx`, `audio-vu.tsx`, `audio-spectrum.tsx`)
- **Mini Player**: ảnh bìa, tiến độ phát, nút Play/Pause/Next, chuyển đổi nhanh chế độ phiên (`Sleep → Read → Work`), chế độ lặp (`Off / One / All / Stop After`).
- **Full Player**: nền ambient từ ảnh bìa, **Waveform lossless** (trích xuất từ file nhạc trên NAS), **Synced Lyrics**, **Hàng chờ (Queue)** có kéo thả/xoá/xem lịch sử vừa phát.
- **Audio Meters (chế độ ngang toàn màn hình trên iPhone)**:
  - **VU Meter (`AudioVU`, `color-vu-face.tsx`, `vu-needle.tsx`)**: đồng hồ kim analog nhiều mặt số, chỉnh độ nhạy & độ trễ (`meter-sensitivity-knob.tsx`, `meter-delay-control.tsx`), giữ sáng màn hình.
  - **Audio Spectrum (`AudioSpectrumView`)**: phổ tần số thời gian thực theo envelope năng lượng.

### 5.8. Khám Phá, Kế Hoạch Nghe & Cài Đặt (`discovery.tsx`, `main.tsx`)
- **Mới thêm (`recent` / `newAdditions`)**: album & playlist mới thêm vào thư viện.
- **Kế hoạch nghe (`ListeningPlanPanel`, `SecondListenSection`, `SavedQueuesSection`)**: quản lý danh sách muốn nghe (bài/album/playlist), gợi ý nghe lại lần 2, hàng chờ đã lưu, dashboard `_New Music`.
- **Phát hành mới (`releases`, `savedReleases`)**: theo dõi album/single mới từ các nghệ sĩ trong thư viện, danh sách loại trừ & watchlist (`ReleaseExclusionSettings`).
- **Nghe gần đây & Đối soát (`recent`, `unmatched`, `DataIntegrityPanel`)**: xem lịch sử phát từng lượt, xử lý lượt chưa khớp thư viện, kiểm tra toàn vẹn dữ liệu.
- **Cài đặt (`settings`)**:
  - Giao diện v3 (ẩn/hiện & sắp xếp mục Home/Overview, số lượng hiển thị, mật độ, quy tắc màu sắc thông minh theo sao/từ khoá/năm/lastPlayed).
  - Quy tắc tính điểm (bật/tắt từng rule thưởng/phạt, Inactivity, công thức All-Time, ngưỡng `autoStars`, gộp bài `SongMergeSettings`, gộp album).
  - Cử chỉ (`GestureSettings`), Thông báo, Quét thư mục NAS Waveform, Chẩn đoán bộ nhớ & đồng bộ, Xem trước Widget (`widget-preview.tsx`).

---

## 6. Ghi Chú Nhanh Để Agent Đề Xuất Tính Năng Mới Hiệu Quả

- **Dữ liệu đã có sẵn nhưng còn nhiều dư địa khai thác**:
  - Mục **Diễn biến → Song** hiện chỉ có danh sách bài tăng hạng theo tháng (chưa có Momentum 14–30d, Tân binh vào Top, Hồi sinh, Radar sát ngưỡng `#101–#115`, hay Quỹ đạo leo hạng).
  - Dữ liệu `hour` / `minute` trong `plays` và `playlist_usage_sessions` có thể khai thác sâu hơn cho phân tích thói quen theo khung giờ, độ tập trung theo phiên, hoặc tự động gợi ý playlist theo thời điểm + lịch sử hoàn thành.
  - Hệ thống `tracks` có đầy đủ `year`, `genre`, `duration_s`, `date_added`, `apple_skips`, `disliked` — có thể mở rộng sang bản đồ thập niên (Decade Map), tỷ lệ skip vs hoàn thành, hoặc chân dung gu nghe nhạc định kỳ (Monthly / Yearly Wrapped chuyên sâu).
- **Ràng buộc kỹ thuật cần tôn trọng khi đề xuất**:
  - Mọi truy vấn đọc thường xuyên nên tận dụng mô hình **Local-First (SQLite cục bộ)** và **CQRS snapshot** (tránh quét lại toàn bảng `plays` bằng subquery O(N²)).
  - Trên **iPhone**: giữ mượt, không dùng video `.mp4` trong bundle iOS, ưu tiên UI gọn rõ cho màn hình `390×844` (chỉ bật landscape cho chế độ trực quan hoá rộng như Gantt / VU).
  - Giữ đồng bộ công thức trong `shared/` để Worker (D1), Swift (`CloudPlayStore.swift`) và Frontend cho ra kết quả khớp nhau tuyệt đối.
