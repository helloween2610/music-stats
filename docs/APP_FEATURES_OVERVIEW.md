# Sổ Nghe Nhạc (Music Stats V2) — Tài Liệu Tổng Hợp Toàn Bộ Tính Năng

> Tài liệu này mô tả đầy đủ kiến trúc, tính năng, dữ liệu và luồng hoạt động hiện tại của ứng dụng **Sổ Nghe Nhạc (Music Stats V2)** để làm ngữ cảnh tham khảo và đề xuất tính năng mới.

---

## 1. Tổng quan & Kiến trúc hệ thống

- **Mục tiêu**: Ứng dụng thống kê nghe nhạc cá nhân kết hợp trình điều khiển phát nhạc chuyên sâu cho hệ sinh thái **Apple Music** (thiết kế riêng cho thói quen nghe nhạc có tổ chức theo thư mục, mood, khung giờ và bảng xếp hạng cá nhân).
- **Nền tảng**:
  - **macOS (`StatsMac`, Universal `arm64 + x86_64`)**: Shell AppKit + WKWebView, giao tiếp trực tiếp với `Music.app` (AppleScript/JXA + `ITLibrary`), chạy local HTTP server loopback.
  - **iPhone (`Capacitor iOS` + `StatsWidget`)**: Shell Swift + WKWebView, giao tiếp trực tiếp với `MPMusicPlayerController` & `MPMediaLibrary` + Widget màn hình chính.
  - **Backend (`Cloudflare Workers + D1 SQLite`)**: Lưu trữ đồng bộ đa thiết bị (Mac ↔ iPhone), đối chiếu lượt nghe canonical, lưu cài đặt/ưu tiên/cover tuỳ chỉnh, cron tính bảng xếp hạng và thông báo.
- **Kiến trúc Local-First**:
  - Cả Mac và iPhone đều giữ bản sao **SQLite cục bộ gồm 26 bảng** (`tracks`, `plays`, `play_events`, `play_observations`, `play_intents`, `aliases`, `board`, `board_periods`, `rank_snapshots`, `bonus_events`, `bonus_rule_settings`, `playlist_usage_sessions`, `notification_events`, `settings`, `local_playlist_roster`, v.v.).
  - Mọi màn hình chính đọc trực tiếp từ SQLite cục bộ (1–8ms), tự động đồng bộ **delta** với server khi có thay đổi.

---

## 2. Cấu trúc màn hình & Điều hướng

### 2.1. Hôm nay (Home / Today)
- Tổng quan lượt nghe & thời lượng trong ngày / tuần, biểu đồ cột so sánh tuần này vs tuần trước.
- **Top Artist this week**, **Top Songs**, **Gần đây (Recent)**, **Loved playlist** (lưới cover kèm điểm Content/Usage, hạng All time, streak hiện tại, lần nghe cuối).
- Nút **Phát nhanh (Random Play)**, **Thông báo**, **Tìm kiếm toàn cục**, và **Đồng bộ**.
- Trên **Mac**: bố cục 3 cột cố định — Sidebar menu trái (luôn gọn vừa 1 màn hình không cuộn), nội dung chính ở giữa, và panel **Now Playing + Hàng chờ** bên phải (có thể mở rộng toàn màn hình).

### 2.2. Thống kê theo thời gian & Bảng xếp hạng
- **Diễn biến (Trends)**: xu hướng nghe theo thời gian, bài hát/nghệ sĩ đang lên, biểu đồ lịch sử theo tháng/năm.
- **Tháng / Năm**: tổng kết nghe nhạc theo từng tháng và từng năm, top bài/album/nghệ sĩ trong kỳ.
- **All time**:
  - **Top 100 Song**, **Top 24 Artist**, **Top 21 Album**, **Top Playlists**.
  - Các tab xếp hạng gồm: **Giờ nghe**, **Lượt nghe**, **Liên tiếp (Streaks)** (chuỗi ngày nghe liên tiếp dài nhất theo múi giờ Việt Nam, bài hát ≥ 5 ngày, nghệ sĩ/album ≥ 7 ngày, tie-break theo tổng thời gian nghe trong chuỗi).
  - Huy hiệu **Streak hiện tại (`Nd`)** màu vàng nhạt khi đang duy trì chuỗi nghe hôm nay/hôm qua (bài hát ≥ 2 ngày, album/nghệ sĩ ≥ 3 ngày).
  - Huy hiệu thay đổi thứ hạng (`▲/▼`) so với hạng tốt nhất trước đó, và đánh dấu bài/album ít nghe lâu ngày (`!!!`).

