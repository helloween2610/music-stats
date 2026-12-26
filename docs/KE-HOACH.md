# Kế hoạch: xây lại hệ thống thống kê nghe nhạc trên iOS

Cập nhật: 01/10/2026

## Mục tiêu

Thay Lark Base bằng một app iOS gốc (SwiftUI) và một server Cloudflare. Số liệu phải **khớp với Lark** trước, rồi mới sửa lỗi tính toán từng cái một.

## Quyết định đã chốt

| # | Nội dung | Quyết định |
|---|---|---|
| 1 | Nền tảng | App iOS gốc (SwiftUI + Swift Charts) |
| 2 | Server | Cloudflare (Workers + D1 + Cron Triggers) |
| 3 | Cách tính lượt nghe | Số mốc Apple "Plays to 12/2024" + lượt nghe từ 2/12/2024 |
| 4 | Lỗi tính toán trong Lark | Giữ nguyên để khớp số; sửa sau, mỗi lỗi một công tắc |
| 5 | Lỗi hiển thị (Albums Play 3,126, nhãn album "01.") | Sửa ngay |
| 6 | Giao diện | Thiết kế trên Claude Design, Claude viết lại bằng SwiftUI |

## Kiến trúc

```
                ┌────────────── Cloudflare ──────────────┐
Last.fm API ──▶ │ Cron (30 phút): đồng bộ lượt nghe       │
                │ D1 (SQLite): plays, tracks, aliases,    │
App iOS ──────▶ │   snapshots, bảng tính sẵn              │ ──▶ API JSON ──▶ App iOS
(thư viện Apple)│ Worker: tính xếp hạng khi có dữ liệu mới│
                └─────────────────────────────────────────┘
```

### Cần chọn: gói Cloudflare

- **Gói miễn phí:**
  - Mỗi lần chạy Worker chỉ được khoảng **10 ms CPU**.
  - D1 cho đọc 5 triệu dòng mỗi ngày.
  - Muốn chạy được trong giới hạn này thì phần lớn phép tính phải viết bằng SQL, và chỉ tính lại khi có lượt nghe mới.
  - Làm được, nhưng chuyển công thức Lark sẽ khó hơn và dễ chạm giới hạn.
- **Workers Paid (5 USD/tháng):**
  - Mỗi lần chạy được tới 30 giây CPU, và giới hạn đọc D1 cao hơn rất nhiều.
  - Bộ tính toán viết bằng TypeScript, dễ đối chiếu với Lark.
- **Đã chọn: gói miễn phí.** Hệ quả cho thiết kế:
  - Phép tính nặng viết bằng SQL chạy trong D1 (thời gian D1 không tính vào 10 ms CPU của Worker); Worker chỉ điều phối.
  - Tính khi có yêu cầu (window function của SQLite) và lưu kết quả vào cache của Cloudflare cho tới lần đồng bộ kế tiếp, thay vì ghi sẵn hàng chục nghìn dòng (D1 miễn phí chỉ cho ghi 100.000 dòng/ngày).
  - Đồng bộ Last.fm 30 phút/lần, chỉ ghi khi có lượt nghe mới.
  - Nếu sau này chạm giới hạn, chuyển lên 5 USD/tháng mà không phải viết lại.

## Các giai đoạn

### Giai đoạn 0: chuẩn bị (người dùng)

- [ ] Cài **Xcode** từ App Store. Mở một lần, cài iOS platform, thêm Apple ID trong Settings → Accounts.
- [ ] Tạo **tài khoản Cloudflare** (miễn phí).
- [ ] Chạy `npx wrangler login` một lần để cấp quyền cho máy (Claude sẽ nhắc khi cần).
- [ ] Thiết kế giao diện trên **Claude Design** theo `design-prompts/`, rồi gửi link cho Claude.

### Giai đoạn 1: nền dữ liệu (Claude, không cần Xcode)

