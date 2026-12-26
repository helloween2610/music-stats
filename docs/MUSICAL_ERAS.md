# Kỷ Nguyên Âm Nhạc (Musical Eras)

Tài liệu mô tả kiến trúc, thuật toán, dữ liệu và giao diện của tính năng **Kỷ nguyên âm nhạc (Musical Eras)** trên cả hai nền tảng **Mac** và **iPhone** trong **Sổ Nghe Nhạc (Music Stats V2)**.

---

## 1. Tổng quan

**Musical Eras** phân tích lịch sử nghe nhạc theo thời gian để nhận diện các giai đoạn (kỷ nguyên) mà một nghệ sĩ — hoặc cặp nghệ sĩ — thống trị gu nghe nhạc của bạn, xen kẽ với các mốc chuyển tiếp ngắn hạn và dòng thời gian quá khứ (từ năm 2000 đến hiện tại).

**Vị trí trong ứng dụng:**
- **Trang chính:** Tab **Diễn biến (Trends)** → mục **Eras**.
- **Liên kết chéo:** Tự động hiển thị trong khối **Cột mốc nghe nhạc** ở trang chi tiết **Artist** và **Album** (chạm vào để nhảy thẳng tới đúng kỷ nguyên tương ứng).

---

## 2. Nguồn dữ liệu & Lưu trữ

### 2.1. Backend API (`server/src/eras.ts`)
- **Endpoint:** `GET /history/eras-input?v=4`
- **Nguồn bảng:** `effective_plays LEFT JOIN tracks`
- **Bộ lọc chuẩn:**
  - Loại trừ lượt `bonus` (`p.source <> 'bonus'`).
  - Chỉ lấy các lượt có ngày phát thực tế (`play_date IS NOT NULL AND play_date <> ''` và `play_date <= asOf`).
  - Nghệ sĩ chuẩn hóa theo thứ tự ưu tiên: `album_artist` → `track.artist` → `play.artist`.
- **Dữ liệu trả về gồm 2 cấp:**
  1. **`weeks` (chính):** Gom theo tuần ISO (bắt đầu từ thứ Hai), kèm `startDate` / `endDate` thực tế trong tuần, tổng lượt phát, thời lượng (`durationSeconds`), số ngày nghe (`activeDays`), Top Artist / Album / Song, phân bố theo giờ (`hours: 0..23`) và danh sách ngày nghe (`activeDates`).
  2. **`months` (dự phòng):** Gom theo tháng `YYYY-MM`.

### 2.2. Store & Cache dùng chung (`src/lib/eras-index-store.ts`)
- Cache bộ nhớ **TTL 10 phút** + lưu bền trên `localStorage` (`stats-eras-index-v4`).
- Nếu không gọi được `/history/eras-input`, tự động fallback sang cache cục bộ hoặc dựng từ `/history/artists` + `/daily`.

---

## 3. Thuật toán phân đoạn tự động (`src/lib/musical-eras.ts`)

Phiên bản hiện hành: **`tvd-weekly-v6`** (chạy theo tuần ISO với ngày bắt đầu/kết thúc thực tế).

### 3.1. Phân bố nghệ sĩ & TVD
- Mỗi tuần đủ điều kiện phải có **≥ 5 lượt phát** và **≥ 1 ngày nghe**.
- Phân bố trọng số nghệ sĩ ưu tiên theo **thời lượng nghe (`durationSeconds`)**, fallback sang số lượt phát (`plays`).
- Mức độ thay đổi gu nghe giữa 2 giai đoạn được đo bằng **Total Variation Distance (TVD)**:
  $$TVD(p, q) = \frac{1}{2} \sum_i |p_i - q_i| \in [0, 1]$$

### 3.2. Quy tắc tách & xác nhận ranh giới
- **Đứt quãng thời gian:** Khoảng trống `> 14 ngày` giữa 2 tuần hợp lệ → bắt đầu chuỗi mới.
- **Giữ nguyên kỷ nguyên:** Nếu tuần mới vẫn có cùng nghệ sĩ dẫn đầu (`leadArtist`), tiếp tục nối vào chuỗi hiện tại.
- **Xác nhận chuyển kỷ nguyên:** Tách chuỗi khi:
  - `TVD >= 0.55` so với cửa sổ 3 tuần gần nhất, **hoặc**
  - Đổi nghệ sĩ dẫn đầu kèm `TVD >= 0.40` và tuần kế tiếp xác nhận cùng nghệ sĩ mới.
