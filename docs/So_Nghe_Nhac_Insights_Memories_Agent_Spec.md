# Sổ Nghe Nhạc · Insights & Memories

**Đặc tả sản phẩm và triển khai cho coding agent** · v1.0 · 24/12/2026  
Cơ sở đối chiếu là APP_SYSTEM_SPEC_FOR_FEATURE_DESIGN.md, Mac 490 / iPhone 606 / D1 đến 0065. Kiểm tra lại nhánh thực tế trước khi sửa. Tài liệu này chưa qua kiểm chứng với mã nguồn hoặc dữ liệu thật.

## 1. Nhiệm vụ và phạm vi

Triển khai hai khu vực điều hướng chính và đúng 15 tính năng trong bảng dưới. Người dùng muốn biết mình đang thích gì, thói quen nghe đã thay đổi thế nào, và nghe lại nhạc gắn với một ngày hay kỷ niệm cụ thể. Giữ nguyên BXH chính thức, lịch sử và quy tắc thưởng phạt. Mọi ngưỡng, công thức mới, tên route, tên bảng và thứ tự phát hành dưới đây là mặc định đề xuất v1. Đặt tham số tập trung, có phiên bản và test, tránh hardcode rải rác.

| ID | Tính năng | Điểm vào chính | Tái sử dụng ở |
|---|---|---|---|
| F49 | Vòng đời bài hát | Insights › Bài hát | Diễn biến › Song, chi tiết bài |
| F56 | Yêu thích hiện tại | Insights › Tổng quan | Hôm nay, chi tiết bài |
| F58 | Cảm xúc | Memories › Cảm xúc | Shortcut, chi tiết bài, F85 |
| F61 | Vòng đời nghệ sĩ | Insights › Nghệ sĩ | Diễn biến › Artist, chi tiết nghệ sĩ |
| F68 | Giả lập thứ hạng | Insights › Xếp hạng | Top 100, cài đặt quy tắc |
| F71 | Kỷ lục cá nhân | Insights › Xếp hạng | Diễn biến › Rank, F84 |
| F73 | Phiên nghe | Insights › Thói quen | Day Replay, F83 |
| F76 | Chế độ nghe | Insights › Thói quen | Chi tiết bài, F78 |
| F78 | Cơ hội thứ hai | Khám phá › Second Listen | Insights › Bài hát |
| F82 | Ngày này năm ấy | Memories › Hôm nay | Hôm nay |
| F83 | Lịch âm nhạc | Memories › Lịch | Day Replay |
| F84 | Câu chuyện âm nhạc | Memories › Tổng kết | Tóm tắt tháng |
| F85 | Kỷ niệm cá nhân | Memories › Kỷ niệm | Era Memories, ngày, thực thể |
| F92 | Bản đồ âm nhạc | Insights › Bản đồ | Chi tiết nghệ sĩ |
| F93 | Chân dung âm nhạc | Insights › Chân dung | F84, chi tiết Era |

### 1.1 Prompt giao việc cho agent

> Đọc toàn bộ tài liệu này và quy ước trong repository. Đối chiếu schema, query, route và component thật với từng ID. Lập checklist 15 ID và hai khu vực điều hướng. Ghi rõ phần đã có, phần cần mở rộng và dữ liệu còn thiếu. Sau đó thực hiện theo các đợt ở mục 7, bắt đầu từ một luồng chạy được từ SQLite đến UI. Dùng lại module đang vận hành. Mỗi đợt phải có test, dữ liệu mẫu, kiểm tra offline và cách tắt an toàn. Nếu thiếu nguồn dữ liệu, triển khai trạng thái thiếu dữ liệu và các phần độc lập, ghi rõ giới hạn. Không giả lập dữ liệu sản xuất, không tự đổi quy tắc xếp hạng, không xóa lịch sử hoặc chạy migration lên production. Chạy những kiểm thử khả dụng, báo chính xác nền tảng chưa chạy được. Khi bàn giao, nộp bảng trạng thái từng ID, file đã sửa, migration, lệnh test, kết quả, ảnh UI và rủi ro còn lại.

### 1.2 Ba luồng phải dùng được

1. Từ Hôm nay mở bài đang tăng sức hút → xem điểm F56 và lý do → xem giai đoạn F49 → gắn cảm xúc F58 → tìm lại trong Memories.
2. Chọn một ngày trên F83 → xem phiên F73 và chế độ F76 → lưu kỷ niệm F85 kèm danh sách bài → nghe lại đúng thứ tự, kể cả lượt lặp.
3. Mở Top 100 → chạy F68 với Inactivity tắt → xem bài ra/vào Top → mở giải thích một bài → đóng → BXH chính, kỷ lục F71 và thông báo không đổi.

## 2. Hai khu vực điều hướng

### Insights · Phân tích cá nhân

Đăng ký trang độc lập trong sidebar Mac, split view iPad và Page Switcher iPhone. Dùng chung router và cơ chế lưu trạng thái của ứng dụng. Không thêm bảy nút vào thanh điều hướng chính.

- **Tổng quan** mở bằng Top 5 yêu thích hiện tại, số bài hồi sinh, phiên gần nhất và kỷ lục vừa đạt. Bấm số liệu mở danh sách đã lọc. Hiển thị ngày cập nhật và phạm vi dữ liệu.
- **Bài hát / Nghệ sĩ** có tìm kiếm, bộ lọc trạng thái, danh sách kèm lý do và lịch sử chuyển trạng thái. F78 nằm trong khối gợi ý có liên kết sang Khám phá.
- **Thói quen** có hai chế độ xem Phiên và Chế độ. Chọn một mode để xem các lượt tương ứng trong phiên.
- **Xếp hạng** gồm Kỷ lục và Giả lập. Luôn gắn nhãn Giả lập cho kết quả thử nghiệm.
- **Bản đồ / Chân dung** có bảng số liệu thay thế hình ảnh, hỗ trợ chọn khoảng thời gian và so sánh.
- Bộ lọc chung cho thống kê gồm 7/30/90 ngày, tháng, năm và tùy chọn. F49/F56/F61 dùng ngày đánh giá với cửa sổ cố định. F68 dùng snapshot hiện tại. F71 dùng kỳ đã chốt. Mỗi màn hình ghi đúng phạm vi đang áp dụng.

### Memories · Ký ức âm nhạc

