# App iOS: sơ đồ trang và đặc tả từng trang

Dựa trên 4 ảnh chụp dashboard Lark (lưu ở `lark-base/screenshots/`): **MUSIC CHARTS**, **MM (NEW)**, **AT**, **AT fT04-24**. Hai dashboard **AT ARTISTS** và **AT SONGS R (RT) 2** chưa có ảnh. Theo cấu hình đọc qua API, mỗi cái chỉ có một khối danh sách: lần lượt là view của bảng 2. ARTIST và bảng 1.4.

Quyết định đã chốt: app iOS gốc; lượt nghe = số mốc Apple "Plays to 12/2024" + Last.fm từ 2/12/2024; công thức giữ nguyên như Lark (kể cả lỗi), sửa sau bằng công tắc riêng.

## Nguyên tắc chuyển từ dashboard sang điện thoại

- **Mọi số liệu đều tính động theo ngày hôm nay.** Trên Lark, nhiều khối hiện đang trống ("Không có dữ liệu", Monthly Plays = 0, Top 10 This Month trống) vì các bảng tháng đã dừng ở T05/26. App tính trực tiếp từ nhật ký lượt nghe nên không bị dừng.
- **Không vẽ thanh xếp chồng với 25 màu tháng.** Biểu đồ kiểu "TOP 25 ARTISTS (h)" tô mỗi tháng một màu, đọc được trên màn hình rộng nhưng không đọc được trên điện thoại. App hiển thị tổng, kèm một đường nhỏ (sparkline) theo tháng; chạm vào dòng thì mở chi tiết theo tháng.
- **Bảng nhiều cột thành danh sách có bộ chọn.** Ví dụ Song Evolution có các cột WW, 7D, MM, 1M, 100D, AT. Trên app, mỗi cột thành một lựa chọn trên thanh chọn kỳ, và chỉ hiện một danh sách tại một thời điểm.
- **Dấu "*"** (bài/nghệ sĩ đang nổi ở nhiều bảng cùng lúc, cột `!!` trong Lark) hiển thị bằng một huy hiệu nhỏ cạnh tên.

## Sơ đồ trang

```
Tab 1  Hôm nay        ← MUSIC CHARTS (phần trên), MM (NEW) (phần trên)
Tab 2  Xếp hạng       ← Song Evolution, Artist Evolution, AT SONGS R (RT) 2, AT ARTISTS
Tab 3  Diễn biến      ← Rising Songs and Ranking History, Rising Artists This Month
Tab 4  Tổng quan      ← AT, AT fT04-24, MM (NEW) (phần biểu đồ)
Tab 5  Thư viện       ← CHECK, bộ lọc Artist/Album/Song/Year của MUSIC CHARTS
Trang chi tiết: Bài hát · Nghệ sĩ · Album · Thể loại
```

---

## Tab 1. Hôm nay

| Khối trong app | Nguồn trên Lark | Nội dung |
|---|---|---|
| **Thẻ tuần** | MUSIC CHARTS: Weekly Plays / Tracks / Artists | Lượt nghe tuần này (31), số bài (20), số nghệ sĩ (8); % so với tuần trước (▼71.56%) |
| **Thẻ tháng** | Monthly Plays / Tracks / Artists | Như trên cho tháng hiện tại; % so với tháng trước |
| **Thẻ năm và tổng** | Yearly Plays (so với năm trước), Yearly Tracks / Artists, Total Plays / Songs / Artists | Hàng số nhỏ bên dưới |
| **Lượt nghe từng ngày trong tuần** | Daily Plays This Week (x) | Mỗi ngày 3 cột: hôm đó (PC DD), cùng thứ tuần trước (PC DD Last Week), mức cao của thứ đó (PC DD Max) |
| **Vừa nghe** | Last Scrobbles | Danh sách lượt nghe hôm nay; lượt chưa khớp thư viện có nhãn "chưa khớp" (chạm để ghép) |
| **Top 10 nghệ sĩ tuần này** | Top 10 Artists This Week | Bảng nghệ sĩ × thứ trong tuần (Mon…Sun), có dòng tổng |
| **Top 10 bài tháng này / tháng trước** | Top 10 Songs This Month / Last Month (MM NEW: Monthly Top 10 Songs / Artists) | Hai danh sách, chuyển qua lại bằng thanh chọn |
| **Bài đã nghe theo tháng thêm vào thư viện** | Track Played by Month Added | Đường theo tháng thêm: TP AT (fT4/24), TP 100D, TP MM, TP WW, New Songs |