- **Chống nhiễu 1 tuần:** Nếu tuần kế tiếp quay lại nghệ sĩ cũ hoặc `TVD < 0.45` với kỷ nguyên cũ, tuần lệch sẽ được gộp lại thay vì tách kỷ nguyên.

### 3.3. Phân loại đoạn (`EraSegment.kind`)
| Loại | Điều kiện | Ý nghĩa hiển thị |
|---|---|---|
| **`era`** (Kỷ nguyên) | Khoảng thời gian **≥ 15 ngày** và **≥ 30 lượt phát** | Thẻ Kỷ nguyên đầy đủ có đánh số `#N`, mở rộng xem Era DNA & Top 10. |
| **`transition`** (Chuyển tiếp) | Ngắn hơn ngưỡng Kỷ nguyên | Mốc chuyển tiếp gọn với icon mũi tên `⇢`, số lượt phát của nghệ sĩ dẫn đầu và số ngày nghe. Các đợt nghe riêng biệt **≥ 14 ngày & ≥ 100 lượt** được tách riêng không gộp chung. |
| **`provisional`** / **`ongoing`** | Chứa tuần hiện tại chưa kết thúc | Kỷ nguyên đang diễn ra hiển thị nhãn **`Nay`** màu xanh và viền/ánh sáng xanh lục nhạt. |

### 3.4. Hậu xử lý & Quy tắc hiển thị đặc biệt
- **Gộp kỷ nguyên liền kề:** Hai kỷ nguyên liền nhau có cùng nghệ sĩ dẫn đầu (hoặc chỉ cách nhau 1 mốc chuyển tiếp `< 15 ngày`) sẽ được gộp thành một kỷ nguyên thống nhất.
- **Đồng dẫn dắt (Co-headliner):** Khi Top 1 và Top 2 của một kỷ nguyên có chênh lệch thời lượng nghe **≤ 3 giờ**, thẻ tự động hiển thị **2 avatar chồng nhau**, dòng phụ `& <Artist 2>`, và gộp tổng lượt phát của cả hai nghệ sĩ.
- **Nghệ sĩ đa kỷ nguyên:** Khi một nghệ sĩ dẫn dắt **> 1 phân đoạn** (tính cả Legacy và Chuyển tiếp), thẻ Kỷ nguyên tự động hiển thị thêm **tên album chủ đạo** và **bìa album vuông bo góc** lồng bên cạnh avatar nghệ sĩ.
  - Ghi đè album tiêu biểu đã tinh chỉnh: `Aephanemer` (`08/2025`) → *A Dream of Wilderness*, `Wintersun` → *TIME*, `Metallica` → *Ride the Lightning*.

---

## 4. Dòng thời gian đầy đủ (`#1` → `#18` & Mốc chuyển tiếp)

### 4.1. Giai đoạn Tiền sử / Legacy (`#1`–`#5`) & Týr (`#6`)
Các giai đoạn trước khi có log từng ngày đầy đủ (từ `04/2024`) được cố định để nối liền lịch sử nghe nhạc từ năm 2000:

| # | Giai đoạn | Nghệ sĩ / Danh sách | Ghi chú |
|---|---|---|---|
| **#1** | `2000–2010` | Stratovarius, Helloween, Rhapsody, Kamelot, Skid Row, Guns N' Roses, Savatage, Sentenced, TCS | Cột `2000–2020`, dạng chip nghệ sĩ bấm mở trang Artist |
| **#2** | `2010–2020` | Led Zeppelin, Pink Floyd, Queen, Buc Tuong, Ozzy Osbourne, Estatic Fear, Haggard, Ensiferum, Wintersun | Cột `2000–2020`, xếp ngay dưới `#1` |
| **#3** | `2020–2023` | Sopor Aeternus, Metallica, Helloween, Buckethead, Scorpions, A.A.WILLIAMS | Cột `2020–03/24` |
| **#4** | `2020–03/24` | **MONO** (`4 năm · 1.358x · ~7d 23h`) | Thống kê thực trước `04/2024` |
| **#5** | `2020–03/24` | **No Clear Mind & I Am No Hero** (`4 năm · 2.110x · ~7d 23h`) | Đồng dẫn dắt, thống kê thực trước `04/2024` |
| **#6** | `03/24–13/5/24` | **Týr** (`~2 tháng · 631x · ~2d 14h`) | Bắt đầu từ ô `T3/2024` (507x tháng 3 + 124x tháng 4–5/2024) |