### 2.3. Quản lý Playlist & Thư mục (`All playlists`)
- **Phân cấp thư mục Apple Music** (vd: `__AEPHANEMER`, `__MONO`, `__WINTERSUN`, `00_COLLECTION`, `01_CREATIVE` … `10_VN`, `99_ARCHIVE` chỉ hiển thị `Test` và `Reading`).
- Tự động phân nhóm trong từng thư mục theo quy tắc tên: **Collections**, **Playlists**, **Bands**, **Archive**.
- **Mở danh sách bài hát inline ngay trong thư mục**: trên Mac hiển thị thẳng cột ngay bên dưới playlist, canh thẳng lề ảnh bìa và cột `lastPlayed` với hàng bài hát.
- **Bộ lọc chế độ playlist**:
  - **All** (theo thư mục), **Mood** (dòng thời gian khung giờ trong ngày: `08:00` → `22:00` gắn nhãn từng Mood, nổi bật khung giờ hiện tại), **Day** (lịch nghe theo thứ `T2`–`CN` như `FOLK DAY`, `BEST DAY`), **Loved**, **Sleep**, **Work**, **Read**.
- **Tạo & chỉnh sửa playlist** trực tiếp (thêm bài, xoá bài có backup an toàn, đổi thứ tự bài trên Mac có backup).

### 2.4. Khám phá & Lưu trữ
- **Mới thêm (Recently Added)**: album & playlist mới thêm vào thư viện.
- **Nghe sau / Muốn nghe (Listening Plan)**: danh sách bài hát, album và playlist đánh dấu để nghe sau; kèm dashboard `_New Music` (`Songs To Play`, `Recommend Albums`, `New Albums`, `Artists To Play`, `Playlists To Play`).
- **Mới ra mắt (New Releases)**: theo dõi phát hành mới từ các nghệ sĩ đang nghe, có quét định kỳ và lưu album mới.

### 2.5. Trang Chi tiết (Song / Album / Artist / Playlist)
- **Chi tiết Bài hát**: lịch sử nghe theo tháng, lịch sử hạng, bảng tính điểm thưởng/trừ + danh sách sự kiện thưởng/trừ (cho phép thu hồi), danh sách playlist chứa bài, cài đặt `Nghe kèm` (`1/4`, `1/2`, `3/4`, `1x`), `No rating`, `Stop rating`.
- **Chi tiết Album**: danh sách track, gộp nhóm remaster/deluxe (`album-groups`), lịch sử nghe & hạng, album tương tự, nút đánh dấu **Album yêu thích** (đồng bộ đa thiết bị), cover động trên Mac.
- **Chi tiết Nghệ sĩ**: năm thành lập, thông tin, top bài hát, đĩa nhạc (thư viện + Apple Music catalog), playlist liên quan, lịch sử nghe theo tháng.
- **Chi tiết Playlist**: header bìa (có cover động trên Mac), thông tin số bài/thời lượng/điểm Content & Usage, sắp xếp bài, danh sách playlist liên quan.

### 2.6. Tìm kiếm toàn cục & Cài đặt
- **Tìm kiếm toàn cục**: tìm nhanh Bài hát, Album, Nghệ sĩ, Playlist (hỗ trợ cả Thư viện cục bộ và Apple Music Catalog).
- **Cài đặt**:
  - Tuỳ chỉnh giao diện & màu sắc thông minh theo quy tắc (màu tên bài theo sao, màu tên playlist theo từ khoá & điểm trung bình, màu năm phát hành, màu `lastPlayed`, màu thời lượng).
  - Tuỳ chỉnh bố cục các mục trên Home / Overview / Chi tiết và các cột metadata hiển thị.
  - Cài đặt quy tắc tính điểm thưởng/trừ, ngưỡng sao tự tính (`autoStars`), gộp bài/gộp album remaster, cài đặt cử chỉ (gesture), cài đặt thông báo, quét thư mục **NAS** (waveform lossless).

---

## 3. Hệ thống Phát nhạc & Điều khiển thông minh