## Tab 2. Xếp hạng

**Thanh chọn đối tượng:** Bài hát | Nghệ sĩ (Album, Thể loại thêm sau).
**Thanh chọn kỳ:** Tuần · 7 ngày · Tháng · 1 tháng · 100 ngày · Từ 04/2024 · Toàn thời gian.

| Kỳ | Nguồn trên Lark | Giá trị hiển thị |
|---|---|---|
| Tuần | Song/Artist Evolution cột WW | "4x Dialogue with t…" = số lượt trong tuần |
| 7 ngày, 1 tháng, 100 ngày | cột 7D, 1M, 100D | số lượt trong khung trượt |
| Tháng | cột MM | số lượt trong tháng |
| Từ 04/2024 | cột AT (fT4/24) | tổng lượt từ 04/2024 |
| Toàn thời gian | AT SONGS R (RT) 2 (bài), AT ARTISTS (nghệ sĩ), cột RT / Artist AT | hạng theo hệ thống mức lv1–lv20 (bài) hoặc theo giờ nghe (nghệ sĩ) |

**Mỗi dòng gồm:** hạng, mũi tên tăng/giảm so với tháng trước (^^^ / ^^ / ^ / – / v), tên bài · nghệ sĩ, chỉ số chính (lượt hoặc giờ), huy hiệu "*" nếu đang nổi.

### Top 100 bài mọi thời đại (thay AT SONGS R (RT) 2, nguồn bảng 1.4)

- **Bộ lọc nhanh:** Tất cả · Đang lên · Mới vào top 100.
- **Mỗi dòng:** hạng hiện tại, mũi tên (R AT Rise), tên bài · nghệ sĩ, mức lv + lượt nghe hoặc giờ nghe, đường nhỏ thứ hạng qua các tháng (cột Txx R), hạng cao nhất từng đạt và tháng đạt (R AT Min), số tháng có mặt trong top 100 (R AT MM Count).
- **Chạm vào dòng:** trang chi tiết bài hát với biểu đồ thứ hạng đầy đủ và khoảng cách tới hạng cao nhất (R cần tăng).

### Top nghệ sĩ mọi thời đại (thay AT ARTISTS, nguồn bảng 2. ARTIST, view "ARTIST AT")

- **Sắp xếp:** Giờ nghe (mặc định, như Lark) · Điểm tổng hợp (R ALL pt) · Lượt nghe. Hiện top 30 như view gốc.
- **Mỗi dòng:** hạng (R AT No.), mũi tên so với tháng trước (R AT Rise (MM)), tên nghệ sĩ, tổng giờ nghe dạng "2d 8h" (TS AT SUM), tổng lượt (PC AT MM), số bài đã nghe / số bài trong thư viện (TP / TC), điểm RA tổng, hạng từ 04/2024, số ngày từ lần nghe cuối (Last play day).
- **Huy hiệu "!!!"**: nghệ sĩ nằm trong top 10 từ 04/2024 nhưng không có mặt ở top 15 của 7 ngày, 1 tháng và 100 ngày gần đây (nghệ sĩ yêu thích đang bị bỏ quên).
- **Chạm vào dòng:** trang chi tiết nghệ sĩ.

## Tab 3. Diễn biến

| Khối trong app | Nguồn trên Lark | Nội dung |
|---|---|---|
| **Bài đang lên hạng** | Rising Songs and Ranking History (bảng 1.4, view "Rank History ^") | Danh sách vị trí hạng hiện tại (RT No.), kèm hạng của bài đó qua từng tháng T01/25 … T05/26. Trên app: mỗi dòng có biểu đồ đường thứ hạng; chỉ hiện bài có thay đổi hạng |
| **Nghệ sĩ đang lên trong tháng** | Rising Artists This Month (2. ARTIST, nhóm theo tháng) | Nhóm theo tháng (T01/26, T12/25…). Mỗi nghệ sĩ: số bài (TP), lượt (PC), giờ (TS), hạng tháng (R MM/YY*), hạng toàn thời gian tháng trước → tháng này (AT T11/25:12 → AT T12/25:11), mức tăng |
| **Biểu đồ thứ hạng (bump chart)** | MM (NEW): Song Evolution / Artist Evolution | Chọn khoảng tháng; vẽ đường thứ hạng của top 10 bài hoặc nghệ sĩ |

## Tab 4. Tổng quan

**Thanh chọn phạm vi:** Toàn thời gian (dashboard AT) · Từ 04/2024 (AT fT04-24) · Năm · Tháng (MM NEW).