### 4.2. Giai đoạn theo dõi tự động (`#7` trở đi) & Mốc chuyển tiếp bổ sung
- Tất cả các Kỷ nguyên do thuật toán `tvd-weekly-v6` sinh ra từ `04/2024` đến `Nay` được đánh số nối tiếp từ **`#7`** (`eraNumber + 6`) đồng nhất trên **Gantt**, **List** và **Cột mốc nghe nhạc**.
- **Mốc chuyển tiếp dữ liệu thật bổ sung:**
  - `Ayreon` (`1/5–26/5/24 · 77x · 20 ngày nghe`)
  - `Aether` (`1/7–29/8/24 · 131x · 19 ngày nghe`)
  - `Therion` (`1/10–30/10/24 · 247x · 21 ngày nghe`)
  - `Mors Principium Est` (`27/9–25/10/25 · 189x · 18 ngày nghe`)
- **Lọc nhiễu:** Ẩn mốc chuyển tiếp quá nhỏ `Sopor Aeternus` (`≤ 5 ngày nghe`).

---

## 5. Thiết kế giao diện (Mac & iPhone)

### 5.1. Chế độ xem theo nền tảng
- **Mac Desktop:** Luôn hiển thị **Biểu đồ Gantt** toàn màn hình ở phía trên (không hiện công tắc chuyển chế độ) và **Thẻ chi tiết Kỷ nguyên** đang chọn neo sát cạnh dưới viewport. Mặc định tự chọn Kỷ nguyên mới nhất và cuộn ngang tới cuối trục thời gian.
- **iPhone / Mobile:** Có công tắc dạng icon-only **`List / Gantt`** (đồng bộ kiểu nút nguồn trong trang Artist). Mặc định mở ở **`List`** mỗi lần vào trang; chuyển đổi qua lại giữa `List` và `Gantt` sẽ không tự mở rộng thẻ.

### 5.2. Biểu đồ Gantt (`src/components/eras-gantt-chart.tsx`)
- **2 cột Legacy cố định bên trái:** `2000–2020` (`296px`) và `2020–03/24` (`276px`), các thẻ xếp dọc cách nhau `10px`.
- **Trục thời gian thích ứng mật độ (Adaptive Monthly Scale):**
  - Tháng có ≥ 2 sự kiện bắt đầu: `7.2 px/ngày`.
  - Tháng có 1 sự kiện bắt đầu: `4.6 px/ngày`.
  - Tháng yên tĩnh: nén gọn `1.8 px/ngày` (tối thiểu `28px/ô`).
  - Năm căn giữa phía trên, nhãn tháng `T1`–`T12` ở dưới, kèm đường kẻ dọc `Nay` màu nổi bật.
- **Xếp làn không chồng lấn:** Tự động đóng gói theo thuật toán greedy first-fit kết hợp ghim hàng ưu tiên (hàng 1–5) cho các mốc dày đặc (như giai đoạn hè 2025 và cuối 2026) để tránh đè lên nhau.
- **Thẻ Chuyển tiếp trên Gantt:** Nền trong suốt, viền nét đứt giống List, ẩn tên album dạng chữ (giữ ảnh bìa lồng nếu có), chiều ngang co gọn vừa khít nội dung (`width: max-content`).

### 5.3. Nội dung chi tiết khi mở rộng một Kỷ nguyên (`src/components/musical-eras-panel.tsx`)
1. **Era DNA (Chữ ký thói quen):**
   - **Độ tập trung:** `Nghe sâu` (Top 1 ≥ 55%), `Tập trung` (≥ 35%), hoặc `Nghe rộng` (< 35%) kèm `%`.
   - **Cường độ:** Thời lượng trung bình mỗi ngày có nghe (`~Xh Ym/ngày`).
   - **Độ bền:** Chuỗi ngày nghe liên tiếp dài nhất trong kỷ nguyên (`Chuỗi N ngày`, hiện khi ≥ 2 ngày).
   - *(Lưu ý: Khung giờ đỉnh 3 tiếng `peakWindowLabel` vẫn được tính trong dữ liệu nhưng đang ẩn trên UI theo yêu cầu gọn gàng.)*