- Trang đầu có Ngày này năm ấy, lịch tháng thu gọn, kỷ niệm gần nhất và tổng kết kỳ vừa đóng. Các mục Lịch, Kỷ niệm, Cảm xúc và Tổng kết mở toàn màn hình.
- Tìm kiếm theo tiêu đề, ghi chú, sách, địa điểm hoặc thực thể liên kết. Lọc năm, loại liên kết, tag. Phân biệt rõ ghi chú do người dùng tạo và câu chuyện tự tổng hợp.
- Nút **Thêm kỷ niệm** nhận sẵn ngày, phiên, bài, album, playlist hoặc Era đang xem. Quay lại đúng vị trí cuộn, bộ lọc và ngày đã chọn.
- Hôm nay chỉ bổ sung hai thẻ tùy chọn F56/F82 qua Interface v3, hỗ trợ ẩn và đổi thứ tự. Một tính năng dùng chung component và query ở mọi điểm vào.

### Quy ước giao diện

Mac giữ sidebar và Now Playing, chi tiết mở ở cột nội dung hoặc sheet. iPhone 390×844 dùng tiêu đề ngắn, bộ chọn mục dạng menu, danh sách một cột, bộ lọc trong sheet, chừa khoảng cho Mini Player. Không ép xoay ngang. Hỗ trợ bàn phím, VoiceOver, nhãn chữ cho màu và biểu đồ. Có trạng thái loading, trống thật, thiếu nguồn, đang đồng bộ, cache cũ và lỗi có thử lại. Không thay queue khi chỉ mở chi tiết. Cho chọn Phát ngay, Phát tiếp hoặc Thêm cuối theo thao tác hiện có.

## 3. Hợp đồng dữ liệu chung

### 3.1 Quy ước bắt buộc

- **Sự kiện gốc** lấy từ plays canonical có deleted_at IS NULL. Không cộng observation, outbox, Apple Count hoặc Last.fm thêm lần nữa. Một lần phát có nhiều bằng chứng chỉ tính một lần. Giữ lượt lặp thật.
- **Phạm vi** dữ liệu chi tiết theo spec bắt đầu 01/04/2024. Đọc mốc khả dụng thực tế. Không phân bổ plays_to_12_2024 thành ngày, phiên, giờ hay mode giả. Chỉ F68 và các đối chiếu BXH dùng baseline qua engine gốc. Kiểm tra riêng phần giao 04–12/2024 giữa at và ft0424.
- **Thời gian** dùng Asia/Ho_Chi_Minh. D là ngày đánh giá, gồm dữ liệu đến thời điểm chốt trong ngày đó. W30 = [D−29, D], P30 = [D−59, D−30] theo ngày lịch. Truy vấn bằng biên đầu bao gồm và biên cuối loại trừ. Không dùng dữ liệu sau asOf. Ngày chưa kết thúc đánh dấu tạm tính.
- **Độ phủ** phân biệt ngày xác nhận không nghe với ngày chưa có dữ liệu. Khi thiếu nguồn cần thiết, hiển thị “Chưa đủ dữ liệu”, số mẫu và kỳ thực có. Các chỉ số lịch sử cần trạng thái thư viện cũ chỉ được khẳng định khi có snapshot hoặc lịch sử thay đổi.
- **Thời lượng** tổng duration_s × 1000 của từng lượt có độ dài hợp lệ là thời lượng danh nghĩa. Nếu chỉ có metadata hiện tại, ghi “ước tính”. Không coi thời gian giữa hai bài là thời gian nghe thực. Hiển thị số lượt thiếu độ dài.
- **Định danh** dùng ID ổn định, giữ ID gốc và ánh xạ nhóm theo logic merge hiện hành. Không join theo tên. Unmatched vẫn tính ở tổng ngày và phiên, tách nhóm riêng khi thiếu định danh. Khi dùng mapping hiện tại cho lịch sử phải ghi chú. Không nhân bản lượt khi join tag, quốc gia, bonus hoặc nhóm.
- **Độc lập** F49/F56/F61/F73/F76/F78/F82–F85/F92/F93 không cấp bonus, không tạo play khi xem, không đổi sao hoặc tự ghi rank_weight. Phát lại thật đi qua native player hiện có. F58 là nhãn thủ công. F71 đọc lịch sử chính thức.
- **Nguồn tín hiệu** kiểm tra intent, source, timestamps và sleep_context thực tế. Không suy ra thao tác chủ động từ số bonus intentional_start vì có giới hạn và revoke. Không coi thiếu sleep_context là Normal nếu chưa chứng minh quy ước đó. Không gán giờ giả cho AP chỉ có ngày.

### 3.2 Mẫu truy vấn và phân phối

Tạo adapter dùng chung cho dữ liệu phân tích. Tên trong ví dụ là đề xuất. Không tạo thêm bảng nếu query hoặc snapshot sẵn có đáp ứng.

~~~sql
SELECT track_id, play_date, COUNT(*) AS n
FROM plays
WHERE deleted_at IS NULL
  AND play_date >= :start_day AND play_date < :end_day
GROUP BY track_id, play_date;
~~~

Tổng hợp ở cấp play trước khi nối quan hệ 1–n. Thống kê artist phải gộp theo artist và ngày rồi mới đếm ngày. F73 cần thứ tự timestamp và play_id, không lấy từ bảng tổng hợp ngày. Dùng EXPLAIN QUERY PLAN và đo trên dữ liệu đại diện trước khi thêm index.

| Nhóm truy vấn đề xuất | Đầu vào riêng | Kết quả chính |
|---|---|---|
| insights/lifecycle | kind, asOf, entityId?, state?, cursor | state, since, reasons, intervals, confidence |
| insights/affinity | asOf, cursor | score, components, plays, activeDays, coverage |
| insights/simulation | mode, revision, overrides | base, scenario, diff, unsupported |
| insights/records | kind, period, mode | recordId, holders, value, evidence |
| insights/sessions và modes | from, to, mode?, cursor | summary, buckets, sessions, unknown |
| discovery/second-chance | asOf, limit, cursor | trackId, reasons, priority |
| memories/day và calendar | date hoặc from, to | totals, years, highlights, orderedPlays |
| memories/story | period, revision | facts, narrative, evidence, version |
| insights/geography và profile | from, to, comparison? | metrics, denominators, coverage |

