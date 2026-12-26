# 02 — Ghi nhận lượt nghe và đối soát

## Mô hình bằng chứng

Phân biệt lượt nghe chuẩn (canonical), quan sát/bằng chứng nguồn và điều chỉnh điểm. Native completion, Apple count/last-played (AP) và Last.fm có thể là bằng chứng cho cùng một lượt; không cộng mỗi nguồn thành một lượt riêng. Giữ provenance khi xác nhận hoặc gộp. Máy quan sát AP không tự được coi là máy thực sự phát; native device đã có bằng chứng được giữ khi AP xác nhận.

Nhận diện dùng ID/Persistent ID/canonical track và ngữ cảnh phiên bản phù hợp. Không gộp chỉ vì tên hiển thị giống nhau; không ẩn một bản live/remaster khác chỉ vì một bản cùng tên đang phát. Mỗi occurrence lặp lại là một lượt riêng khi đủ bằng chứng.

## Completion và phục hồi

- Completion native cần tiến trình phát hợp lệ; skip, thay bài khi paused, attach gần cuối hoặc khoảng trống quan sát không tự chứng minh nghe hết.
- Repeat-one và dừng tự nhiên ở cuối có kiểm tra riêng. Native shell giữ vai trò ghi nhận của native; không bật lại JS completion tracker để đếm song song.
- Checkpoint gần cuối chỉ là ứng viên. Trường hợp Armada có khoảng trống quan sát và AP chưa đổi không được tự tạo completion.
- iPhone427 giữ ứng viên gần cuối trong vòng 15 giây, tối đa 32 ứng viên/7 ngày; truy vấn lại exact PID theo các mốc đã triển khai, không quét toàn thư viện thêm cho từng ứng viên.
- Durable outbox/ACK và định danh sự kiện phải làm retry idempotent: cùng sự kiện không thành hai lượt hoặc hai thưởng.

## Baseline Apple

Lần seed không biến toàn bộ count cũ thành lượt mới. Theo dõi watermark count và timestamp riêng: count tăng ở cùng clock không phát sinh lượt exact có thời gian bịa. Snapshot cũ không được kéo lùi count/date. Bằng chứng count tăng nhưng thời điểm mơ hồ được lưu, không tự chuyển toàn bộ sang cửa sổ tiếp theo.

Baseline preview/đối chiếu không đồng nghĩa được ghi tự động. Test server ghi rõ đường preview read-only và cơ chế tự ghi cũ đã bị loại bỏ. Những sửa lịch sử như Pirates là sửa đích danh đã được cho phép, không phải quy tắc xoá hàng loạt lượt mơ hồ.

## Hàng đợi đối soát và UI

- Danh sách chưa giải quyết loại **ngày hiện tại theo Việt Nam**, không loại nhầm cả 24 giờ trượt. Các dạng timestamp offline dùng cùng ranh giới ngày.
- Settings có preview giới hạn; mở tất cả là luồng riêng, không lấy giới hạn preview làm phạm vi toàn bộ dữ liệu.
- Chữ nguồn và màu provenance độc lập với trạng thái OK. OK/merged không được làm mất nguồn gốc.
- Chế độ đối soát thay hành động phát/chọn nhiều bằng hành động đối soát phù hợp.

## Ba hành động

| Hành động | Quy tắc |
|---|---|
| Confirm/OK | Đánh dấu đã duyệt, giữ lượt ở Recent, bỏ khỏi pending; không tạo thêm lượt |
| Merge | Hiển thị một dòng ngay theo overlay, cuối cùng theo canonical survivor từ ACK; giữ chuyển giao bằng chứng/điều chỉnh liên quan |
| Delete | Ẩn ngay theo overlay/tombstone; kết quả có thẩm quyền ngăn dòng cũ hoặc fallback quay lại |

Server kiểm tra action và ID, chống xung đột command, lưu kết quả command để replay. Không tự chọn survivor bằng vị trí dòng UI. Khi merge phải xử lý cả bằng chứng nghe ngủ và đánh giá lại thưởng liên quan, không chỉ xoá một dòng hiển thị.

## Điều kiện merge thực tế trên server

Merge nhận đúng 2 lượt. Các nhánh hiện có khác nhau:

- Hai AP capture: cùng track ID, thời gian lệch tối đa 2 giây, giữ ID nhỏ hơn; chuyển alias và bằng chứng nghe ngủ.
- AP + direct native: cùng thiết bị, cùng track ID; direct chưa có apple_music_event_id; giữ direct native.
- Native + Last.fm: giữ native, chuyển Last.fm timestamp, bonus key/trigger khi cần và sleep evidence. **Nhánh này không có cùng guard track/time như nhánh AP trong hàm reconcilePlays hiện tại**; đây là khác biệt implementation cần biết, không được tuyên bố tất cả merge đều được bảo vệ bằng cùng ngưỡng. Không tự sửa luồng này trong tác vụ tài liệu.
- Delete ghi coverage count và AP tombstone để lượt đã xoá không bị suy ra lại từ counter; merge không tombstone count theo cách delete.

