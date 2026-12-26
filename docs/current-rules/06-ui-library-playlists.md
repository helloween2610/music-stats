# 06 — Giao diện, thư viện, playlist và artwork

## Danh sách và metadata

Chuẩn song/queue đã được người dùng override ngày 08/12: cover 46 px, row 52 px, 3 px mỗi bên dọc/6 px giữa cover. Thay thế 44/50 cũ. Top100 giữ căn trái, title ellipsis trước duration; không tự chỉnh lại queue/meter khi sửa typography.

Metadata phải giữ nghĩa: tuổi thêm thư viện, năm phát hành, lần nghe cuối, số bài listened/total, số playlist và rank không thay thế lẫn nhau. Không chế rank/score cho mục chưa có. Màu và định dạng dùng helper/settings hiện có; tra metadata/help/tests trước khi sửa.

Song detail: bỏ nền nhạt chart/thông tin theo yêu cầu, stat boxes không bo góc. Các grid album được yêu cầu full width giữ riêng scope mobile; không xoá padding mọi màn hình. Period-top giữ khoảng cách dưới control/cover và giữa hàng.

## Trang chi tiết

Mac thư viện album/artist/playlist có cột bài riêng và bố cục album/chart bên cạnh theo contract. Album strip cuộn ngang thay wrap ở nơi đã chốt. Related playlist dùng tile kiểu Home Loved. Mobile phần thông tin/album/related/history theo cập nhật mới nhất trong contract, không áp dụng đoạn intermediate cũ.

Related playlist: ít nhất 5 bài; ưu tiên số song ID chung khác nhau, sau đó artist chung. Không dùng folder làm bằng chứng liên quan. Loại self/duplicate/hidden, prefix M_/N_/A_ và tên Test. Related match không bắt buộc cover; random filler cần cover. Thứ tự random ổn định trong session, không xáo lại mỗi playback render. Số tile/cột phụ thuộc section và platform (không áp một giới hạn chung cho mọi màn).

## Playlist dữ liệu và đồng bộ

Giữ identity/membership/occurrence, không gộp playlist chỉ vì trùng tên. Roster đầy đủ có lưu bền/offline và checksum; dữ liệu tạm/không đầy đủ không thay roster tốt bằng rỗng. Ranking/projection dùng cùng nguồn/settings; visibility, excluded và Loved là các trạng thái riêng. UI không được tự sửa playlist Music qua một projection chỉ phục vụ hiển thị.

## Ẩn bài, gộp album và file nhạc

- Suggest Less/Disliked và manual hidden có resolver chung; không để thiếu field ở một row làm bài ẩn xuất hiện lại ngoài phạm vi ngoại lệ đã thiết kế. Queue exclusions dùng unique Persistent IDs. Artist có quy tắc trình bày riêng; xem song-visibility tests.
- Archive có thể khớp title hoặc original album, không mất tác dụng vì display album đã canonicalize. Filter giữ thứ tự và identity các dòng còn lại.
- Merge album là registry nhóm phiên bản hiển thị/aggregate, không viết lại canonical track rows. Picker cùng artist, preview trước và chỉ commit target đã chọn; settings delta cập nhật resolver và invalidation aggregate.
- File NAS/audio match phải xét title, artist, album và edition, không ghép live/remaster tùy tiện. Trạng thái file có sẵn/download là khác với metadata có trong thư viện. Waveform và meter đọc file phải giữ cache/timing riêng, không coi mọi track catalog đều có file local.

Nguồn bổ sung: [song visibility](../../zalo-miniapp/music-stats/tests/song-visibility.test.mjs), [album merge](../../zalo-miniapp/music-stats/tests/album-merge.test.mjs), [NAS matcher](../../zalo-miniapp/music-stats/tests/nas-filename-matcher.test.mjs), [file availability](../../zalo-miniapp/music-stats/tests/song-file-availability.test.mjs).

## Cover sinh tự động

Quy tắc mới nhất 08/12: **50% ý nghĩa tên playlist + 50% danh tính track/artist/album**, phối thành một scene thống nhất, không chia ảnh hai nửa. Bỏ prefix số dùng sắp xếp khi hiểu tên. Quy tắc name-primary cũ bị thay thế.