Tích hợp vào api.ts, /local-stats và Worker theo conventions hiện có. Mac/iPhone đọc local, Web dùng Worker. Trả kèm asOf, timezone, inputsRevision, formulaVersion, coverage, generatedAt và pendingSync. Cache key gồm loại truy vấn, bộ lọc chuẩn hóa, ngày VN, revision đầu vào và phiên bản công thức. Đổi ngày VN phải làm mới chỉ số theo ngày kể cả khi không có lượt mới. Không tải toàn bộ plays sang React để dựng mỗi thẻ.

## 4. Đặc tả Insights và Khám phá

### F49 · Song Lifecycle — Vòng đời bài hát

**Câu hỏi** Bài nào đang lên, nghe bền hay vừa trở lại? Hiển thị artwork, trạng thái, ngày bắt đầu, lượt/ngày nghe W30 so với P30 và lý do. Chi tiết có dải thời gian, chọn từng đoạn để xem bằng chứng và mở Day Replay.

Dùng n/p là số lượt W30/P30, a là số ngày nghe W30, g là số ngày kể từ lần nghe gần nhất. Mỗi ngày xét từ trên xuống, lấy trạng thái đầu tiên đúng. Ngày trước lượt đầu không có trạng thái. Bài chưa nghe nằm ngoài phân loại.

| Thứ tự | Trạng thái | Điều kiện mặc định |
|---|---|---|
| 1 | Dormant · Ngủ đông | g ≥ 90 và khoảng im lặng đủ dữ liệu |
| 2 | Revival · Hồi sinh | Trong 14 ngày kể từ lượt trở lại sau khoảng cách ≥90 ngày giữa hai ngày nghe, có ≥3 lượt trước khoảng nghỉ |
| 3 | Discovery · Khám phá | D cách lần nghe đầu được xác minh dưới 14 ngày |
| 4 | Peak · Đỉnh cao | n ≥ 8, a ≥ 4, n đạt cực đại W30 tính đến D và lớn hơn p |
| 5 | Growing · Tăng trưởng | n ≥ 4, a ≥ 2, n−p ≥ 3 và n ≥ 1,5p |
| 6 | Cooling · Hạ nhiệt | p ≥ 4 và n ≤ 0,5p, hoặc 45 ≤ g < 90 |
| 7 | Evergreen · Bền vững | Có nghe ≥9 trong 12 tháng hoàn tất gần nhất và n ≥ 1 |
| 8 | Stable · Ổn định | n ≥ 2, a ≥ 2, p ≥ 1 và 0,5p < n < 1,5p |
| 9 | Chưa phân loại | Các trường hợp còn lại hoặc thiếu dữ liệu quyết định |

Gộp ngày liên tiếp cùng trạng thái thành đoạn. Tách điều kiện Revival này khỏi bonus B02 có ngưỡng khác. Dùng badge Evergreen sẵn có khi cùng định nghĩa, nếu khác ghi rõ “Độ bền 12 tháng”. Khi chỉ biết lần đầu quan sát, ghi “Lần đầu ghi nhận”, không khẳng định bài mới. Không duyệt tích Descartes mọi bài × mọi ngày khi mở trang. Dựng dải lịch sử theo yêu cầu bằng cửa sổ trượt và cache.

**Nghiệm thu** g=89 và 90 cho kết quả khác nhau. Một lượt sau 100 ngày nghỉ với 3 lượt trước đó vào Revival. Năm lượt phát mới sau ngày đang xem không được thay đổi Peak trong quá khứ.

### F56 · Current Affinity — Yêu thích hiện tại

BXH riêng theo W30, mặc định chỉ xếp bài có ≥2 lượt trên ≥2 ngày. Bài có một ngày nghe ở danh sách “Mới ghi nhận”. Hiển thị điểm /100, thứ hạng All-Time để tham khảo, 2 lý do đóng góp lớn nhất, độ phủ và nút giải thích. Không dùng điểm E làm đầu vào.

Đặt clip(x)=min(1,max(0,x)). Tính từng thành phần trong [0,1].

| Thành phần | Trọng số | Công thức |
|---|---:|---|
| Tần suất | 30 | clip(n/15) |
| Số ngày | 20 | clip(a/10) |
| Chủ động | 20 | số lượt chủ động / số lượt biết intent, chỉ dùng khi biết ≥70% lượt |
| Gần đây | 15 | 2^(−g/7) |
| Xu hướng | 10 | clip(0,5 + (n−p)/(2×max(4,n+p))), cần đủ P30 |
| Nghe lặp | 5 | clip((n−a)/max(1,n)) |

Điểm = 100 × tổng (thành phần × trọng số khả dụng) / tổng trọng số khả dụng. Chỉ làm tròn một chữ số khi hiển thị. Nếu thiếu một thành phần, hiển thị nhãn “Ước tính” và trọng số đã dùng. Nếu thiếu W30, cho xem dữ liệu quan sát, chưa xếp hạng chính. Sắp xếp điểm giảm, a giảm, lần nghe gần nhất giảm, ID tăng. Không tự loại bài nghe kèm, cho lọc riêng khi có dữ liệu. So kỳ trước phải dùng cùng bộ thành phần hoặc ẩn delta.

**Nghiệm thu** n=15, a=10, g=0, p=15, 100% chủ động → 91,7. Cùng dữ liệu thiếu intent → 89,6. Thu hồi bonus không đổi điểm. Đổi ngày VN có thể đổi điểm khi g tăng.

### F61 · Artist Lifecycle — Vòng đời nghệ sĩ

Dùng nghệ sĩ chính theo quy ước Top Artists. Gộp các lượt của mọi bài trong cùng ngày, tính thêm độ rộng danh mục và tỷ trọng lượt nghệ sĩ / tổng lượt canonical W30, kể cả unmatched trong mẫu số. Trang chi tiết có timeline, Top 3 bài từng giai đoạn và liên kết Era giao nhau. Không thay kết quả Musical Eras v6.

Áp dụng thứ tự ưu tiên sau, ký hiệu như F49 nhưng ở cấp artist.

1. Dormancy khi g ≥ 90. Comeback trong 14 ngày sau quãng nghỉ ≥90 ngày với ≥5 lượt trước đó.
2. Dominance khi tỷ trọng ≥20%, a ≥ 5 và tổng thư viện W30 ≥ 30 lượt.
3. Golden Age khi n ≥ 15, a ≥ 6, ≥3 bài và n đạt ít nhất 80% cực đại W30 đến D.
4. Breakthrough khi n ≥ 8, n−p ≥ 5 và ≥2 bài. First Discovery khi lần đầu xác minh cách D dưới 30 ngày.
5. Decline khi p ≥ 8 và n ≤ 0,5p hoặc 45 ≤ g < 90. Duy trì khi n ≥ 2 và a ≥ 2. Còn lại chưa phân loại.