1. Dựng dự án `server/` (Wrangler, TypeScript), tạo cơ sở dữ liệu D1.
2. Thiết kế schema:
   - `plays`: mỗi lượt nghe một dòng. Lưu thời điểm chính xác, nghệ sĩ, bài, album, track_id, nguồn (lark / lastfm).
   - `tracks`: thư viện. Lưu persistentID Apple, tên, nghệ sĩ, album artist, album, thể loại, thời lượng, ngày thêm, plays / skips Apple, rating, comment, năm.
   - `track_baseline`: số mốc "Plays to 12/2024" theo bài.
   - `aliases`: (nghệ sĩ, bài, album trên Last.fm) → track_id.
   - `rank_snapshots`: xếp hạng lịch sử theo tháng (bài, nghệ sĩ, album).
   - `sync_state`, `settings` (quy tắc loại trừ, công tắc sửa lỗi).
3. **Nhập một lần từ Lark** qua `lark-cli`:
   - Song data: bài, Track ID, số mốc "Plays to 12/2024", comment, ID nghệ sĩ / album / thể loại.
   - Song PC MM data+: 15.882 lượt nghe từ 04/2024, kèm Track ID đã khớp.
   - Lịch sử xếp hạng: R AT Song data+, các bảng Sync files T05–T10/24, Artists Rank old, Album Rank old.
   - Các cặp tên đã ghép sẵn, đưa vào `aliases`.
4. **Đồng bộ Last.fm** bằng Cron:
   - Lưu thời điểm nghe chính xác đến giây.
   - Quét lại 7 ngày gần nhất để bắt các lượt gửi lên muộn và bỏ các lượt đã xoá hoặc sửa trên Last.fm.
   - Chống trùng với dữ liệu nhập từ Lark ở giai đoạn chồng lấn (so khớp theo ngày + giờ + phút + tên bài).
5. **Ghép lượt nghe với thư viện:** chuẩn hoá tên, dùng bảng `aliases`, và đưa các lượt chưa khớp vào hàng chờ.

**Xong khi:** D1 có đủ lượt nghe tới hôm nay; tổng lượt nghe theo tháng khớp với "Plays by Month" trên Lark (cho tới T05/26).

### Giai đoạn 2: bộ tính toán, khớp với Lark (Claude)

Thứ tự theo dashboard ưu tiên:
1. Số liệu tuần / tháng / năm / tổng (MUSIC CHARTS, MM (NEW)).
2. Xếp hạng bài theo tuần, tháng, 7 ngày, 1 tháng, 100 ngày, từ 04/2024 (Song Evolution).
3. Xếp hạng toàn thời gian của bài: mức lv1–lv20, R AT, quy tắc loại trừ (1.1 / 1.2).
4. Xếp hạng nghệ sĩ (Artist Evolution, AT ARTISTS), điểm PT, R ALL (pt).
5. Điểm RA, mức tăng hạng, lịch sử hạng theo tháng (1.3 / 1.4, AT SONGS R (RT) 2).
6. Album, thể loại, số bài theo năm phát hành (AT).

**Kiểm thử:** xuất giá trị công thức hiện tại từ Lark (R AT, RA AT*, R AT (No.) nghệ sĩ…), so với kết quả của server theo từng bài / nghệ sĩ, và ghi lại mọi chỗ lệch kèm lý do.

**Xong khi:** top 100 bài và top 30 nghệ sĩ khớp với Lark ở tháng T05/26 (tháng cuối cùng Lark còn đầy đủ dữ liệu).

### Giai đoạn 3: API (Claude)

| Endpoint | Dùng cho |
|---|---|
| `GET /summary?scope=week|month|year|all|fT0424` | thẻ số liệu, % so với kỳ trước |
| `GET /daily?week=…` / `?month=…` | lượt nghe theo ngày, theo thứ, theo giờ |
| `GET /charts/{songs|artists|albums|genres}?window=ww|7d|mm|1m|100d|fT0424|at` | tab Xếp hạng |
| `GET /history/songs?top=100` / `GET /history/artists` | lịch sử hạng, tab Diễn biến |
| `GET /rising?month=…` | bài / nghệ sĩ đang lên |
| `GET /entity/{type}/{id}` | trang chi tiết |
| `GET /recent` | bài vừa nghe |
| `POST /library` | app gửi thư viện Apple Music |
| `GET/POST /unmatched` | hàng chờ ghép bài |

