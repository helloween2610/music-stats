# Quy tắc hàng chờ — Mac360 được người dùng chốt ngày 08/12/2026

## Cập nhật được người dùng yêu cầu — 08/12/2026

Nút metric bên phải bài hát: **tap = Phát tiếp theo; giữ 500ms = Phát sau cùng**, áp dụng cả Mac và iPhone. Cuộn/cancel/unmount huỷ gesture, giữ lâu chặn click khi thả. Quy tắc này thay thế riêng mapping tap/hold trong baseline Mac360 và lịch sử Mac336. Các luồng dispatch, menu, focus return và giới hạn mixed queue giữ nguyên.

Kéo thứ tự hiện chỉ hỗ trợ managed library queue. Queue hỗn hợp catalog dùng display projection nên vẫn chặn sửa theo index; không được bỏ guard hoặc gọi editUpcomingQueue với index của projection để giả lập hỗ trợ kéo. Hỗ trợ kéo trực tiếp queue Music là công việc riêng chưa triển khai.

## Thiết kế đã chốt — không tự thay đổi

Người dùng xác nhận Mac360 hoạt động tốt và yêu cầu giữ nguyên thiết kế cho các lần sửa sau. Đây là baseline được chấp nhận. Chỉ thay đổi khi người dùng có yêu cầu mới rõ ràng; không tự thiết kế lại, thay luồng hay refactor phần này trong công việc khác.

- Giữ thêm nền cho bài thư viện khi đáp ứng điều kiện Mac358; trường hợp còn lại giữ fallback hiện tại.
- Menu từng bài trên Mac giữ Play Next, Phát sau, Phát sau cùng theo Mac359; album/playlist/bulk giữ phạm vi hiện tại.
- Luồng Music menu xác định đúng bài, gửi lệnh một lần, xác nhận kết quả và quay lại Stats theo quy tắc focus hiện hành.
- Queue hỗn hợp thư viện/catalog hiển thị bằng projection Mac360; không dùng projection để dựng lại playlist. Giữ các chặn sửa theo index để tránh tác động nhầm bài.
- Giữ mapping tap/long press hiện hành, hành vi iPhone và các sửa memory mới nhất.
- Bản chuẩn: `build/releases/mac360-mixed-queue`. Hạn chế đồng bộ và phạm vi kiểm tra của bản này vẫn áp dụng; xác nhận của người dùng không đồng nghĩa mọi tình huống đã được kiểm thử.

Các ghi chú Mac336 bên dưới là lịch sử. Quy định Mac359/Mac360 và phần chốt này có ưu tiên cao hơn khi khác nhau.

## Lịch sử Mac336 (07/12/2026)

- Tap Last played và mọi vùng thông tin bên phải bài hát dùng PlayNextMetricButton: thêm **sau cùng** trên iPhone và Mac.
- Long press vùng đó: **phát tiếp theo chỉ trên iOS**. Trên Mac giữ lâu không gửi lệnh và không rơi xuống thành một tap khi thả.
- Mac ẩn Phát tiếp theo và Phát sau trong menu bài hát, album, playlist và chọn nhiều. Giữ Phát/Play-Pause, Phát sau cùng và kéo sắp xếp queue.
- iPhone giữ nguyên các nút menu hàng chờ. Không đổi native queue APIs hay cách xử lý Music trên iOS.
- Không xóa native implementation next/after: Play Last còn dùng chung một phần đường xử lý trên Mac.
- Cuộn, pointercancel và unmount phải hủy gesture; long press chỉ phát một lệnh, chặn click theo sau.
- Tên PlayNextMetricButton / createPlayNextMetricGesture là tên legacy, không phải quy tắc tap hiện hành.

## Căn cứ và kiểm tra khi sửa sau này

Người dùng chọn thêm sau cùng rồi kéo thứ tự vì menu Next/After của Music trên Mac thiếu ổn định. Không tự bật lại các nút này hoặc đổi tap về Next.

Chạy `node --test tests/play-next-metric-gesture.test.mjs` và `npm run typecheck`.
Kiểm tra Mac có hai nút chính trong menu và iOS vẫn đủ bốn; thử gesture bằng scheduler để tránh gửi lệnh thật vào queue khi kiểm tra UI.
Bản cài dự kiến Mac336 / iPhone404; kết quả thực tế nằm trong build/releases/mac336-queue-gestures và ios404-queue-gestures.

## Mac358 — thêm ngầm cho queue do Stats quản lý
Phát sau cùng của bài thư viện ưu tiên append nền khi PID/marker playlist đúng Stats, shuffle tắt, bài hiện tại đúng occurrence và phần nguồn còn lại khớp toàn bộ thứ tự. Không activate/reveal/menu trong nhánh này. Hết nguồn, queue khác hoặc dữ liệu không khớp giữ luồng menu cũ. Sau khi gửi duplicate không tự fallback/retry khi kết quả không chắc chắn. Xác nhận playlist tăng đúng một và prefix giữ nguyên.

## Mac359 — yêu cầu mới ngày08/12
Mở lại Play Next và Phát sau trong menu TỪNG BÀI trên Mac. Dùng Music Play Next và Play Last tương ứng; catalog cũng hỗ trợ bằng exact store-ID menu. Kiểm tra chèn đúng vị trí và không đổi những dòng cũ, không gửi lại sau lệnh. Nút Phát sau cùng và tap metric giữ hợp đồng trước. Album/playlist/bulk chưa mở lại trong thay đổi này. Quy tắc ẩn Mac336 ở trên được thay thế chỉ cho menu bài hát.