Mỗi chuỗi liên tục Golden Age hoặc Dominance là một giai đoạn đỉnh, không đếm hai lần khi đổi giữa hai nhãn. **Nghiệm thu** 4 bài cùng ngày chỉ tạo 1 ngày hoạt động. 5/10 lượt không đủ mẫu Dominance. 2 giai đoạn đỉnh ngăn cách bởi Dormancy cho 2 giai đoạn riêng.

### F68 · Ranking Simulator — Giả lập thứ hạng

**Ràng buộc quan trọng nhất** chạy thuần đọc trên cùng một phiên bản dữ liệu. Không gọi API thay đổi setting, không ghi ledger, tombstone, snapshot chính, board, outbox, thông báo hoặc lịch sử. Không có nút “Áp dụng” ở v1.

1. Chọn at hoặc ft0424, đơn vị lượt hoặc thời lượng nếu engine hỗ trợ. Chốt asOf, revision dữ liệu và cấu hình gốc. Lấy toàn tập đủ điều kiện, kể cả ngoài Top 100.
2. Tái sử dụng engine hiện tại. Chạy cấu hình gốc và kiểm tra các cột R/B/I/C/E, đơn vị, cap, tie-break, điều kiện lọc và hạng khớp snapshot chính. Nếu lệch thì dừng so sánh và trả chẩn đoán. Không tự sửa công thức chính theo tài liệu trước đó.
3. Cho chọn Raw, tắt toàn bộ thưởng, tắt từng rule, tắt Inactivity, đổi cap 0–100%, đổi hệ số từng vị trí Work/Read/Sleep trong [0,1], bỏ rank_weight hoặc bật thử B02/B03. Raw dùng đúng R, loại B/I/C. Phân biệt “bỏ thưởng đã cấp” với “chạy lại điều kiện cấp thưởng”.
4. Với rule chưa bật, chỉ mô phỏng cấp mới khi có engine thuần và đủ lịch sử triggers, epochs, revoke, arbitration. Nếu thiếu, vô hiệu hóa riêng lựa chọn đó và giải thích. Nếu chỉ Cloud đủ dữ liệu, cho chạy ở Cloud khi online và nêu giới hạn offline.
5. Tính lại toàn bộ tập trước khi lấy Top K. Hiển thị hạng cũ/mới, delta = cũ − mới, bài vào/ra, tổng thay đổi theo 5 cột, nhóm >600 giây và nhóm g ≥180. Bài mới hoặc biến mất dùng nhãn riêng. Cho lọc, xem giải thích một bài, đặt lại, hủy lượt chạy.
6. Khi revision đổi, gắn nhãn “Dữ liệu đã thay đổi” và yêu cầu chạy lại để so với hiện tại. Bỏ phản hồi cũ nếu người dùng đổi kịch bản nhanh. Kết quả thử chỉ tồn tại trong bộ nhớ tạm.

**Nghiệm thu** không thay tham số → 0 chênh lệch. Tắt một rule chỉ loại tác động hợp lệ của rule và phụ thuộc theo engine. Bài #101 có thể vào Top 100. Kiểm tra checksum các bảng nghiệp vụ và outbox trước/sau thành công, lỗi và hủy trên fixture cô lập.

### F71 · Personal Records — Kỷ lục cá nhân

Dùng lại Milestones, Throne & Races và rank_snapshots. Với từng kỳ chỉ chọn một nguồn BXH đóng sổ chính thức, cùng mode và loại thực thể. Không lấy historical cache tính lại để lấp chỗ trống khi hai nguồn khác nghĩa. Tách kỷ lục kỳ đang diễn ra bằng nhãn tạm tính.

| Kỷ lục v1 | Cách xét |
|---|---|
| Bài dài nhất từng vào Top 10 | max độ dài hợp lệ trong các bài có rank ≤10 |
| Bài phát hành lâu đời nhất từng #1 | min năm phát hành có căn cứ, bỏ năm trống |
| Chờ lâu nhất đến #1 | ngày cuối tháng đầu ghi nhận #1 trừ date_added hợp lệ, ghi độ phân giải tháng |
| Nghệ sĩ chiếm nhiều vị trí Top 100 nhất | max số bài riêng biệt cùng artist trong một kỳ |
| Album có tỷ lệ vào Top 100 cao nhất | số bài Top 100 / tổng bài album cùng kỳ, ≥4 bài, cần roster lịch sử |
| Trở lại sau nhiều tháng nhất | số kỳ đầy đủ liên tục ngoài Top giữa hai lần có mặt |
| Nhiều lần tái xuất nhất | đếm chuyển từ ngoài vào sau lần có mặt đầu |
| Tăng hạng lớn nhất | max hạng tháng trước − tháng này khi cả hai đều biết hạng |

Giữ mọi đồng kỷ lục, lưu mốc đầu, kỳ, giá trị và link bằng chứng. Nếu chỉ có Top 100 đầy đủ, ngoài bảng là >100, tuyệt đối không suy thành #101. Kỳ thiếu dữ liệu ngắt chuỗi. Nếu metadata lấy hiện tại ghi rõ cơ sở. **Nghiệm thu** chuỗi #95, ngoài, ngoài, #80 có 1 lần trở lại sau 2 tháng. Thay tháng thứ hai bằng kỳ thiếu thì không xác nhận chuỗi đó.

### F73 · Listening Sessions — Phiên nghe

Sắp lượt canonical theo thời gian bắt đầu và ID ổn định trên toàn thiết bị. Xác minh played_at từng nguồn là đầu hay cuối. Nếu là cuối, trừ thời lượng hợp lệ để ước tính đầu. Chỉ có ngày hoặc không xác định được mốc giờ thì để “Chưa xác định phiên”. Không gộp playlist_usage_sessions trực tiếp vào lượt phát.

