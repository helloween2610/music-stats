# 03 — Ranking, thưởng và khoản trừ

## Cập nhật 10/12/2026 — ngưỡng và giới hạn hiển thị (source, chưa phát hành)

Playlist tối thiểu 3 bài, trung bình hiệu dụng >5 lượt/bài được nhận L5 nếu chưa đạt các level cao hơn; đúng 5 không đủ. Bảng playlist chỉ xuất Top 50 sau tính điểm/chuẩn hoá, album chỉ xuất hạng ≤100. Không xoá thư viện hoặc lượt nghe của mục ngoài giới hạn. Artist không đổi. Server chính và preview mirror cùng ngưỡng; cần triển khai server và cài app để áp dụng đầy đủ.

## Cập nhật 10/12/2026 — thưởng từ menu bài hát (source)

Ba nút Shuffle toàn danh sách, Phát bài chọn + toàn danh sách và Phát từ đây trong menu bài hát của album/playlist/danh sách gửi `selected_play` cho riêng bài được chọn, kể cả vị trí đầu. Dùng cùng intent/completion và mức +0,5× của Play trực tiếp; các điều kiện enabled epoch, sleep guard và chống trùng giữ nguyên. Không thưởng lúc bấm nút, không gắn intent cho các bài tự phát tiếp hay thao tác thêm cuối queue. Nhánh nhảy vào queue đang phát giữ nguyên hợp đồng cũ. Chưa cài native ở lần sửa này.

## Cập nhật 09/12/2026 — source, chưa cài native

Theo yêu cầu mới, phiên nghe ngủ tự tắt/reset sau N lượt hoàn tất được ghi bền, với N là số bài đã chốt lúc bật. Mỗi event chỉ đếm một lần; lượt cuối vẫn giữ sleep context và mức credit cũ. Queue chỉnh sửa không đổi mẫu số; skip không được coi là completion. Tiến độ lưu theo thiết bị, callback phiên cũ không giảm phiên mới. Quy tắc này thay thế yêu cầu cũ giữ bật tới khi tắt tay. Mac/iPhone dùng chung helper; chưa cài lên thiết bị trong thay đổi này.

## Tách dữ liệu gốc và hiệu dụng

Lượt nghe gốc, thời gian nghe gốc và phần hiệu dụng dùng xếp hạng là các đại lượng khác nhau. Thưởng/trừ được lưu có bằng chứng, không viết lại count gốc để đạt điểm mong muốn. Các biểu đồ tần suất theo ngày/tuần/tháng/giờ dùng raw counts, nhãn trục số nguyên; không lấy số hiệu dụng có phần lẻ để giả làm số lần phát.

Rank phải giữ cùng scope/kỳ, settings và phép chiếu trên server/native. Người mới vào không tự thành người tăng hạng nếu không có hạng kỳ trước để so. Điểm nghệ sĩ trên trang chi tiết đã bỏ; Top Artist sort theo điểm và overview score vẫn có consumer riêng.

## Thưởng

Registry source hiện có 5 nhóm: intentional_start, consecutive_replay, daily_replay, daily_loyalty, discovery_streak. Không dùng ghi chú lịch sử “4 rules” làm tổng hiện hành. Rule chỉ hoạt động trong enabled epoch; bật lại không tự bù toàn bộ khoảng đã tắt.

- Intentional start cần bằng chứng ý định phát thực tế, không suy từ tên playlist.
- Consecutive replay và daily replay có điều kiện phân biệt, không chồng cùng trường hợp. Chuỗi lặp liên tiếp theo test: 0, rồi 0,3×, 0,2×, 0,1× cho các lần tiếp theo trong phạm vi rule.
- Daily rules dùng ngày hoàn tất theo Việt Nam. Discovery/loyalty phân tách mốc tuổi bài 29/30 ngày theo test; không cộng chồng hai nhóm.
- ID thưởng ổn định theo trigger/epoch; Last.fm-first rồi native promotion không mint thưởng thứ hai. Dữ liệu đến muộn phải đánh giá lại vùng lân cận có liên quan.
- Revoke/delete có tombstone chống tái sinh. Bật/tắt ảnh hưởng projection nhưng giữ audit/history. Các hằng số và điều kiện đầy đủ xem bonusPlays source/tests thay vì sao chép công thức rời rạc.

