# Khôi phục source Stats Version 2 — baseline Mac370 / iPhone446

## Gói khôi phục ưu tiên — cập nhật 09/12/2026

**Trạng thái hiện tại ngày 09/12/2026:** người dùng đã xác nhận copy các gói archive và SOURCE-RECOVERY mới ra nơi backup. Sau đó, theo yêu cầu người dùng, đã xoá cả 4 gói `.tar.gz` khỏi `/Volumes/MIN LAB/Stats-Archives/2026-12-09-stable-370-446`.

**Đường dẫn cũ không còn gói để khôi phục**, chỉ còn tài liệu, manifest, checksum và log. Source `music-stats-v2`, tài liệu và các bản rollback native vẫn được giữ nguyên.

Khi cần khôi phục, lấy **`source-version2-with-rules.tar.gz` từ nơi backup của người dùng**. Chưa được cung cấp đường dẫn/thiết bị backup cụ thể; cần hỏi người dùng để tìm bản sao, không tự giả định archive vẫn ở đường dẫn cũ.

Các gói đã xoá tại máy: `retired-platforms-before-removal.tar.gz`, `source-before-cleanup.tar.gz`, `source-restorable.tar.gz`, `source-version2-with-rules.tar.gz`.

- Gồm **3.616 file**, có đủ **10 tài liệu quy tắc hiện hành Version 2**.
- Đã đọc giải nén và xác minh SHA256 toàn bộ file theo `source-version2-with-rules-manifest.json`; đã kiểm tra **340 liên kết** trong bộ quy tắc đều trỏ tới file có trong gói.
- Mã ứng dụng và các file ngoài tài liệu bổ sung giữ nguyên baseline của `source-restorable.tar.gz`. Các gói cũ đã được copy ra backup theo xác nhận người dùng, không còn tại đường dẫn local; gói mới là lựa chọn ưu tiên khi khôi phục.
- Gói mới không trộn các chỉnh sửa UI source sau baseline Mac370/iPhone446. Bản source và bản native đã cài được phân biệt trong bộ quy tắc.
- Sau khi giải nén, mở **`music-stats-v2/docs/current-rules/README.md`** để đọc bộ quy tắc, gồm khởi động/offline, đối soát, ranking/thưởng/trừ, queue, VU/Spectrum/lyrics, giao diện/playlist, thông báo và vận hành.
- `SHA256SUMS` và `rules-archive-verification.json` còn ở thư mục hồ sơ cũ để đối chiếu với gói lấy từ backup. Không chạy kiểm tra archive tại thư mục cũ rồi coi lỗi thiếu file là gói bị hỏng: các gói đã được xoá có chủ đích. Kết quả build thử của archive gốc vẫn áp dụng cho mã ứng dụng không đổi; bổ sung tài liệu không được mô tả là một lần build/native install mới.

Người dùng đã xác nhận copy bản SOURCE-RECOVERY bổ sung bộ quy tắc trước khi xoá các gói. Ghi nhận chuyển backup/xoá local trong bản hướng dẫn hiện tại được bổ sung sau đó; tài liệu nằm bên trong gói đã copy là snapshot lịch sử và có thể vẫn ghi đường dẫn cũ. Chưa truy cập hay sửa bản backup ngoài máy.

## Thành phần cần giữ

- `zalo-miniapp/music-stats`: source app React/TypeScript, Swift iPhone/widget và Mac, tài nguyên, test, script, lockfile và lịch sử Git. Tên thư mục là lịch sử, không có nghĩa đây chỉ là app Zalo.
- `server`: Worker Cloudflare đang dùng, migration D1 và test; `shared`, `sync`: mã và công cụ liên quan.
- `docs`, `AGENTS.md`, `PLAYLIST-RANKING-SYNC.md`: yêu cầu, thiết kế, quy tắc và handoff. Bắt đầu từ `docs/current-rules/README.md`, sau đó đọc handoff `docs/session-handoffs/2026-12-09-discovery-ui-release.md` và các nguồn được liên kết.
- `design`, `artifacts`, `design-handoff`: thiết kế và bằng chứng lịch sử.

