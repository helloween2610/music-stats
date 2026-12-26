# Quy tắc hiện hành — Stats Version 2

Ngày tổng hợp: 09/12/2026, giờ Việt Nam. Đây là điểm đọc đầu tiên khi tiếp tục phát triển, thay cho việc tìm các quyết định rải rác trong lịch sử chat.

## Phạm vi và trạng thái

- Bản native đã cài hiện tại: **Mac372 / iPhone447** (09/12, xem [handoff](../session-handoffs/2026-12-09-menu-crash-release.md)). Baseline archive vẫn là370/446. Gói ưu tiên `source-version2-with-rules.tar.gz` đã được người dùng copy ra backup. Cả 4 gói local đã xoá ngày 09/12; `/Volumes/MIN LAB/Stats-Archives/2026-12-09-stable-370-446` chỉ còn tài liệu/manifest/checksum/log. Cần hỏi nơi backup khi khôi phục; chưa có đường dẫn backup cụ thể.
- Source sau gói ổn định có thêm chỉnh sửa album ở trang nghệ sĩ full width trên mobile và nền đen nhẹ cho bài chưa tải khi offline, bỏ icon mây gạch chéo. Chúng đã có trong native372/447, cùng các chỉnh sửa menu/sleep và crash được ghi trong handoff; chưa nằm trong archive baseline370/446.
- Bộ tài liệu được bổ sung vào `source-version2-with-rules.tar.gz` ngày 09/12/2026 theo yêu cầu người dùng. Gói này giữ nguyên mã ứng dụng của archive370/446, chỉ cập nhật tài liệu; archive gốc cũng đã được copy ra backup theo xác nhận người dùng và đã xoá tại đường dẫn local.
- Đây là bản tổng hợp các miền chức năng, có liên kết xuống bằng chứng chi tiết. Không phải cam kết mọi nhánh code đã kiểm thử hoặc mọi tham số đều đã chép hết thành văn bản. Những công thức dài và trường hợp biên được trỏ đến source/test để tránh tạo thêm bản sao sai lệch.

## Mục lục

| Tài liệu | Phạm vi |
|---|---|
| [01 — Khởi động, dữ liệu, offline](01-startup-data-offline.md) | First paint, SQLite, mirror, snapshot/delta, cache, foreground, bộ nhớ |
| [02 — Lượt nghe và đối soát](02-play-evidence-reconciliation.md) | Native/AP/Last.fm, baseline, nhận diện, gộp/xoá/OK, retry, tombstone |
| [03 — Ranking, thưởng và trừ](03-ranking-bonus-sleep.md) | Lượt gốc/hiệu dụng, thưởng, inactivity, nghe ngủ, lịch sử |
| [04 — Player và hàng chờ](04-player-queue.md) | Gesture, Music, library/catalog, thêm từ đây, giới hạn queue |
| [05 — VU, Spectrum và lyrics](05-meters-lyrics.md) | Nguồn tín hiệu, nhịp render, calibration, tài nguyên, lyrics |
| [06 — Giao diện, thư viện và playlist](06-ui-library-playlists.md) | Geometry, metadata, trang chi tiết, playlist liên quan, artwork |
| [07 — Muốn nghe, phát hành, thông báo](07-saved-releases-notifications.md) | Save, tự bỏ save, digest 12:00, release cards |
| [08 — Vận hành, phát hành và khôi phục](08-operations-recovery.md) | Build, cài giữ dữ liệu, rollback, archive, dọn cache |
| [09 — Chỉ mục kiểm thử](09-test-map.md) | Toàn bộ file kiểm thử được tìm thấy ở app/tests và server/tests; dùng để tra các nhánh chi tiết |

## Cách xử lý khác biệt giữa tài liệu

1. Yêu cầu mới rõ ràng của người dùng thay thế quy tắc cũ trong đúng phạm vi được yêu cầu.
2. Phân biệt **hành vi mong muốn**, **source hiện tại** và **bản đã cài**. Source không tự chứng minh app đã cài có hành vi đó.
3. Đọc cập nhật trong AGENTS và handoff liên quan; không áp dụng đoạn lịch sử bị thay thế. Ví dụ Mac336 không còn là mapping gesture hiện hành.
4. Đối chiếu source và test khi cần thay đổi. Nếu chúng mâu thuẫn với yêu cầu đã chốt, ghi nhận sai khác; không tự lấy code làm lý do đổi thiết kế.
5. Số đo FPS/bộ nhớ chỉ có giá trị trong cửa sổ đo và thiết bị được ghi. Không chuyển thành lời đảm bảo cho toàn app.

## Những điểm phải giữ khi sửa

Không tự thay đổi queue đã chốt, thuật toán chuyển động meter, cách ghi lượt nghe hay dữ liệu lịch sử trong một sửa giao diện. Không dùng snapshot cũ để ghi đè DB mới. Không tự dựng lượt nghe từ bằng chứng chưa đủ. Không coi preview web là bằng chứng native offline. Không chạy playback/đối soát trên dữ liệu thật chỉ để kiểm tra tài liệu.

## Cập nhật bộ quy tắc về sau

Mỗi thay đổi cần ghi: ngày, yêu cầu mới, phạm vi Mac/iPhone/server, source hay đã phát hành, quy tắc bị thay thế, test và handoff. Cập nhật đúng chương và AGENTS; giữ lịch sử gốc để truy vết. Danh mục 171 tài liệu là kiểm kê tại thời điểm trước bộ này, không phải tổng số bất biến.


## Nguồn kiểm chứng

- [AGENTS.md](../../AGENTS.md)
- [VERSION-2.md](../../VERSION-2.md)
- [docs/SYSTEM-DOCUMENTS-2026-12-09.md](../../docs/SYSTEM-DOCUMENTS-2026-12-09.md)
