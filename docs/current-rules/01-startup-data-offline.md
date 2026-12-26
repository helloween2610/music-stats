# 01 — Khởi động, dữ liệu và offline

## Khởi động

- Vẽ giao diện ban đầu trước các công việc xác minh native/khôi phục cache nặng. iOS hiển thị window trước khi khởi động bridge.
- Home phải có aggregate thật. Thư viện Apple đóng gói không được dùng để tạo số 0 giả; tổng hợp chính về trước các truy vấn ranking đầy đủ.
- Cold start không hiện tổng persisted chưa được SQLite xác nhận như số liệu đã chắc chắn. Trong cùng phiên, refresh giữ dữ liệu đang hiện cho tới khi dữ liệu mới sẵn sàng; số 0 thật từ SQLite vẫn hợp lệ.
- LocalStorage readiness marker chỉ là gợi ý khởi động. Nó không tự cấp quyền phục vụ ranking trước khi kiểm tra SQLite native.

## Nguồn đọc và đồng bộ

Native Mac/iPhone dùng các route local được hỗ trợ khi mirror hợp lệ; preview browser có đường API khác. Không gọi tất cả dữ liệu là offline chỉ vì URL là localhost.

Snapshot và delta phải hội tụ theo cursor đã commit của native. Snapshot cần khép các thay đổi xảy ra trong lúc tải bằng delta trước khi báo ready. Khi count không nhất quán, thử lại có giới hạn, giữ mirror tốt trước đó. Cursor lệch phải đọc lại cursor native, không replay mù dữ liệu cũ. Sau mutation đã ACK, đợi delta có thẩm quyền trước khi báo local đã áp dụng.

## Thư viện và foreground

- `ensureLocalLibrary` dùng lại snapshot thành công và gộp các lần đọc đồng thời. Empty/failure vẫn cho phép retry.
- Album mount không được tự kéo lại cả thư viện chỉ vì đổi trang hay completed-play revision. Foreground thật, library-change và sync completion vẫn có đường refresh.
- Focus/pageshow/visibility/native lifecycle được gom thành transaction foreground; tránh nhân đôi maintenance. Công việc bị huỷ khi background phải được lên lịch lại khi quay lại thật.
- Playlist roster có startup scheduler và snapshot riêng; không suy ra thư viện rỗng khi một lần đọc thất bại.

## Cache và bộ nhớ

Conditional native reads vẫn tính phản hồi SQLite mới. Digest khớp mới trả notModified; client chỉ dùng lại object nếu còn object tương ứng. Không tạo dữ liệu khi nhận notModified không khớp. Cache WeakRef có giới hạn; hệ không hỗ trợ dùng đường full response.

Metadata page chỉ được tái dùng theo generation đã được xác nhận; persisted page lúc cold start vẫn cần native xác minh. Quota latch tránh serialize lại cùng một store quá lớn liên tục; không giải quyết lỗi bằng cách xoá dữ liệu người dùng. Artwork, VM và cache phải giữ giới hạn và giải phóng tài nguyên theo vòng đời.

## Offline

Mất mạng giữ dữ liệu hợp lệ có sẵn và trạng thái pending; không biến lỗi mạng thành dữ liệu rỗng hay mutation thất bại chắc chắn. Khả năng đọc local không đồng nghĩa bài nhạc đã download. Source mới dùng nền đen nhẹ cho bài có `isCloudItem === true` khi offline, bỏ icon mây; giữ ưu tiên trạng thái đang phát/chọn nhiều. Chỉnh sửa UI này chưa được cài vào Mac370/iPhone446.


## Nguồn kiểm chứng

- [docs/session-handoffs/2026-12-08-iphone422-library-reuse.md](../../docs/session-handoffs/2026-12-08-iphone422-library-reuse.md)
- [docs/session-handoffs/2026-12-08-iphone423-conditional-reads.md](../../docs/session-handoffs/2026-12-08-iphone423-conditional-reads.md)
- [docs/session-handoffs/2026-12-08-iphone424-quota-latch.md](../../docs/session-handoffs/2026-12-08-iphone424-quota-latch.md)
- [docs/session-handoffs/2026-12-08-iphone425-artwork-bounds.md](../../docs/session-handoffs/2026-12-08-iphone425-artwork-bounds.md)
- [docs/session-handoffs/2026-12-08-iphone426-library-closure.md](../../docs/session-handoffs/2026-12-08-iphone426-library-closure.md)
- [zalo-miniapp/music-stats/src/lib/local-stats-read.ts](../../zalo-miniapp/music-stats/src/lib/local-stats-read.ts)
- [zalo-miniapp/music-stats/src/lib/local-stats-sync.ts](../../zalo-miniapp/music-stats/src/lib/local-stats-sync.ts)
- [zalo-miniapp/music-stats/src/lib/local-library.ts](../../zalo-miniapp/music-stats/src/lib/local-library.ts)
- [zalo-miniapp/music-stats/tests/today-startup-regression.test.mjs](../../zalo-miniapp/music-stats/tests/today-startup-regression.test.mjs)
- [zalo-miniapp/music-stats/tests/local-first-api.test.mjs](../../zalo-miniapp/music-stats/tests/local-first-api.test.mjs)
- [zalo-miniapp/music-stats/tests/foreground-coordinator.test.mjs](../../zalo-miniapp/music-stats/tests/foreground-coordinator.test.mjs)
- [zalo-miniapp/music-stats/tests/playlist-roster-startup.test.mjs](../../zalo-miniapp/music-stats/tests/playlist-roster-startup.test.mjs)
