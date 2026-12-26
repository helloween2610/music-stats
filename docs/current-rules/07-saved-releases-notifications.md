# 07 — Muốn nghe, phát hành và thông báo

## Tabs và nội dung

Thứ tự: Mới thêm → Muốn nghe → Nghe sau → Mới ra. Muốn nghe/Mới ra có count khác màu; Nghe sau không hiện count. “Mới ra” là nhãn rút gọn ở Saved, không bắt buộc đổi mọi tiêu đề phát hành thành cùng nhãn.

Muốn nghe dùng song row chung; album/playlist chung một grid, metadata như Mới thêm. Bỏ đoạn hướng dẫn dư và section Album 0 riêng. Bookmark đã lưu đổi icon/màu và hành vi toggle phù hợp; không để nút lưu trùng trong menu album.

Bài ngoài thư viện cũng được bookmark vào Muốn nghe, không cần thêm vào thư viện. Lưu store ID, catalog URL, trạng thái ngoài thư viện và thời lượng để mở lại đúng menu/đường phát; không dùng store ID làm local Stats ID.

## Save và tự bỏ save

Ghi thời điểm save. Chỉ lượt phát **được xác nhận, mới hơn nghiêm ngặt** thời điểm đó mới đủ điều kiện tự bỏ. Song cần đúng identity, album đúng nhóm; playlist cần bằng chứng playback của chính playlist, không suy chỉ vì một bài thành viên được nghe ở nơi khác. Album lưu từ mục release/upcoming được bảo vệ, không áp dụng auto-clear này.

## Digest mỗi ngày

Tạo trong **Thông báo của Stats**, mốc chung **12:00 Việt Nam**, một lần/ngày. App đóng thì tạo khi mở lại sau mốc; không mô tả đây là push nền chắc chắn lúc app tắt. Không có song/album/playlist thì không tạo. Deduplicate album đã lưu; release-origin saves không vào plan digest. Payload có số lượng từng loại và vài tên đại diện; thời điểm save, playback và ngày digest là ba khái niệm riêng.

## Phát hành và discovery

Mới phát hành ở trang releases hiển thị 3 cột theo yêu cầu; Sắp ra mắt giữ bố cục trước. Không tải track count từng album chỉ để hiện badge tại hai section này; bỏ badge đó. Không mở rộng quy tắc sang catalog nghệ sĩ hoặc album detail vốn có dữ liệu khác.

Release cache/persistent store, thời điểm scan và local preview không giống nhau. Preview discovery vẫn có route gọi dịch vụ online. Album được lưu từ release cần giữ provenance nguồn để auto-clear/digest không xử lý nhầm.


## Nguồn kiểm chứng

- [zalo-miniapp/music-stats/src/lib/listening-plan-digest.ts](../../zalo-miniapp/music-stats/src/lib/listening-plan-digest.ts)
- [zalo-miniapp/music-stats/tests/listening-plan.test.mjs](../../zalo-miniapp/music-stats/tests/listening-plan.test.mjs)
- [zalo-miniapp/music-stats/tests/listening-plan-played.test.mjs](../../zalo-miniapp/music-stats/tests/listening-plan-played.test.mjs)
- [zalo-miniapp/music-stats/tests/listening-plan-digest.test.mjs](../../zalo-miniapp/music-stats/tests/listening-plan-digest.test.mjs)
- [zalo-miniapp/music-stats/tests/listening-plan-notifications.test.mjs](../../zalo-miniapp/music-stats/tests/listening-plan-notifications.test.mjs)
- [zalo-miniapp/music-stats/tests/releases-cache.test.mjs](../../zalo-miniapp/music-stats/tests/releases-cache.test.mjs)
- [zalo-miniapp/music-stats/tests/notifications-cache.test.mjs](../../zalo-miniapp/music-stats/tests/notifications-cache.test.mjs)
- [docs/session-handoffs/2026-12-09-discovery-ui-release.md](../../docs/session-handoffs/2026-12-09-discovery-ui-release.md)
