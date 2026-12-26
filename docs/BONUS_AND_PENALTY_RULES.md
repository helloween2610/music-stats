# Hệ thống Quy tắc Thưởng & Phạt — Sổ Nghe Nhạc (Music Stats V2)

Tài liệu mô tả đầy đủ kiến trúc, công thức, điều kiện kích hoạt, quy chế bật/tắt/thu hồi của toàn bộ **6 quy tắc thưởng (Bonus)** và **2 quy tắc phạt/trừ (Penalty/Deduction)** đang chạy trên **Backend (Cloudflare Worker + D1)**, **Mac (`StatsMac`)**, **iPhone (`App`)** và **Frontend**.

---

## 1. Triết lý & Kiến trúc lõi

1. **Tách biệt hoàn toàn Raw vs Effective (Immutable Ledger)**
   - Bảng `plays` lưu **lịch sử nghe thực tế bất biến** (mỗi lần nghe xong = `1.0x` = `1000` milli-plays). Không có quy tắc thưởng/phạt nào được phép sửa hay xóa dữ liệu gốc trong `plays`.
   - Mọi khoản thưởng nằm ở sổ cái `bonus_events` (kèm `bonus_event_triggers`, `bonus_rule_settings`, `bonus_rule_epochs`, `bonus_award_tombstones`).
   - Mọi khoản trừ (`sleep` / `read` / `inactivity`) lưu dấu vết trong `settings` và được ghép vào tầng chiếu (`effective_plays`, `effective_play_contributions`, `CloudPlayStore.swift`).
2. **Đơn vị số nguyên cố định (`milli-plays`)**
   - `1.0x = 1000` milli-plays, `0.5x = 500`, `0.3x = 300`, `0.2x = 200`, `0.1x = 100`.
   - Thời lượng thưởng/trừ luôn tỷ lệ thuận tuyệt đối với thời lượng bài (`duration_s`):
     $$\text{bonus\_duration\_ms} = \left\lfloor \text{duration\_s} \times 1000 \times \frac{\text{milli}}{1000} \right\rfloor$$
3. **Múi giờ chuẩn Việt Nam (`UTC+7`)**
   - Mọi ranh giới "trong ngày", "ngày hôm qua", "ngày kỷ niệm tháng" đều tính theo ngày lịch Việt Nam (`VN_OFFSET = +7h`).
4. **Hiệu lực theo Epoch & Thu hồi vĩnh viễn (Tombstone)**
   - **6 quy tắc thưởng**: Chỉ đánh giá các lượt nghe phát sinh trong khoảng `[enabled_from, disabled_at)` của `bonus_rule_epochs` — **không hồi tố** khi bật lại. Tắt quy tắc sẽ lập tức đưa đóng góp hiệu lực về `0` trên bảng xếp hạng nhưng vẫn giữ lịch sử audit.
   - **Thu hồi từng sự kiện (Revoke)**: Ghi vào `bonus_award_tombstones` (hoặc `revokedAt` trong `settings` với sleep/inactivity). Một sự kiện đã thu hồi sẽ không bao giờ bị tính lại khi đồng bộ hay tái đánh giá.
   - **Loại trừ nguồn đếm tổng**: Các dòng `apple-music:count:*` (suy luận gộp số lượng, không có mốc thời gian chuẩn) bị loại khỏi đánh giá thưởng.

---

## 2. Bảng tóm tắt 8 quy tắc hiện hành