### Mức thưởng trong source hiện tại

| Nhóm | Điều kiện chính | Mức |
|---|---|---:|
| intentional_start | Có intent; selected_play hoặc selected_play_from_here với source position >0; tiếp tục queue tail không đủ | +0,5× |
| consecutive_replay | Cùng track liên tiếp: lần 2 / lần 3 / lần 4 trở đi | +0,3× / +0,2× / +0,1× |
| daily_replay | Cùng track trong ngày Việt Nam nhưng có bài khác xen giữa | +0,1× |
| daily_loyalty | Bài tuổi ≥30 ngày, có lượt hôm qua và hôm nay | +0,1×/track/ngày |
| discovery_streak | Bài tuổi <30 ngày, có lượt hôm qua và hôm nay | +0,2×/track/ngày |

Tất cả còn chịu enabled epoch, loại bằng chứng không đủ và sleep guard; duration thưởng quy đổi theo phần lượt, không tự kéo dài thời gian phát thực tế.

## Trừ do lâu không nghe

Tính theo level và lịch tháng, có xử lý ngày cuối tháng/năm nhuận. Nghe lại reset mốc tính tiếp, không xoá khoản trừ lịch sử; thưởng không tự reset clock. Level giảm có thể thay đổi mức trừ kỳ sau. Bài dài có quy tắc level theo giờ; khoản trừ quy đổi lượt và duration. Toggle/revoke không sửa raw plays. Bảng mức và công thức cụ thể nằm trong shared implementation và inactivity tests.

### Mức trừ mỗi kỳ tháng

Source shared bắt đầu tính từ 01/06/2026. Level ngay trước khoản trừ (sau các khoản trước) quyết định mức: 5/6/7 → 0,1×; 8 → 0,2×; 9 → 0,3×; 10 → 0,5×; 12 → 0,7×; 15/20 → 1×; level khác → 0 theo CASE hiện tại. Mức áp dụng bị giới hạn bởi phần lượt/thời gian còn khả dụng. Ngưỡng tạo level phụ thuộc all-time ranking settings, không đóng đinh bằng bảng này.

## Star Up và sao tự động

Star Up và automatic stars là hai logic riêng. Star Up dùng identity/Persistent ID khi đối chiếu rule playlists, không tên bài mơ hồ; stop rating/archive và điều kiện eligible vẫn áp dụng. Best/Mature/Young/New có bảng tier riêng trong shared/star-up.ts, xét tuổi, thời lượng và artist đặc biệt. Auto-stars dùng nghe/tuổi/thời lượng, không lấy Apple rating làm công thức sao tự động. Không tự ghi rating Apple chỉ vì UI đề xuất nâng sao.

Nguồn bổ sung: [shared inactivity](../../shared/inactivity-ranking.ts), [shared Star Up](../../shared/star-up.ts), [Star Up eligibility test](../../zalo-miniapp/music-stats/tests/star-up-eligibility.test.mjs), [auto stars test](../../zalo-miniapp/music-stats/tests/auto-stars.test.mjs).

## Nghe ngủ

Chụp N là số bài toàn queue, gồm bài hiện tại, lúc bật. Queue đổi/next/repeat không đổi N trong phiên; bật lại khi đã bật là idempotent. Tắt rồi bật tạo phiên mới. Queue rỗng/không đọc được không bật.

Credit milli-plays = max(100, round(10/N) × 100), làm tròn gần nhất với .5 lên. N=1: 1×; N=3 hoặc 4: 0,3×; N≥7: 0,1×. Completion giữ 1 raw play, khoản trừ riêng là 1000-creditMilli; trọng số ngữ cảnh còn được áp dụng theo engine.

Trạng thái phiên theo thiết bị và tồn tại qua restart. Chỉ metadata completion có bằng chứng mới gắn nghe ngủ, không suy từ tên playlist/count delta. Tắt trước completion thì completion đó bình thường; không phân loại hồi tố. Toggle ranking Nghe ngủ khác với bật phiên nghe ngủ. Revoke giữ lịch sử, bật lại không phục hồi khoản đã revoke; không phát thưởng hồi tố từ bằng chứng ngủ.