Người là tuỳ chọn, thường một người, tối đa hai người như một cặp; không nhóm đông/background extras. Dance có thể thể hiện nhịp không cần người. Giữ chất cinematic/painterly và hợp nhạc; tránh lặp cả scene gần đây, không ép một họ hình học/hash làm chủ đề. Không tự regenerate cover đã được chấp nhận khi chỉ sửa prompt. Thay worker prompt và thay ảnh hiện có là hai thao tác riêng.

## Source chưa phát hành sau baseline

Artist recent-release/Apple album grids mobile bỏ lề ngang để full width; bài cloud chưa download khi offline dùng nền đen nhẹ, bỏ icon mây. Đây là chỉnh source sau archive370/446. Không ghi chúng là hành vi native đã cài.


## Nguồn kiểm chứng

- [zalo-miniapp/music-stats/docs/detail-layout-contract.md](../../zalo-miniapp/music-stats/docs/detail-layout-contract.md)
- [zalo-miniapp/music-stats/src/lib/related-playlists.ts](../../zalo-miniapp/music-stats/src/lib/related-playlists.ts)
- [zalo-miniapp/music-stats/tests/related-playlists.test.mjs](../../zalo-miniapp/music-stats/tests/related-playlists.test.mjs)
- [zalo-miniapp/music-stats/tests/metadata.test.mjs](../../zalo-miniapp/music-stats/tests/metadata.test.mjs)
- [zalo-miniapp/music-stats/tests/metadata-help.test.mjs](../../zalo-miniapp/music-stats/tests/metadata-help.test.mjs)
- [zalo-miniapp/music-stats/tests/playlist-offline-completeness.test.mjs](../../zalo-miniapp/music-stats/tests/playlist-offline-completeness.test.mjs)
- [zalo-miniapp/music-stats/tests/playlist-canonical-rank-consistency.test.mjs](../../zalo-miniapp/music-stats/tests/playlist-canonical-rank-consistency.test.mjs)
- [server/src/playlistCoverGeneration.ts](../../server/src/playlistCoverGeneration.ts)
- [zalo-miniapp/music-stats/tests/playlist-cover-generation.test.mjs](../../zalo-miniapp/music-stats/tests/playlist-cover-generation.test.mjs)
- [zalo-miniapp/music-stats/tests/download-availability.test.mjs](../../zalo-miniapp/music-stats/tests/download-availability.test.mjs)
- [PLAYLIST-RANKING-SYNC.md](../../PLAYLIST-RANKING-SYNC.md)

Trong picker Thêm vào playlist: ô tìm nền đen opacity0.2; tiêu đề nhóm Recents/Favorites tách bằng khoảng cách và chữ accent, không nền/vạch trái; tên playlist bold, giữ màu từ PlaylistName hệ thống, không giảm opacity cả hàng. Bài đã có chỉ hiển thị dấu ✓ xanh, tên truy cập vẫn mô tả trạng thái.

Picker chỉ giữ tiêu đề Thêm vào playlist, ẩn tên bài và hướng dẫn bên dưới. Dấu +/✓ cỡ 16px, vùng hiển thị rộng tối thiểu 20px.

Nhóm RECENTS trong picker giới hạn 5 playlist; các mục còn lại vẫn nằm trong All Playlists theo cách phân nhóm hiện có.

## Cột bài hát Mac — 09/12/2026

Theo yêu cầu mới, danh sách bài hát trên trang album, playlist và nghệ sĩ nằm ở cột thứ ba; phần album/playlist liên quan và biểu đồ chiếm hai cột đầu. Cùng hàng, giữ cuộn riêng của danh sách bài; không thay đổi bố cục iPhone.

Trên Mac, khối album của trang nghệ sĩ và “Albums khác” của trang album nằm dưới cùng sau playlist liên quan và biểu đồ. Thay đổi thứ tự chỉ dùng CSS Mac, không áp dụng iPhone.