| # | Mã quy tắc (`rule_type`) | Tên hiển thị | Loại | Mức cộng / trừ | Mặc định | Cơ chế kích hoạt |
|---|---|---|---|---|---|---|
| 1 | `intentional_start` | Chủ động bắt đầu | Thưởng | **+0.5x** (`+500`, tối đa 3 lần/bài/ngày VN) | Tắt | Nhấn Phát trực tiếp 1 bài, hoặc Phát từ đây ở vị trí gốc > 0 |
| 2 | `consecutive_replay` | Nghe lại liên tiếp | Thưởng | **+0.3x / +0.2x / +0.1x** | Tắt | Nghe cùng 1 bài liền kề (lần 2 / lần 3 / từ lần 4) |
| 3 | `daily_replay` | Nghe lại trong ngày | Thưởng | **+0.1x** (`+100`) | Tắt | Lần nghe thứ 2+ trong cùng ngày VN, có bài khác xen giữa |
| 4 | `daily_loyalty` | Tình yêu bền vững | Thưởng | **+0.1x** (`+100`) | Tắt | Nghe 2 ngày lịch VN liên tiếp, tuổi bài `≥ 10 ngày` |
| 5 | `discovery_streak` | Khám phá thành công | Thưởng | **+0.2x** (`+200`) | Tắt | Nghe 2 ngày lịch VN liên tiếp, tuổi bài `< 10 ngày` |
| 6 | `era_journey` | Hành trình Eras | Thưởng | **+0.5x** (`+500`) | **Bật** | Mọi bài nghe xong trong hàng chờ Hành trình âm nhạc |
| 7 | `sleep` (gồm `read`) | Trừ do nghe ngủ / Read | Phạt | **Sleep 3/5**: 0.5/0.3/0.1x · 0.4/0.3/0.1x; **Read**: 0.6/0.5/0.4x | **Bật** | Phiên Nghe ngủ (icon mặt trăng) hoặc phiên Read (giảm theo vị trí bài) |
| 8 | `inactivity` | Trừ do không nghe | Phạt | **Miễn tháng 1**, từ tháng 2: **-0.1x đến -0.7x / tháng** | **Bật** | Theo Level hiện tại, áp dụng từ `01/06/2026` |

---

## 3. Chi tiết 6 Quy tắc Thưởng (Bonus Rules)

### 3.1. `intentional_start` — Chủ động bắt đầu (`+0.5x`)
- **Ý nghĩa**: Thưởng cho hành động chủ động chọn nghe một bài cụ thể, phân biệt với việc nghe thụ động theo đuôi hàng chờ (queue tail).
- **Điều kiện**:
  - Lượt nghe có `start_intent_id` hợp lệ được ghi nhận từ native bridge (iOS/Mac) trước khi phát.
  - `start_reason === 'selected_play'` (nhấn Phát trực tiếp 1 bài ở bất kỳ đâu), **HOẶC** `start_reason === 'selected_play_from_here'` **VÀ** `source_position > 0` (chọn "Phát từ đây" từ bài thứ 2 trở đi trong danh sách; chọn bài đầu tiên ở index `0` không tính).
- **Mức thưởng**: `+500` milli-plays (`+0.5x`) và `+50%` thời lượng bài. **Giới hạn tối đa 3 lần thưởng / bài / ngày lịch Việt Nam** (tối đa `+1.5x/bài/ngày` trên toàn bộ thiết bị; sự kiện bị `manual_revoke` vẫn giữ suất trong ngày để lượt thứ 4 không tự thế chỗ).
- **Bảo vệ chống lạm dụng**:
  - Intent chỉ gắn đúng **1 lần duy nhất** vào bài được chọn; các bài phát nối tiếp phía sau trong queue (`queue_tail`) không kế thừa intent.
  - Nếu người dùng bỏ qua giữa chừng hoặc chọn bài khác, intent cũ bị đánh dấu `cancelled` / `superseded`.

### 3.2. `consecutive_replay` — Nghe lại liên tiếp (`+0.3x` → `+0.2x` → `+0.1x`)
- **Ý nghĩa**: Ghi nhận khoảnh khắc "nghiện" một bài hát và bấm lặp lại ngay lập tức.
- **Điều kiện**:
  - Bài hiện tại có cùng `track_id` với bài hoàn tất ngay liền trước nó (`previous[0]`), **không giới hạn khoảng cách thời gian** giữa 2 lần nghe.
  - Một bài khác hoàn tất ở giữa sẽ ngắt chuỗi ngay lập tức.
- **Mức thưởng giảm dần (diminishing returns)**:
  - Lần 2 liên tiếp (`chain.length === 2`): **`+0.3x`** (`+300` milli-plays)
  - Lần 3 liên tiếp (`chain.length === 3`): **`+0.2x`** (`+200` milli-plays)
  - Từ lần 4 liên tiếp trở đi (`chain.length >= 4`): **`+0.1x`** (`+100` milli-plays)
- **Bằng chứng (`triggers`)**: Lưu tối đa 4 lượt nghe gần nhất trong chuỗi để kiểm tra lại nếu có lượt nghe đến muộn (out-of-order sync).