Có khoá API riêng (app gửi kèm header), vì dữ liệu chỉ dành cho một người dùng.

### Giai đoạn 4: app iOS (Claude, cần Xcode và bản thiết kế)

1. Dựng dự án bằng XcodeGen; build và cài lên iPhone bằng dòng lệnh từ VS Code.
2. Chuyển design system từ Claude Design sang SwiftUI: màu, chữ, các thành phần dùng chung.
3. Đọc thư viện Apple Music (MediaPlayer) rồi gửi lên server.
4. Làm 5 tab theo `app-ios-dac-ta-trang.md`: Xếp hạng → Hôm nay → Diễn biến → Tổng quan → Thư viện; sau đó các trang chi tiết.
5. Lưu cache trên máy để mở app là có số liệu ngay.

### Giai đoạn 5: hoàn thiện

- Widget màn hình chính (lượt nghe hôm nay, top bài tuần).
- Công tắc sửa từng lỗi tính toán (danh sách trong `lark-base/README.md`).
- Thông báo tổng kết tuần.
- Ngừng dùng Lark Base sau khi chạy song song khoảng 1 tháng.

## Việc cần làm sau — Listening Fingerprint

Ghi nhận ngày 03/10/2026 theo yêu cầu người dùng. **Trạng thái: để sau, chưa triển khai.** Các công thức và ngưỡng dưới đây là đề xuất để xem xét khi bắt đầu, không phải công thức chính thức của Last.fm.

- [ ] Dựng biểu đồ radar thói quen nghe, khoảng 5–6 trục; đề xuất so sánh kỳ này với kỳ trước bằng cùng công thức.
- [ ] Hiển thị giải thích công thức, phạm vi lịch sử và dữ liệu thiếu; các chỉ số mở rộng dùng card và danh sách bài/nghệ sĩ minh họa.

### Năm trục nền tảng

| Trục | Công thức đề xuất |
|---|---|
| Consistency — Đều đặn | Số ngày có nghe / số ngày đã trôi qua trong kỳ |
| Discovery rate — Khám phá | Số nghệ sĩ lần đầu xuất hiện trong lịch sử đã ghi nhận / tổng nghệ sĩ khác nhau trong kỳ |
| Variance — Đa dạng | Số thể loại và mức phân bố lượt nghe giữa các thể loại; cân nhắc entropy, chuẩn hóa nhất quán giữa các kỳ |
| Concentration — Tập trung | Tỷ trọng lượt hoặc giờ nghe dành cho top 5 nghệ sĩ trong kỳ; ghi rõ cách chọn trọng số |
| Replay rate — Nghe lại | (Tổng lượt − số bài khác nhau) / tổng lượt trong kỳ |

### Bốn chỉ số mở rộng ưu tiên đề xuất

- [ ] **Tái khám phá:** tỷ lệ bài khác nhau trong kỳ từng nghe nhưng vắng ít nhất 90 ngày trước lần quay lại.
- [ ] **Khám phá rồi gắn bó:** trong nhóm nghệ sĩ mới, tỷ lệ được nghe lại vào ít nhất 3 ngày khác nhau trong 30 ngày tiếp theo; chỉ tính nhóm đã đủ thời gian theo dõi.
- [ ] **Độ đổi gu:** ½ × tổng chênh lệch tuyệt đối tỷ trọng nghe từng nghệ sĩ giữa hai kỳ (cùng cách tính trọng số).
- [ ] **Đào sâu nghệ sĩ:** số bài khác nhau đã nghe của từng nghệ sĩ, kèm tỷ lệ trên số bài của họ có trong thư viện; không gọi đó là tỷ lệ toàn bộ danh mục phát hành.

### Các ý tưởng mở rộng khác