Những ngưỡng trên là nhánh manual reconcile hiện tại, không phải một cửa sổ ghép tự động chung cho mọi nguồn.

## Mất phản hồi, retry và đồng bộ

- Mất mạng sau gửi lệnh là **chưa biết kết quả**, không tự coi server từ chối.
- Retry cùng command; ACK đã commit nhưng local delta chậm không được báo mutation thất bại.
- Overlay optimistic giữ qua danh sách stale. Chỉ rollback khi có rejection chắc chắn; settle khi đã thấy trạng thái canonical đúng (survivor, removed hoặc reviewed).
- Sau commit, kéo delta đến cursor có thẩm quyền trước khi báo local applied. Native SQLite áp dụng idempotent.
- Xoá accepted-native fallback chỉ khi exact event đã ACK và mirror đã theo kịp xác nhận không còn canonical play/observation. Thiếu một dòng trong Recent giới hạn không đủ điều kiện xoá.

## Giới hạn và kiểm tra

Không hứa khôi phục tất cả lượt bị iOS suspend hay mọi thứ tự cập nhật nội bộ của Apple. Không dùng SQL trực tiếp, restore DB cũ hoặc playback giả để làm đẹp kết quả đối soát. Các ngưỡng ghép nguồn chi tiết phải đọc implementation và fixture hiện hành, không lấy tên bài hoặc một cửa sổ thời gian chung để tự gộp.


## Nguồn kiểm chứng

- [docs/session-handoffs/2026-12-08-iphone427-baseline-evidence.md](../../docs/session-handoffs/2026-12-08-iphone427-baseline-evidence.md)
- [server/src/playReconciliation.ts](../../server/src/playReconciliation.ts)
- [server/tests/baselineSync.test.mjs](../../server/tests/baselineSync.test.mjs)
- [zalo-miniapp/music-stats/src/lib/play-reconciliation.ts](../../zalo-miniapp/music-stats/src/lib/play-reconciliation.ts)
- [zalo-miniapp/music-stats/src/lib/native-play-sync.ts](../../zalo-miniapp/music-stats/src/lib/native-play-sync.ts)
- [zalo-miniapp/music-stats/src/lib/reconciliation-overlay.ts](../../zalo-miniapp/music-stats/src/lib/reconciliation-overlay.ts)
- [zalo-miniapp/music-stats/tests/play-reconciliation-sync.test.mjs](../../zalo-miniapp/music-stats/tests/play-reconciliation-sync.test.mjs)
- [zalo-miniapp/music-stats/tests/local-play-reconciliation-native.test.mjs](../../zalo-miniapp/music-stats/tests/local-play-reconciliation-native.test.mjs)
- [zalo-miniapp/music-stats/tests/accepted-native-cleanup.test.mjs](../../zalo-miniapp/music-stats/tests/accepted-native-cleanup.test.mjs)
- [zalo-miniapp/music-stats/tests/apple-evidence-provenance.test.mjs](../../zalo-miniapp/music-stats/tests/apple-evidence-provenance.test.mjs)
- [zalo-miniapp/music-stats/tests/native-library-play-baseline.test.mjs](../../zalo-miniapp/music-stats/tests/native-library-play-baseline.test.mjs)
- [zalo-miniapp/music-stats/tests/native-suspended-playback-recovery.test.mjs](../../zalo-miniapp/music-stats/tests/native-suspended-playback-recovery.test.mjs)
- [zalo-miniapp/music-stats/tests/reconciliation-ui.test.mjs](../../zalo-miniapp/music-stats/tests/reconciliation-ui.test.mjs)
- [zalo-miniapp/music-stats/tests/reconciliation-visibility.test.mjs](../../zalo-miniapp/music-stats/tests/reconciliation-visibility.test.mjs)

## 2026-12-10 — Mâu thuẫn cửa sổ AP

Nếu khoảng nằm trong báo nhiều lượt hơn khoảng bao ngoài (dung sai đầu mút 2 giây), giữ cả hai bằng chứng nhưng không dùng chúng để sinh lượt suy ra. Không chọn delta lớn hơn làm mặc định. Các lượt native thật được giữ nguyên. Xem [Ship of Doom](../session-handoffs/2026-12-10-ship-doom-count-conflict.md).
