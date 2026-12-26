# 04 — Player và hàng chờ

## Quy tắc đã chốt

Mac360 là baseline queue được người dùng chấp nhận; các yêu cầu sau chỉ thay đúng phạm vi. Không redesign/refactor luồng này trong sửa UI không liên quan. Mapping hiện tại trên cả Mac/iPhone: **tap metric = Phát tiếp theo; giữ 500 ms = Phát sau cùng**. Scroll/cancel/unmount huỷ gesture; giữ lâu chặn trailing click.

Menu từng bài Mac giữ Next/After/Last theo các đường native đã kiểm chứng. Không suy ra album/playlist/bulk có cùng khả năng chỉ vì từng bài làm được.

Toolbar player thường trên Mac thu gọn và iPhone nằm dưới metadata, một hàng: repeat → shuffle → sleep → VU → lyrics. Riêng Now Playing mở rộng trên Mac đặt hàng icon bên phải, ngang tên bài. Không đổi toolbar VU mở rộng.

Trong album, bài catalog ngoài thư viện hiện icon Phát tiếp theo bên phải khi chưa có stream metric; metric tải được sẽ thay icon. Cả hai giữ tap Next / giữ 500 ms Last qua gesture chung, không thay đổi native dispatch hoặc các guard của mixed queue.

## Library, catalog và mixed queue

Library append nền chỉ khi playlist PID/marker của Stats, shuffle off, current occurrence và source suffix khớp. Xác nhận prefix không đổi và đúng một bài thêm. Chỉ fallback trước mutation; không retry sau khi gửi lệnh mà kết quả chưa chắc.

Catalog menu tìm đúng store ID/row, gửi một lần và xác nhận vị trí chèn. Luồng tự động trả focus về Stats khi thích hợp, không giành focus nếu người dùng chuyển sang app khác. Open in Music chủ động vẫn ở Music.

Mixed queue là projection hiển thị riêng, không phải playlist để ghi ngược. Chặn reorder/delete/clear/play-from-index nếu index không ánh xạ managed library queue. Không bỏ guard để giả hỗ trợ kéo. Sửa mixed queue thực hiện trong Music. Khi panel Music đóng có giới hạn quan sát sửa ngoài; snapshot không tồn tại qua restart. Mở Playing Next để đọc lại.

## Từ đây và nhóm hàng chờ

Nút từ đây trọn hàng; tap mở ba lựa chọn Shuffle / Phát / Thêm cuối. Hai lựa chọn phát tái dùng handler; thêm cuối giải suffix/occurrence/exclusions rồi gọi last tuần tự, dừng khi lỗi và báo phần đã xác nhận; không dùng endpoint phát playlist để giả append.

Ordinary player có cả hai nhóm hiển thị bài thêm → heading count/time → bài nguồn, Mac giống iPhone. VU không bị thay layout theo quy tắc này. Không đổi preservedOnClear hoặc giới hạn index editing vì chỉnh cách nhóm.

## Phạm vi còn hạn chế

Không coi mọi tình huống catalog đã được hỗ trợ. Điều tra playlist catalog 09/12 có tài liệu riêng; không dùng kết quả đơn bài để hứa bulk playlist hay alternating start luôn đúng. Khi sửa phải giữ memory fixes và dùng kiểm thử fixture trước, tránh tác động queue thật.


## Nguồn kiểm chứng

- [zalo-miniapp/music-stats/docs/queue-interaction-contract.md](../../zalo-miniapp/music-stats/docs/queue-interaction-contract.md)
- [docs/session-handoffs/2026-12-09-catalog-playlist-investigation.md](../../docs/session-handoffs/2026-12-09-catalog-playlist-investigation.md)
- [zalo-miniapp/music-stats/tests/play-next-metric-gesture.test.mjs](../../zalo-miniapp/music-stats/tests/play-next-metric-gesture.test.mjs)
- [zalo-miniapp/music-stats/tests/mac-catalog-tail.test.mjs](../../zalo-miniapp/music-stats/tests/mac-catalog-tail.test.mjs)
- [zalo-miniapp/music-stats/tests/iosNativeQueuePersistence.test.mjs](../../zalo-miniapp/music-stats/tests/iosNativeQueuePersistence.test.mjs)
- [zalo-miniapp/music-stats/tests/mac-track-identity.test.mjs](../../zalo-miniapp/music-stats/tests/mac-track-identity.test.mjs)

## Nhấn giữ Phát (source/preview 09/12/2026)

Giữ 500 ms nút Phát trong menu bài hát mở ba lựa chọn: chỉ phát bình thường; phát và mở Now Playing + lyrics; phát và mở VU / Spectrum mẫu đã chọn. Giữ chỉ mở lựa chọn, nuốt click lúc thả; tap ngắn giữ hành vi cũ. Chỉ sau khi native play thành công mới yêu cầu mở giao diện. Yêu cầu chờ đúng tên bài/nghệ sĩ, dùng một lần, hết hạn sau 30 giây; lỗi phát không mở giao diện. VU dùng đường phân tích hiện có, vẫn báo lỗi nếu không có dữ liệu âm thanh phù hợp.

Các lựa chọn nhấn giữ Phát hiển thị thành một hàng ba nút icon bằng nhau (play, lyrics, spectrum), giữ tên truy cập và tooltip. Icon queue của bài catalog là tam giác play nét viền; hình icon không đổi mapping tap Next / giữ Last.

## Phát từ đây — cập nhật 09/12/2026

Yêu cầu mới thay hành vi disclosure trước đây: tap hàng tên nguồn để phát từ đây ngay; giữ 500 ms mới mở Shuffle / Phát / Thêm cuối. Áp dụng menu bài hát, album và playlist. Trong hàng mở rộng, giữ nút Phát ở giữa mở ba lựa chọn cách trình bày player giống nút Phát một bài; tap vẫn phát bình thường. Hàng lựa chọn dùng icon cyan #8bd9ee, ba cột bằng nhau, cao 58px, khoảng cách hàng 8px. Native dispatch, suffix và exclusions giữ nguyên.

Cập nhật: nhấn giữ Phát thay ngay hàng thao tác gốc bằng ba icon (lyrics / phát bình thường / VU), không chèn thêm hàng; phát bình thường ở giữa. Áp dụng cả nút Phát trong hàng FromHere mở rộng. Icon play catalog nhỏ 9px, giữ vùng tap/hold cũ.

Màu phân biệt: hàng lựa chọn phát một bài cyan; hàng lựa chọn Phát từ đây vàng nhạt #ffe39a. Nút Phát gốc giữ icon vàng nhưng viền var(--line) giống các nút bên cạnh.