- Luân chuyển bài nghe: tỷ lệ bài kỳ này không xuất hiện trong kỳ trước, gồm cả bài cũ quay lại.
- Khai thác thư viện: tỷ lệ bài hiện có trong thư viện được nghe trong kỳ; phân biệt mẫu số thư viện hiện tại và thư viện tại thời điểm lịch sử.
- Độ phủ album: số bài khác nhau đã nghe / số bài của đúng phiên bản album.
- Nghe dồn một bài: tỷ trọng lượt của bài đứng đầu và chuỗi nghe liên tiếp dài nhất.
- Chuỗi ngày nghe: chuỗi hiện tại và chuỗi dài nhất.
- Nhịp nghe trong ngày: tỷ trọng lượt theo sáng/chiều/tối/khuya.
- Thiên hướng bài dài: tỷ lệ lượt dành cho bài từ 6 phút, kèm thời lượng bài trung vị.
- Tuổi âm nhạc: trung vị năm nghe trừ năm phát hành, có trọng số theo lượt.
- Nghe ít phổ biến: dùng số người nghe Last.fm; cần tập tham chiếu đại diện trước khi tuyên bố percentile toàn cộng đồng.
- Đón nhạc mới: tỷ lệ lượt trong 30/90 ngày sau phát hành; phân biệt bản gốc và remaster/deluxe.
- Nghe liền album: suy luận từ chuỗi scrobble, thứ tự bài và khoảng cách thời gian; không khẳng định đã nghe hết từng bài.
- Bước ra khỏi thể loại quen: cần chuẩn hóa nhóm thể loại và khoảng cách giữa chúng.

### Dữ liệu và giới hạn cần giữ

App có lịch sử lượt nghe, thời điểm, nghệ sĩ, bài, thể loại và thời lượng. API công khai Last.fm đã kiểm tra chưa có endpoint trả sẵn Listening Fingerprint hay Global average; không tạo số trung bình cộng đồng giả. Có thể bổ sung tag qua artist.getTopTags.

Khám phá chỉ tính trong lịch sử đã ghi nhận, không lấy ngày thêm thư viện làm ngày nghe đầu tiên. Giờ nghe từ lượt × thời lượng là ước tính. Chưa có nhật ký skip từng lần để tính skip theo kỳ hoặc tỷ lệ nghe hết bài. Quy định rõ xử lý bài chưa khớp, dữ liệu thiếu, kỳ rỗng và kỳ chưa kết thúc trước khi triển khai. Không tự bổ sung đồng bộ Last.fm ngoài luồng thủ công đã được người dùng yêu cầu.

Nguồn tham khảo:
- [Last.fm API](https://www.last.fm/api)
- [Last.fm Listening report](https://www.last.fm/user/LastfmSupport/listening-report/year)
- [Spotify — The Dynamics of Exploration](https://research.atspotify.com/2022/07/the-dynamics-of-exploration-on-spotify)
- [Understanding Musical Diversity](https://people.jacobs.cornell.edu/mor/publications/thegoods/Park_ICWSM2015_MusicalDiversity.pdf)

## Rủi ro và cách xử lý

| Rủi ro | Cách xử lý |
|---|---|
| Không khớp được 100% với Lark vì Lark có lỗi phụ thuộc thứ tự dòng (hạng theo thứ tự dán, so sánh ô trống) | Ghi rõ từng chỗ lệch, bạn quyết định chấp nhận hay không |
| Last.fm và nhật ký Lark trùng / lệch ở giai đoạn chồng lấn | Trước 2/12/2024 dùng nhật ký Lark; sau đó dùng Last.fm làm nguồn chính, đối chiếu từng ngày |
| App tự ký bằng Apple ID miễn phí hết hạn sau 7 ngày | Build lại bằng một lệnh; hoặc mua tài khoản 99 USD/năm |
| Giới hạn gói Cloudflare miễn phí | Chỉ tính lại khi có lượt nghe mới; nâng lên 5 USD/tháng nếu cần |

## Cấu trúc thư mục

```
Pepple app/
├── ref/                     app Pebble tham khảo
└── music-stats/
    ├── docs/
    │   ├── KE-HOACH.md               (file này)
    │   ├── app-ios-dac-ta-trang.md   đặc tả từng trang
    │   ├── design-prompts/   prompt thiết kế
    │   └── lark-base/                phân tích Lark Base
    ├── zalo-miniapp/        bản Zalo đã làm (tham khảo)
    ├── server/              Cloudflare Worker + D1 (giai đoạn 1–3)
    └── ios/                 app SwiftUI (giai đoạn 4)
```