## Nguồn kiểm chứng

- [server/src/bonusPlays.ts](../../server/src/bonusPlays.ts)
- [server/src/inactivityRanking.ts](../../server/src/inactivityRanking.ts)
- [server/src/points.ts](../../server/src/points.ts)
- [server/tests/bonusPlays.test.mjs](../../server/tests/bonusPlays.test.mjs)
- [server/tests/inactivityRanking.test.mjs](../../server/tests/inactivityRanking.test.mjs)
- [zalo-miniapp/music-stats/docs/sleep-listening-contract.md](../../zalo-miniapp/music-stats/docs/sleep-listening-contract.md)
- [zalo-miniapp/music-stats/docs/artist-detail-score-retired.md](../../zalo-miniapp/music-stats/docs/artist-detail-score-retired.md)
- [zalo-miniapp/music-stats/tests/raw-chart-plays.test.mjs](../../zalo-miniapp/music-stats/tests/raw-chart-plays.test.mjs)
- [zalo-miniapp/music-stats/tests/period-alltime-rise.test.mjs](../../zalo-miniapp/music-stats/tests/period-alltime-rise.test.mjs)
- [zalo-miniapp/music-stats/tests/ranked-listening.test.mjs](../../zalo-miniapp/music-stats/tests/ranked-listening.test.mjs)

### 10/12/2026 — artist Top 100 (source, chưa phát hành)

Artist cũng giới hạn hạng hiển thị ≤100. Giới hạn sau xếp hạng/sắp xếp; giữ tập dữ liệu nội bộ đầy đủ cho thống kê và các cách sắp xếp khác. Nghệ sĩ ngoài Top 100 vẫn tồn tại trong thư viện và có lượt nghe; không xoá dữ liệu gốc. Thay thế ghi chú “Artist không đổi” trong cập nhật ngưỡng trước đó.

## 10/12/2026 — Quy tắc cuối đã phát hành Mac385/iPhone471/server

All-time: Song ≥3 lượt; Album ≥15 lượt gốc; Artist ≥30 lượt gốc; Playlist ≥30 lượt gốc và ≥3 bài. Không giới hạn số hạng. Thay thế giới hạn playlist50/album100/artist100 và điều kiện playlist trung bình >5 cũ. Lượt thưởng không được dùng để vượt ngưỡng đầu vào. Công thức điểm album thống nhất giờ hiệu dụng × √(min(số bài,12)/12); playlist giữ công thức hybrid hiện hành. Xem [bằng chứng phát hành](../session-handoffs/2026-12-10-rank-entry-release.md).


## Playlist 50/50 — source update 2026-12-10

User override: fixed 50% Content + 50% Usage immediately; no 20-day, 8-session, or global 24-session weight ramp. A qualifying session requires at least two distinct tracks backed by non-deleted durable play events and strictly more than 300 seconds. At most one Usage credit per Vietnam calendar day per playlist, taking the greatest qualifying depth that day and merging dates across devices. Session date is its last completion date. Last played remains independent of qualification. Entry stays at least 30 raw plays and three tracks, with no rank ceiling. Legacy aggregate counters without qualifying day evidence are not counted as Usage; native clients recalculate from retained session/event evidence. Source-only until a coordinated native/server release.


## Usage theo số bài khác nhau — source update 2026-12-10

Thay thế chuẩn hóa Usage theo percentile (vẫn giữ Content percentile và tỷ lệ 50/50). Session hợp lệ >=2 bài khác nhau được ghi nhận hoàn tất và tổng thời lượng >300 giây. Mỗi ngày Việt Nam lấy N lớn nhất của một session hợp lệ, gộp ngày giữa các thiết bị bằng max để tránh cộng trùng. Không cộng N từ nhiều session trong ngày. Mỗi ngày góp u = ln(1+N)/ln(6). U là tổng u qua các ngày; Usage = 100U/(U+10). Mốc5 bài cho1 đơn vị, không cap ở5 bài;20 bài cho1.6992 đơn vị. Không chờ số ngày tối thiểu. Ngày hiện tại có session lớn hơn chỉ thay mức cũ, không cộng lại cả session. N dùng dữ liệu usageTrackDays mới được native tái tính từ session/event gốc; không suy ngược N từ depth cũ đã bị cap. Lịch sử play, LP, entry threshold giữ nguyên. Chưa deploy/cài thay đổi này.