### 3.3. `daily_replay` — Nghe lại trong ngày (`+0.1x`)
- **Ý nghĩa**: Thưởng khi quay lại nghe lại một bài trong cùng ngày sau khi đã nghe các bài khác.
- **Điều kiện**:
  - Bài ngay liền trước **phải khác** bài hiện tại (`previous[0]?.track_id !== current.track_id`) — tách biệt hoàn toàn, không cộng chồng với `consecutive_replay`.
  - Đã có ít nhất 1 lượt hoàn tất của cùng `track_id` trong cùng ngày lịch Việt Nam trước thời điểm hiện tại.
- **Mức thưởng**: **`+0.1x`** (`+100` milli-plays) cho mỗi lần quay lại trong ngày.

### 3.4. `daily_loyalty` — Tình yêu bền vững (`+0.1x`)
- **Ý nghĩa**: Thưởng cho những bài hát cũ vẫn được quay lại nghe liên tiếp qua nhiều ngày.
- **Điều kiện**:
  - Bài hát có `date_added` hợp lệ trong thư viện và **tuổi bài tại ngày nghe `≥ 10 ngày`** (`ageDays >= 10`).
  - Có ít nhất 1 lượt nghe của cùng `track_id` vào **ngày hôm qua** theo lịch Việt Nam (`yesterday`).
  - **Tối đa 1 lần / bài / ngày** (`awardKey = track_id:YYYY-MM-DD`), dù ngày hôm đó nghe bài này nhiều lần.
- **Mức thưởng**: **`+0.1x`** (`+100` milli-plays) cho ngày liên tiếp thứ 2 trở đi.

### 3.5. `discovery_streak` — Khám phá thành công (`+0.2x`)
- **Ý nghĩa**: Thưởng mạnh hơn cho bài hát mới thêm vào thư viện mà bạn thực sự yêu thích và nghe liên tiếp nhiều ngày.
- **Điều kiện**:
  - Bài hát có `date_added` hợp lệ và **tuổi bài tại ngày nghe `< 10 ngày`** (`ageDays < 10`).
  - Có ít nhất 1 lượt nghe của cùng `track_id` vào **ngày hôm qua** theo lịch Việt Nam.
  - **Tối đa 1 lần / bài / ngày** (`awardKey = track_id:YYYY-MM-DD`).
  - **Loại trừ lẫn nhau** với `daily_loyalty`: nếu `date_added` sau này được sửa lại qua đồng bộ metadata, hàm `revalidateBonusTrackMetadata` tự động thu hồi (hoặc khôi phục) để không bao giờ cộng đúp 2 quy tắc này.
- **Mức thưởng**: **`+0.2x`** (`+200` milli-plays).

### 3.6. `era_journey` — Hành trình Eras (`+0.5x`)
- **Ý nghĩa**: Khuyến khích nghe lại dòng chảy âm nhạc qua các Kỷ nguyên (Musical Eras) thay vì chỉ xoay quanh vài playlist quen thuộc.
- **Điều kiện**:
  - Hàng chờ được khởi tạo từ **Hành trình âm nhạc** (bấm `45p` / `1h` / `1h30p` trong `EraJourneySheet` hoặc nhấn giữ nút **`Eras`** trong menu Phát random).
  - Native bridge (iOS & Mac) gắn `NativeBonusPlayIntent` chế độ toàn queue (`action = "era-journey"`, `queuePersistentIds`) nên **mọi bài hoàn tất trong hàng chờ đó** đều mang `start_reason = 'era_journey'` và `start_intent_id`.
  - Bỏ qua 1 bài giữa hàng chờ không làm hủy intent của các bài còn lại; chỉ khi bạn phát một danh sách/bài khác (hoặc hết hạn 24h) thì intent mới tự đóng.
- **Mức thưởng**: **`+0.5x`** (`+500` milli-plays và `+50%` thời lượng bài) — tức mỗi bài nghe xong trong Hành trình tính tổng `1.5x`. Mặc định **Bật**. Không áp dụng giới hạn 3 lần/ngày của `intentional_start`.

---

## 4. Chi tiết 2 Quy tắc Phạt / Trừ (Penalty / Deduction Rules)