- Giữ một phiên khi khoảng từ cuối bài trước tới đầu bài sau ≤30 phút. Tách khi >30 phút. Dùng mốc kết thúc muộn nhất của phần phiên đã xét khi có chồng lấn. Ưu tiên mốc thực, kế đến thời lượng danh nghĩa. Thiếu mốc cuối thì dùng khoảng cách hai mốc đầu và gắn cờ ước tính.
- Thay mode, đổi thiết bị và qua nửa đêm không tự tách phiên. Chồng lấn chưa đối soát có cảnh báo. Không tự xóa lượt. Tổng thời lượng danh nghĩa và khoảng từ đầu đến cuối là hai chỉ số riêng.
- Phiên thuộc ngày bắt đầu khi đếm số phiên. Lượt trên lịch thuộc play_date. Khi xem ngày sau hiển thị “Tiếp từ hôm trước”. Đọc đủ biên đến khi gặp khoảng ngắt. Khi backfill hoặc xóa, tính lại tới hai biên ổn định, kể cả khi hai phiên nhập thành một.
- UI gồm số phiên, trung vị, trung bình, phiên dài nhất, số bài, nghệ sĩ, mode, timeline. Cho phát lại danh sách giữ thứ tự và lượt lặp. Kỷ niệm lưu bản danh sách riêng để tránh mất liên kết khi phiên đổi ID.

**Nghiệm thu** bài dài 20 phút bắt đầu 10:00, bài sau 10:50 cùng phiên. 10:50:01 tách phiên nếu có độ chính xác giây. 23:55–00:15 có thể là một phiên trên hai ngày.

### F76 · Listening Mode Analytics — Chế độ nghe

Phân loại từng play vào đúng một nhóm Normal, Sleep, Read, Work hoặc Unknown. Giải mã context theo schema đã xác minh. Journey, playlist và chủ động là nguồn phát, không tự biến thành mode. Xung đột chưa giải quyết đưa vào Unknown. Thống kê ở cấp lượt, không gán cả phiên theo mode đầu tiên.

- Bảng lượt, thời lượng danh nghĩa, tỷ trọng, ngày nghe, Top bài/nghệ sĩ theo mode. Cho mở các phiên có chứa mode đã chọn và tô sáng lượt tương ứng. Số phiên có mode không cộng ngang vì một phiên có thể có nhiều mode.
- “Chỉ nghe khi đọc” cần ≥3 lượt, tất cả đều Read, không Unknown trong kỳ. “Nhiều chế độ” cần ≥2 mode xác định. “Từ nghe kèm sang chủ động” cần ≥2 lượt nền trước và ≥2 lượt Normal chủ động sau đó ở hai ngày khác nhau, có bằng chứng intent.
- **Nghiệm thu** tổng 5 nhóm bằng tổng lượt. Phiên có 1 Work, 1 Read và 1 thiếu mode cho 3 lượt, 1 phiên. Không áp hệ số BXH lên thời lượng báo cáo.

### F78 · Second Chance — Cơ hội thứ hai

Mở rộng SecondListenSection. Mặc định chọn bài còn phát được trong thư viện, không disliked, có đúng 1 lần nghe quan sát được, cách D ≥30 ngày. Nếu baseline hoặc nguồn khác chứng minh đã nghe nhiều lần thì loại. Nếu lịch sử cũ không đầy đủ, ghi “1 lần trong lịch sử chi tiết”. Không phát lại tự động.

| Tín hiệu | Điểm ưu tiên |
|---|---:|
| Cùng album với ≥2 bài khác đạt 5★ | 30 |
| Nghệ sĩ trong Top 20 theo lượt 90 ngày | 25 |
| Lượt đầu thuộc Work/Read/Sleep | 20 |
| Đã ≥90 ngày | 15 |
| Có vocalist trùng bài yêu thích theo credit đã xác nhận | 10 |

Tín hiệu thiếu không cộng, không suy đoán vocalist. Đây là điểm sắp xếp nội bộ. Hiện tối đa 2 lý do, ưu tiên điểm cao rồi ngày nghe cũ, ID tăng. Mặc định 10 bài, tối đa 2 bài mỗi nghệ sĩ. Cho nghe thử qua player, thêm Muốn nghe, nhắc lại sau 30 ngày hoặc ẩn đến khi bỏ ẩn. Chỉ rời danh sách do nghe lại khi có canonical play thứ hai. **Nghiệm thu** lượt mới bị retry không tạo đề xuất trùng. Bài đã ẩn không xuất hiện lại sau sync.

## 5. Đặc tả Memories, Bản đồ và Chân dung

### F58 · Emotional Attachment — Cảm xúc

Một bài có thể có nhiều nhãn độc lập. Danh mục ban đầu gồm Hoài niệm, Bình yên, Năng lượng, Xúc động, Kiệt tác, Kỷ niệm cuộc sống, Luôn nghe hết, Nổi da gà. Dùng khóa ổn định và nhãn dịch riêng. Không tự gán nhãn dựa trên skip hoặc số lượt.

- Nhấn giữ bài → Cảm xúc → chọn nhiều nhãn → Lưu. Hiện chip ở chi tiết bài, hỗ trợ bỏ từng nhãn và hoàn tác. Lưu offline, báo đang chờ đồng bộ. Từ nhãn mở danh sách bài và phát được.
- Memories cho lọc khớp bất kỳ hoặc tất cả nhãn. Tìm theo nghệ sĩ, album, tiêu đề. “Thêm kỷ niệm” mở F85 với bài đã gắn. Việc xóa nhãn không xóa kỷ niệm.
- **Nghiệm thu** gắn Bình yên và Hoài niệm ở hai thiết bị offline → sau sync còn cả hai. Gắn hai lần cùng tag chỉ có một quan hệ. Xóa một tag không tác động sao, rank hoặc play.

### F82 · On This Day — Ngày này năm ấy

Lấy cùng ngày và tháng tại từng năm trước D thuộc lịch sử chi tiết. Bỏ qua ngày không tồn tại, riêng 29/02 chỉ xét năm nhuận. Không thay bằng 28/02. Dùng các ngày ISO chính xác để tận dụng index. Sắp năm gần nhất trước, mỗi năm một thẻ.

- Hiển thị số lượt, số bài, thời lượng, nghệ sĩ dẫn đầu theo lượt và Top 3 bài. Phá hòa theo thời lượng rồi ID. Đánh dấu lần đầu nghe chỉ khi đủ bằng chứng, nếu không dùng “Lần đầu ghi nhận”.
- Kèm kỷ niệm đúng ngày kể cả khi không nghe nhạc. Mở F83, F73 hoặc phát lại theo thứ tự đã biết. Báo số bài không khả dụng và các lượt thiếu giờ. Không hứa tái tạo chính xác nếu thứ tự thiếu.
- Nếu không có kết quả, thu gọn thẻ Hôm nay. Trong Memories cho chọn ngày khác, không chèn sự kiện khác ngày dưới cùng tiêu đề.
- **Nghiệm thu** ngày 01/01 tính theo VN. Lịch sử chỉ có baseline không tạo thẻ nghe giả. Một bài lặp hai lần vẫn có hai vị trí khi phát lại.