## Mac360 — mixed Music queue display
Catalog insertions return their already-verified AX queue snapshot for immediate display. The read-only visible queue reader retains catalog metadata instead of rejecting the entire queue when ITLibrary cannot resolve one row. This is a separate ephemeral display projection, never a synthetic ITLibrary item or a playlist reconstruction input. Existing library-only dispatch/background append and catalog menu actions are retained. Known catalog identities are bounded to 100 entries.

Mixed queue index edits (reorder/delete/clear/play-from-index) are blocked in the native layer because display indexes do not address the managed library playlist. Use Music for those edits; per-song Next/After/Last remains available. A live visible Music queue supersedes the snapshot. When hidden, a verified insertion updates display; a transition matching its first upcoming song consumes that row, an unrelated track change drops the snapshot. External edits while Music's queue panel is closed cannot be observed, and snapshots are not persisted across restart. Open Music's Playing Next panel to re-read an existing mixed queue after restart.


Bản cài gesture ngày 08/12: Mac361 đã cài/mở; iPhone434 đã cài, cần mở khoá để chạy. Native queue implementation giữ nguyên Mac360; iPhone native Swift giữ nguyên433.

## Nút danh sách từ đây — yêu cầu 08/12/2026
Nút Phát từ đây chiếm trọn hàng ba cột. Lần chạm đầu chỉ mở ba nút ngay cùng hàng: Shuffle từ đây / Phát từ đây / Thêm danh sách từ đây vào cuối queue. Không có nút Shuffle riêng bên trái. Áp dụng component chung cho menu bài có queue context, album và playlist; menu còn lại giữ nguyên. Hai lựa chọn phát tái sử dụng handler hiện có. Lựa chọn thêm cuối giải quyết suffix nguồn, giữ occurrence/index khi khớp, giữ exclusions, gọi luồng thêm từng bài 'last' tuần tự; dừng ngay khi một thao tác lỗi và báo số đã xác nhận, không tự retry. Không dùng endpoint play playlist/album của Mac để giả lập append. Tests: tests/from-here-actions.test.mjs.

Mac ordinary player with both manually added and original upcoming groups displays: added rows → queue count/time heading → original rows, matching iPhone. VU layout unchanged. This presentation change must not alter preservedOnClear classification or enable mixed-queue index editing. Expanded from-here shuffle glyph is90% size; immediate play uses a play triangle.

## 09/12/2026 — lịch sử phát xong cả bài catalog (source)

Lịch sử queue Mac nhận các completion sau khi saveMacNativeCompletion thành công, gồm bài ngoài thư viện. Không phụ thuộc WebView bắt mẫu trong3giây cuối và không yêu cầu ITLib membership. Bộ đệm có khoá, tối đa30lượt, dedup theo eventID (repeat khác event vẫn giữ), reset tại các điểm đổi queue hiện hành. Không tạo thêm lượt nghe; projection/index guards, dispatch và memory render giữ nguyên. Swift typecheck, compiled history test và2catalog regressions pass. Chưa cài native/chưa thử phát thực tế; không backfill lịch sử cũ.


## 2026-12-09 explicit width override
Mac compact Now Playing width equals one playlist detail song column. It automatically grows when the left sidebar closes and follows window width; no manual drag/keyboard resizing or saved width. Collapse/fullscreen behavior and queue dispatch/projection guards are retained.

Width refinement: equality is measured between playlist song-row and queue playable content, excluding the Now Playing 1px border and 12px side gutters. The enclosing pane is therefore25px wider. Verified with sidebar open and closed.

## 2026-12-10 — Song-menu shuffle override

Shuffle starts the selected occurrence and includes the entire originating list, including earlier rows. Sequential Play From Here remains suffix-only. Shared section queues and Mac playlist/album shuffle now move selected occurrence first without deduplicating; existing exclusions retained. iPhone playlist/album already passes the full collection.16focused tests, TS/web and Swift typecheck pass. Source only; no native installation/live playback test.

### 2026-12-10 — full-list Play beside Play From Here
Expanded song context actions now offer Shuffle / Play selected + whole list / Play From Here / Append tail. The new normal-play action moves the selected occurrence first, includes earlier and later entries, retains exclusions, and supports the shared hold choices (normal, lyrics, meter). Playlist/album native routes accept optional fullList=1; omission preserves previous sequential behavior. Section and nativeQueue sources use the same full-list order helper. No live queue was changed during verification.

- Hold-Play presentation choices: Back (left), lyrics, meter. Back only restores the previous controls; normal playback remains the ordinary Play tap. Album menus expose full-album controls even when opened from artwork without queueContext.

## 2026-12-17 — optional duration and Shuffle hold

Shared Shuffle now uses the existing hold presentation gesture; hold opens Back / minutes / lyrics / meter without playback. Minutes are per-action, integer 1–1440, empty unlimited; normal Play is available in the inline editor. Caps retain whole songs with the selected occurrence first, sequential prefix or shuffled fitting tail, and use native library durations. Repeat is off for capped queues; no Sleep credit/session is introduced. Catalog-only mixed section caps fail before dispatch, preserving the existing mixed-queue guard. No native installation or live playback acceptance in this change.