### 3.1. Trình phát Native (Apple Music Bridge)
- Điều khiển phát/tạm dừng, tua, chuyển bài, lặp lại (`Off` / `One` / `All` / **Dừng sau bài này — Stop After**), xáo trộn, xem & chỉnh hàng chờ (Play Next / Play Later / Play From Here).
- **Expanded Now Playing**: nền ambient làm mờ từ ảnh bìa (pre-baked bitmap trên iOS & Mac), **Waveform** (tự động trích xuất từ file lossless trên NAS qua FFT/RMS lưu trong `Application Support`), **Audio Meter** (VU / Spectrum), lời bài hát (Lyrics), lịch sử bài vừa phát.

### 3.2. Các chế độ phát của Playlist / Album (Đồng bộ Mac ↔ iPhone)
Mỗi playlist có thể đặt chế độ phát mặc định riêng (nhấn giữ nút Shuffle trong menu để chọn, đồng bộ tức thì qua server khi focus/mở lại app):
1. **Phát tuần tự (Normal)**
2. **Xáo trộn (Shuffle `🔀`)** — mặc định cho thư mục `00_COLLECTION`
3. **Ưu tiên bài lâu chưa nghe (`≡↑` Oldest-first)** — sắp theo `lastPlayed` tăng dần (bài chưa nghe bao giờ lên đầu)
4. **Mỗi nghệ sĩ 1 bài (`👤1` One-song-per-artist)** — mặc định cho mọi playlist có chữ `Collect` trong tên

- Icon chế độ phát hiển thị ngay hàng metadata (bên phải số bài `♪`) trên cover tile & hàng playlist trong folder; hiển thị cạnh tên ở menu/chi tiết.
- Khi long-press nút phát cho phép chọn thêm **giới hạn thời lượng (phút)** (chọn nguyên bài vừa khớp thời lượng).

### 3.3. Menu Phát nhanh (Random Play) & Phiên nghe đặc biệt
Menu phát nhanh cho phép mở hoặc **long-press để phát ngay**:
- **Nghệ sĩ lâu chưa nghe** (`16 Artists` / Overdue artists), **Mood hiện tại** (theo giờ), **Day Pick hôm nay**, **Yêu thích**, **Muốn nghe**.
- **3 chế độ phiên nghe đặc biệt** (luôn **ưu tiên chế độ phát mặc định của playlist trước**, sau đó mới áp dụng quy tắc của phiên):
  - **Sleep (`🌙`)**: giới hạn 3 hoặc 5 bài, tự tắt lặp, áp dụng hệ số trừ điểm nghe khi ngủ.
  - **Work (`💼`)**: giới hạn tổng thời lượng `≤ 45 phút`.
  - **Read (`📖`)**: trừ cố định **`-0.5x`** (nhận `0.5x` điểm) cho tất cả các bài phát trong phiên.
- Trên **Mini-player / Now Playing**: nhấn vào icon **Sleep** để chuyển qua lại **Sleep (`🌙`) ↔ Read (`📖`)**, nhấn giữ để bật/tắt phiên (hiển thị nhãn `0.5x` bên dưới icon khi kích hoạt).

---

## 4. Hệ thống Thống kê, Chấm điểm & Quy tắc Xếp hạng

- **Đối chiếu lượt nghe Canonical**: kết hợp dữ liệu Apple Music play count (AP), quan sát phát nhạc thực tế trên Mac/iPhone (native observation, ghi nhận khi nghe hết bài), tránh đếm trùng và tự xử lý khi nghe offline rồi online lại.
- **Hệ số trọng số nghe (`Nghe kèm`)**: gán trọng số `1/4`, `1/2`, `3/4` (hoặc `1x` ghi đè) cho bài hát, tự động loại khỏi xếp hạng chuỗi liên tiếp nếu trọng số < 1.
- **No rating / Stop rating**: đánh dấu bài không chấm hạng hoặc dừng tính điểm từ một mốc thời gian.
- **Sao tự tính (`autoStars`)**: tự chấm 1–5★ dựa trên độ dài bài (ngắn/dài), tuổi bài trong thư viện (mới/trung bình/cũ), số lượt nghe hoặc giờ nghe, có nhóm quy tắc riêng cho nghệ sĩ đặc biệt (`Wintersun`, `MONO`, `No Clear Mind`).
- **Thưởng & Trừ điểm (Bonus & Deduction)**:
  - **Thưởng**: Chủ động mở bài (`intentional_start`), Nghe lặp liên tiếp (`consecutive_replay`), Lặp trong ngày (`daily_replay`), Bền vững theo ngày (`daily_loyalty`), Chuỗi khám phá (`discovery_streak`).
  - **Trừ**: Không nghe đủ lâu (`inactivity` theo các cấp Lv), Nghe ngủ (`sleep`), Đọc sách (`read`, `-0.5x`).
  - Có màn hình xem lịch sử thưởng/trừ chi tiết (phân biệt rõ nhãn **Read** và **Ngủ - N bài**) và hỗ trợ **thu hồi (Revoke)** từng sự kiện hoặc cả phiên.