### F83 · Musical Calendar — Lịch âm nhạc

Chuyển Năm ↔ Tháng ↔ Ngày. Tuần bắt đầu thứ Hai. Năm dùng lưới nhiệt, tháng dùng ô ngày kèm artwork dẫn đầu nếu có, điểm đánh dấu kỷ niệm và số lượt. Chọn đơn vị phút hoặc lượt. Thang màu phút mặc định 0, (0,30], (30,60], (60,120], >120. Với lượt dùng 0, 1–5, 6–10, 11–20, >20. Ngày chưa có dữ liệu dùng ký hiệu riêng. Không tô ngày tương lai như ngày không nghe.

Một truy vấn tổng hợp cho cả khoảng hiển thị. Chỉ tải danh sách lượt khi mở ngày. Lọc theo nghệ sĩ, album, bài, mode. Chạm ngày mở Day Replay có tổng, phiên, lượt, mốc và ghi chú. Hỗ trợ thêm kỷ niệm vào ngày không nghe. Quay lại giữ tháng đã chọn. **Nghiệm thu** tháng 2 năm nhuận đủ 29 ô ngày, tổng lượt các ngày bằng tổng kỳ cùng bộ lọc. Chạm ngày có 2 lượt một bài vẫn thấy đủ 2.

### F84 · Personal Music Documentary — Câu chuyện âm nhạc

Tạo tổng kết tháng, quý, năm bằng mẫu tiếng Việt trên dữ liệu có thể kiểm tra, chạy được offline. Không yêu cầu dịch vụ AI. Kỳ chưa đóng ghi “Tạm tính đến …”. Chọn so tháng trước, quý trước hoặc năm trước tương ứng. Với kỳ dở dang chỉ so số ngày tương đương, ghi hai khoảng ngày. Mẫu số kỳ trước bằng 0 thì ghi “mới xuất hiện” khi có dữ liệu chứng minh.

1. Tạo facts có id, metric, value, unit, from, to, entityIds, denominator, coverage, revision và đường dẫn xem bằng chứng.
2. Chọn tối đa 5 ý khác nhau theo thứ tự kỷ lục xác nhận, nghệ sĩ dẫn đầu, thay đổi tỷ trọng lớn nhất, bài trở lại, phiên nổi bật, chân dung. Nếu thiếu chỉ đưa ý có căn cứ. Không suy diễn tâm trạng, nguyên nhân hoặc yêu thích từ riêng số lượt.
3. Ghép thành tiêu đề, 2–4 đoạn ngắn khi đủ dữ liệu và danh sách bài đại diện. Mỗi con số mở được nguồn. Phân biệt tăng từ 20% lên 30% là +10 điểm phần trăm. Không trộn số liệu giả lập F68.
4. Lưu bản đã chọn vào Memories với facts, văn bản, kỳ và phiên bản. Sau khi sửa lịch sử, cho tạo bản mới, giữ nguyên bản đã lưu và lời ghi chú. Không tự đăng hay chia sẻ.

**Ví dụ dữ liệu giả** “Tháng này bạn nghe 120 lượt. Nghệ sĩ A chiếm 36 lượt (30%), tăng 10 điểm phần trăm so với tháng trước.”  
**Nghiệm thu** 36/120 và 20/100 tạo đúng câu trên. Mất kỳ đối chiếu thì bỏ phần so sánh. Cùng dữ liệu và phiên bản cho cùng nội dung. Mỗi câu định lượng có fact ID.

### F85 · Memory Anchors — Kỷ niệm cá nhân

Kiểm tra EraMemoriesPanel và dữ liệu hiện tại trước. Mở rộng mô hình hoặc tạo adapter hiển thị chung. Không nhân đôi ảnh và ghi chú cũ. Một kỷ niệm có thể liên kết nhiều đối tượng.

| Trường | Quy ước |
|---|---|
| id, title, body | UUID sinh trên thiết bị, tiêu đề hoặc nội dung bắt buộc |
| start_day, end_day | ngày VN, UI gồm cả ngày cuối, end ≥ start, cho chọn một ngày |
| links[] | track, artist, album, playlist, era, session, story, book, place, trip |
| target_id, label_snapshot | ID khi có và tên dự phòng, sách/địa điểm có thể nhập tay |
| queue_snapshot[] | tùy chọn gồm thứ tự, track_id, play_id nếu có, tiêu đề dự phòng, giữ lượt lặp |
| attachments[] | tham chiếu ảnh qua kho hiện có khi hỗ trợ, trạng thái tải riêng |
| revision, updated_at, deleted_at | phiên bản đồng bộ, sửa và xóa mềm |

**Luồng** chọn ngày hoặc đối tượng → nhập nội dung, ảnh tùy chọn → xem trước bài trong khoảng → chọn lưu danh sách cố định hoặc chỉ liên kết → lưu local → đồng bộ. Hỗ trợ xem, sửa, tìm, xóa có hoàn tác và xử lý xung đột. Không tự lấy tọa độ, không dùng địa điểm nghe làm quốc gia nghệ sĩ. Nếu media không có trên máy, giữ mô tả và cho thử lại. Không xóa liên đới ghi chú khi thực thể bị xóa, merge hoặc Era thay đổi.

**Nghiệm thu** tạo kỷ niệm đọc sách trong khoảng 3 ngày, gắn 1 album và 1 phiên. Tìm từ sách, lịch hoặc album đều mở cùng ID. Sau khi playlist đổi, danh sách đã lưu vẫn giữ nguyên. Hai thiết bị sửa nội dung khác nhau khi offline phải giữ được cả hai bản.

### F92 · Music World Map — Bản đồ âm nhạc

Màu theo quốc gia xuất xứ của nghệ sĩ, không phải vị trí thiết bị. Mac có bản đồ và bảng cạnh nhau. iPhone có bản đồ thu phóng, ô tìm nước, danh sách xếp theo số liệu. Chọn nước để xem nghệ sĩ → album → bài và phát nhạc.