2. **4 khối bảng xếp hạng trong kỷ nguyên** (mặc định hiển thị Top 3, có nút **`Xem thêm Top 10` / `Thu gọn Top 3`**):
   - **Top 10 Artist** (`%` tỷ trọng + thời lượng nghe).
   - **Mới & Quay lại** (nghệ sĩ lần đầu vào Top của một kỷ nguyên gắn nhãn `Mới`; nghệ sĩ vắng mặt ở kỷ nguyên trước rồi trở lại gắn nhãn `↺`).
   - **Top 10 Albums** (thời lượng nghe / lượt phát).
   - **Top 10 Song** (lượt phát).

---

## 6. Sống lại kỷ nguyên (Era Time-Capsule Playback)

Được triển khai tại `src/lib/era-time-capsule.ts`, kích hoạt qua nút **`Sống lại kỷ nguyên`** ở góc dưới thẻ chi tiết:

1. **Tuyển chọn bài trong thư viện** (loại bỏ các bài bị đánh dấu Dislike, chống trùng theo `artist + title`).
2. **Khóa cứng Top Songs của kỷ nguyên:** Luôn chọn trước các bài trong **Top Songs** của kỷ nguyên theo đúng thứ tự nổi bật (`#1, #2, ...`), không trộn ngẫu nhiên làm rơi bài top.
3. **Lấp đầy theo độ nổi bật nếu còn dư thời lượng:** Nếu tổng thời lượng các bài Top Songs chưa đủ **45 phút**, phần còn lại được lấp đầy bằng những bài có lượt phát cao nhất (ưu tiên bài Loved) thuộc **Top Albums**, sau đó đến **Top 12 Artist** của kỷ nguyên, rồi cân chỉnh bằng **Exact-Fit Duration (`±30 giây`)**.
4. **Giữ bài #1 mở đầu & giãn cách nghệ sĩ:** Bài nổi bật nhất kỷ nguyên (`#1`) luôn đứng đầu danh sách phát, các bài tiếp theo được giãn cách mềm để tránh dồn liên tiếp cùng nghệ sĩ, sau đó gửi sang trình phát native (Apple Music / Music.app) với tiêu đề hàng đợi `Kỷ nguyên · <Tên nghệ sĩ>`.

---

## 7. Tích hợp Cột mốc nghe nhạc (`src/components/era-milestone-footer.tsx`)

- **Trang Artist:** Tự động gắn cột mốc `Dẫn dắt Kỷ nguyên #N` (hoặc `Đồng dẫn dắt Kỷ nguyên #N`, `Dẫn dắt K Kỷ nguyên (#...)` nếu nhiều hơn 1).
- **Trang Album:** Tự động gắn cột mốc `Album chủ đạo Kỷ nguyên #N` khi album là Top Album của nghệ sĩ dẫn dắt / đồng dẫn dắt trong kỷ nguyên đó.
- **Điều hướng trực tiếp:** Chạm vào cột mốc sẽ chuyển sang tab `Diễn biến → Eras`, tự động chọn (`focusEraId`) và cuộn mượt tới đúng thẻ kỷ nguyên tương ứng.

---

## 8. Bản đồ file mã nguồn

| Thành phần | Đường dẫn |
|---|---|
| Backend SQL tổng hợp tuần & tháng | `server/src/eras.ts` |
| Thuật toán phân đoạn TVD, Era DNA & kiểu dữ liệu | `zalo-miniapp/music-stats/src/lib/musical-eras.ts` |
| Store dùng chung, cache & tra cứu badge Artist/Album | `zalo-miniapp/music-stats/src/lib/eras-index-store.ts` |
| Tạo hàng đợi phát "Sống lại kỷ nguyên" (45 phút) | `zalo-miniapp/music-stats/src/lib/era-time-capsule.ts` |
| Giao diện danh sách, chi tiết Era DNA & Top 10 | `zalo-miniapp/music-stats/src/components/musical-eras-panel.tsx` |
| Giao diện biểu đồ Gantt tương tác (Mac & iPhone) | `zalo-miniapp/music-stats/src/components/eras-gantt-chart.tsx` |
| Tích hợp vào khối Cột mốc nghe nhạc (Artist & Album) | `zalo-miniapp/music-stats/src/components/era-milestone-footer.tsx` |
| Style chung & layout neo đáy Mac Desktop | `zalo-miniapp/music-stats/src/css/app.scss`, `desktop.scss` |
