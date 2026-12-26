# 08 — Vận hành, phát hành và khôi phục

## Source và target

Version 2 ở `/Volumes/MIN LAB/Pepple app/music-stats-v2`; source frontend/native vẫn trong `zalo-miniapp/music-stats` dù tên lịch sử. Server/shared/docs nằm cùng workspace. Mac và iPhone là target đang dùng. Shared web preview/build còn cần cho Mac; không xoá vì người dùng không dùng standalone web. iPad CSS/device-family dùng chung không có nghĩa được phép xoá cả cây source.

## Build/cài đặt

Chỉ source/preview không tự trở thành native đã cài. Khi phát hành cần xác định đúng version override, source manifest, build/signature và artifact được cài. iOS project version có thể khác build override; không đọc một plist/source field rồi suy ra bản đang chạy.

Cài in place theo quy trình giữ dữ liệu: dừng đúng app khi lấy bản SQLite nhất quán, giữ WAL khi cần, quick_check và kiểm tra bảng/checksum trước-sau trong khoảng dừng, giữ app rollback. Không uninstall/reset container hay restore snapshot cũ để cài UI. Thay complete Mac bundle; overlay có thể để lại signed resource cũ.

Test đúng phạm vi. Test text/source không thay thế kiểm tra native thiết bị. Không nói full suite pass khi còn failure được ghi. Tối ưu meter theo yêu cầu Mac-first phải hoàn tất kiểm tra Mac trước bước iPhone tương ứng. Không phát/seek/đổi queue hoặc đối soát dữ liệu thật nếu tác vụ không cần và chưa được phép.

## Archive và dữ liệu ngoài source

Gói ổn định370/446 có manifest/hash và hướng dẫn recovery. Source-restorable không phải backup toàn bộ live D1, thư viện Apple, NAS, Keychain hay mọi hồ sơ audit trên ổ trong. Người dùng đã xác nhận copy các gói và hướng dẫn ra backup; chưa cung cấp vị trí backup cụ thể. Cả 4 gói .tar.gz local đã xoá ngày 09/12/2026. Thư mục cũ `/Volumes/MIN LAB/Stats-Archives/2026-12-09-stable-370-446` chỉ còn tài liệu/manifest/checksum/log, không còn archive khôi phục. Khi cần, lấy gói từ backup của người dùng; không giả định vẫn có tại đường dẫn cũ.

Không âm thầm cập nhật archive ổn định khi source/tài liệu mới thay đổi. Theo yêu cầu ngày 09/12, bộ này được đóng vào `source-version2-with-rules.tar.gz` tại thư mục archive lúc đóng gói. Gói mới giữ nguyên mã ứng dụng từ source-restorable, cập nhật tài liệu; các gói mới/cũ sau đó đã copy ra backup và xoá local. Các chỉnh sửa UI source sau baseline không nằm trong gói chỉ bổ sung tài liệu này.

## Dọn dẹp đã được cho phép

09/12: đã xoá đúng 11 `ios/App/DerivedData*` cũ và `/Volumes/MIN LAB/Pepple app/music-stats-ios-build`. Đây là build/cache tạo lại được, không xoá source/tài liệu/rollback. Các audit/release còn lại không phải rác mặc định. Những phần retired Zalo/web đã dọn có danh sách và archive riêng đã chuyển ra backup; archive đó cũng đã xoá local. Không tiếp tục xoá theo wildcard rộng khi chưa kiểm tra target và phụ thuộc.

## Tài liệu và evidence

AGENTS là nhật ký quyết định, handoff là diễn giải theo phiên, tests/source là chi tiết implementation, audit/release là bằng chứng. Một thư mục audit có thể là symlink sang `/Users/minlab/Library/Application Support/StatsReleaseAudits`; archive source không mặc nhiên chứa nội dung đích của mọi symlink. Bộ quy tắc chỉ mục hoá chúng, không thay thế raw evidence.


## Nguồn kiểm chứng

- [docs/SOURCE-RECOVERY.md](../../docs/SOURCE-RECOVERY.md)
- [docs/RETIRED-PLATFORMS-2026-12-09.md](../../docs/RETIRED-PLATFORMS-2026-12-09.md)
- [VERSION-2.md](../../VERSION-2.md)
- [docs/session-handoffs/2026-12-09-discovery-ui-release.md](../../docs/session-handoffs/2026-12-09-discovery-ui-release.md)