- Lấy quốc gia đã xác nhận trong metadata hoặc do người dùng nhập. Lưu ISO alpha-2, nguồn, thời điểm và cờ chỉnh tay. Không đoán theo tên, ngôn ngữ, store hay genre. Ưu tiên chỉnh tay. Cho sửa ở Artist Detail và lọc “Chưa xác định”.
- v1 dùng đúng một quốc gia chính trên mỗi nghệ sĩ và nghệ sĩ chính trên mỗi lượt. Nếu nhiều quốc gia chưa chọn chính, xếp Chưa xác định. Không ép chọn. Dùng bản đồ vector có quyền sử dụng phù hợp, lưu cục bộ kèm attribution. Thiếu tài nguyên bản đồ vẫn có bảng. Chưa có bản đồ hoạt động thì báo F92 hoàn thành một phần.
- Chọn số nghệ sĩ, số bài riêng biệt, lượt, thời lượng, số bài 5★ hoặc Current Affinity. Các thống kê theo kỳ lấy thực thể có nghe trong kỳ. Sao hiện tại ghi nhãn rõ. Affinity là trung bình điểm các bài đủ điều kiện tại D, kèm cỡ mẫu, tắt khi thiếu F56. Điểm trung bình không cộng ngang.
- Hiển thị độ phủ theo lượt đã biết quốc gia / tổng lượt. Dùng cùng bộ lọc ở bản đồ và bảng. **Nghiệm thu** 10 lượt gồm 6 Phần Lan, 3 Thụy Điển và 1 chưa rõ → độ phủ 90%, tổng 10. Sửa quốc gia cập nhật cả bảng lẫn bản đồ và không tạo play mới.

### F93 · Musical Personality — Chân dung âm nhạc

Hồ sơ hành vi trong kỳ. Hiện radar kèm bảng điểm 0–100, tử số, mẫu số và mô tả. So hai năm, hai khoảng cùng độ dài hoặc hai Era. Với Era dài khác nhau nêu thời lượng và dùng tỷ lệ. Không suy luận tính cách tâm lý. Đề xuất tối thiểu 20 lượt và 5 ngày nghe để công bố hồ sơ, dưới ngưỡng chỉ hiển thị số thô.

| Trục | Tỷ lệ hoặc phép tính v1 |
|---|---|
| Explorer · Khám phá | Số bài nghe lần đầu được xác minh trong kỳ / số bài riêng biệt có đủ lịch sử để xác định |
| Loyalist · Trung thành | Số nghệ sĩ trong kỳ cũng nghe trong 90 ngày trước kỳ / số nghệ sĩ trong kỳ, cần đủ lịch sử |
| Repeater · Nghe lặp | Tổng lượt vượt lần đầu của từng bài mỗi ngày / lượt có ID bài |
| Album Listener · Nghe theo album | Tỷ lệ lượt thuộc đoạn ≥3 bài khác nhau liên tiếp cùng album trong một phiên F73, mẫu số là lượt có album và phiên |
| Long-form · Bài dài | Lượt có độ dài >600 giây / lượt có thời lượng hợp lệ |
| Nostalgic · Quay lại | Số bài có lần nghe đầu kỳ cách lần trước kỳ ≥180 ngày / số bài có lịch sử trước kỳ xác định được |
| Diversity · Đa dạng | Với N lượt có artist và tỷ trọng pᵢ, dùng −Σpᵢ ln(pᵢ)/ln(N) khi N>1. Một artist cho 0, mỗi lượt một artist cho 1 |
| Intentional · Chủ động | Lượt chủ động / lượt biết intent, yêu cầu độ phủ ≥70% |

Nhân tỷ lệ với 100, làm tròn khi hiển thị. Trục không có mẫu số hoặc thiếu lịch sử hiển thị N/A, không nối radar qua khoảng thiếu. Nếu dưới 3 trục dùng bảng. So sánh chỉ trên trục đủ dữ liệu cùng phiên bản, ghi thay đổi bằng điểm. **Nghiệm thu** 20 lượt cùng nghệ sĩ → Diversity 0. Bài đúng 600 giây không thuộc Long-form. 13/20 lượt biết intent → N/A. Không có album không làm giảm điểm các trục khác.

## 6. Lưu trữ, đồng bộ và hiệu năng

### 6.1 Bản ghi người dùng cần bảo toàn

Tên logic dưới đây dùng để so với schema thật. Ưu tiên tái sử dụng. Tạo migration kế tiếp còn trống trên nhánh thực tế cho D1 và mirror local, không mặc định 0066. Có test nâng cấp từ DB cũ, chạy lại an toàn và không đụng dữ liệu BXH.

| Nhóm | Khóa và dữ liệu tối thiểu | Thao tác |
|---|---|---|
| track_emotion_tags | unique(track_id, tag_key), revision, deleted_at | thêm/bỏ từng quan hệ |
| memories | id, khoảng ngày, nội dung, revision, deleted_at | CRUD và lịch sử xung đột |
| memory_links | memory_id, link_id, kind, target_id, label_snapshot | liên kết hai chiều |
| memory_items | memory_id, position, track_id, play_id?, label_snapshot | giữ trật tự và lượt lặp |
| memory_assets | memory_id, asset_id, trạng thái | tái sử dụng kho ảnh |
| saved_stories | id, period, facts, text, input_revision, template_version | bản lưu bất biến, liên kết F85 |
| artist_origins | artist_id, country_code, source, revision | sửa và gỡ thủ công |
| second_chance_preferences | track_id, hidden, snooze_until | ẩn, bỏ ẩn, hẹn lại |

Đọc theo khoảng ngày giao nhau bằng start_day ≤ ngày cuối và end_day ≥ ngày đầu. Index ngược theo kind, target_id để mở từ chi tiết. Tránh lưu blob trong delta. Không ghi nội dung ghi chú, vị trí hoặc ảnh vào log kỹ thuật.

### 6.2 Luồng ghi và xử lý lỗi