| Khối trong app | Nguồn trên Lark | Ghi chú |
|---|---|---|
| **Các con số chính** | AT: Plays 22,334 · Songs 2,956 · Artists 400 · Albums 164 · Genres 73 | Theo phạm vi đang chọn |
| **Lượt nghe theo tháng** | Plays / Plays by Month (x) | Toàn thời gian có thêm cột "20T" (lượt trước khi theo dõi = số mốc Apple trừ nhật ký) |
| **Lượt nghe theo tuần** | Plays by Week (x) | Biểu đồ cột cuộn ngang |
| **Giờ nghe theo tháng** | Time Spent Listening by Month (h) | Trên Lark đang trống / không tải được |
| **Top 25 nghệ sĩ theo giờ** | TOP 25 ARTISTS (h) | Tổng giờ + đường nhỏ theo tháng |
| **Top 25 nghệ sĩ theo điểm** | TOP 25 ARTISTS (pt) | Điểm tổng hợp R ALL (pt); chạm để xem từng phần: RA AT, R AT, R AT T04/24, PT WW / MM / YY, R Album, R Song |
| **Top 15 bài theo lượt/giờ** | TOP 15 SONGS (x/h) | |
| **Top 15 bài theo điểm** | TOP 15 SONGS (pt) | Trên Lark đang trống |
| **Top 10 thể loại, Top 10 album (giờ)** | TOP 10 GENRES (h), TOP 10 ALBUMS (h) | Lark hiển thị nhãn album sai ("01." cho mọi dòng) |
| **Top 10 album theo điểm** | AT fT04-24: TOP 10 ALBUMS (pt) | R WW (x), R MM (x), R YY (x) |
| **Lượt nghe theo ngày, theo thứ, theo giờ** | MM (NEW): Daily Plays This Month, Plays by Weekday, Plays by Time of Day | Chỉ hiện khi chọn phạm vi Tháng |
| **Bài thêm vào thư viện theo năm phát hành** | Songs added by Release Year | Đường theo năm phát hành, mỗi thể loại một đường (tối đa 8 thể loại, còn lại gộp "Khác") |

## Tab 5. Thư viện

- **Tìm kiếm** nghệ sĩ, album, bài hát, năm (thay cho bộ lọc Artist / Album / Song / Year trên MUSIC CHARTS) → mở trang chi tiết.
- **Trạng thái đồng bộ** Last.fm và Apple Music; nút đồng bộ thư viện.
- **Lượt nghe chưa khớp** (≈12% hiện nay): chọn bài đúng một lần, hệ thống nhớ.
- **Kiểm tra số liệu:** bài có lượt nghe Apple lệch với hệ thống (CHECK Plays), bài trùng.
- **Cài đặt quy tắc:** nghệ sĩ đặc biệt, comment Archive / Stop rating, ngưỡng mức lv, các công tắc sửa lỗi.

## Trang chi tiết

- **Bài hát:** lượt nghe theo tháng (Song Plays by Month), hạng qua các tháng, mức lv, điểm RA và cách tính, ngày thêm, lần nghe cuối, số lần bỏ qua (Apple).
- **Nghệ sĩ:** giờ nghe theo tháng (Artist's Time Spent Listening by Month, so với tổng tất cả nghệ sĩ), lượt nghe theo tuần, top bài, hạng tuần / tháng / toàn thời gian, khoảng cách trung bình giữa các lần nghe (Avg / Longest last play).
- **Album, Thể loại:** giờ nghe theo tháng, các bài, hạng.

## Phát hiện từ ảnh chụp cần lưu ý khi đối chiếu số liệu

- AT fT04-24 hiển thị **Albums Play 3,126** và **Songs Play 4,436**, lớn hơn tổng số album (164) và số bài (2,956) của dashboard AT. Nguyên nhân: đếm các dòng "lần đầu nghe trong năm" (Record ID_… YY = 0) rồi cộng dồn qua các năm, và key album dùng tên album chưa chuẩn hoá. Đây là lỗi hiển thị: **đã quyết định sửa** (đếm số album / bài khác nhau thật sự trong phạm vi; nhãn album hiển thị đúng thứ hạng). Lỗi tính toán vẫn giữ nguyên để khớp Lark.
- Nhiều khối trên Lark đang trống do dữ liệu tháng đã dừng: Monthly Plays / Tracks / Artists = 0, Top 10 Songs This Month, Top 15 SONGS (pt), Time Spent Listening by Month. App sẽ hiển thị có số liệu, nên những khối này sẽ không khớp với Lark hiện tại; điều này là đúng.