### 4.1. `sleep` — Trừ do nghe ngủ & Nghe đọc (`Read`)
- **Ý nghĩa**: Nghe lúc ngủ hoặc lúc đọc sách có mức độ chú ý thấp hơn nghe tập trung, tránh làm phồng giả tạo thứ hạng All-time của các bài nhạc nhẹ / post-rock / ambient.
- **Cơ chế công thức theo thứ tự bài (`shared/sleep-listening.ts`, `sessionPosition` 1-based)**:
  - **Chế độ `Read`** (`mode = 'read'`, phát từ menu Phát random → `Read`):
    - Bài 1: giữ **`0.6x`** (`600`, trừ `-0.4x`)
    - Bài 2: giữ **`0.5x`** (`500`, trừ `-0.5x`)
    - Bài 3 trở đi: giữ **`0.4x`** (`400`, trừ `-0.6x`)
    - *(Fallback nếu thiếu `sessionPosition`: `0.5x` cố định)*
  - **Chế độ `Sleep`** (bật bằng icon mặt trăng ở màn Đang phát hoặc menu Phát random → `Sleep` 3 bài / 5 bài):
    - **Queue 3 bài**: Bài 1 giữ **`0.5x`** (`500`) · Bài 2 giữ **`0.3x`** (`300`) · Bài 3+ giữ **`0.1x`** (`100`) *(tổng `0.9x`)*
    - **Queue 5 bài**: Bài 1 giữ **`0.4x`** (`400`) · Bài 2 giữ **`0.3x`** (`300`) · Bài 3–5+ giữ **`0.1x`** (`100`) *(tổng `1.0x`)*
    - **Queue khác 3/5 hoặc thiếu `sessionPosition`**: giữ công thức dự phòng `max(100, round(10 / queueCount) × 100)`.
- **Chặn cộng dồn thưởng**: Mọi lượt nghe đã gắn dấu `sleep-play:v1:<playId>` sẽ **bị chặn nhận tất cả 6 loại thưởng** ở trên (`insertAward` tự động từ chối / thu hồi nếu trigger là lượt nghe ngủ/đọc).
- **Thu hồi & Tắt**:
  - Thu hồi 1 sự kiện Sleep sẽ thu hồi **toàn bộ phiên (`sessionId`)** đó (`sleep-revoke:v1:<sessionId>`).
  - Tắt quy tắc `sleep` trong Cài đặt sẽ khôi phục tín dụng về `1.0x` trên bảng xếp hạng nhưng giữ nguyên lịch sử phiên ngủ.

### 4.2. `inactivity` — Trừ do không nghe (Monthly Decay theo Level)
- **Ý nghĩa**: Tạo tính động cho bảng xếp hạng All-time — bài hát ở thứ hạng cao cần tiếp tục được nghe để giữ vững vị trí; bài bị bỏ quên lâu ngày sẽ giảm dần điểm xếp hạng (chỉ ảnh hưởng xếp hạng, không xóa lượt nghe gốc).
- **Thời điểm hiệu lực & Phạm vi**:
  - Áp dụng từ **`01/06/2026`** (`INACTIVITY_START = '2026-06-01'`), ngày lịch Việt Nam.
  - **Loại trừ**: bài có `no_rating = 1`, chứa `Archive` trong comment/title/album, genre chứa `NHAC` hoặc `PIANO`, và ngừng tính sau `stop_rating_at`.
- **Cơ chế lịch trừ (`shared/inactivity-ranking.ts`)**:
  - Mốc neo (`anchor`) ban đầu là `max('2026-06-01', date_added)`. Mỗi lần bài có lượt nghe thật mới (`is_play = 1`), đồng hồ reset về ngày nghe đó.
  - **Miễn kỳ đầu (`k = 1`)**: tháng kỷ niệm đầu tiên sau mỗi lần neo được miễn (không trừ); bắt đầu trừ từ kỳ thứ 2 (`k ≥ 2`). Kẹp ngày cuối tháng độc lập (`31/01 → 28/02 miễn → 31/03 trừ`). Nghe lại đúng ngày đến hạn sẽ reset đồng hồ và không bị trừ kỳ đó.
- **Cơ chế xác định Level & Mức trừ**:
  - Ngay trước mỗi kỳ trừ, hệ thống tính số lượt/phút hiệu dụng còn lại sau khi nhân `rank_weight` (`1`, `3/4`, `1/2`, `1/4`) và trừ các kỳ decay trước đó:
    - **Bài ngắn** (`duration < 6 phút`, mặc định): tính theo lượt nghe — mỗi `10x` tăng 1 Level, `Lv12 = 100x`, `Lv15 = 120x`, `Lv20 = 150x`.
    - **Bài dài** (`duration ≥ 6 phút`): tính theo phút nghe — mỗi `60 phút` tăng 1 Level, `Lv12 = 600p`, `Lv15 = 720p`, `Lv20 = 900p`.
  - **Bảng mức trừ mỗi tháng theo Level**:

| Level trước kỳ trừ | Mức trừ / tháng (`milli-plays`) | Quy đổi |
|---|---|---|
| Lv 0 – Lv 4 | `0` | Miễn trừ |
| Lv 5 – Lv 7 | `-100` | **-0.1x / tháng** |
| Lv 8 | `-200` | **-0.2x / tháng** |
| Lv 9 | `-300` | **-0.3x / tháng** |
| Lv 10 | `-400` | **-0.4x / tháng** |
| Lv 12 | `-500` | **-0.5x / tháng** |
| Lv 15 | `-600` | **-0.6x / tháng** |
| Lv 20 | `-700` | **-0.7x / tháng** |

  - **Sàn bảo vệ**: Không bao giờ trừ vượt quá số lượt/thời lượng khả dụng (`min(rate, available)` → không âm).
  - **Thu hồi & Tắt**: Có thể thu hồi riêng từng kỳ `inactivity:v1:<trackId>:<YYYY-MM-DD>`; tắt quy tắc sẽ bỏ toàn bộ khoản trừ khỏi điểm xếp hạng, bật lại sẽ tính toàn kỳ nhưng giữ nguyên các kỳ đã thu hồi.

---

## 5. Tương tác chéo & Hệ số liên quan

1. **Cộng dồn nhiều thưởng trên 1 lượt nghe**: Một lượt nghe không phải Sleep/Read có thể đồng thời thỏa nhiều quy tắc độc lập (ví dụ: chủ động bật 1 bài cũ ngày thứ 2 liên tiếp → `1.0x` gốc + `0.5x` `intentional_start` + `0.1x` `daily_loyalty` = `1.6x`). Riêng 2 cặp **loại trừ lẫn nhau**:
   - `consecutive_replay` ↔ `daily_replay` (liền kề vs có bài xen giữa)
   - `daily_loyalty` ↔ `discovery_streak` (tuổi bài `≥ 10d` vs `< 10d`)
2. **Sleep/Read phủ quyết Bonus**: Bất kỳ trigger nào là lượt `sleep`/`read` đều vô hiệu hóa thưởng của lượt đó.
3. **Trọng số bài hát (`rank_weight`)**: Các bài đặc biệt có thể gán hệ số `1`, `3/4`, `1/2`, `1/4` để điều chỉnh điểm xếp hạng All-time và ngưỡng Level trong `inactivity`.
4. **Nguồn mã thực thi chính**:
   - Backend: `server/src/bonusPlays.ts`, `server/src/nativePlays.ts`, `server/src/sleepListening.ts`, `server/src/inactivityRanking.ts`, `server/src/alltimeRankingSettings.ts`
   - Shared formulas: `shared/sleep-listening.ts`, `shared/inactivity-ranking.ts`
   - Native iOS/Mac: `ios/App/App/CloudPlayStore.swift`, `ios/App/App/PebbleMusicBridge.swift`, `ios/App/App/LocalMusicServer.swift`, `macos/StatsMac/MusicBridge.swift`
   - Frontend: `src/lib/bonus.ts`, `src/lib/effective-metrics.ts`, `src/lib/rank-attribution.ts`, `src/screens/detail.tsx`

---

## 6. Prompt gửi cho Agent đánh giá & đề xuất bổ sung quy tắc thưởng/phạt

Bạn có thể copy nguyên khối prompt dưới đây (đính kèm file `docs/BONUS_AND_PENALTY_RULES.md`) để giao cho một agent phân tích, phản biện và đề xuất các quy tắc mới:

```markdown
Bạn là chuyên gia thiết kế hệ thống gamification & xếp hạng nghe nhạc cá nhân (personal music analytics).
Hãy đọc kỹ tài liệu đặc tả hệ thống thưởng/phạt hiện tại của ứng dụng **Sổ Nghe Nhạc (Music Stats V2)** trong file `docs/BONUS_AND_PENALTY_RULES.md`.

### Bối cảnh sản phẩm
- Ứng dụng theo dõi lịch sử nghe Apple Music cá nhân trên iPhone + Mac (dữ liệu từ 2024 đến nay + baseline trước 12/2024, ~3.260 bài hát, ~18.300+ lượt nghe chi tiết).
- Hệ thống đã có các tính năng: Bảng xếp hạng All-time / Tháng / Năm (Song, Artist, Album), Level bài hát (Lv 1–20), Chuỗi nghe (Streak), Kỷ nguyên âm nhạc (Musical Eras + Hành trình Eras + Bài bị lãng quên ≥ 180 ngày), Nghe đầy đủ Album, Chế độ Sleep / Read / Work, Muốn nghe (Listening Plan), Classic Day, và Overdue Artists.
- Bảng `plays` lưu lượt nghe gốc bất biến; mọi thưởng/phạt phải đi qua sổ cái `bonus_events` (đơn vị `milli-plays`, bật/tắt theo epoch không hồi tố, thu hồi vĩnh viễn bằng tombstone, không làm sai lệch lịch sử nghe gốc).

### Nhiệm vụ của bạn
1. **Đánh giá hệ thống hiện tại (6 thưởng + 2 phạt)**:
   - Chỉ ra điểm mạnh, lỗ hổng cân bằng (ví dụ: khả năng lạm phát điểm khi cộng dồn `era_journey` + `consecutive_replay`, sự chênh lệch giữa bài dài vs bài ngắn, hoặc mức độ công bằng giữa thưởng và phạt).
   - Đánh giá các quy tắc hiện đang tắt mặc định (`intentional_start`, `consecutive_replay`, `daily_replay`, `daily_loyalty`, `discovery_streak`) — quy tắc nào nên tinh chỉnh ngưỡng hoặc bật mặc định.

2. **Đề xuất 5–8 quy tắc thưởng/phạt mới có giá trị thực tế cao**, ưu tiên các hành vi nghe nhạc sâu sắc chưa được ghi nhận (gợi ý hướng tư duy, không giới hạn):
   - *Nghe trọn vẹn Album (Full Album Run)*: nghe liên tiếp đủ X% số bài của 1 album trong cùng phiên.
   - *Tái khám phá / Hồi sinh (Rediscovery / Revival)*: nghe lại bài hát hoặc nghệ sĩ đã bị lãng quên ≥ 180 ngày (khớp Forgotten Gems / Overdue Artists).
   - *Hoàn thành mục tiêu "Muốn nghe" (Listening Plan)* hoặc *Khám phá nghệ sĩ mới ngoài vùng an toàn*.
   - *Phạt / giảm trọng số thông minh*: ví dụ skip quá nhiều lần liên tiếp, nghe nền lặp vô thức (loop fatigue), hoặc bài quá ngắn (< 90 giây) bị spam lượt.
   - *Cân bằng thưởng toàn queue*: kiểm soát trần cộng dồn (cap) cho mỗi lượt nghe (ví dụ tối đa `+1.5x` hoặc không cộng chồng một số cặp quy tắc).

3. **Yêu cầu cho MỖI đề xuất mới** (trình bày theo cấu trúc chuẩn):
   - **Tên & Mã quy tắc** (`snake_case`), loại (Thưởng / Phạt), mức `milli-plays`.
   - **Động cơ hành vi**: khuyến khích hoặc hạn chế thói quen nghe nào?
   - **Điều kiện kích hoạt chính xác** (có thể kiểm chứng hoàn toàn từ dữ liệu sẵn có: `plays`, `tracks`, `album`, `date_added`, `start_reason`, `queue`, hoặc nêu rõ nếu cần thêm 1 trường evidence mới từ native).
   - **Quy tắc chống lạm dụng & tương tác** với 8 quy tắc hiện có (có loại trừ lẫn nhau không, có bị Sleep/Read chặn không, có cần cap không).
   - **Độ khó triển khai** (Thấp: chỉ cần SQL/Worker | Trung bình: thêm intent/evidence từ Swift | Cao: cần state/session mới) và **mức ưu tiên** (P0 / P1 / P2).

4. **Kết luận bằng Lộ trình triển khai 2 giai đoạn**:
   - **Giai đoạn 1 (Quick wins — làm ngay ở Backend)**: các quy tắc chỉ cần đọc bảng `plays`/`tracks` mà không cần sửa native bridge.
   - **Giai đoạn 2 (Native-assisted)**: các quy tắc cần thu thập ngữ cảnh phát từ iOS/Mac bridge.

Yêu cầu: Viết bằng tiếng Việt, súc tích, có số liệu/ví dụ minh họa cụ thể, không đề xuất các quy tắc mơ hồ không thể đo bằng dữ liệu thực tế.
```