1. Ghi local và outbox trong cùng transaction. Dùng mutation_id ổn định qua retry, entity_id, base_revision, op và payload theo schema. Dùng chung hạ tầng sync nếu hỗ trợ đúng loại lệnh.
2. Worker kiểm tra quyền theo cơ chế ứng dụng, schema và revision. Commit thay đổi với change-log, trả revision đã nhận. Retry cùng lệnh chỉ có một hiệu ứng. Ack mới gỡ outbox. Delta lặp, đảo thứ tự và khởi động lại không làm mất bản chưa gửi.
3. Tag độc lập hợp nhất theo từng cặp. Tranh chấp cùng cặp thêm/xóa cùng base ưu tiên xóa, người dùng có thể thêm lại sau khi nhận revision mới. Ghi chú sửa đồng thời giữ hai phiên bản cho chọn hoặc hợp nhất. Xóa gặp sửa giữ bản sửa phục hồi riêng. Không để delta cũ hồi sinh tombstone.
4. Khi full sync, bảo toàn outbox và các ảnh chưa tải. Giới hạn retry, báo lỗi và cho thử lại. Dữ liệu dẫn xuất như điểm và timeline có thể dựng lại. Không xóa ghi chú, tag và kỷ niệm khi rebuild.

### 6.3 Làm mới và kiểm thử tốc độ

- Backfill, xóa hoặc remap play phải làm mới ngày liên quan, cửa sổ F56, vòng đời về sau, biên phiên lân cận và các kỳ có so sánh phụ thuộc. Đổi metadata artist chỉ làm mới phần liên quan. Sửa ảnh không tính lại BXH. Bản tổng kết đã lưu giữ nguyên.
- Các lượt đang chờ xác minh hiển thị trạng thái riêng, không trộn với canonical. Sau khi hai thiết bị đạt cùng revision, đối chiếu ID, tổng, điểm, thứ tự và coverage. Dùng cùng fixture cho Worker, Swift và TypeScript.
- Đo mở lạnh, mở lại và sau đồng bộ trên dataset 10k/100k/500k lượt giả lập. Ghi thiết bị, số truy vấn, số dòng đọc, bộ nhớ và p50/p95 cho SQL, bridge và render. Đề xuất mục tiêu p95 mở lại màn hình local dưới 300 ms trên thiết bị kiểm thử, đo lại trước khi chốt. Không block UI khi dựng timeline hoặc giả lập. Có hủy, phân trang, không query riêng từng ô lịch hoặc từng bài trong danh sách.

## 7. Kế hoạch triển khai và bàn giao

| Đợt | Công việc | Điều kiện kết thúc |
|---|---|---|
| 0 | Kiểm tra schema, timestamp, baseline, lịch sử, context, artist, merge, sync. Tạo fixture và hai route sau cờ tính năng | Có bảng nguồn khả dụng và test bảo toàn BXH |
| 1 | F73 → F76 → F83 → F82 | Chọn ngày, xem phiên và phát lại offline được |
| 2 | F56 → F49 → F61 → F78 | Giải thích được điểm, trạng thái và lý do gợi ý |
| 3 | F58 → F85 → F92 | Lưu offline, sync qua thiết bị, bản đồ và bảng khớp |
| 4 | F71 → F68 | Kỷ lục có bằng chứng, chạy thử không ghi vào BXH |
| 5 | F93 → F84 → hoàn thiện cả hai trang tổng quan | Hồ sơ có mẫu số, câu chuyện truy được nguồn, lưu bản cố định |

### Bộ kiểm thử tích hợp tối thiểu

| Case | Dữ liệu thử | Kết quả |
|---|---|---|
| T01 | Một native, một bằng chứng AP cho cùng lượt, retry 3 lần | Tổng 1 lượt trên mọi màn hình |
| T02 | Bài A phát hai lần thật rồi B, A có 3 tag | Lịch là 3 lượt, queue A A B, tag không nhân lượt |
| T03 | Một lượt đã xóa, một unmatched, một thiếu timestamp chính xác | Bỏ lượt xóa, giữ hai lượt ở tổng ngày nếu biết ngày, báo thiếu phiên |
| T04 | 16:59 và 17:01 UTC cùng ngày | Hai ngày VN khác nhau, có thể chung phiên |
| T05 | Đang xem D, chèn lượt D+1 | F49/F56/F61 tại D không đổi |
| T06 | Thêm lượt cũ nối hai phiên | Tính lại hai biên, giữ queue kỷ niệm đã lưu |
| T07 | Đóng ứng dụng sau lưu offline, server nhận nhưng mất ACK | Mở lại và retry không nhân đôi ghi chú |
| T08 | Tháng thiếu snapshot và một kỳ có đồng kỷ lục | Không bịa thứ hạng, giữ đủ người cùng đạt |
| T09 | Giả lập, hủy giữa chừng, đổi revision | Không có tác dụng phụ, không hiển thị trả lời lỗi thời |
| T10 | Đổi ngày lúc offline, sau đó đồng bộ | Cache ngày đổi đúng, cùng revision cho kết quả nhất quán |
| T11 | Lịch sử trước 04/2024 chỉ có baseline, artist chưa biết quốc gia | Không dựng calendar giả, F92 thể hiện phần chưa biết |
| T12 | Tắt cờ tính năng sau khi đã tạo tag và kỷ niệm | Điều hướng cũ hoạt động, bật lại vẫn có dữ liệu |

### Checklist kết thúc

- [ ] Mỗi ID có test logic, trạng thái thiếu dữ liệu, UI từ điểm vào chính và link phụ. Mọi đường quay lại giữ bộ lọc.
- [ ] Hai khu vực có mặt trên Mac, iPhone, iPad và Web theo khả năng của từng nền tảng. Web không có native player phải nêu rõ thao tác chưa hỗ trợ.
- [ ] So sánh kết quả local và Worker trên cùng fixture. Kiểm tra cảnh báo lệch dữ liệu và thao tác retry. Không đánh dấu pass cho nền tảng chưa chạy.
- [ ] Có hướng dẫn tắt theo module, phục hồi cache và tiếp tục sync. Không rollback bằng cách xóa bản ghi người dùng.
- [ ] Báo cáo từng ID theo mẫu “ID | Đã làm | Bằng chứng test | Nền tảng | Giới hạn | Việc còn lại”. Phân biệt hoàn tất, một phần, bị chặn và chưa làm.
- [ ] Cập nhật tài liệu hệ thống về route, schema, version công thức, cách xử lý dữ liệu thiếu và kết quả đo thực tế.

**Ngoài phạm vi** Không xây thêm module vocalist, tính năng thưởng/phạt mới, tích hợp nhạc bên ngoài, AI viết tự động hoặc tự động chia sẻ. Có thể dùng credit có sẵn cho F78. Mọi số liệu minh họa trong tài liệu chỉ dùng làm fixture.