- **Xếp hạng Playlist**: tính theo 2 thành phần **Content** (chất lượng bài trong playlist) + **Usage** (tần suất & mức độ sử dụng playlist thực tế), có danh sách từ khoá/playlist loại trừ khỏi BXH.

---

## 5. Hình ảnh, Cover động & Trải nghiệm

- **Cover tuỳ chỉnh & Pre-baked Tile**: hỗ trợ tạo/upload ảnh bìa playlist/album/nghệ sĩ (có tích hợp AI tạo ảnh trên server), tự dựng tile tỷ lệ `1 : 1.28` có phần chân phản chiếu làm mờ cho chữ metadata.
- **Cover động (Motion Covers — H.264 MP4 `384×492`, 24fps, loop mượt)**:
  - Đã có **31 playlist** và **7 album** có cover động được dựng riêng từng chi tiết (sóng biển, lửa, mưa rừng, áo choàng bay, thiên thần mây vỗ cánh, tuyết/sao, v.v.).
  - **Trên Mac**: ở *Home* chỉ chạy động đúng playlist đang phát; ở *All Loved Playlists*, *Top Playlists* và *Chi tiết* chạy động toàn bộ cover đang hiển thị trong viewport (tự dừng khi khuất màn hình hoặc ẩn cửa sổ).
  - **Trên iPhone**: tắt hoàn toàn luồng cover động và loại bỏ toàn bộ file `.mp4` khỏi gói build iOS để tối ưu nhiệt độ, pin và dung lượng.
- **Âm thanh phản hồi cơ học**: tiếng bấm nút cassette cổ điển (tự động tắt khi đang phát nhạc).
- **Hệ thống thông báo**: thông báo bài hát vào/thăng hạng Top 100, nghệ sĩ/album vào/thăng hạng Top 25, chuỗi nghe liên tiếp, hiển thị đúng thời gian thực tế phát sinh.

---

## 6. Dữ liệu sẵn có trong hệ thống (để làm nền đề xuất tính năng mới)

Nếu cần đề xuất tính năng mới khai thác dữ liệu hiện có mà không phải thu thập lại từ đầu, ứng dụng hiện đã lưu đầy đủ:
- **Lịch sử phát chi tiết từng lượt** (`plays` / `play_events` / `play_observations`): `track_id`, `play_date`, `played_at`, `completed_at`, `source` (Mac/iPhone/AP/Last.fm), `duration_s`, `sleep_context` (gồm `mode`: `sleep` | `read`, `queueCount`, `sessionId`), `intent`.
- **Metadata thư viện đầy đủ** (`tracks`): `title`, `artist`, `album_artist`, `album`, `year`, `duration_s`, `date_added`, `last_played`, `in_library`, `is_cloud_item`, `disliked`, `rank_weight`, `no_rating`, `stop_rating_at`, `plays_to_12_2024` (baseline).
- **Cấu trúc Playlist & Thói quen dùng Playlist**: danh sách thành viên từng playlist, thư mục, mô tả (tag Mood / Day / Sleep), `playlist_usage_sessions` (phiên nghe playlist thực tế + tỷ lệ hoàn thành), chế độ phát mặc định (`shuffle` / `oldestFirst` / `oneSongPerArtist`).
- **Lịch sử xếp hạng & biến động**: `rank_snapshots`, `board`, `board_periods`, `bonus_events`, `notification_events`.
- **Tài nguyên bổ trợ**: album yêu thích (`album_favorites`), danh sách muốn nghe (`listening_plan`), phát hành mới (`releases`), dữ liệu waveform RMS/peak từ NAS (`nas-store`).