## Khôi phục

1. Lấy gói từ nơi backup do người dùng lưu, rồi kiểm tra SHA256 của archive theo `SHA256SUMS` đi kèm hoặc bản checksum còn ở thư mục hồ sơ cũ. Giải nén `source-version2-with-rules.tar.gz` vào một thư mục trống. Giữ nguyên cấu trúc `music-stats-v2`.
2. Đọc `docs/current-rules/README.md`, `AGENTS.md` và tài liệu bản cài hiện tại trước khi sửa. Snapshot chứa cả thay đổi chưa commit; không chạy `git reset --hard` để “khôi phục”.
3. Dùng macOS có Xcode và Command Line Tools. Chọn Xcode bằng `xcode-select` nếu cần. Phiên bản môi trường đóng gói nằm trong `environment.txt` ngoài archive.
4. Trong `zalo-miniapp/music-stats`, chạy `npm ci`, rồi `npm run typecheck`, `npm run build:web`, `npm run build:ios`.
5. Mac: `npm run build:mac`. Đầu ra `build/macos/Sổ Nghe Nhạc.app`. `build:web` là giao diện WebKit của Mac, vẫn bắt buộc dù không phát hành app web riêng.
6. iPhone: `npm run sync:ios`; mở `ios/App/App.xcodeproj`, cấu hình signing cho tài khoản Apple của bạn; build scheme App, Release. Bản cài hiện tại dùng CURRENT_PROJECT_VERSION=446, MARKETING_VERSION=2.0. Khi phát hành mới phải tăng version phù hợp.
7. Server: trong `server`, `npm ci`, `npm run typecheck`. Đăng nhập Cloudflare và đối chiếu đúng Worker/D1 trong `wrangler.jsonc` trước khi deploy. Không tự chạy migration remote hoặc đồng bộ dữ liệu chỉ để kiểm tra source.
8. Test tập trung: `node --test tests/listening-plan.test.mjs tests/listening-plan-played.test.mjs tests/listening-plan-digest.test.mjs tests/listening-plan-notifications.test.mjs tests/raw-chart-plays.test.mjs` ở thư mục app.

## Phạm vi bản sao

Archive giữ source, file cấu hình cục bộ (.env nếu có), Git, lockfile, tài liệu và tài nguyên. Không sao chép node_modules, build/dist, cache, DerivedData, Pods; chúng được tạo lại. Thư mục dự án đã có `server/src` bản sao bên trong app; giữ nguyên vì chưa xác nhận có thể bỏ.

Đây là bản sao mã nguồn, không phải bản sao toàn bộ dữ liệu đang nghe. Nó không chứa bản dump D1 hiện tại, toàn bộ dữ liệu iPhone, Apple Music, NAS hay thông tin đăng nhập trong Keychain. Chứng chỉ/private key signing, tài khoản Apple/Cloudflare và secrets Worker phải được giữ riêng. Không có các quyền này vẫn đọc và sửa source được nhưng chưa chắc ký/cài/deploy được.

Archive có thể chứa token trong cấu hình cục bộ: lưu riêng tư, không đưa lên kho công khai. Người dùng đã xác nhận copy ra nơi backup; các gói trên ổ MIN LAB đã xoá. Chưa kiểm tra trực tiếp bản sao ngoài máy hoặc xác định thiết bị lưu backup.

## Nền tảng cũ

Đã nghỉ phát hành Zalo độc lập và giữ browser preview phục vụ kiểm tra Mac/iPhone. Không gỡ zmp-ui/zmp-sdk/app-config vì app hiện tại còn import trực tiếp. Không gỡ `mac-ipad` hoặc device family iPad khỏi dự án iOS: các phần dùng chung cần được tách thành công việc riêng nếu sau này muốn bỏ hỗ trợ iPad hoàn toàn. Không có ứng dụng đang cài hoặc backend đang chạy nào bị xoá trong đợt dọn source.