Cập nhật tiếp 09/12 (source/preview): Mac album/playlist/artist có header padding-bottom20px; tiêu đề32px và gap11px canh top bìa playlist với bìa bài đầu. Tiêu đề lịch sử trên album/artist canh lề trái với Playlist liên quan. Yêu cầu mới thay thế albums-last: thứ tự **Playlist liên quan → Album → Giờ nghe và lịch sử hạng**. Native đang cài372/447 chưa gồm phần spacing/order mới này.


### Năm thành lập nghệ sĩ (preview 09/12/2026)

- Hiện ngay sau số bài trong metadata nghệ sĩ, gồm header và menu; dòng thông tin “Album đầu tiên” được thay bằng “Năm thành lập”.
- MusicBrainz: đối chiếu tên và album đã biết cùng artist credit; chỉ một ứng viên xác nhận. Chỉ Group/Orchestra/Choir, không lấy ngày sinh của Person. Không đủ bằng chứng thì ẩn trong metadata, bảng thông tin hiện —.
- Dùng chung `releaseTone` và cài đặt “Năm phát hành”; không có bộ mốc màu riêng.
- Cache công khai theo tên + album, giữ nguồn/MBID, tái dùng offline và đăng ký offline snapshot; TTL30 ngày, request tuần tự cách ít nhất1,1s. Không chặn startup để đợi MusicBrainz.
- Chưa cài native; kiểm tra preview với Visions of Atlantis cho năm2000.


### Override màu và Gesture 09/12/2026

- Năm phát hành/thành lập: từ mới đến cũ dùng xanh lá → xám → cyan → sage → vàng → tím (đánh dấu mới nhất 09/12). Ngày thêm: từ mới đến cũ cùng thứ tự. Giữ nguyên các ngưỡng đã lưu. Ba tab cài đặt Dữ liệu/Xếp hạng/Hiển thị chia đều toàn bộ chiều rộng; Ghép bài và code importer riêng đã xoá.
- Ẩn tab Gesture; gỡ summary, đồng bộ tự động startup/online/foreground và listener multiswipe cũ. Mac trackpad dùng định nghĩa thuần riêng, không tải runtime cài đặt Gesture. Vuốt quay lại/nhấn giữ menu và hành vi queue được giữ. Source legacy và dữ liệu cũ không bị xoá, nhưng không khởi chạy trong bundle.


### 09/12/2026 — Loved collection và Done

Trang Loved playlist dùng cùng cover/metadata như Home, hiện toàn bộ trong hai cột, ẩn dòng nguồn snapshot. Tap Tất cả playlists ở Home mở Loved; giữ mở danh mục toàn bộ. Done trong picker thực hiện các lựa chọn rồi đóng picker và menu bài hát khi tất cả thành công. Lỗi từng phần giữ popup và chỉ thử lại các mục chưa thành công. Source/preview; chưa cài native hoặc thử thêm playlist thật.

09/12/2026 bổ sung: nút Home ghi “Xem tất cả”; trang Loved dùng 4 cột trên Mac, 2 cột trên iPhone. Tap/giữ không đổi.

Bản381/456: yêu cầu cuối đổi iPhone thành **3 cột**, Mac giữ **4 cột**. Mac đã mở; iPhone đã cài nhưng iOS chặn launch Security.

## 2026-12-10 — iPhone463 playlist refresh

Opening a playlist requests a fresh prioritized MusicKit read. Foreground and native library-change triggers remain. Complete per-playlist refreshedPlaylistIds evidence authorizes replacing that exact playlist membership; unread/failed playlists retain saved membership. Freshness authority is not persisted. Verified on-device VOA Tender Waves16 and WTS Silver Leaves4, matching Mac Apple Music and durable SQLite after restart. See [handoff](../session-handoffs/2026-12-10-ios463-playlist-complete.md).


## 2026-12-10 — playlist metadata count includes Plt

Latest explicit user override: include names containing Plt in song playlist-count metadata. Still exclude names containing Spl, exact Test and prefixes N_/M_; normalized duplicate names count once, missing tracks ignored, existing PID/title-artist-album identity preserved. Shared playlistMetadataInclusionCounts drives song metadata, playlist rows and Content denominator; do not add rank-exclusion or raw-play-eligibility filtering to this count.