## Giảm Usage khi không nghe — source update 2026-12-10

User chọn giảm dần: Usage hiện tại = Usage gốc × max(0,1 - thời gian từ lần nghe được ghi nhận cuối /30ngày). Tính liên tục theo giây;15ngày còn50%,>=30ngày bằng0. Content không giảm theo rule này. Nghe lại trước30ngày đặt lại hệ số giảm theo lần nghe mới. Nếu một khoảng gián đoạn >=30ngày đã xảy ra, chỉ tính ngày tích Usage thuộc đợt nghe mới, không khôi phục điểm đã hết hạn. Native gửi usageActivity (timestamp hoàn tất session có play_event không bị xoá); server gộp hoạt động trên các thiết bị trước khi xác định khoảng gián đoạn. Hoạt động chưa đủ2bài/>5phút vẫn cập nhật thời điểm nghe, nhưng không thêm đơn vị Usage. Client tính lại từ bằng chứng canonical cache cả khi offline, cache điểm tối đa một phút theo lần render. Không xoá lịch sử play/session. Source only, chưa deploy/cài.


## Content chia theo số playlist metadata — 2026-12-10

User chốt lượt đóng góp mỗi bài = effectivePlays / sqrt(max(1,K)), K dùng đúng playlistMetadataInclusionCounts, chung với metadata song và bảng playlist. Latest user override: tính cả tên chứa Plt; chỉ loại tên chứa Spl, tên Test, prefix N_/M_, gộp tên chuẩn hoá trùng; bỏ track missing; matching PID và title/artist/album như metadata. Không thêm bộ lọc rankExcluded/hidden/eligibility vào K. Content thô = (tổng lượt đóng góp / số bài hợp lệ distinct) × coverage. Content percentile và50/50Usage giữ nguyên; raw/effectiveplays/hours/avg hiển thị và raw30entry không bị chia. Server nhận contentPlays của cùng projection/roster được chọn, không tính lại K theo rule riêng; client cũ chưa có field tạm dùngeffectivePlays để không mất hạng trong rollout.


## 2026-12-10 — Plt weights and canonical roster freshness

Latest override: case-insensitive name substring Plt uses 30% Content + 70% Usage; other playlists remain 50/50. Apply to server, local fallback, cached/offline decay reranking and explanation. Content denominator and raw eligibility unchanged. Canonical membership now prefers most recently submitted device projection, then larger track count only as timestamp tie-break; a stale larger roster must not override a fresh smaller one. Usage evidence still unions across devices.


## 2026-12-10 — Content size correction (supersedes average × coverage)

User approved Content raw = S / sqrt(N + 10), where S sums each unique song effective plays / sqrt(max(1, metadata playlist count)), N counts matched unique members. No additional coverage multiplier. Percentile normalization remains; Plt names30%Content70%Usage, other names50/50. Existing recency factor only retained for non-All-time reference paths. Actual plays/hours/average, entry30raw+3members and Usage unchanged. Mac must install and pass checks before iPhone build/install.


## 2026-12-10 — final steering: Plt40/60, separate Collect denominator

Supersedes intermediate Plt30/70 and brief all50/50 decision: names containing Plt use40%Content60%Usage; all others50/50. Content raw remains S/sqrt(N+10). Metadata still counts Collect; only Content sharing denominator excludes names containing Collect case-insensitively, in addition to Spl, exact Test,N_/M_ prefixes and normalized name dedup. Plt counted in both. This denominator exception does not itself exclude Collect from ranks; existing user ranking keyword preferences independently apply.

Keyword edits now persist pending writes, acknowledge only same/newer edit, guard stale settings/keyword revisions, retry on sync and fetch server before native fallback. History/formula saves send only their own field. Server keywordsUpdatedAt guards old whole-settings clients; explicit newer edits can still add/remove rules. Preserve literal underscores in keyword identity/matching. Form draft no longer overwritten by delayed initial sync.
