# Kế hoạch tối ưu Cloudflare D1 để có thể dùng Workers Free

Trạng thái: **Phase 1F đã tách dependency thư viện; đang đo hậu triển khai và giữ Workers Paid**  
Ngày lập: 2026-10-07 (Asia/Ho_Chi_Minh)  
Worker production tại thời điểm lập kế hoạch: `316ba91e-f54b-4f4a-bdfb-b3021735b1f2`

### Nhật ký triển khai

- **2026-11-28 12:06 VN — Bonus Plays Phase 3 server rollout, rollback có kiểm soát và bản sửa cuối:** migration cộng thêm `0039_bonus_play_events.sql` là migration duy nhất chờ và đã áp dụng. Ngay trước/sau migration, các bảng canonical, cursor local-sync 2.329, schema-1 manifest và checksum `b2e2f770…` không đổi; bốn rule đều tắt, bonus event/tombstone/command/epoch đều bằng 0. Candidate đầu `fb3dff33…` gây D1 500 thật ở `/history/songs`: danh sách Top 100 cộng bind `asOf` tạo biến `?101`, vượt giới hạn 100. Hệ thống rollback về `26060657…` lúc 05:03:05 UTC; migration cộng thêm được giữ lại. Source đã chia truy vấn bonus-history thành lô 90 ID, quét các SQL builder động còn lại và thêm fixture 120 track kiểm cả default Top 100 lẫn scoped cap 80. Typecheck và focused gate mới đạt 62/62. Bundle sửa tái lập được ở 547.461 byte/SHA-256 `5923f7ce…`; Worker cuối `bd81d34d-48f7-4e23-8fb7-d4af84fa3f2c` (deployment `9e99b9d9-1bf6-45a2-a21b-043a2058b6aa`) lên 100% lúc 05:06:08 UTC. Health/usage/status/native-version, manifest+delta schema 1/2, settings/bonus, history và các projection song/artist/album/playlist đều đạt; auth không token/READ vẫn 401 và USER 200. Khi rule tắt, raw/effective bằng nhau và bonus bằng 0. Ba 5xx cộng dồn của `/history/songs` đều thuộc candidate lỗi và lần tái hiện có giới hạn trước rollback; không có 5xx mới sau deploy bản sửa. Cron Last.fm thường lệ chạy trùng sau khi đã chứng minh migration bất biến, làm plays 17.259→17.270 và cursor 2.329→2.355; không được gán chuyển động đó cho migration/bonus. Không phát sinh play/intent/bonus command, không bật rule và không backfill. Client 233/222 vẫn hold; giữ Workers Paid.

- 2026-11-28 reconciliation acknowledgement rollout: migration `0038_play_reconciliation_commands.sql` and Worker `26060657-0efc-4ad6-bfe7-56a211067e42` (deployment `8307b516-f0e9-4c51-9b1c-456faf14d74e`, 00:31:01 UTC) are production. The additive migration created only the durable command ACK table and indexes; plays/materialized count/cursor/change/checksum stayed exactly 17,260/17,260/2,270/2,270/`c39c098b...`, with zero ACK rows after bounded probes. A committed merge/delete/OK can now replay its canonical result and sync cursor after an HTTP response loss instead of returning `play_not_found`; old clients use a deterministic action+sorted-play-ID compatibility key. The exact bundle is 501,520 bytes/SHA-256 `8233d50925882f96805876a81f69180da33260acf2328f50cdded08f68cca848`, differing from `f70baf7a` only in the reviewed reconciliation module. Typecheck +21 tests passed. Health/usage/native-version/status/manifest were healthy, authorization remained none/READ 401 and USER-only, the invalid-action USER probe made no play/command write, and telemetry showed zero 5xx/full fallback. No real reconciliation/manual sync/client install occurred; keep Workers Paid. Client tri-state handling and forced immediate local delta are source-verified but not yet installed.

- 2026-11-28 final start/completion endpoint reconciliation: Worker `f70baf7a-5854-4d6d-b85d-cb6e7679bfab` (deployment `6adb5392-59a6-458f-bbb7-930023d70b0a`) reached 100% at 2026-11-27 23:49:09 UTC. Physical native evidence corrected the timestamp contract: Apple `lastPlayedDate` is completion, while a Last.fm scrobbler may submit start or completion. Both arrival orders now compare Last.fm UTS to both native endpoints and use the smaller distance inside the existing 180-second window; `played_at/completed_at` remains the completion used for UI/history and duration is not added again. Canonical identity, editions, mutual unique-best ambiguity checks, distinct native IDs and retries remain unchanged. No new migration or data rewrite was needed. The current-source bundle was 498,454 bytes/SHA-256 `dd65755af16a3188256bc88bd7021800049beec28564ae8ed9f85d001f23988d`; typecheck plus 51 server and 8 client/native focused tests passed, including 600-second start/completion timestamps in both orders and the real completion fixture. Health/usage/version/status/Last.fm-state probes were 200; local-sync and album-group auth remained none/READ 401 and USER 200; top-route telemetry showed zero 5xx/full fallback. The read-only manifest was cursor 2,258 with 17,259 plays. No artificial play, manual sync, client install or billing change occurred; keep Workers Paid.

- 2026-11-28 bidirectional native/Last.fm reconciliation rollout: migration `0037_native_play_started_at.sql` was the sole pending remote migration and applied at 2026-11-27 16:57:20 UTC. It added a nullable native-start column and reconciliation index only; canonical/materialized plays (17,258), cursor (1,866), every manifest table count and checksum `2b07f704…` were identical immediately before/after, and zero existing rows were populated. The reviewed current-source bundle was rebuilt twice identically at 497,757 bytes/SHA-256 `58390a2605cb75472a9d0e2a27311afc3f5a7caf8c2d0a836c735fc523242594`; typecheck and 48 focused tests passed. Worker `fe60e20a-268f-4330-bbb6-d994e2c7e685` (deployment `033aa394-9358-4968-baeb-dc638fa01383`) reached 100% at 2026-11-27 17:00:01 UTC. Late native events now promote conservative exact/canonical Last.fm-first matches in place; native-first matching remains, while ambiguous fallback, different editions and distinct native IDs remain separate. Health/usage/native-version/status/Last.fm-state probes were 200; local-sync manifest and album-group boundaries remained no-token/READ 401 and USER 200; no probe returned 5xx and no synthetic play or manual sync was issued. Deployment coincided with the normal midnight-Vietnam daily Last.fm cron: it fetched 17 and inserted/reconciled/deleted zero, but its routine 200 play upserts advanced cursor 1,866→2,066 at 17:00:58 UTC while canonical/materialized plays remained 17,258. Therefore the later checksum/cursor change is concurrent ordinary reconciliation bookkeeping, not migration row rewriting or a causal savings signal. Keep Workers Paid; no client install or billing change was made.

- 2026-11-27 album-edition grouping rollout: final Worker `4809a78a-5668-4a55-bc5b-4f811ed2e691` (version 186, deployed 11:07:34 UTC) superseded the initial `68f7ac92` feature deployment and made album-group settings APP/USER-only; no-token and READ-token GETs are 401, USER GET is 200. The exact user-authorized setting groups Aephanemer `Memento Mori 2026 Remaster` into `Memento Mori` without rewriting track IDs, plays or unmatched rows. Read-only production verification found 11 distinct canonical rows, 268 unchanged linked play IDs and eight unchanged unmatched album-label plays; `/charts/albums` returns one grouped rank-12 row with 11 tracks/26.8 hours. Local-sync emitted settings upsert sequence 1614 and delivered the exact setting in delta; the post-write manifest reached cursor 1617 with table counts 3,176 tracks, 17,254 plays, 1,838 aliases, 4,485 rank snapshots, 157 board periods, 938 board rows, 46 settings and 208 notifications. Signed iPhone 224 and universal Mac 214 passed independent frozen-source/signature/native-resolver gates and were installed/launched in place; both copied SQLite stores pass `quick_check` and reached cursor 1617, the iPhone kept its database UUID and 386/46,112 roster, and Mac native album All time matches production at rank 12/11 tracks/26.8 hours. The client invalidates only album chart/history/overview payloads after a group change and rebuilds derived views without reloading library metadata pages. Preview verified the explicit same-artist candidate picker and 5+6=11 review; no preview POST was made. DELETE undo is implemented but was not exercised. Keep Workers Paid; this grouping rollout is not a Free-plan savings measurement.

- 2026-11-27 client-only iPhone 223 follow-up: the signed app/widget passed independent 140/140 source-manifest, deep-signature, framework/runpath, icon and clean-resource gates and was installed in place at 17:26:28 Vietnam time with the existing database UUID preserved. Inventory reports 2.0/223; the only automatic launch attempt was denied because the phone was locked, so the new UI has not yet been physically accepted on that build. The release contains the frozen post-222 chart/interaction work: 10 px chart text, emphasized weekday with gray current date, guaranteed final `11/26` month-axis label, Select All, guarded single/double/hold queue actions, and the reviewed Settings/header/album/tone changes. Actual preview DOM verified the date colors, 10 px computed font and label clearance; Overview plays/hours ended at `11/26`. No Worker/D1/Mac/billing change was made; production remains Worker `6dfa9110-94be-4183-ac1c-7dd36c4b9b9b` and Workers Paid remains enabled.

- 2026-11-27 client-only navigation follow-up: iPhone 2.0 (222) and universal Mac 2.0 (213) passed independent artifact gates and were installed without replacing user data. iPhone retained its database UUID; its AppIcon declaration and compiled 1024×1024 asset are valid, while physical SpringBoard appearance remains unconfirmed. Mac 212 was an interim artifact whose dedicated top-level header hid an otherwise valid chronological Back stack and was superseded by 213. Actual Mac 213 verified cross-section Back and scroll restoration (Today → Artist → scrolled Album → Settings → Back), Home always returning to root Today, and Trend's top-level Back returning to Today. The session stack is bounded, avoids same-path/POP loops and performs no page-data prefetch. Scoped navigation tests pass 10/10 and web/iOS builds pass. No Worker, D1 or billing change was made; production remains Worker `6dfa9110-94be-4183-ac1c-7dd36c4b9b9b` and Workers Paid remains enabled.

- 2026-11-27 client-only release: iPhone 2.0 (220) and universal Mac 2.0 (210) passed independent source-manifest, signing, dependency and product-resource checks and were installed without replacing user data. iPhone 220 retained the existing database UUID and launched; its new UI has not yet been physically accepted. Mac 210 is running exact executable SHA prefix `de489fc0`, keeps build 209 as rollback, and its copied SQLite passes `quick_check` at cursor 503 with 3,176 tracks, 17,254 plays and one playlist-roster row. Actual Mac smoke verified session-only section resume/reset (album → Settings → Home resumes the album; active Home resets to Today) and the Settings `Xử lý` header beside `Mở tất cả`; the pending queue was empty, so no reconciliation POST or data mutation occurred. Scoped coverage passed 37/37. This release changes no Worker, D1 row or billing plan; production remains Worker `6dfa9110-94be-4183-ac1c-7dd36c4b9b9b` and Workers Paid remains enabled.

- 2026-10-29 Phase 1F: deploy Worker `69a5bdf1-98f9-42f9-adb7-e4cf236307ab` và migration 0021. Giữ `library_generation` cho paging iOS nhưng tách cache thống kê thành core/activity/ratings; Apple play/skip count, PID và metadata thụ động không còn xóa cache Overview/All time/history. Telemetry tách 409/4xx/5xx, `library_changed`/`full_sync_required`, manual/legacy và full/delta. Typecheck + 20 focused test đạt; full suite 84/86 với hai fixture cũ. Probe history miss→hit 38.190→11 rows, artwork 6.656→4; 409 metadata được phân loại đúng. Giữ Paid và không dùng lượt warm v2 đầu tiên để kết luận steady-state.

- 2026-10-29 checkpoint production: Worker hiện tại là `4134f516-2e86-420a-a975-b02c75ed3674`, deploy không annotation lúc 10:01:02 UTC 28/10, sau Worker incremental đã ghi nhận. Ngày UTC 28/10 kết thúc 43.734.786 reads / 22.066 writes / 7.807 HTTP / 12 cron; route telemetry khớp khi tính thêm 12 cron và 23 background library. Đây là ngày trộn trước/sau rollout, chưa dùng để kết luận mức giảm. Miss chiếm 36.249.117 rows; lớn nhất là song-rank history 6,90M, song history 6,21M và 126 `POST /sync` đọc 4,01M. Metadata ghi 574 errors, pattern phù hợp xung đột `library_changed` nhưng telemetry không lưu status/code nên chưa khẳng định. Partial 29/10 đã không còn `POST /sync` hoặc `/library-change-state`; một native delta sync chỉ đọc 57 / ghi 15 rows cho hai track gửi lên (`changed=1`, `metadata_changed=1`, `removed=0`), generation 52.122, không full fallback. Probe metadata current generation ở offset 0/1000 đều 200; history sau mutation miss rồi request lặp hit 10 rows. Ba metadata error partial-day còn lại không phải lỗi endpoint kéo dài. Health/data-version đạt; không sửa/deploy. Giữ Paid và chờ ngày UTC hoàn chỉnh hoàn toàn sau rollout.

- 2026-10-28: hoàn tất nhánh tải local-first phía iOS, không đổi Worker. Feed thông báo lưu bền và hiện ngay khi mở app, chỉ revalidate nền một lần trong phiên; chi tiết bài ở Now Playing đọc cache API hiện có trước rồi cập nhật nền. Snapshot thư viện native chỉ tải một lần khi app mount và refresh sau sync thật. Swift giữ lại chính danh sách đã enumerate trong lần sync để trả snapshot, chỉ xóa khi nhận `MPMediaLibraryDidChange`, tránh quét lại khoảng 3.062 bài lần thứ hai sau sync. 12 focused test đạt; related suite 45/46 với một assertion playlist cũ không liên quan, typecheck còn tám lỗi có sẵn ngoài phạm vi. iOS build, native compile, signed build, install và launch Min Phone đạt. Không deploy Worker/Sites; lần cài đầu chưa có cache vẫn cần mạng cho thống kê server-only và thay đổi Media Library thật vẫn cần một local enumeration do MediaPlayer không trả PID đã đổi.

- 2026-10-28: bản iOS tiếp theo bỏ hẳn timer hỏi trạng thái mỗi 5 giây. Native nghe `MPMediaLibraryDidChange`, debounce hai giây rồi phát sự kiện Capacitor sang WebView; startup/foreground đối soát một lần để bắt thay đổi khi app bị treo hoặc tắt. `/library-change-state` không còn tính lại chữ ký 3.062 bài; callback lifecycle trùng trong hai giây được gộp và chữ ký dùng lại index vừa refresh nên không query thư viện thêm lần thứ hai. Khi có thay đổi thật vẫn phải enumerate thư viện cục bộ một lần vì MediaPlayer không trả PID đã đổi, nhưng chỉ delta fingerprint được upload. Lỗi mạng dùng một retry timer 30 giây. 22 focused client/cache test, iOS build, Capacitor sync, simulator compile, signed device build, install và launch Min Phone đều đạt. Không đổi/deploy Worker hay Sites.

- 2026-10-28: triển khai Worker `1990ff94-010f-4154-9b5e-662cb8f35689` và cài bản iOS đã ký lên Min Phone để giữ native library auto-sync nhưng bỏ full upload lặp lại. App lưu fingerprint theo Apple persistent ID và playlist; lần đầu chưa có baseline vẫn full một lần, sau đó chỉ gửi track thay đổi/xóa, không gửi request nếu không đổi và không invalidation dữ liệu khi kết quả no-change. Worker delta chỉ đọc các PID liên quan; track mới/không định danh/mốc server thiếu trả `409 full_sync_required` để fallback an toàn. Client auto Last.fm bị bỏ, manual thêm `manual=1`; Worker giới hạn legacy caller không đánh dấu còn một lần/giờ và dùng claim D1 chống chạy trùng. Đồng thời xóa generation lưu cũ khi metadata trả `library_changed`, chặn vòng 409 mỗi 31 giây. Probe production health/data-version/409 đạt; typecheck, 8 backend test, 21 client test, web/iOS build và hai Xcode build đạt. Chưa publish Sites, chưa aggregate/hạ Free. Giữ Paid và đo ngày UTC hoàn chỉnh kế tiếp; không so lần full tạo baseline với delta ổn định.

- 2026-10-16: telemetry xác nhận prefetch lịch sử là nguồn đọc lớn nhất. Ngày UTC 15/10, `/artists/alltime` lịch sử đọc 15.187.915 hàng từ 56 cache miss; đến thời điểm đo ngày 16/10, nhóm lịch sử limit `<=100` đã đọc 9.741.693 hàng từ 34 miss. Sites v17 (`660ce2d78264841fb5d78276abfb396d3c7ee522`) đã bỏ prefetch tất cả kỳ lịch sử ở trang All time nghệ sĩ, bài hát và album; client chỉ tải kỳ hiện tại và kỳ người dùng chọn. Thay đổi không đổi dữ liệu, tab, bộ lọc, lịch đồng bộ hoặc độ tươi của kỳ đang xem. Web build và public deploy đạt; focused overview suite còn 11 lỗi có sẵn trong shared workspace, 29 test đạt. Tiếp tục giữ Paid và đo ít nhất một ngày UTC hoàn chỉnh sau deploy.

- 2026-10-14 23:02 VN: ngày UTC 13/10 hoàn chỉnh 8.558.204 reads / 285 requests. Ngày 14/10 tại probe 10.315.658 / 458; artist history vẫn đứng đầu: limit<=100 miss 3.967.291 rows, limit<=25 miss 747.385 và 9 errors đọc 1.517.654. Probe riêng asOf=2025-01-31, limit=24 trả thành công 24 rows, nên chưa tái hiện lỗi và không suy đoán nguyên nhân. Đây là triệu chứng tiếp diễn của historical prefetch, chưa có bằng chứng đủ để đổi server query/freshness. Giữ Paid; chưa đạt Free simulation. Không deploy trong lần probe này.

- 2026-10-13 22:58 VN: ngày UTC 12/10 kết thúc 5.289.477 reads / 965 requests; ngày 13/10 tại probe 7.899.345 / 228. Historical artist All time gây 5.386.593 reads từ 42 miss (68,2% tổng ngày), không có lỗi trong nhóm top 8. Đã xác định trigger trong `prefetchArtistRankPeriods`: mở artist ranking tự gọi mọi kỳ cũ; song/album có pattern tương tự. `fetchJson(path,true)` chỉ ngăn network khi đã có saved data, nên cacheOnly chưa có dữ liệu vẫn tải tất cả kỳ. Bước tiếp ưu tiên loại background prefetch lịch sử, giữ request của kỳ người dùng chọn để không đổi khả năng xem lịch sử. Chưa thay runtime trong probe này; giữ Paid, chưa đạt ngưỡng Free.

- 2026-10-12: theo yêu cầu người dùng, deploy Worker `9426e3a7-f9de-4ab2-bfa3-1b2e90edb94c` và Sites v14. Metadata thư viện tách khỏi `logged`, lưu riêng lâu dài theo generation trên client; refresh/mở lại chỉ kiểm tra generation và dùng lại trang metadata đã lưu. Trigger tracks insert/update/delete đảm bảo đổi generation cho mọi đường import; lượt nghe tiếp tục API thống kê riêng. Endpoint metadata kiểm tra generation trước/sau query để từ chối dữ liệu thay đổi giữa lúc tải. Legacy endpoint giữ nguyên. Kiểm tra persistence/reopen/generation change và backend đạt; web build/deploy đạt. Khi storage đầy/bị chặn, cache vẫn giữ trong phiên nhưng có thể tải lại khi mở app. Giữ Paid; chưa đo mức giảm request thực tế sau deploy.

- Kiểm tra sau rollout (ngày UTC 11/10 hoàn chỉnh đã có trong D1 tại lúc chạy): `/library/tracks` 419 hit / 12 miss, tổng 267.139 rows; hit rate 97,2%. Với chi phí trung bình miss khoảng 22.157 rows, 431 request không cache ước tính khoảng 9,55 triệu rows; mức giảm ước tính 97,2%, không phải phép đo A/B. Tổng ngày vẫn 17.142.585 rows. Nguồn lớn tiếp theo là artist All time lịch sử: 5.321.680 rows từ 22 miss và 1.296.725 rows từ 6 error; song history lịch sử 2.520.157 rows, artwork 2.047.860. Cần chẩn đoán 6 response lỗi trước khi thay đổi cache lịch sử. Không có deploy trong lần kiểm tra này; giữ Paid.

- 2026-10-10: quyền D1 remote đã hoạt động. Đối soát 08–10/10 tại probe: 54.820.858 rows tổng, 52.478.590 rows theo route (95,73%); 6.284/6.284 requests có attribution. Phần dư 4,27% thuộc meter hoạt động nền, chưa tách cron/queue theo job. Deploy Worker `91596274-a188-4a54-abf8-92a16dbd3a7e`: bật response cache fast hiện có cho `/library/tracks`. Lượt mới và library import hoàn tất vẫn xóa cache theo cơ chế cũ, nên chưa thêm độ trễ. Probe production cùng body 1.000 bài: miss đọc 18.789 hàng, hit đọc 3. Typecheck và 8 focused tests pass. Giữ Paid và đo tiếp qua cuối tuần; tối ưu ảnh/client refresh còn chờ bước tiếp.

- 2026-10-09 23:00 (Việt Nam): đã đủ 48 giờ. `/usage` hoạt động; ngày UTC 08/10 kết thúc ở 19.651.238 rows read / 3.036 requests; ngày 09/10 tại probe là 9.474.008 / 1.111 requests. Riêng `/library/tracks` ngày 09/10 đọc 5.640.518 hàng (khoảng 59,5% tổng ngày), `/artwork` 937.259, `/history/songs` cache miss 781.839; các route trong top 40 không có lỗi. Chưa đạt gate đối soát: API chỉ trả top 40 của hôm nay, không trả toàn bộ route các ngày trước hoặc attribution cron/queue. Truy vấn D1 remote để lấy tổng đầy đủ bị Cloudflare từ chối code 7403 (account không hợp lệ hoặc không được cấp quyền). Cần khôi phục quyền Wrangler/Cloudflare cho account đã cấu hình trước khi đối soát và deploy Giai đoạn 1. Chưa sửa runtime hoặc hạ gói.

- 2026-10-07 22:35 (Việt Nam): bắt đầu Giai đoạn 0 khi tài khoản vẫn ở Workers Paid. Migration `0014_usage_routes.sql` thêm aggregate theo route/cache state. Worker production cuối cùng của bước này là `82063207-b3f1-450e-a34e-3c774f3aaa72`; response trả đủ `x-cache`, `x-rows-read`, `x-data-generation`. Probe production xác nhận `/summary` cache hit, generation `61`, đọc 3 hàng (2 hàng cache + 1 hàng generation), và `/usage` trả aggregate theo route/cache state.
- Không triển khai Giai đoạn 1–5 trước khi telemetry có ít nhất 48 giờ dữ liệu và đạt tiêu chí đối soát ở Giai đoạn 0. Các thay đổi hiện tại không đổi lịch sync, dữ liệu trả về, cache invalidation hay tính năng người dùng.

## 1. Quyết định và mục tiêu

Có thể đưa hệ thống về Workers Free mà vẫn giữ đủ tính năng, nhưng không nên hạ gói trước khi hoàn thành đo lường và tối ưu cache. Giới hạn cần thiết kế theo là 5.000.000 D1 rows read mỗi ngày UTC. Ngày quota đổi lúc 00:00 UTC, tương ứng 07:00 tại Việt Nam.

Mục tiêu vận hành:

- Ngày bình thường: không quá 1.500.000 rows read.
- Ngày cao điểm: không quá 3.000.000 rows read.
- Từ 3.500.000 rows: ưu tiên cache cũ, không chạy lại thống kê nặng.
- Từ 4.000.000 rows: chặn mọi cold compute không thiết yếu để giữ ít nhất 20% dự phòng.
- Không mất scrobble, không giảm lịch đồng bộ Last.fm và không làm sai số liệu.
- `Đang nghe`, `Vừa nghe`, dữ liệu Hôm nay và thông báo vẫn gần thời gian thực.
- Thống kê hiện tại có thể chậm có kiểm soát; kỳ đã kết thúc phải ổn định và hầu như không tốn lại D1.

Không dùng con số 5 triệu theo kiểu cộng dồn nhiều ngày. Free tier đặt lại quota mỗi ngày. Dashboard hiện tại hiển thị 25 tỷ rows/tháng vì tài khoản đang ở Workers Paid; phải giữ Paid trong suốt quá trình tối ưu và đo thử.

## 2. Mốc đo hiện tại

### 2.1 Usage do Worker tự ghi nhận

Snapshot lấy ngày 2026-10-07 sau khi deploy tối ưu `/new-additions`. Ngày 07/10 còn chứa lưu lượng trước deploy và các probe thủ công, nên chưa dùng làm số liệu hậu tối ưu hoàn chỉnh.

| UTC day | Rows read | Requests | Cron runs |
|---|---:|---:|---:|
| 2026-10-02 | 33.515.287 | 2.411 | 11 |
| 2026-10-03 | 38.155.755 | 5.137 | 17 |
| 2026-10-04 | 25.298.054 | 5.118 | 16 |
| 2026-10-05 | 80.980.531 | 5.266 | 10 |
| 2026-10-06 | 134.139.980 | 5.553 | 12 |
| 2026-10-07 tại thời điểm đo | 48.886.944 | 1.985 | 5 |

Worker meter không tính các câu lệnh chạy trực tiếp bằng Wrangler/API Cloudflare. Dashboard Cloudflare là nguồn quyết định khi đánh giá quota.

### 2.2 Chi phí cold query đã đo

| Endpoint / nhóm | Rows read đã quan sát |
|---|---:|
| `/new-additions` trước tối ưu | 4.045.397 |
| `/new-additions` sau tối ưu production | 32.369 |
| Cache hit response | khoảng 2 |
| `/overview?scope=all` | khoảng 264.538 |
| `/history/songs` | khoảng 111.418 |
| `/summary` | khoảng 47.465 |
| Album chart | khoảng 31.799 |
| `/ratings` | khoảng 28.027 |
| Bốn trang `/library/tracks` | tổng khoảng 88.000 |
| Now playing | khoảng 6 |

Các con số ngoài `/new-additions` là snapshot, phải benchmark lại sau khi thêm telemetry theo route. Chúng không phải cam kết cố định vì phụ thuộc dữ liệu và query params.

## 3. Nguyên nhân chính

### 3.1 Server xóa toàn bộ response cache khi có dữ liệu nghe mới

`server/src/cache.ts` hiện gọi `DELETE FROM api_cache` trong `bumpThrottled()` sau mỗi batch Last.fm có thay đổi. Vì vậy cả cache Today, tháng, năm, All time, history, ratings và các kỳ cũ đều mất cùng lúc.

Hai-hour version throttle hiện chỉ giới hạn lúc ghi global reason; nó không bảo vệ cache vì cache rows đã bị xóa vật lý.

### 3.2 Client tự refresh toàn bộ dependency của màn đang mở sau mỗi sync slot

`zalo-miniapp/music-stats/src/lib/api.ts` gọi `invalidate(() => true)` khoảng năm phút sau mỗi slot server. Màn đang mount sẽ xin lại toàn bộ dependency.

Lịch hiện tại:

- Thứ Hai–Thứ Sáu: 11 slot/ngày — 0h, 7h, 9h, 12h, 13h, 14h, 18h, 20h, 21h, 22h, 23h.
- Thứ Bảy–Chủ Nhật: 17 slot/ngày — 0h, 2h, 7h, 9h và 11h–23h.

Nếu batch có lượt mới, server vừa xóa cache và client đang mở vừa gọi lại nhiều endpoint; đây là tổ hợp tạo cold-query burst.

### 3.3 Một màn hình có nhiều dependency lớn

`serverGet()` trong `src/vm.ts` có thể tải đồng thời:

- Current song rank, song history, album rank và ratings.
- Toàn bộ library theo các trang 1.000 bài.
- Overview chính cùng tối đa 12 overview tháng khi xem năm.
- Rank trước/sau kỳ cho artist và song.
- Nhiều mốc lịch sử album để dựng rank history.

Client đã chống request trùng theo path trong cùng phiên và có `lastGood`, nhưng mỗi URL/query vẫn là một cache key riêng. Khi cache server bị xóa, các dependency khác nhau đều phải tính lại.

### 3.4 Usage hiện chỉ tổng hợp theo ngày

`usage_daily` cho biết tổng rows nhưng không cho biết route, cache hit/miss, query variant hay màn hình gây ra. Vì vậy chưa thể xác nhận chính xác 100% tỷ trọng sau tối ưu `/new-additions`.

## 4. Nguyên tắc bảo toàn tính năng

| Nhóm dữ liệu | Độ tươi mục tiêu | Khi gần quota |
|---|---:|---|
| Đang nghe | 10–30 giây như hiện tại | Giữ nguyên; query rất rẻ |
| Vừa nghe | Ngay sau sync / lần refresh kế tiếp | Giữ nguyên |
| Tổng Hôm nay, biểu đồ ngày/giờ | tối đa 5 phút sau sync | Ưu tiên compute từ aggregate |
| Tuần hiện tại | 5–15 phút | Cho phép dùng cache gần nhất nếu cold compute đắt |
| Tháng hiện tại, new additions | 15–30 phút | Cho phép stale tối đa 60 phút |
| Năm hiện tại | 30–60 phút | Cho phép stale tối đa 2 giờ |
| All time, ratings, rank/history hiện tại | tối đa 2 giờ | Luôn trả stale nếu vượt budget |
| Tháng/năm đã kết thúc | bất biến đến khi library/matching/rules đổi | Cache lâu dài |

Không được để tình trạng `Vừa nghe` có bài mới nhưng thẻ Hôm nay giữ số cũ nhiều giờ. Nếu cần stale, response phải có generation/timestamp để client refresh các thẻ cùng nhóm nhất quán.

## 5. Lộ trình triển khai

### Giai đoạn 0 — Telemetry theo route

Mục đích: biết chính xác route nào tiêu rows trước khi thay đổi hành vi.

1. Tạo migration cho bảng aggregate nhỏ, ví dụ `usage_route_daily`:
   - `day`, `route_key`, `cache_state`.
   - `requests`, `rows_read`, `rows_written`, `max_rows_read`.
   - Primary key theo ngày/route/cache state.
2. Chuẩn hóa `route_key`; không lưu token, từ khóa tìm kiếm, artist/title hay dữ liệu cá nhân. Chỉ giữ pathname và loại query như `scope=current-month`, `window=at`, `limit bucket`.
3. Ghi `x-cache`, `x-rows-read`, `x-data-generation` vào response để test được.
4. Tách số liệu request, cron Last.fm, library queue và release scan.
5. Đo tối thiểu 48 giờ ở Paid để có một ngày thường và tiếp tục giữ telemetry qua cuối tuần.

Chi phí telemetry phải nhỏ: một UPSERT cho mỗi request hiện tương đương vài nghìn writes/ngày, vẫn cần đo vì Free cũng có giới hạn write. Nếu cần, gom theo Worker execution hoặc sample cache hits; không được hy sinh phép đo cold misses.

**Tiêu chí hoàn thành:** ít nhất 95% rows read nội bộ được quy về route class; số tổng sai khác với `usage_daily` dưới 5%, trừ Wrangler/manual probes.

### Giai đoạn 1 — Giảm lãng phí, không đổi độ tươi

#### 1A. Bảo vệ cache và chống cache stampede

- Không xóa cache rows vật lý khi Last.fm có lượt mới. Tăng generation và giữ body cũ làm stale fallback.
- Khi nhiều request cùng miss một key, chỉ một request được cold compute. Request còn lại nhận stale body hoặc chờ bounded lease ngắn.
- Chỉ cho `nocache` với `APP_TOKEN`; `READ_TOKEN` và `USER_TOKEN` không được ép cold query từ URL production.
- Canonicalize cache key:
  - Bỏ query params bằng default thực tế.
  - Chuẩn hóa thứ tự và format `asOf`, `scope`, `limit`.
  - Không gộp hai URL nếu response có khác biệt chức năng.
- Prune cache cũ theo lịch riêng, không prune trong đường request nóng.

#### 1B. Client chỉ refresh khi server generation thay đổi

- Thay refresh toàn cục sau mỗi sync slot bằng request nhẹ lấy `data_generation`/sync status.
- Nếu generation không đổi, không invalidate dữ liệu màn hình.
- Nếu generation đổi, chỉ invalidate dependency của màn đang mở và nhóm bị ảnh hưởng.
- Không xóa current song/history/library metadata nếu chỉ có thêm scrobble và dữ liệu đó không cần đổi ngay.
- Chỉ prefetch kỳ lịch sử khi người dùng mở/scroll gần kỳ đó. `cacheOnly` vẫn được phép đọc local `lastGood` mà không tạo network request.
- Library pages chỉ tải lại khi `library_generation` đổi; không tải lại toàn bộ 3.075 tracks theo mỗi listening sync.

#### 1C. Query và index

Benchmark bằng `x-rows-read` và `EXPLAIN QUERY PLAN` trước/sau từng thay đổi. Candidate, chưa tự động tạo hết:

- `plays(play_date, track_id)` cho range-by-date rồi group/join track.
- `plays(track_id, play_date)` cho all-time/per-track ranges.
- Expression/partial index cho current library artist nếu D1 hỗ trợ và benchmark chứng minh có lợi.
- Rewrite correlated subquery thành pre-aggregated CTE/join, như fix `/new-additions` đã giảm khoảng 99,2%.

Index làm tăng storage và rows written. Chỉ giữ index có giảm rows read đáng kể trên production-sized data.

**Kỳ vọng cần xác nhận:** giảm cold bursts và request thừa 50–80% mà không tạo độ trễ mới.

### Giai đoạn 2 — Cache theo dependency và kỳ dữ liệu

Thay một global `data_version` bằng các generation độc lập:

- `plays_generation`: insert/delete/match scrobble.
- `library_generation`: track metadata, in-library, duration, date added.
- `rules_generation`: title rules và scoring rules.
- `snapshot_generation`: rank/board snapshots.
- `artwork_generation`: không làm invalid thống kê.

Cache entry cần biết dependency và period class:

- `live`: recent/now playing; không response-cache hoặc TTL rất ngắn.
- `current-day/week`: invalid khi plays generation đổi.
- `current-month/year`: TTL/generation có kiểm soát.
- `all-time/current-rank`: stale-while-revalidate 2 giờ.
- `closed-period`: chỉ invalid khi library, matching, rules hoặc snapshot tương ứng đổi.

Last.fm insert thông thường không được xóa cache tháng/năm đã đóng, library pages, release data, discovery data hay artwork.

Manual match có thể ảnh hưởng ngày lịch sử, vì vậy phải xác định ngày của plays được match rồi invalid đúng periods. Library import là thay đổi rộng hơn nhưng vẫn không cần xóa release/discovery caches không liên quan.

**Kỳ vọng cần xác nhận:** màn kỳ cũ gần như toàn cache hit; các cold compute nặng không lặp lại 11–17 lần/ngày.

### Giai đoạn 3 — Aggregate tables từ raw plays

Raw `plays` tiếp tục là source of truth. Thêm rollup để biểu đồ không scan toàn bộ scrobble:

```sql
CREATE TABLE play_daily_track (
  day TEXT NOT NULL,
  track_id TEXT NOT NULL,
  plays INTEGER NOT NULL,
  seconds INTEGER NOT NULL,
  first_played_at INTEGER,
  last_played_at INTEGER,
  PRIMARY KEY (day, track_id)
);

CREATE TABLE play_daily_hour (
  day TEXT NOT NULL,
  hour INTEGER NOT NULL,
  plays INTEGER NOT NULL,
  PRIMARY KEY (day, hour)
);

CREATE TABLE play_track_total (
  track_id TEXT PRIMARY KEY,
  plays INTEGER NOT NULL,
  seconds INTEGER NOT NULL,
  last_played_at INTEGER
);
```

Tên bảng cuối cùng có thể đổi sau benchmark. Không tạo artist/album rollup ngay; trước hết join vài nghìn track rows với `tracks`. Chỉ thêm rollup cấp artist/album nếu telemetry chứng minh cần.

Luồng cập nhật:

1. Last.fm sync insert/delete cập nhật đúng bucket ngày/track/hour trong cùng job.
2. Auto/manual matching chuyển play từ unmatched sang bucket track phù hợp.
3. Library metadata đổi duration phải tính lại `seconds` của track bị ảnh hưởng hoặc chạy rebuild có giới hạn.
4. Có job reconciliation định kỳ so aggregate với raw plays; sai khác phải tự repair hoặc báo lỗi.
5. Backfill lịch sử chạy theo batch khi vẫn ở Paid, không chạy một query khổng lồ trong migration request.

Cutover theo shadow-read:

- Chạy endpoint raw và aggregate song song cho tập probe cố định.
- Counts/ranks phải giống tuyệt đối; hours cho phép khác tối đa sai số rounding đã định nghĩa (thường 0,1 giờ).
- Chỉ chuyển read path bằng feature flag sau khi mọi probe đạt.
- Giữ raw path để rollback ít nhất một release cycle.

Các endpoint hưởng lợi đầu tiên: summary, daily/week, monthly/year overview, ratings, song/artist/album current ranks và new additions metrics.

### Giai đoạn 4 — Budget guard cho Free

`src/usage.ts` hiện hardcode Paid monthly limits. Cần cấu hình plan và daily UTC budget, không sửa code mỗi lần đổi gói.

Guard đề xuất:

| Usage nội bộ trong UTC day | Hành vi |
|---:|---|
| dưới 3.000.000 | Bình thường |
| 3.000.000–3.500.000 | Cảnh báo, dừng prefetch/background cold compute |
| 3.500.000–4.000.000 | Heavy endpoints chỉ trả stale cache |
| 4.000.000–4.500.000 | Chỉ live/Today aggregate và thao tác thiết yếu được query |
| trên 4.500.000 | Emergency reserve; trả last-good/stale và `Retry-After` cho request không thiết yếu |

Guard dùng số nội bộ thấp hơn Cloudflare thực tế vì Wrangler/manual queries không được meter. Giữ ít nhất 20% dự phòng. Không xóa stale cache khi vào guard.

UI dùng dữ liệu cuối cùng đã thành công và hiển thị thời điểm cập nhật. Không biến quota guard thành loading loop hay tự retry mỗi 30 giây cho heavy endpoint.

### Giai đoạn 5 — Rollout và quyết định hạ gói

1. Giữ Workers Paid.
2. Deploy telemetry; đo baseline ít nhất 48 giờ.
3. Deploy Giai đoạn 1 sau test; đo đủ một ngày thường và một ngày cuối tuần.
4. Deploy dependency cache sau feature flag; so feature freshness.
5. Backfill aggregates, chạy shadow comparison, sau đó mới cut over.
6. Bật budget guard ở chế độ mô phỏng Free trong khi vẫn Paid.
7. Theo dõi tối thiểu 7 ngày liên tiếp, có cả cuối tuần.
8. Chỉ hạ Free nếu:
   - Không ngày nào vượt 4.000.000 internal rows.
   - P95 dưới 3.000.000/ngày.
   - Cloudflare dashboard và internal meter đủ gần để phần dự phòng 20% có ý nghĩa.
   - Không có chênh lệch Today/Recent, rank, history hoặc library sync.
   - Không có cache stampede khi hai tab/browser mở đồng thời.

## 6. Ma trận ảnh hưởng tính năng

| Tính năng | Ảnh hưởng dự kiến | Kiểm thử bắt buộc |
|---|---|---|
| Last.fm scheduled/manual sync | Không giảm lịch, không mất play | Insert, delete, duplicate, catch-up |
| Đang nghe | Không đổi | Real Last.fm track, no-track, timeout |
| Vừa nghe | Không đổi hoặc nhanh hơn | Bài mới xuất hiện sau sync |
| Hôm nay | Tối đa 5 phút, cùng generation | Recent count = summary = daily/hour |
| Tháng hiện tại | Có thể stale 15–30 phút | Totals/ranks/new additions cùng asOf |
| All time/rating/history | Có thể stale tối đa 2 giờ | Rank và metrics cùng generation |
| Kỳ đã đóng | Nhanh hơn, cache lâu | Manual match/library change invalid đúng kỳ |
| Library sync | Không đổi nội dung; invalidation chính xác hơn | Changed/unchanged XML+JSON, queue retry |
| Rule/manual match | Có thể tạo targeted rebuild | So raw/aggregate trước và sau |
| Release/discovery/artwork | Tách khỏi listening cache | Không bị xóa vì scrobble |
| Notifications | Không trùng/mất event | Fingerprint và unread state |
| Offline/LastGood | Giữ nguyên | Server fail/quota guard/app reopen |

## 7. Test và quan sát bắt buộc

- Unit test cache dependency, generation, stale fallback và UTC reset.
- Unit test client không refresh nếu generation không đổi.
- Concurrency test hai request cold cùng key chỉ compute một lần.
- Integration test sync → recent/summary/daily đồng nhất.
- Integration test manual matching một play lịch sử cập nhật đúng rollup và period.
- Regression snapshot cho các endpoint/rank trọng yếu ở nhiều `asOf`.
- Production probe ghi status, `x-cache`, `x-rows-read`, generation và freshness; không ghi token/body cá nhân.
- Dashboard theo ngày/route: requests, hit rate, cold compute count, rows read P50/P95/max.

## 8. Rollback

- Mỗi giai đoạn có feature flag độc lập: `CACHE_V2`, `TARGETED_INVALIDATION`, `ROLLUPS_READ`, `FREE_BUDGET_GUARD`.
- Migration chỉ thêm bảng/index; không xóa raw `plays` hay cột cũ.
- Nếu aggregate mismatch, tắt `ROLLUPS_READ` để quay về raw queries.
- Nếu targeted invalidation gây stale sai, tắt flag và dùng global generation nhưng vẫn giữ stale body.
- Không downgrade plan trong cùng ngày deploy một thay đổi lớn.

## 9. Những việc không nên làm

- Không giảm lịch Last.fm trước khi đo; cron không tự gây cold chart query nếu cache/client được sửa đúng.
- Không xóa toàn bộ `api_cache` sau mỗi sync.
- Không thêm hàng loạt index chưa benchmark; index làm tăng writes và storage.
- Không dùng response compression để kỳ vọng giảm rows read; compression chỉ giảm network bytes.
- Không cache `recent` nhiều giờ.
- Không cho public/read token dùng `nocache`.
- Không hạ Free chỉ dựa trên một ngày sau deploy.

## 10. Thứ tự công việc khi người dùng yêu cầu thực hiện

1. Giai đoạn 0 telemetry.
2. Giai đoạn 1A/1B và benchmark 1C.
3. Đo lại trước khi chấp nhận bất kỳ độ trễ nào.
4. Giai đoạn 2 targeted cache.
5. Chỉ làm Giai đoạn 3 nếu hai giai đoạn đầu chưa tạo đủ biên an toàn hoặc nếu muốn độ tươi cao hơn.
6. Giai đoạn 4 guard và mô phỏng Free.
7. Đánh giá go/no-go theo mục 5.

Yêu cầu triển khai sau này có thể tham chiếu trực tiếp: **“Thực hiện kế hoạch `docs/d1-free-tier-optimization-plan.md`, bắt đầu từ Giai đoạn 0.”**
# 2026-10-17 Phase 1C deployment

Worker `7d7fd045-90f5-4b30-b23c-4d32643d47d8` and Sites v27 deploy the evidence-backed optimizations for `/history/songs`, `/artwork`, and current Artist All time:

- Removed the global 5,000-song history dependency from ordinary screens. History views keep their smaller or explicitly selected history queries.
- Listening syncs now clear fast/current cache entries while slow history and All time entries retain the existing two-hour maximum freshness window.
- Added per-cache-key single-flight for response and memo computations within a Worker isolate.
- Reuse a valid locally saved `/artwork` response; fetch it only when no saved response exists.
- Reuse the Artist All time selected response as the current response when the selected period is current, avoiding an identical second request.

Production probes after deployment: `/history/songs?top=100&months=36` was a cache hit at 3 rows read. `/artists/alltime?sort=hours&limit=32` cold computation read 46,118 rows and the next request hit at 2 rows. Do not create `play_track_total` yet. Measure complete UTC days first and proceed only if the remaining measured misses cannot fit the Free simulation budget.

Aggregate risk remains deferred: missed write paths, incomplete backfill, rule/rank-weight changes, and rebuild races can make precomputed totals disagree with raw plays. Any future aggregate requires shadow comparison against raw queries, idempotent backfill, transactional or replay-safe updates, explicit rebuild/versioning for ranking-rule changes, and a rollback path.

## 2026-10-19 monitoring checkpoint

The first complete UTC day after Phase 1C, 2026-10-18, recorded 9,519,676 rows read across 1,422 requests. This is 42.4% lower than 2026-10-17 (16,540,476) and 42.8% lower than 2026-10-16 (16,646,932), but still above the 5M rows/day Free allowance. Treat this as preliminary because several newer Workers were deployed during 2026-10-18. The 2026-10-19 partial day at 16:00 UTC is 4,236,923 rows. Today `/artwork` has one request at 6,630 rows; `/history/songs` has three misses totaling 313,692; current Artist All time has two misses totaling 401,190. Direct remote D1 route reconciliation is blocked again by Cloudflare error 7403 (configured account invalid or unauthorized), so the complete 2026-10-18 per-route breakdown cannot yet be retrieved. Keep Paid, do not add aggregates, and collect a complete day after the latest Worker once Cloudflare access is restored.

## 2026-10-20 monitoring checkpoint

Cloudflare remote D1 access is restored. The complete 2026-10-19 UTC day recorded 4,888,994 rows read over 458 requests, the first post-Phase-1C day below the 5M Free allowance. Largest route/cache classes were `/overview?scope=all` current miss at 675,762 rows (2 requests), current Artist All time miss at 401,190 (2), `/overview?scope=all` past miss at 337,827 (1), and `/history/songs` miss at 313,692 (3). Cache-hit classes remained cheap at 2–3 rows per request and the top route classes contained no errors.

This is one qualifying day only, so the seven-consecutive-day gate remains unmet. At 15:55 UTC on 2026-10-20 the partial total had reached 4,664,348 rows over 1,771 requests. `/artwork` accounted for 64 bypass requests and 425,076 rows, materially above 2026-10-19's 3 requests/19,890 rows; determine whether those calls come from new app/browser installations or a persistence regression before changing the server. Keep Workers Paid and continue observation. No aggregate, `play_track_total`, budget guard, or Free downgrade is justified yet.

## 2026-10-21 monitoring checkpoint

The complete 2026-10-20 UTC day finished at 7,650,466 rows read over 2,757 requests. The under-5M streak therefore ended after one day. Largest classes were `/history/songs` misses at 975,048 rows/9 requests, current `/overview?scope=all` misses at 677,398/2, current Artist All time misses at 562,502/2, `/library/metadata` next pages at 469,223/172, and `/artwork` at 438,364/66. The same history, overview, and Artist All time keys served their cache hits for only 2–3 rows each; no measured top route class reported errors. Nine history misses in a complete day and two current overview/Artist misses remain compatible with the two-hour maximum freshness policy rather than indicating per-request recomputation.

At 16:07 UTC on 2026-10-21 the partial day was already 5,922,567 rows over 2,228 requests. `/artwork` fell to 10 requests/66,440 rows, so the prior spike was not sustained; current reads are led by cold overview/history and actively opened artist/song detail screens. This evidence does not justify an aggregate or a Free downgrade. Keep Workers Paid, reset the seven-day qualification count, and continue measuring complete UTC days.

## 2026-10-22 monitoring checkpoint

The complete 2026-10-21 UTC day recorded 6,183,438 rows read over 2,241 requests and 13 cron runs, 23.7% above the 5M/day Free allowance. Route telemetry covered all 2,241 requests but attributed 5,331,276 rows (86.2% of the internal meter), leaving 852,162 rows (13.8%) unmatched; this fails the plan's 95% attribution gate. Cache-state totals were miss 5,005,987 rows/141 requests, bypass 320,209/850, hit 3,077/1,249, and one error 2,003 rows. The error was a `/library/metadata` next-page request; route telemetry stores only the count, so its cause is unknown.

Largest route classes were current `/overview?scope=all` miss 678,406 rows/2 requests, In Flames artist detail miss 578,832/2, `/history/songs` miss 528,585/5, song detail `TR02779` miss 445,235/2, current Artist All time miss 314,080/2, `/library/metadata` next-page bypass 182,669/68, and `/artwork` bypass 66,440/10. History, overview, and Artist All time hit classes totaled only 62 rows across 28 requests (2–3 rows per hit). Code inspection confirms old-generation slow entries can survive a data-generation change for up to two hours, after which they are recomputed; response telemetry has no cache-age field, so actual maximum observed staleness cannot be independently measured from this dataset. No feature regression is indicated by request telemetry, though the single library metadata error should remain visible as an unresolved isolated request failure.

At 16:00 UTC on 2026-10-22, `/usage` showed a partial 6,591,425 rows over 3,485 requests, already above Free. Continue on Workers Paid. Since both the daily budget and 95% attribution gates fail, do not add an aggregate, `play_track_total`, budget guard, or downgrade. First investigate the 13.8% unclassified read delta and collect additional complete-day measurements; no runtime change or deployment was justified in this checkpoint.


## 2026-10-24 monitoring checkpoint

The complete UTC day 2026-10-22 recorded 8,864,486 rows read over 3,748 requests and 13 cron runs. Route telemetry attributed 8,013,630 rows (90.4%), leaving 850,856 rows unmatched; the 95% attribution gate remains unmet. Cache states were misses 7,452,578 rows/221 requests, bypass 554,591/1,206, hits 6,432/2,319, and errors 29/2. The largest route classes included current `/overview?scope=all` misses (about 1.36M rows), `/history/songs` misses (1.17M/11), current Artist All time misses (873,021/4), and `/artwork` bypass (132,880/20).

The complete UTC day 2026-10-23 recorded 11,401,262 rows read over 2,447 requests and 13 cron runs, 128% above the 5M/day Free allowance. Route telemetry attributed 10,576,014 rows (92.8%), leaving 825,248 unmatched; all requests had route records, but row attribution still fails the 95% gate. Cache states were misses 9,154,384/261, bypass 1,418,561/978, hits 3,054/1,206, and errors 15/2. Largest classes were current `/overview?scope=all` misses (1,360,904/4), `/history/songs` misses (1,154,274/11), current Artist All time misses (898,305/5), `/artwork` bypass (850,432/128), and past `/history/songs` misses (547,865/5). The two errors were a `/.env` probe and one `/discovery/album-tracks` request; none of the leading routes errored.

The 10/23 total is 2.28× the Free daily allowance. Cheap history, overview, and Artist All time hits cost 2–3 rows, while a small number of cold misses dominate reads. The higher artwork bypass count warrants continued investigation into client persistence and app/browser installs; do not change behavior without evidence. Cache code retains the two-hour maximum stale fallback after a generation change, but telemetry does not record cache age, so actual freshness cannot be independently audited. Attribution remains below 95%, and the measured workload is far above Free; keep Workers Paid. No aggregate, `play_track_total`, budget guard, or downgrade is justified before the stated gates and a better reconciliation of unmatched D1 reads.

## 2026-10-24 source audit: next read-reduction candidates

User requested deeper analysis of remaining reads. Source inspection found the following concrete candidates; no runtime change or deployment was made in this audit.

1. Protect saved artwork at the client boundary. `LastGoodStore` shares a 4,000,000-character budget with statistics and evicts older API entries, including `/artwork`. `month-summary-popup.tsx` calls `fetchJson('/artwork')` without the saved-only flag used by the main view model. These are confirmed mechanisms that can cause repeat downloads, not proof of the source of all 128 measured calls. Give artwork a separate persistent store and centralize its reuse policy. A server response cache dependent on artwork and track metadata generations would additionally protect new-device/storage-failure requests without freezing new images.
2. Rewrite artist rolling-range predicates. `artistRank.ts` applies `julianday` to `play_date` for 7/30/100-day ranks. Local SQLite EXPLAIN showed SCAN using `plays_track`; the equivalent ISO-date range used SEARCH using `plays_date`. The local test date had zero matching groups, so this only establishes the access-plan improvement, not semantic or production performance validation. Test populated boundary dates and preserve the existing inclusive window before rollout.
3. Eliminate duplicated song ranking work. `songHistory()` runs `allTimeSql('at')` once for current rows and again to join snapshots. Reuse one ranked result, then fetch snapshots for those IDs with bounded binding chunks (preserve source precedence, ties and last-played fields). Existing `songsAt` memo can be considered, but stale parent/child cache ages must not extend the accepted freshness bound.
4. Reduce repeated Overview scans. Summary, artist, genre and album queries repeat the same per-track play-count CTE across separate SQL statements. Monthly artist hours are also computed twice for sparks and monthly leaders. Consolidate a shared result within the request and derive outputs without changing rounding, null filtering, order, ties or ranking weights. This is query reuse, not a persistent aggregate table.
5. Canonicalize response keys and isolate closed-period dependencies. `cacheKey()` appends `vnToday()` to every response, including explicit historical dates, and retains all raw query parameters. Equivalent requests can split the cache and historical requests become cold daily. Only remove date/default/unused dimensions after verifying endpoint semantics; historical responses containing current metadata or ranking rules still require invalidation, including backdated plays, matching, imports and rule changes.
6. Finish attribution rather than wait indefinitely for 95%. `recordUsage()` counts cron and library queue work in `usage_daily` but writes route rows only for HTTP requests. This structurally explains why route coverage need not reach 95%; the exact residual cannot be apportioned from the existing daily buckets. Add separate background-work attribution plus cache miss reason, key fingerprint and age, including skipped/failed cache writes. The cache currently skips bodies above 1.5M characters and suppresses storage errors. Reconcile all workload classes before the aggregate/Free gates.

Priority: attribution plus artwork persistence and the rolling predicate; then history/Overview query reuse; then dependency-specific historical caching. Benchmark rows read and writes with representative populated fixtures and compare complete response payloads before production deployment. Keep the existing freshness agreement and Workers Paid. No claimed percentage reduction until measured; keep `play_track_total` deferred.

## 2026-10-24 Phase 1D: query reuse and independent artwork cache

User requested implementation with saved data immediately visible when opening the app and recomputation driven by relevant changes. Deployed Worker `0c190834-5c6e-4e06-aa45-6d53565dfbaa`; remote migration `0019_artwork_generation.sql` succeeded. Workers Paid remains unchanged.

Production changes:
- Artist 7/30/100-day rank queries now use indexed date ranges with the existing inclusive boundaries.
- Song history computes the selected chart once and retrieves snapshots in bounded ID batches, preserving source precedence and last-played values.
- Overview reuses one artist/month grouping for spark lines and monthly leaders; other per-track CTE consolidation remains a later candidate.
- Explicit date-bound chart/history keys no longer change just because today's date changes. Global statistics invalidation remains conservative; full per-period mutation tracking is not implemented by this release.
- Artwork is response-cached independently of play generations. Artwork insert/update/delete triggers and the existing library generation select its cache key. Listening sync preserves these entries; library/artwork changes refresh them. Hard invalidation can still clear the entry. Missing optional cache storage does not prevent returning artwork.
- `/data-version` exposes a cheap revision/day check, including pending throttled sync changes. Cron/queue reads now receive separate `BACKGROUND cron` and `BACKGROUND library` telemetry rows. Their `requests` field counts background invocations, so exclude those rows when reconciling HTTP requests; include them when reconciling total reads.

Direct production before/after probes used identical explicit `asOf=2026-10-22` and bypassed response cache for the three computation checks. Full JSON payloads matched:

| Probe | Before rows | After rows |
| --- | ---: | ---: |
| Overview All time, limit 25 | 339,843 | 294,291 |
| Song history, top 100 / 36 months | 100,956 | 58,585 |
| Artist chart, 7 days / limit 100 | 17,260 | 802 |

Production artwork hits now cost 4 rows rather than the prior approximately 6,644-row bypass. `/data-version` returned 200 at 2 rows. These are request-level measurements, not a claimed daily percentage reduction.

Frontend changes are prepared in `zalo-miniapp/music-stats`: artwork has a dedicated persistent store migrated from the general LastGood store; every `fetchJson('/artwork')` caller reuses saved artwork even after ordinary invalidation. Notification artwork uses the same store. Automatic scheduled/startup refresh checks `/data-version` and invalidates statistics only when revision/day differs, retaining saved payloads during background loading. Manual refresh remains available. Statistics still perform normal two-hour revalidation; unchanged server generations reuse cached computations. Calendar-relative periods can legitimately change at midnight without new plays.

Frontend publication is blocked: Sites `get_site` and `create_source_repository_write_credential` both returned `Sites project not found` for configured project `appgprj_6ac458259b88819196c7949d845886c2`. The hosted web and installed iPhone therefore do not yet contain these client changes. Restore access to the configured Site; use its fresh public source and apply only the cache changes to avoid publishing unrelated local iOS/chart work. No native installation was performed.

Validation: backend typecheck and 13 focused backend tests passed; full backend suite 68/69 with the previously known catalog/XML fixture failure. Populated fixtures compared full baseline/current history and Overview payloads, rolling date boundaries, and artwork invalidation. Seven focused frontend persistence/revision tests and the web build passed. Full cache suite still has the known clock-dependent hourly expectation failure; frontend typecheck retains existing main.tsx/vm.ts errors. Probe metrics and payloads are in `artifacts/optimization-{before,after}-*`. No aggregate or budget guard was added. Measure complete UTC days after this deployment and distinguish the backend-only rollout from the still-pending frontend release.


## 2026-10-24 16:03 UTC: first Phase 1D monitoring window

Cloudflare deployment history confirms Phase 1D began at 2026-10-23 23:53:52 UTC. The first fully post-deployment UTC day, October 24, is still incomplete; do not infer a daily reduction yet. Production now serves Worker `74870945-5985-4f28-938e-50d9c97a8c9e` at 100% since 15:55:12 UTC, following the separately authorized song-eligibility changes. That schema change and today's deployment/probe traffic are confounders for the first observation day.

Correction to the earlier checkpoint: the 11,401,262 rows / 2,447 requests reported for October 23 was an interim snapshot, not its final total. The current `/usage` reports the closed day at 15,437,697 rows / 2,971 HTTP requests / 13 cron runs. The earlier route breakdown must likewise remain labeled as that interim snapshot, not final-day attribution.

The saved partial October 24 `/usage` sample contains 12,150,853 rows / 4,531 HTTP requests / 16 cron runs (`artifacts/usage-2026-10-24-heartbeat.json`). A slightly later direct route query recorded 10,920,805 miss rows, 1,238,156 bypass rows, 5,637 hit rows and 61 error rows; HTTP counts totaled 4,547, with 38 additional BACKGROUND invocations excluded from that count. These asynchronous samples are not an exact same-instant reconciliation. Top read classes reported no errors. The full route query found 12 error responses, including nine Last.fm discovery requests, one album-tracks request, one similar-albums request and one `/.env` probe; telemetry does not store their exact status/cause. A bounded repeat of `/discovery/lastfm/TR02411` succeeded (200, 3 rows), so an ongoing failure or a Phase 1D regression is not established. `/usage` and `/data-version` also returned 200; the latter read 2 rows.

No runtime change, deployment, aggregate or downgrade was performed. Keep Paid and wait for a complete UTC day before assessing impact. The two-hour history/All time policy is unchanged; actual cache age remains unobservable in current telemetry. Frontend publication/installation is still unconfirmed and the previously recorded Sites access blocker remains unresolved.


## 2026-10-25 checkpoint: first complete UTC day after Phase 1D

October 24 closed at **13,669,159 metered rows read, 5,019 HTTP requests and 18 cron runs**. This is 11.46% fewer rows than October 23's corrected final 15,437,697, despite 68.93% more HTTP requests. This is an observed day-to-day change, not a causal estimate of Phase 1D savings: ranking-schema deployments, testing and workload mix changed during the day. It remains 2.73 times the 5M daily target, so the Free qualification streak is zero.

The direct remote D1 query now reconciles all 13,669,159 metered rows and all 5,019 HTTP requests exactly to route telemetry. Include BACKGROUND cron (1,016,870 rows / 18 invocations) and library (1,402 rows / 22 invocations) in rows, but exclude their 40 invocations from HTTP counts. This is **100% internal meter attribution**, not independent reconciliation to Cloudflare account billing analytics; SQL probes and unmetered instrumentation can still add platform reads. Source samples: `artifacts/d1-routes-2026-10-24.json`, `artifacts/usage-2026-10-25-heartbeat.json`.

| Cache state | Rows read | HTTP requests | Background invocations |
| --- | ---: | ---: | ---: |
| miss | 12,123,488 | 363 | 0 |
| hit | 6,190 | 2,375 | 0 |
| bypass | 1,539,417 | 2,266 | 40 |
| error | 64 | 15 | 0 |

Cold misses account for 88.69% of metered reads. Important route totals (all observed keys combined): Overview All time 2,048,889 rows (7 misses / 35 hits); Artist All time 1,550,084 (11 misses / 40 hits); song history 1,302,857 (19 misses / 85 hits). Current Overview alone contributes 1,753,839 miss rows across six calls; past Artist All time contributes 769,828 across three misses. Selected Artist and Song detail pages remain material contributors. These classes report no errors.

Artwork is now **7,007 rows across 72 requests: one miss at 6,723 rows and 71 hits at four rows each (98.61% request hit rate)**. This confirms the server artwork cache works through this full day, without claiming the unpublished client cache patch is installed. Compared with the old approximately 6,644-row bypass per request, the same 72 requests would have cost approximately 478,368 rows; this is a counterfactual estimate, not a measured same-workload baseline.

October 24 had 15 error responses (nine Last.fm discovery, one album-tracks, one similar-albums, three `/config`, one `/.env`). Aggregate telemetry cannot distinguish validation/provider errors from server failures. October 25's partial query also shows 11 `/history/albums-summary` errors; a current bounded probe of the client's exact `?limit=500&v=2` URL succeeded (200, cache hit, 3 rows), so an ongoing failure is not reproduced. A metadata probe without the required generation returned the expected 409 `library_changed`, as specified by the route; this probe is not evidence of a regression. `/usage` and `/data-version` returned 200. No blanket assertion of zero functional regressions is supported by aggregate counts.

Production deployment history now shows Worker `b02f280d-72af-4222-a988-39042f298944` at 100% since 2026-10-25 02:18:27 UTC, a deployment outside this monitoring turn; do not treat the October 25 partial total (15,301,487 rows / 4,834 HTTP requests at sampling) as an isolated Phase 1D result. Local cache source retains the two-hour old-generation slow-entry condition; telemetry still lacks cache-age measurement, so the actual end-to-end freshness bound is not independently verified.

No runtime edits or deployments were made in this checkpoint. Retain Workers Paid; no aggregate, `play_track_total`, budget guard or downgrade. The first day demonstrates successful background attribution and artwork caching, but does not justify additional implementation before isolating the newer workload/deployment effects. Pending web/iOS client cache changes remain unconfirmed; the previously reported Sites access blocker is not resolved by these backend measurements.


## 2026-10-25 Phase 1E: persistent caches with audited data dependencies

User explicitly requested completing dependency-specific invalidation, especially closed months, rather than merely raising the two-hour TTL. Worker **`4d2a35cd-9166-4f23-ada9-123bc0e0ca6a`** deployed successfully at approximately 16:42 UTC; remote migration **0020_cache_dependencies.sql** applied successfully (18 commands). The previous production version was `b02f280d-72af-4222-a988-39042f298944`. Keep Workers Paid. No statistical aggregate table, `play_track_total`, budget guard or downgrade was added.

### Behavior and dependency boundaries

Audited statistics responses and shared computations now live in `dependency_cache`, separate from legacy `api_cache`. **There is no time-only TTL** for these audited entries: they remain reusable while their dependency revisions match, including beyond 24 hours. Existing global soft/hard cache bumps do not delete this table. Missing optional cache storage still permits serving a freshly computed response.

| Data | Dependencies / refresh trigger |
| --- | --- |
| Selected month/year Overview, new additions, period-rank history | Actual covered play dates plus library/ranking rules; closed-scope keys normalize later caller dates to the effective period end |
| Historical cumulative/as-of song, artist and album rankings/history | Plays through the requested date, library/rules and the snapshots/board data actually used; later plays alone do not invalidate an earlier as-of result |
| Current cumulative All time and detail rankings | Relevant cumulative plays, including competing artists/songs; a new play can legitimately change rank and requires recomputation on the next request |
| Rolling/calendar charts | Exact rolling window or calendar comparison ranges, including the previous period where displayed |
| Artist detail | Cumulative ranks and shared totals plus full calendar week/month comparisons; these existing fields can make its dependency extend beyond the selected date |
| Library track pages/search index | Library metadata plus logged plays used to resolve duplicate tracks; stable metadata-only pages retain their separate generation protocol |
| Release-year distribution | Library generation only |
| Artwork | Existing independent artwork/library generation policy; plays do not invalidate artwork |

Snapshot dependencies remain global for payloads that query all saved snapshots/best historical ranks. This preserves existing semantics; an unrelated new snapshot cannot automatically be assumed irrelevant to such a payload. Library metadata/rule changes conservatively invalidate dependent rankings because titles, grouping, eligibility, weights and baseline counts affect results across periods. Hard-coded ranking/response changes must also advance the dependency schema constant. Calendar-relative keys still change with the relevant date because rolling bounds, age-based scoring and displayed dates change without new plays.

`cache_revisions` contains only monotonic mutation counters, not precomputed listening totals. SQLite triggers capture inserted/deleted plays and meaningful updates (both old and new dates, track matching, timestamp/order and display fields). No-op updates and `match_tried` bookkeeping do not advance play counters. Month counters cover whole interior months and day counters cover the exact two boundaries, avoiding a scan of the play log. Board and rules/snapshot changes have separate domains; the existing library generation covers track metadata and rank-weight changes. There is no initial scan/backfill of all existing plays: the new cache schema starts empty and revisions track subsequent mutations.

The same policy covers shared artist-rank, song-All-time, rating, monthly-total, points, discovery-track and search-index memos, so a valid outer response cannot conceal a stale inner memo. Writes atomically compare the current dependency revision with the revision captured before computation; a concurrent relevant mutation prevents persisting that calculation as current. Requests for the same key/revision coalesce inside one Worker isolate; this is not a distributed cross-isolate lock. A relevant mutation causes the next request to compute fresh data; the audited server paths no longer intentionally serve an old-generation result for two hours. This does not imply a previously installed client immediately discards its own saved response.

`/data-version` now reflects play/library/rule/snapshot/board revisions directly. Hit responses expose `x-cache-policy: dependencies` and `x-cache-created-at`, including CORS exposure. A large cache age is valid when dependencies are unchanged; aggregate telemetry still does not record a cache-age distribution.

### Validation and production probes

Backend typecheck passed. The focused cache/freshness/usage group passed **15/15**. The new dependency suite passed **8/8**, covering: September persistence after October sync and artificially old cache timestamps; insert/delete/date moves/relinking; rules/library/board/snapshot changes; shared memo freshness; mutations during computation; concurrent metered callers; and cached-versus-fresh payload comparison for **20 statistics routes** after both in-period and out-of-period insertions. An additional assertion covers Overview All time's pre-Last.fm baseline adjustment even for earlier as-of dates.

The earlier full run passed 76/78. The catalog/XML fixture failure is previously known. The history/Overview read-baseline test also fails against the pre-change cache/index files in an isolated temporary checkout: its historical fixture predates missing-month replay, so it is not introduced by this change. No attempt was made to alter unrelated ranking/history semantics merely to make that old fixture pass. Evidence: `artifacts/cache-dependencies-tests.txt`, `artifacts/dependency-cache-focused-tests.txt`, `artifacts/dependency-cache-full-tests.txt`, `artifacts/dependency-cache-baseline-tests.txt`.

Production payloads were saved before deployment and compared after deployment with the same explicit dates/parameters:

| Probe | Before response bypass (existing memos may be warm) | New schema first request | Repeat hit | Full JSON unchanged |
| --- | ---: | ---: | ---: | --- |
| Overview September 2026, limit 25 | 7,073 | 7,077 | 4 | Yes |
| Song history as-of September 30, top 100 / 36 months | 62,958 | 524,688 | 6 | Yes |
| Artist All time as-of September 30, hours / limit 100 | 238,102 | 271,571 | 9 | Yes |

The first history request rebuilt shared memos for the new schema, while the before request bypassed only the outer response cache and could reuse existing legacy memos. These cold/warm figures are **not** comparable SQL benchmarks. The improvement being tested is durable reuse after unrelated changes/time passes, not reduced work for a truly cold calculation. A new deployment/schema can temporarily increase reads as caches fill. Repeat rows will vary with the small mutation-counter range size; the 4/6/9 values are measured samples, not a fixed cost guarantee.

Additional production probes: `/health` 200; `/data-version` 200 / 2 rows; `/artwork` hit / 4 rows; `/history/albums-summary?limit=500&v=2` 200 / 23,270-row first miss. Evidence: `artifacts/dependencies-{before,after,hit}-*.json`, `artifacts/dependency-production-{after,hit}.txt`, `artifacts/dependency-health-probes.json`. No artificial production play/correction was inserted during verification.

### Follow-up and operational limits

The existing daily heartbeat was updated to monitor Phase 1E, complete UTC days, rows written as well as reads, counter/storage growth, hit/miss classes and regression signals. Include BACKGROUND reads in reconciliation but exclude their invocations from HTTP request counts. Library metadata, rules and snapshots can still create justified wider invalidations. Current All time can still be expensive after real listening changes; wait for measured workloads before considering aggregates.

Persisting valid historical entries trades storage for avoided calculations. Entries are overwritten when the same key changes revision, but distinct date/parameter keys accumulate; monitor `dependency_cache` size and D1 storage before introducing an eviction policy. Each play insertion/deletion writes three small counters; meaningful updates touch old and new range counters. Account-level billing and writes must be measured separately from HTTP row telemetry.

This rollout is backend-only and is immediately used by web/iOS network requests to the same Worker. It does not publish the local frontend persistent-cache patch or install an iPhone build. The configured Sites access blocker and client publication status remain unchanged. No full-day saving or Free qualification is claimed until enough complete UTC days after deployment have been measured.


## 2026-10-26 UTC checkpoint and metadata serialization correction

At this checkpoint Phase 1E was still production Worker `4d2a35cd-9166-4f23-ada9-123bc0e0ca6a`, confirmed deployed October 25 at **16:42:36 UTC**. October 26 had not closed, so there was no fully post-deployment UTC day. October 25's total includes the prior Worker, rollout probes and new-schema cache warming; October 26 figures below are a **partial-day sample**, not a daily result or an isolated causal estimate.

| UTC day | Metered reads | Metered writes | HTTP requests | Cron runs |
| --- | ---: | ---: | ---: | ---: |
| October 25, complete but mixed rollout | 20,636,582 | 38,847 | 5,546 | 18 |
| October 26, partial sample | 23,080,065 | 67,434 | 1,973 | 11 |

Route sums reconcile exactly to these read totals and HTTP counts. There were 42 BACKGROUND invocations October 25 and 33 October 26; include their reads/writes but exclude them from HTTP requests. Route write sums are 27,671 and 63,422 respectively; adding the meter's two instrumentation writes per HTTP/background invocation yields the daily totals. This remains internal accounting, not independent Cloudflare billing reconciliation.

October 26 cache states: miss 20,367,062 rows / 354 HTTP requests; hit 6,669 / 919; bypass 2,680,230 / 646 HTTP plus 33 background; error 26,104 / 54 HTTP. Main misses were scoped song-rank history (6,036,266 rows / 53), song history (3,832,697 / 22), and In Flames detail (3,010,719 / 11). POST sync contributed 1,181,415 rows over 37 calls. The native-library import route had ten calls, 530,512 reads and **61,288 writes**. Stored dependency cache size was 150 entries / 12,602,772 payload bytes (not total allocated database storage). Play counters showed 45 increments across only two day buckets, plus five board increments; no rule/snapshot mutation counters existed yet.

### Evidence of broad library invalidation

`library_generation` rose from 18,328 in the deployment probes to 51,975. The latest stored iOS sync summary at 15:31 UTC reported 3,060 tracks, zero additions/removals, one normal changed track and **3,059 metadata-only changes**. A persisted September Overview cache retained revision `1:21388:0:0`, proving its library dependency had changed while its September play counter had not. Historical Overview/history/Artist probes initially missed but returned JSON identical to the deployment baselines. Therefore these misses cannot be attributed simply to expiration or October plays; library generation changes explain invalidation. We do not possess the prior raw native snapshots needed to classify every metadata-only update as false.

Code inspection found a reproducible avoidable source: the native bridge uses default `JSONEncoder` output, and `planLibraryImport` compared serialized `library_metadata` strings directly. Equivalent JSON objects with differently ordered keys or whitespace were treated as changed tracks, advancing library generation and invalidating statistics/artwork/metadata caches. A controlled **3,060-track** reproduction produced 3,060 metadata updates in the pre-fix planner and zero in the patched planner.

### Deployed correction

Worker **`03522b17-6685-4ae5-94c6-c46f31515a88`** was deployed during this checkpoint (October 26 UTC / October 27 Vietnam). The shared XML/native import planner now compares parsed metadata recursively: object property order and JSON whitespace are ignored; actual scalar values/types, added/removed keys, nulls, array order and length remain significant. Invalid JSON falls back to treating distinct strings as changes. Stored metadata is not rewritten merely to normalize its representation. No schema migration, aggregate, statistical formula, sync schedule, public frontend release or native installation was performed.

Backend typecheck and **21/21** focused library/cache/freshness/usage tests passed. Tests include a full-library reorder reproduction and real changes to nested metadata, types, deletions, arrays and Apple play counts. Production health/data-version returned 200; metadata with the current generation returned 200 / 1,003 rows. All three historical probes remained exact JSON matches and hit the existing persisted entries across deployment at 4/6/9 rows. Artwork returned 200 with a 6,652-row cold miss after prior library invalidation; this is not evidence of a new artwork regression. No real library import was forced solely for verification, so post-fix native-sync savings require subsequent natural observations.

The partial-day error classes were 25 library-metadata requests and 29 unexpected path probes; aggregate data does not record exact statuses. The metadata route legitimately returns 409 when generation changes or the caller supplies an old/missing revision, and a correctly versioned production probe succeeded. Do not claim all 25 errors were confirmed 409 or that functional regression has been excluded globally.

Evidence: `artifacts/usage-2026-10-26-heartbeat.json`, `artifacts/dependency-checkpoint-2026-10-26.json`, `artifacts/dependency-errors-sync-2026-10-26.json`, `artifacts/dependency-library-state-2026-10-26.json`, `artifacts/metadata-reorder-before-after.json`, `artifacts/metadata-semantic-tests-2026-10-26.txt`, `artifacts/dependency-production-metadata-fix-2026-10-26.txt`, `artifacts/metadata-fix-health-2026-10-26.json`.

Keep Workers Paid. This correction removes demonstrated false updates; it does not eliminate legitimate broad invalidation from real track-field changes. In particular, the latest sync's one other changed track could still invalidate library-dependent statistics. Monitor generation growth, metadata-only change counts, actual writes and hot routes after the new deployment before claiming a daily reduction or introducing further cache dependencies/aggregates. The monitor now follows this Worker while retaining all previous Free gates and frontend publication caveats.


## 2026-10-27 UTC checkpoint: first partial day after metadata correction

Deployment history confirms the metadata fix `03522b17-6685-4ae5-94c6-c46f31515a88` went live **October 26 at 17:25:41 UTC**. No complete UTC day after that deployment has closed at this checkpoint. Production is now **`0233f766-f132-464b-a85f-b7d564ac6f10`**, deployed October 27 at **03:24:07 UTC**, after several deployments outside this monitoring run. Their changes have not been independently attributed here; do not present this day's totals as an isolated experiment for the metadata fix.

| UTC day / sample | Reads | Writes | HTTP requests | Cron runs |
| --- | ---: | ---: | ---: | ---: |
| October 26, complete, mixed pre/post correction | 28,389,596 | 69,132 | 2,620 | 12 |
| October 27, partial initial `/usage` sample | 25,287,890 | 15,382 | 5,469 | 11 |

October 26 route reads reconcile exactly including 34 BACKGROUND invocations. Route writes total 63,824; adding two instrumentation rows for each of 2,620 HTTP plus 34 background invocations gives 69,132. A slightly later October 27 route snapshot totals 25,288,149 reads, 5,471 HTTP and 34 background invocations; its 4,376 route writes plus 11,010 instrumentation writes yield 15,386. The small differences from the earlier `/usage` sample are collection-time differences. This is internal meter reconciliation, not independent Cloudflare billing. No billing-plan change was made.

### Native import and cache observations

Seven naturally occurring October 27 native-library sync calls used **328,706 reads / 164 writes**, with no recorded errors. October 26 closed with 12 calls / 624,394 reads / 61,319 writes (mostly before the fix). This is encouraging preliminary evidence against continued full-library metadata rewrites, not a normalized daily saving or proof that every earlier metadata-only change was false. The latest stored sync summary (14:19:20 UTC) reports 3,060 tracks, zero added/missing, 27 changed and one metadata-only change. `library_generation` is **52,020**, only 45 above the prior checkpoint's 51,975; real changes still invalidate broad library dependencies.

`dependency_cache` contains **279 entries / 16,628,726 payload bytes**, versus 150 / 12,602,772 previously. These are body bytes, not total allocated database size. Oldest/newest creation timestamps at the SQL snapshot were October 25 16:45:45 and October 27 16:03:40 UTC. Growing distinct keys warrants continued observation; it is not a reason to expire valid history merely by age.

A bounded correctly versioned metadata probe returned 200 at four rows; health and generation probes also returned 200. The September Overview probe missed at 7,079 rows, then hit at four rows with `x-cache-policy: dependencies` and `x-cache-created-at: 2026-10-27 16:08:02`. The intervening library generation change is a valid invalidation explanation; this does not show time-based expiration or unrelated October plays invalidating September. No production mutation/native sync was forced. Existing mutation tests remain the evidence for correction/delete/relink/rules/snapshot behavior; this monitoring run did not repeat destructive production scenarios.

### Read workload and error caveats

The initial October 27 sample still shows substantial reads: POST `/sync` 168 calls / 5,710,681 rows; scoped `/history/song-ranks` misses 122 / 3,771,415; In Flames detail misses 11 / 2,872,764; `/history/songs` misses 19 / 2,060,560. Caller identities/triggers are not recorded in route aggregates, so the sync increase cannot be attributed to a particular client or automatic trigger from these numbers alone. Investigate if sustained over the next complete day before changing sync semantics.

A later targeted route snapshot recorded `/sync` 170 / 5,746,750, song-rank misses 124 / 3,777,065, and current song-history misses 20 / 2,123,936. Artwork remained cheap: one miss / 6,652 rows plus 21 hits / 84 rows. No October 27 Artist All time or Overview All time request class was present in that targeted snapshot; absence of calls is not a measured saving. October 26's largest requested history classes were song-rank misses 7,353,336 rows and song-history misses 4,467,191; current Artist All time misses 594,804 and Overview All time misses 580,693.

The October 27 route snapshot recorded 141 error responses, including 123 metadata-page calls and 18 discovery/unexpected-path calls. Aggregate telemetry cannot identify their statuses or exact causes. A fresh generation-aware metadata probe succeeded; the route's deliberate 409 revision-mismatch behavior means these counts alone do not establish a new functional regression. Do not label every recorded metadata error a confirmed 409.

No runtime changes, deployment, migration or additional test run was needed for this read-only checkpoint. Wait for a complete post-correction UTC day before claiming daily improvements or selecting further implementation. Keep Workers Paid; no aggregate, `play_track_total`, budget guard or downgrade. Public frontend cache publication and native installation remain unverified; the Sites blocker has not been confirmed resolved.

Evidence: `artifacts/dependencies-deployments-2026-10-27.json`, `artifacts/usage-2026-10-27-heartbeat.json`, `artifacts/data-version-2026-10-27.json`, `artifacts/dependency-checkpoint-2026-10-27.json`, `artifacts/dependency-routes-2026-10-27.json`, `artifacts/dependency-health-2026-10-27.json`.
## 2026-10-29 Phase 1F: dependency-scoped native-library invalidation

Worker **`69a5bdf1-98f9-42f9-adb7-e4cf236307ab`** was deployed at **2026-10-29 01:47:44 UTC** with migration **`0021_library_dependency_domains_and_error_telemetry.sql`**. This follows the event-driven/incremental iOS rollout and targets the remaining case where one real but statistically irrelevant library field change advanced the broad library generation and invalidated every audited statistic.

The broad `library_generation` is intentionally retained for iOS metadata paging and its 409 consistency guard. Statistics now use smaller counters:

| Revision | Fields that advance it | Consumers |
| --- | --- | --- |
| `library-core` | insert/delete; title, artist/album grouping, genre, duration, year/date added, comments, historical baseline, IDs, library membership and ranking weights | all audited statistics, discovery/search and artwork track mapping |
| `library-activity` | `last_played` | song detail/history and discovery |
| `library-ratings` | `my_rating` | ratings and discovery |
| full `library_generation` | every track mutation, including Apple counts/PID/metadata | `/library/tracks`, native metadata paging and consistency protocol |

Consequently, `apple_plays`, `apple_skips`, Apple persistent ID and equivalent serialized native metadata no longer invalidate Overview, All time or historical calculations. A real title/album/duration/baseline/eligibility/ranking change still invalidates all affected statistics, and insert/delete remains conservative. Artwork is keyed by artwork generation plus `library-core`; hard statistics resets now preserve stable version `-1` artwork entries. The dependency key schema advanced from v1 to v2, so each distinct response/memo must warm once after deployment. Do not compare those cold reads with the previous schema's warm reads.

Route telemetry now records `status_409`, 4xx, 5xx, `library_changed` and `full_sync_required` separately. `/sync` keys distinguish `caller=manual` from `caller=legacy`; native sync responses label `sync=delta` or `sync=full`. Rows recorded before migration naturally have zero in these new counters and cannot be retrospectively classified.

Backend typecheck passed. The focused dependency/freshness/native-sync/usage group passed **20/20**. The complete backend suite passed **84/86**; the catalog/XML fixture and old history/Overview baseline fixture are the same known failures recorded before Phase 1F. Fresh production probes passed:

- `/health` and dependency-v2 `/data-version` returned 200.
- A deliberate stale five-row metadata page returned 409, `x-error-code: library_changed`, and 8 rows read; telemetry recorded one 409/4xx/library-changed event.
- `/history/songs?asOf=2026-10-28&top=1&months=1` read 38,190 rows on its v2 cold miss and 11 rows on the identical hit; payload size was identical.
- `/artwork` read 6,656 rows on its new-key cold miss and 4 rows on the identical hit.
- New domain counters exist at revision 1. No production library row was changed to test trigger behavior; focused SQLite mutation tests provide that evidence.

Keep Workers Paid. Measure complete UTC days after deployment and distinguish one-time v2 warming from steady state. The monitor should compare native full/delta mix, manual/legacy Last.fm sync, 409 versus 5xx, cache miss/hit rows and domain revision growth. No aggregate, `play_track_total`, budget guard, Free downgrade, public Sites publication or iOS installation was performed.

## 2026-10-30 server audit and complete-bundle repair

Production was healthy at the start of the audit, but the current isolated-patch Worker `920caad8-6710-417f-bf86-fc07a7f089b4` had a concrete bundle regression. `GET /settings/playlist-ranking` returned 500 with `getPlaylistRankingSettings is not defined`, and `GET /settings/song-ranking` returned 500 with `getSongRankingWeight is not defined`. Route telemetry recorded four failed requests for each settings route. The complete TypeScript source already imported both helpers correctly; the regression was specific to the patched production bundle rather than the checked source.

Backend typecheck passed. The focused settings, Last.fm, notification, dependency-cache and baseline group passed **25/25**. The full backend suite passed **89/91**; the catalog/XML fixture and stale history/Overview read-baseline fixture are the same known failures documented before this audit. Worker **`80da5de2-1581-4971-a150-9809e97f73f6`** was deployed at 2026-10-30 06:45:50 UTC from the complete server source with message `Restore complete server bundle after isolated patches`. No migration or production data mutation was performed.

Post-deployment probes returned 200 for health, data-version, playlist-ranking settings, song-ranking settings, Star Up, notifications, baseline preview, September Overview/history and artwork. The repaired settings reads each cost two rows. Star Up hit its dependency cache at 13 rows; notifications cost 24 rows. The baseline preview remained idempotent with zero pending tracks and cost 35,952 rows, acceptable for a manual-only audit action. September Overview/history and artwork had one cold request after today's real revisions, then repeated at **4 / 7 / 4 rows** respectively.

The sampled October 30 UTC total was incomplete and mixed across several deployments: 6,241,185 rows read, 8,329 written and 2,689 HTTP requests at the initial snapshot. Cache-state route telemetry near that sample showed 5,269,623 rows across 151 misses, versus 16,072 rows across 1,663 hits. The largest read classes were song-rank history (1.31M), song history (0.92M), native metadata paging (0.38M), one In Flames detail miss (0.25M), cron (0.22M) and Star Up warming (0.20M). These figures include cache warming and feature verification and are not a steady-state daily result.

The mixed deployment window recorded 16 5xx responses: four Last.fm discovery failures and twelve settings-route failures (playlist-ranking GET/POST plus one song-ranking GET). Current Last.fm metadata and both repaired settings GET probes succeed; aggregate daily telemetry cannot timestamp every failure relative to deployment propagation. Metadata paging recorded 22 `library_changed` 409 responses and zero `full_sync_required`; this is consistent with generation changes during today's native updates rather than a persistent endpoint failure. Four native sync calls were all delta mode; no legacy `/sync`, native full fallback or `/library-change-state` polling appeared in route telemetry. The latest native summary was delta mode with zero changed/removed tracks and a playlist snapshot, and production revisions were library-core 102, activity 22 and ratings 245.

The dependency cache contained 1,014 entries / 52.2 MB of response bodies in a 71.6 MB D1 database. This remains below an immediate storage concern but should be monitored because distinct parameter/date keys accumulate. Keep Workers Paid. Wait for complete UTC days after the repaired Worker before evaluating the Free gate; do not add aggregate tables, `play_track_total`, a real budget guard or downgrade based on this partial mixed day.


## 2026-11-01 server health checkpoint (00:45 UTC / 07:45 Vietnam)

Production deployment listing shows Worker `b078e80c-f967-4eef-8a89-d38aba6eabbe` since 2026-10-31 16:17:23 UTC, deployed outside this audit. Health, revision, both ranking settings (song settings require track_id), correctly versioned metadata, Last.fm metadata, lyrics and artwork probes succeeded. A parameterless song-ranking probe returned the expected song-not-found 404; it is not the prior missing-helper regression. No runtime edits or deployment were performed.

Complete UTC Oct31: 12,898,996 reads, 14,557 writes, 5,088 HTTP requests. Route reads reconcile exactly when 47 BACKGROUND invocations are included; these are excluded from HTTP counts. Oct30 was 15,429,729 reads / 5,868 HTTP, so reads fell 16.4% with a different workload and deployment mix, not a controlled savings measurement. Oct31 had 417 misses consuming 9,575,511 rows (74.2%) and 2,892 hits consuming only 33,074 rows. Largest classes: current song-history misses 2,633,556, library-track next-page misses 1,933,143 plus first pages 523,115, cron 1,363,278, metadata next pages 921,773 plus first pages 134,402, historical song-history misses 555,459. Free daily target remains unmet; keep Paid.

Oct31 recorded four 5xx (one Last.fm discovery and three lyrics), plus 117 metadata library_changed 409s, zero full_sync_required. Initial Nov1 partial sample was 1,409,277 reads / 1,820 writes / 215 HTTP; 13 Last.fm discovery 5xx were present. Retry of Last.fm Jotun returned 200/found; lyrics TR02782 and TR02817 returned found, TR03109 returned 200/not_found. Aggregate telemetry lacks original query parameters, failure timestamps and upstream causes, so these probes do not establish that every failing request is fixed or identify whether timeout/rate limit/provider failure caused them. Correct-generation five-row metadata probe returned 200/8 rows. The conflicts merit observation but do not establish permanent metadata failure.

Native sync is cheap: Oct31 31 delta requests read 2,399 rows and wrote 480; Nov1 one delta read 143/wrote 22 for four uploaded tracks (two changed, two metadata-only). No native full fallback or change-state polling appears in these days; Nov1 has three manual Last.fm sync calls. Last successful Last.fm sync was 00:39:58 UTC. Artwork Oct31 had five hits/20 rows; current hit costs four. September history probe missed at 64,092 rows then hit at eight with dependencies policy; no claim that the miss was invalid or time-driven. Dependency cache holds 1,315 entries / 60,996,779 payload bytes (not allocated DB size).

Evidence: artifacts/server-audit-2026-11-01-{api,routes,extra,probes}.json. These are internal metered rows, not independent billing reconciliation. No aggregate, budget guard, plan downgrade, frontend publication or native install was done in this audit.

## 2026-11-01 native player local-first rank and identity cache

Worker `f48861d3-3a97-452a-9b8a-7805bb2f748d` and migration `0022_library_identity_revision.sql` introduce `/native-player/version` and `/library/identity`. The former checks the exact core/rules/play-date/snapshot dependencies used by the native All time values, excluding `last_played` because native consumes rank/best/plays/minutes rather than history timestamps. Mere calendar passage with no changed included data does not force a payload fetch. The identity revision advances only on track insertion/deletion or ID, Apple PID, title, artist or album changes. Apple counts, skips, rating and serialized metadata do not invalidate the ID map. Existing endpoint contracts and statistics caches remain unchanged.

Stats iOS 2.0 (52) saves the native chart/history fields and identity mapping atomically in Application Support, scoped to the configured server/schema, and restores them before playback UI refresh. Native sync success no longer clears the last good rank dictionary. Foreground, native sync completion, connectivity recovery and coalesced song transitions check revisions; unchanged revisions download no chart/history or library payload. Network unavailability suppresses work and errors retain the previous snapshot. Payloads are replaced only after a second version check confirms no relevant mutation during download. Mapping changes fetch one minimal full ID-map snapshot (not a delta log); listening changes refresh only rank/history, not this map. This replaces native `/library/tracks` pagination and its repeated play aggregation. The legacy route remains available for other consumers. First use still needs one successful online fetch; existing cached WebView screens remain independent.

Production probes: version check 200 / 9 rows; 3,169 minimal identity rows cost 3,172 reads total; wrong revision is rejected at 409 / 2 rows. Consecutive version checks matched. Health, both settings reads, data-version and artwork probes succeeded (artwork hit 4 rows). These per-request costs are measured; no daily savings claim is made yet. The new migration is additive, not an aggregate table. Keep Workers Paid.

The release was built from complete isolated source, preserving deployed album behavior. Module comparison against the downloaded live bundle found only nativePlayerCache, cacheDependencies and index changed, ignoring build-path comments; unrelated pending album-cover source was not published. Backend typecheck and 28 focused tests passed, including revision dependencies, identity deletion and concurrent-mutation rejection. Seven cache/local-first tests passed, including compiled Swift persistence/relaunch/corruption/failure cases, plus 18 rank/player presentation tests. iOS web build, Capacitor sync and signed build passed. CoreDevice confirmed build 52 installed on Min Phone. Device was locked during automatic launch verification, so a live offline/relaunch check and the first on-device snapshot have not been confirmed. No public web publication or account-plan change.

Evidence: artifacts/native-player-cache-production-2026-11-01.json and artifacts/native-player-cache-{backend-tests,client-tests,presentation-tests,deploy}.txt.

### Build 52 on-device verification after unlock (2026-11-01 08:25 Vietnam)

User unlocked Min Phone and opened the app. Launch succeeded. CoreDevice copied `Library/Application Support/Stats/native-player-v1.json` from the app container: 500,065 bytes, schema 1, 915 chart rows, 915 history rows and 3,169 identity rows. We terminated/relaunched Stats, then copied the file again; it was byte-identical. In the bounded before/after route-telemetry window, only `/native-player/version` increased: two calls / 18 rows / zero errors. No `/library/identity`, `/library/tracks` or `/history/songs` request count increased. This verifies successful initial device persistence and relaunch without downloading these payloads again. Airplane-mode UI was not directly exercised; compiled Swift restoration/error tests cover saved-file behavior. Evidence: artifacts/native-player-device-before-relaunch.json, artifacts/native-player-device-after-relaunch.json and artifacts/native-player-device-relaunch-verification.json. No additional deploy was needed.


### 2026-11-01 iOS offline repair (build 53)

Client-only release; no Worker deployment. Missing current ranking payloads are seeded sequentially once while online for offline availability, then reused; saved entries are skipped on later preparation runs. This intentionally adds initial board/history reads on a device without those payloads, not periodic `/history/songs?top=5000` polling from unrelated screens. Menu history uses the same persistent cache. Device file and zero-network VM probes confirm the current boards were saved. See `docs/reports/offline-music-ranking-2026-11-01.md` for counts, timestamp recovery, tests and limits. Do not attribute initial seeding cost to steady-state usage or claim all historical filters are preloaded. Keep Workers Paid.


### 2026-11-01 broader iOS offline preparation (build 54)

Client-only. Missing primary page dependencies are prepared sequentially on startup/online/foreground (29 screen configurations), with no recurring polling and no refresh of valid saved payloads during preparation. The bounded initial seed may increase current reads; distinguish first download from reuse. No aggregate, Worker deployment or Paid-plan change. Native persistent stores now include release/discovery/notification data. Tests pass for synthetic offline rendering and native-file restore; real-device full seeding remains pending because the verification device auto-locked. See `docs/reports/offline-pages-2026-11-01.md` and `artifacts/offline-pages-54-before-seeding.json`; do not claim measured daily savings or 29/29 device coverage yet.


Build 54 verification completed after unlock at 13:50 Vietnam: the app seeded 56 missing payloads once. A copied-device-file probe now renders 29/29 primary configurations with no network calls, superseding the pre-seeding 13/29 checkpoint. Initial preparation reads are intentional one-time offline provisioning, not evidence of steady-state daily savings. See `artifacts/offline-pages-54-device-verification.json`.


A subsequent terminate/relaunch at 13:51 Vietnam retained 139 API/view entries. Preparation completed with `requests: 0`; the new native file again passed 29/29 offline configurations with zero fetch calls. This zero applies to the offline-preparation task and probe, not every unrelated background request in the app. Evidence: `artifacts/offline-pages-54-relaunch-verification.json`.


## 2026-11-01 16:14 UTC heartbeat checkpoint

Production remains Worker `f48861d3-3a97-452a-9b8a-7805bb2f748d`, deployed November 1 at 01:19:56 UTC. No complete UTC day after this latest rollout has closed. October 31 totals are unchanged from the earlier audit (12,898,996 reads / 14,557 writes / 5,088 HTTP); do not repeat them as a new result. November 1 includes native snapshot setup, 56 missing offline-page seed requests, schema upgrades and multiple client builds, so it cannot establish steady-state savings.

The route snapshot has 9,003,193 reads / 7,204 route writes / 1,457 HTTP plus 40 BACKGROUND invocations. Adding two instrumentation writes per invocation gives 10,198 daily writes, matching the subsequent daily-table snapshot exactly. The slightly earlier `/usage` sample was 8,996,208 reads / 10,187 writes / 1,453 HTTP. These are internal meters; direct Wrangler reads and Cloudflare billing are not reconciled independently. Cache misses consumed 7,471,563 rows over 205 requests; hits cost 5,804 rows over 646. Largest classes were current song-history misses (887,735), scoped song-rank misses (846,937), cron (789,120), past artist-hours misses (491,709), and today's explicit-asOf song history (485,713). All Artist All time classes together cost 1,300,759; all Overview scopes 581,184.

Native version checks cost 1,395 rows across 155 calls (nine each). Three identity calls cost 6,346 rows; twelve legacy library-track calls cost 182,036 rows within this mixed day, which does not timestamp callers or prove an ongoing new-client regression. Eight native syncs were all delta (5,218 reads); no change-state polling or legacy `/sync` class appeared, and three manual syncs cost 127,133. Metadata used 232,533 rows across 101 requests; two `library_changed` conflicts and zero `full_sync_required` were recorded. The 13 Last.fm 5xx are unchanged from the earlier 00:45 UTC audit; a correctly parameterized retry returned 200/3 rows. One monitoring probe used `track` instead of required `title`, returning expected 400; that was a probe mistake, not a production regression.

Health and native revision probes succeed. Artwork had a 6,664-row miss followed by a four-row hit; September history had a 64,098-row miss followed by an eight-row dependency-cache hit, created at 16:14:46 UTC. These do not establish that prior invalidations were incorrect: today's relevant mutations/deployments were not isolated. No mutations were forced to test invalidation. Dependency cache has 1,381 entries / 62,695,517 payload bytes, not allocated database size. No runtime change, tests requiring a new build, deployment, native install or plan downgrade occurred in this checkpoint. Keep Workers Paid; no aggregate/budget guard. The existing heartbeat now follows migration 0022 and the native/offline rollout rather than treating Phase 1F alone as the baseline.

Evidence: `artifacts/d1-heartbeat-2026-11-01-{api,probes,routes,extra,deployments}.json`. No new complete-day result or increased 5xx count warrants a notification.


## 2026-11-02 08:50 UTC user-requested server check

Production remains `f48861d3-3a97-452a-9b8a-7805bb2f748d`. Health, revision endpoints, ranking settings, Last.fm Jotun and generation-aware metadata probes all return 200. Artwork hits cost four reads. September song history first missed at 64,110 then hit at eight; relevant intervening mutations were not isolated, so this alone is not evidence of an invalid cache dependency. Initial remote D1 query returned Cloudflare 7403, but D1 info and the subsequent identical read query succeeded; no user login action is currently required.

November 1 UTC closed at 13,398,953 reads / 13,518 writes / 2,793 HTTP, plus 41 background invocations. This day includes rollout and offline provisioning; it is not a full steady-state post-release day. Reads were 3.9% above October 31, despite fewer HTTP calls. Misses consumed 11,190,554 rows; 1,549 hits cost 13,107. The 13 Last.fm 5xx remained unchanged from the prior checkpoint.

November 2 is partial at roughly 08:49 UTC (15:49 Vietnam): route snapshot 10,536,100 reads / 2,510 route writes / 2,672 HTTP plus 30 background calls; 5,404 instrumentation writes give 7,914 total writes. A subsequent daily snapshot is 10,536,203 reads / 7,916 writes / 2,673 HTTP. Route rows reconcile including background and excluding background from HTTP. Misses: 303 calls / 9,198,020 reads (87.3%); hits: 1,705 calls / 14,984 reads. Largest route groups across parameters/states: history/songs 2,789,749 (92 calls), artists/alltime 2,133,486 (93), overview all scopes 1,147,253 (362), summary 383,005, cron 373,904. This is still above the daily Free read gate.

Today has zero recorded 5xx, eight metadata library_changed 409s, zero full_sync_required, no legacy sync/change-state polling. Current-generation metadata succeeds at eight rows. All 21 native imports are delta, costing only 1,661 reads / 338 writes; latest summary uploads two metadata-only tracks, no additions/removals and a playlist snapshot. Native version has 129 calls / 1,287 reads; no library/identity requests appear today. One manual Last.fm sync cost 63,550 rows. These show native delta imports are not the dominant read source; telemetry does not identify every frontend caller or the exact invalidation cause for each statistics miss.

Cloudflare D1 info reports 18,024,234 reads / 17,477 writes over its rolling 24h window and 86,921,216 allocated bytes. That window is not aligned to UTC daily telemetry and is not an exact billing reconciliation. Persistent dependency cache: 1,532 entries / 67,234,478 body bytes. Keep Workers Paid; no code changes/deployment/aggregate/budget guard/downgrade during this read-only check. Evidence: artifacts/server-check-2026-11-02-{deployments,db,d1-info,api,sync,metadata}.json.


## November 2 heartbeat, completed 2026-11-02 23:34 UTC / November 3 Vietnam

Production remains `f48861d3-3a97-452a-9b8a-7805bb2f748d`. The monitoring run completed later than its scheduled 16:00 UTC trigger; these readings are from 23:34 UTC and November 2 is still incomplete. No full UTC day after the November 1 01:19:56 deployment has closed. November 1 final values are unchanged from the user-requested check.

November 2 route/daily snapshots reconcile at 15,693,137 reads / 10,957 writes / 3,833 HTTP plus 36 background invocations (12 cron); route writes 3,219 plus 7,738 instrumentation writes. Misses: 446 calls / 13,405,252 reads (85.4%); hits: 2,337 calls / 20,758 reads. Largest combined route groups: song history 3,587,054, Artist All time 3,151,954, Overview 1,915,379, cron 950,372. This continues the already-reported high-read pattern, not a new Free qualification or controlled savings result.

No 5xx today; 13 library_changed metadata conflicts, zero full_sync_required, one additional settings/song-ranking 4xx with aggregate telemetry insufficient to identify its parameter/cause. All 22 native syncs are delta and use 1,695 reads; native version checks cost 1,967 reads over 197 calls; no identity download, legacy sync or change-state polling class appears. Health, native version, usage and Last.fm probes return 200. Artwork had a 6,665-row miss during this probe; no mutation timing evidence establishes that this invalidation is erroneous. No deliberate mutations or forced cache resets were made.

Dependency cache has 1,586 entries / 69,071,734 payload bytes; Cloudflare allocated DB size is 89,260,032 bytes. Cloudflare rolling 24h info reports 15,337,855 reads / 11,000 writes; do not equate that rolling interval with UTC accounting. Initial direct D1 query returned 7403 again, then info and identical query succeeded, so there is no current authentication blocker requiring user action.

No code changes/deployment/native install or plan changes. Keep Paid, no aggregate or budget guard. Wait for a complete post-rollout UTC day; no new 5xx, completed-day measurement or other actionable change warrants another user notification. Evidence: artifacts/d1-heartbeat-2026-11-02-{deployments,db,info,api}.json.


## 2026-11-03 heartbeat: first complete post-rollout day and new deployment

November 2 UTC is now complete and entirely after Worker f48861d3 deployment: **16,334,913 reads / 11,224 writes / 3,935 HTTP**, plus 36 BACKGROUND invocations. All route reads reconcile; 3,282 route writes plus two instrumentation writes per 3,971 total invocations equals 11,224. Misses consumed 14,003,115 reads (85.7%) over 461 calls; 2,389 hits cost 21,234. Top combined route groups: song history 3,834,059; Artist All time 3,471,310; Overview all scopes 1,915,399; cron 950,372. This complete day fails the 5M Free gate by 3.27x. It is a post-deployment observation, not a controlled before/after experiment or proof that every miss is unnecessary. No 5xx; 13 metadata library_changed conflicts and one settings 4xx, no full_sync_required. All 23 native syncs were delta, costing 1,911 reads. Native version checks: 205 calls / 2,047 reads; no library identity/tracks downloads or legacy sync/change-state polling.

Production deployment listing shows **e7bf3f88-9d11-4c47-9ac0-8fc3aa8deafd since November 3 04:00:09 UTC**, deployed outside this monitor without a descriptive annotation. Its code diff has not been independently attributed. November 3 partial collection at about 16:05 UTC is 17,323,210 reads / 58,099 writes / 3,065 HTTP plus 34 background invocations; route writes 51,901 plus instrumentation 6,198 reconcile. Misses consume 15,464,829 reads (89.3%). This is a mixed deployment/day/library-mutation window; do not attribute it solely to f48861d3 or compare its partial daily volume directly with a full day.

A material change is **three full native syncs** (182,584 reads / 44,208 route writes), alongside 28 successful delta syncs (2,850 reads / 694 writes) and two delta 409 full_sync_required responses. Daily aggregates do not pair those fallback errors with specific full syncs or establish the reason for the third full upload. Seven identity fetches cost 22,214 reads. Latest native summary at 16:04:46 UTC is delta again, one metadata-only track, zero added/removed, with 3,021 tracks reported; earlier Nov2 summary had 3,062, indicating the source snapshot changed, not proving a sync defect. No full sync was forced for monitoring. Today records zero 5xx, four metadata revision conflicts; other 4xx include unsupported paths/scans and song/settings reads and are not treated as 5xx.

Live health, usage, native version, both ranking settings, Last.fm Jotun and current-generation metadata succeed. Native version costs 11 rows; metadata five-row probe costs eight. Artwork went 6,668-row miss to four-row hit. Live DB trigger inspection confirms core/identity/activity/rating separation remains installed: passive Apple counters/serialized metadata are absent from core trigger, last_played updates activity, rating updates ratings; this verifies trigger definitions, not every deployed route dependency or a destructive mutation test. No claim that all misses are resolved or invalid.

Cache: 1,737 entries / 72,251,810 payload bytes; D1 allocated 91,750,400 bytes. Cloudflare rolling-24h info: 18,543,162 reads / 58,472 writes, not UTC billing reconciliation. No monitor code changes, deployment, frontend publication, iOS install, aggregate, budget guard or downgrade. Keep Paid; retain Nov2 as a completed baseline and investigate repeated full-sync behavior before implementing a speculative fix. Monitor prompt updated for the observed new production version and mixed Nov3 window. Evidence: artifacts/d1-heartbeat-2026-11-03-{deployments,db,info,state,api}.json.


## November 4 heartbeat, completed November 5 2026: playlist write-loop incident

Nov3 UTC closed at 19,191,083 reads / 59,907 writes / 3,429 HTTP plus 35 background calls. It remains a mixed external-deployment day. Nov4 UTC closed at **18,591,803 reads / 1,300,841 writes / 340,451 HTTP plus 34 background invocations**. Route reads reconcile exactly; 619,871 route writes + 680,970 instrumentation writes = 1,300,841. These are application counters, not independently reconciled Cloudflare billing. Misses used 15,060,436 rows across 551 requests (81.0% of reads), while 2,945 hits used 30,595 rows. The Free read gate still fails; the request incident is not the only source of read cost.

The exceptional load was **304,319 POST /settings/playlist-ranking** calls on Nov4: 907,502 reads and 597,728 route writes, plus 608,638 instrumentation writes. At initial inspection the route was already above 253,000 calls. Sources showed feedback paths: POST history responses re-entered merge/save; limited and full playlist views persisted different-sized snapshots; and saving during render let a history notification trigger another write from another mounted view with different inputs. Tests reproduced response echo and limit-dependent writes. The fix saves the complete eligible history before slicing displayed rows, only imports remote history on GET, and moves screen persistence into input-dependent effects that do not depend on history badge notifications. Visible limits and ranking formulas are unchanged; real library/exclusion changes still save history, and history notifications still redraw badges.

Initial production was an externally deployed Worker 95569ff1-a245-4b95-b98a-b6a72a1a1762 (Nov4 00:56:46 UTC). Monitor downloaded that exact live bundle, changed only the playlist save equality guard and POST acknowledgement, and deployed **9bbcbb71-8c0e-4845-a960-ebfc112da239 at Nov4 16:14:36 UTC**. Identical normalized settings retain updatedAt and do not rewrite settings. POST acknowledgements omit history to avoid old-client response feedback; GET still returns complete saved history. No migration, cache TTL, rank formula, aggregate, budget guard or plan downgrade. Both backend source copies contain the same fix.

Server mitigation alone did not stop existing render loops: after deployment the counter rose about 5.7/s. When work resumed on Nov5, the installed Mac bundle already included the first client fixes from an intervening build; requests still rose roughly 2–3/s, including during a 33-second interval with Mac app closed. This proves closing Mac alone did not stop the traffic, not the precise identity of every remaining caller. After the final render/effect fix, the installed Mac active bundle app-BVLmGtjk.js was verified to contain all changes and its signature passed. That installation/update occurred outside the monitor's attempted isolated patch; the patch aborted before mutation because the new bundle already contained the changes. The preview was explicitly reloaded and displayed Today data successfully. Do not claim an iOS install or public Sites publication: neither was performed or verified here.

At **Nov5 01:46:22–01:48:14 UTC**, POST counter remained **7,444**, with unchanged reads/writes: zero such requests over 112 seconds, compared with 2–6/s in earlier windows. This is evidence of short-window containment, not full-day savings or proof that every old client is repaired. Continue monitoring this route first. The retained history has two periods. Health, native-version, usage and playlist settings probes return 200; a song-ranking probe without required track_id returned expected 404, corrected with TR03159. Nov4 had one Last.fm 5xx, four metadata revision conflicts, no full_sync_required; one native full import and eleven delta imports were recorded at the initial partial-day checkpoint, not asserted as closed-day totals.

Validation: 12 backend tests and backend typecheck passed; final 23 focused client tests passed, including different display limits, POST echo and history-render versus true-input changes; web build passed. Installed Mac bundle content and code signature verified; no physical iPhone test. Evidence: artifacts/d1-heartbeat-2026-11-04-*.json, artifacts/playlist-loop-*.json, playlist-loop-live-bundle.diff and test/build text logs. Automation updated to follow the incident and maintain prior revision-domain/native/offline gates. Keep Workers Paid.

Final extension: at Nov5 01:50:25 UTC the playlist POST counter was still 7,444 with unchanged reads/writes, extending the zero-request window to 243 seconds (4m03s). Correctly parameterized song-ranking probe returned 200; Mac app is running and signature verification passed.


## November 5 2026 heartbeat: recurrence evidence and scoped cross-tab repair

Production remains Worker `9bbcbb71-8c0e-4845-a960-ebfc112da239` (Nov4 16:14:36 UTC). Nov4 final totals remain the previously reported mixed incident/deployment day; no complete UTC day after the Nov5 client repair exists yet. Nov2 remains a valid completed baseline, not a nonexistent observation.

At initial Nov5 collection (about 15:58 UTC), internal daily/route accounting reconciles: **5,470,970 reads / 92,999 writes / 30,630 HTTP plus 33 background invocations**. Route writes 31,673 plus 61,326 instrumentation writes give total writes. 161 misses consumed 3,961,913 reads (72.4%); 1,666 hits used 17,073. Notable combined groups: history/songs 576,716; history/song-ranks 115,532; artists/alltime 510,362; overview scope=all 294,015; artwork 13,352. Paged metadata offset=next used 646,726 rows, cron 460,467. The partial day's reads already exceed 5M; do not claim Free qualification or compare this partial volume directly to full-day totals as a savings percentage.

**POST playlist settings reached 19,385**, versus 7,444 at the morning checkpoint, an increase of 11,941. GET library/playlists reached 8,208 requests, though each is cheap (two rows). Thus the earlier four quiet minutes did not prove all callers repaired. During the beginning of this heartbeat the POST counter stayed 19,385 (15:59:01 and 16:00:32). Daily telemetry does not identify which caller caused the intervening burst or when it occurred. No forced writes or data resets were used to diagnose it.

Source review found a further concrete defect: four playlist listeners treated every cross-tab `storage` event as changed keyword/exclusion settings, including API/artwork/history cache writes. That could invalidate and reload the playlist snapshot and recreate ranking inputs repeatedly across tabs. Added `playlistSettingEventAffects` to filter by the relevant localStorage key (or `clear`), preserving actual same-tab setting events and excluding sessionStorage. Applied to the Today/shared ranking hook and playlist screen/snapshot hook. This fixes a demonstrated invalidation path; the daily counts alone do not establish that it explains every additional request.

Validation: **27 focused client tests passed**, including execution of the real four listener callbacks with thousands of unrelated events producing zero refresh effects; relevant keyword/exclusion changes, clear and custom events still update. Web build passed. Twelve relevant backend tests passed (initial root-directory invocation was wrong; rerun from server passed). No backend source change or Worker deploy this heartbeat. Health, usage, native-version, both correctly parameterized ranking settings and correct-generation metadata probes return 200; artwork repeat probes both hit. No TTL/freshness/rank formula change, aggregate or budget guard.

Installed Mac app was patched in isolation: one helper and four listener callbacks in its then-current `assets/app-CeAapF7Q.js`, SHA256 `c561b75489f1957ee4770b9d6a5f2f973e468b0024ee392643b970b1c1dce687`; native binary and unrelated installed JS preserved. Original bundle/HTML saved under `/tmp/d1-nov5-mac-backup`. Kept the original chunk filename so lazy imports resolve consistently, verified JS syntax, re-signed ad hoc and verified signature. App restarted and accessibility inspection confirmed Today, populated Loved playlist and Best album content. No playback command was issued. Source and local build are updated; **no iOS install, public Site publish or public-web reload was performed/verified**. Do not infer those clients are repaired. At 16:08:58 UTC after restart POST count was 19,391 (+6) and playlist GET 8,209 (+1), without evidence of a continuous high-rate storm in this window. Continue checking, not declaring long-term containment.

Zero recorded 5xx; three metadata library_changed 409s, zero full_sync_required. Both native imports are delta, together 1,073 reads/72 route writes; latest summary 11:28:48 UTC has one changed track, no metadata-only changes, 3,062 tracks and 389 playlists. No native identity download, legacy sync or change-state polling route appeared. Live revision triggers retain core/activity/ratings/identity separation; this is definition inspection, not an intentional production mutation test. library_generation=65197. Persistent cache 2,111 entries / 83,774,304 payload bytes; allocated D1 104,493,056 bytes. Cloudflare rolling 24h reports 7,907,828 reads/335,921 writes, a different interval and not UTC billing reconciliation.

Keep Workers Paid and monitor recurrence before further changes. Automation refreshed with current deployment, incident counters, client fix and unverified-client caveats. Evidence: artifacts/d1-heartbeat-2026-11-05-{deployments,db,info,api,state,probes,rate1,rate-final,mac-patch}.json and client/backend/build logs.

Final rate sample: [{"sampled_at": "2026-11-05 16:12:13", "route_key": "GET /library/playlists", "requests": 8209}, {"sampled_at": "2026-11-05 16:12:13", "route_key": "POST /settings/playlist-ranking", "requests": 19391}]; compare with 16:08:58 sample, not a full-day savings estimate.

## 2026-11-07 heartbeat — first complete day after playlist storage-event fix

Production still serves Worker `9bbcbb71-8c0e-4845-a960-ebfc112da239` (Nov4 16:14:36 UTC); no deployment outside monitoring was found. Nov6 is now a complete UTC day after the Nov5 Mac client fix. Do not continue describing the post-fix period as lacking a complete day.

| UTC day | Internal reads | Internal writes | HTTP requests |
|---|---:|---:|---:|
| Nov5 (mixed pre/post client fix) | 6,338,217 | 93,506 | 30,826 |
| Nov6 (complete post-fix day) | 2,318,843 | 4,600 | 1,317 |

Nov6 route totals reconcile exactly: 39 BACKGROUND invocations are included in reads/writes but excluded from HTTP; 1,888 route writes plus 2,712 instrumentation writes equal 4,600. Reads are 85.8% below Nov2's 16,334,913 baseline and 63.4% below mixed Nov5. This is an observed daily reduction, not an isolated causal savings estimate: request volume and route mix also changed, and Nov6 had no Overview All time requests. Cloudflare D1 info reports a different rolling 24-hour window of 3,064,179 reads / 4,380 writes, not an independent UTC-day billing reconciliation.

The previous request storm did not recur at the prior daily scale: POST `/settings/playlist-ranking` fell from 19,398 on Nov5 to 49 on Nov6 (145 reads / 94 route writes); GET `/library/playlists` fell from 8,213 to 20 (40 reads). Both declined about 99.75%. This supports containment on active traffic, not proof that all clients were updated. iOS and public Sites still have no verified installation/publication of these client fixes.

Nov6 had 71 misses consuming 1,155,087 reads (49.8% of total), and 542 hits consuming 6,707. Cache hit ratio among hit/miss requests is 88.4%, not among all requests. Main costs:

| Route/group | Reads |
|---|---:|
| BACKGROUND cron | 725,641 |
| `/history/songs` | 312,008 |
| `/library/metadata`, all pages/errors | 292,691 |
| In Flames artist detail (one miss) | 249,061 |
| `/artists/alltime`, all sorts | 142,739 |
| `/history/song-ranks` | 105,005 |
| `/artwork` | 13,394 |
| `/native-player/version` | 130 |

There were zero 5xx and zero full_sync_required. Nine metadata library_changed 409s remain; current generation 65,201 with a five-row page returns 200 / 8 reads. Four song-ranking 4xx and one song-detail 4xx were recorded; daily aggregates lack their original parameters/caller, so no cause or fixed-client claim is inferred. The valid TR03159 settings read currently succeeds. Unrelated `.env` scan paths returned 4xx. One native import was delta, costing 261 reads / 23 writes; latest source summary has four uploaded tracks, three changed, one metadata_changed, no removal and 388 playlists. No native full imports, identity downloads, legacy POST /sync or library-change-state polling appeared.

Live SQL trigger definitions retain core/activity/ratings/identity separation. Core remains 579, ratings 257 and identity 12,206 since Nov5; activity rose 264 to 267, consistent with last-played updates without core invalidation. Library generation remains independently broad. Health, usage, settings, native version and metadata probes passed. Native version now costs 13 rows, matching Nov6's ten checks / 130 reads; do not reuse the old nine-row estimate. Artwork probe missed at 6,669 then hit at 4; September song history missed at 64,169 then hit at 8 with policy `dependencies` and created_at `2026-11-07 00:57:38`. These bounded probes confirm current operation, not historical persistence across every mutation; the first miss's cause is not attributable from daily telemetry, and no forced mutation was performed. Their costs belong to Nov7, not Nov6.

Dependency cache contains 2,228 entries / 89,417,177 response-body bytes; allocated D1 size is 111,124,480 bytes. Nov7 initial partial snapshot was 851,131 reads / 1,229 writes / 86 HTTP plus 27 BACKGROUND, not a daily projection.

Decision: keep Workers Paid. Nov6 is below 5M but above the ordinary-day 1.5M target; one day does not satisfy the seven-day/weekend, headroom and billing gates. Observe more days before choosing another optimization. No runtime edits, new tests/build, Worker deployment, iOS install, public publication, aggregate, play_track_total or budget guard was performed. Evidence: `artifacts/d1-heartbeat-2026-11-07-{deployments,db,analysis,info,api,triggers,history-probes}.json`.

## 2026-11-07 heartbeat completed November 8 — read budget exceeded again

This run crossed into Nov8 UTC. The initial Nov7 snapshot (9,057,142 reads / 7,536 writes / 2,555 HTTP + 41 BACKGROUND) was partial; the final read collected after Nov7 closed supersedes it. Worker remains `9bbcbb71-8c0e-4845-a960-ebfc112da239`; no new deployment found.

**Complete Nov7 UTC:** 9,451,771 internal reads / 7,769 writes / 2,567 HTTP plus 43 BACKGROUND invocations. Route reads reconcile exactly; 2,549 route writes + 5,220 instrumentation writes reconcile writes. Nov6 remains 2,318,843 reads. The two complete post-client-fix days average 5,885,307 reads/day; Nov7 is 1.89x the 5M ceiling and fails the seven-day/headroom gate. This is workload-dependent, not proof that the Nov5 fixes stopped working. Nov7 has 334 misses / 7,388,555 reads (78.2%) and 1,145 hits / 14,819 reads. Hit ratio among hit/miss requests is 77.4%. Nov6 had 71 misses and fewer HTTP requests.

| Nov7 route/group | Requests | Reads |
|---|---:|---:|
| Song history, current and historical | 47 | 1,385,188 |
| BACKGROUND cron | 18 | 1,155,835 |
| Artist All time | 27 | 972,958 |
| Sopor Aeternus detail misses | 4 | 808,461 |
| Library metadata, including conflicts | 221 | 487,218 |
| Overview All time | 2 | 294,103 |
| Song-rank history | 173 | 286,761 |
| Artwork | 5 | 20,014 |
| Native version | 60 | 832 |

The playlist storm remains contained at the observed daily scale: POST settings 54 requests / 162 reads / 108 route writes; GET library/playlists 23 / 46 reads. All eight native imports are delta (341 reads / 122 writes), zero full_sync_required, no identity download or legacy POST /sync. Latest source summary at Nov7 10:31:55 is zero delta tracks with a playlist snapshot; zero changed tracks does not establish an unnecessary request because playlist membership can change independently. No 5xx; 16 metadata library_changed conflicts. Correct-generation metadata probe succeeds at 8 rows. Scanner .env paths returned cheap 4xx.

Core revision remains 579 and identity 12,206. Activity increased from 267 to 268 in the evening snapshot and 273 at the later inspection; ratings rose 257 to 258. Thus there is no evidence of a new broad core invalidation storm. Song-history dependency policy still includes library-activity, and September history was recomputed since the morning probe. Source inspection finds scopedSongHistory explicitly reads tracks.last_played; the full songHistory query instead derives lastPlayedAt from plays, so the full-history activity dependency is a candidate for a separate exact-live-bundle audit. Do not remove dependencies from all history routes or claim all misses originate from it: ranking snapshots, playback revisions, parameter variants and legitimate new activity remain relevant, and this run did not isolate each miss's cause. No speculative dependency change was deployed.

Read-only health, usage and native-version probes passed. September history and artwork probes returned 200/miss in windows separated by real data revisions; these were not consecutive same-revision hit checks. Later stored September history has revision `1:579:273:0:0:300`, created `2026-11-08 04:18:32`. The older cached artwork key used artwork_generation225 while a later settings query returned236; this provides a legitimate invalidation signal but does not attribute all artwork changes. Initial D1 revision query returned7403 and the retry succeeded; no user login action is needed. Cache reached2,404 entries /95,081,390 payload bytes at the final snapshot. Earlier D1 info showed113,565,696 allocated bytes and rolling24h9,384,728 reads /7,733 writes; this is not UTC billing reconciliation. Nov8 partial2,525,526 reads /2,337 writes /291HTTP is not a complete-day forecast.

Decision: keep Paid, continue attribution and measurement, prioritize the exact live full-history activity dependency audit before considering aggregates. No runtime change/deploy/install, no aggregate/play_track_total/budget guard or Free downgrade. iOS/public Sites receipt of Nov5 client fixes remains unverified. Evidence: `artifacts/d1-heartbeat-2026-11-07-evening-*.json` and `artifacts/d1-heartbeat-2026-11-08-{deployments,db}.json`. No tests/build were needed for this read-only checkpoint.

## 2026-11-09 — full song history native-activity dependency corrected

Audited the exact running Worker9bbcbb71 bundle downloaded from Cloudflare, not merely local source. The production full `songHistory()` derives `lastPlayedAt` from `plays`; its chart, snapshot and fallback ranking queries do not read `tracks.last_played`. Nevertheless requestDependencies included library-activity for both full and scoped song history. Scoped song history actually reads native last_played and must retain that dependency. This proves one unnecessary full-history invalidation path, not the cause of every history miss.

Changed one condition in the exact deployed bundle: only `/history/song-ranks` in the shared history branch depends on libraryActivity. `/song/:id` and discovery retain native activity dependence. Full `/history/songs` retains plays through asOf, core metadata/ranking/rules and snapshots, with no TTL or freshness delay. Local canonical source and focused tests were updated; the old duplicate backend path is absent in the current workspace.

Validation: 19 cache/dependency/freshness tests and backend typecheck passed. A separate test executed the actual patched production bundle against migrated SQLite: native last_played changed the scoped payload/revision, full history remained byte-equivalent and hit cache, out-of-period plays retained the full-history cache, while in-period plays, duration/core metadata and rank snapshots invalidated it. Existing dependency tests cover matching/date moves/deletion/rules. No production data was mutated to test invalidation.

Deployed Worker `4776fce5-55be-4c60-a97f-6c85ff820156` at **2026-11-09 00:42:11 UTC**, with an immediate pre-deploy check that production was still9bbcbb71. The isolated bundle diff changes one condition, preserving unrelated production features. Health, usage, both settings endpoints and September history return200. History payload SHA256 before and after is identical (`a290e869a65eef569a24946358caaa4d72898729ad5ee9f8263ec2c0e360d85b`,80,878bytes). One post-change cold calculation read64,228 rows, the next hit7rows under dependency policy, created00:42:27UTC. The revision signature changes once, so each full-history key may incur a justified initial miss. Do not claim measured daily savings until complete post-rollout days; Nov9 is mixed.

**Complete Nov8 UTC before this deployment:**4,855,777 reads/4,239writes/752HTTP +41BACKGROUND. Exact reconciliation:2,653 route writes+1,586instrumentation. Misses161/3,519,106reads (72.5%); hits272/3,665reads. Main groups: cron1,110,643; Artist All time991,188; full song history936,022; scoped song-ranks163,053; metadata63,124; artwork6,668; native version1,216. No Overview All time or identity downloads. PlaylistPOST11/33reads, GETlibraryplaylists0: no request-storm recurrence at daily scale. Six native delta imports1,282reads/167writes, zero full_sync_required/5xx and five metadata conflicts. No legacy POST/sync. Core579/identity12206 stay stable, activity295/ratings258.

Nov6–8 average5,542,130reads/day; Nov8 itself is below5M but exceeds4Mheadroom gate and leaves little margin. Keep Paid. Cache2,474entries/97,651,797payloadbytes; allocatedD1size119,119,872bytes. Cloudflare rolling24h4,511,214reads/3,573writes is a different window, not UTCbilling reconciliation. No aggregate/play_track_total/budget guard, frontend publication or iOS install. Client Nov5 fixes on iOS/Sites remain unverified.

Evidence: `artifacts/d1-heartbeat-2026-11-09-{deployments,db,analysis,info,usage}.json`; `artifacts/d1-history-activity-2026-11-09-*` includes exact live source, one-line diff, reproducible live test, source tests/typecheck, deployment log, before/after hashes and deployment confirmation. Monitor the new Worker across complete UTC days, keeping prior checkpoints as pre-change baselines.

## 2026-11-10 heartbeat — monitoring without another rollout

Production remains4776fce5 (Nov9 00:42:11UTC). Nov9 complete is5,490,623reads/9,628writes/1,683HTTP+40BACKGROUND, but contains42minutes before deployment and initial full-history signature warming. Route reads reconcile;6,182 route writes+3,446 instrumentation reconcile writes. Misses136/4,237,520reads, hits755/9,990. Full history1,026,868; Artist All time880,723; overviewall294,820; song-ranks366,417; metadata349,789. PlaylistPOST50,GETplaylists24; no storm-scale recurrence. Zero5xx/fullfallback;7metadata conflicts. One delta import4,918reads/2,376writes is larger than recent tiny deltas but is not a full fallback; daily telemetry cannot reconstruct its changed-track cause.

Nov10 remains partial at the DB snapshot:5,361,046reads/8,802writes/3,301HTTP+38BACKGROUND;2,124routewrites+6,678instrumentation reconcile. Misses164/3,484,015reads(65.0%);hits1,516/22,692. Full history432,392;ArtistAlltime464,806;overviewall294,973;song-ranks209,365;metadata827,088;cron743,752. There were no artwork/identity downloads or legacy POST/sync. PlaylistPOST132/GETplaylists52 increased with HTTP volume but do not establish recurrence of the former storm. Three native imports remain delta660reads/83writes;zero5xx/fullfallback and4metadata conflicts. Latest summarydelta16tracks/16changed/0metadata_changed. Core580 (was579),activity307,ratings258,identity12206. A real core revision advance can invalidate historical payloads; don't attribute every subsequent miss to an activity-dependency regression.

Health/usage and September history probes return200; history miss64,119 then hit7 under dependencies policy, createdNov10 21:45:36UTC. The metadata probe initially returned transport status000; retry with current generation65282 succeeds200, as does health. This is not a confirmed persistent server regression. Cache2,659entries/105,227,376payloadbytes;D1allocated127,860,736bytes. Cloudflare rolling24h5,378,305reads/8,935writes remains a different window, not UTCbilling reconciliation.

No complete UTC day entirely after the Nov9 rollout is available in this run; do not compare Nov10partial against Nov8complete to claim savings. The existing Free/headroom gate remains failed, so keep Paid. No runtime edits/tests/build/deployment/install, no aggregate/play_track_total/budgetguard/downgrade. iOS/Sites receipt of client fixes remains unverified. Continue the existing monitor; no new user action is required. Evidence:artifacts/d1-heartbeat-2026-11-10-{deployments,db,analysis,info,api,retry}.json.


## 2026-11-11 heartbeat completed November 12 — two complete post-rollout days

Collection/probes completed November12 02:26UTC, so both Nov10 and Nov11 are complete UTC days entirely after Worker4776fce5 was deployed Nov9 00:42:11UTC. Production remains that version; no intervening deployment found. Nov9 remains a mixed rollout/signature-warming day.

| Complete UTC day | Internal reads | Internal writes | HTTP requests | Background invocations | Route writes | Instrumentation writes |
|---|---:|---:|---:|---:|---:|---:|
| Nov10 | 5,425,449 | 8,814 | 3,306 | 38 | 2,126 | 6,688 |
| Nov11 | 3,462,198 | 2,386 | 458 | 33 | 1,404 | 982 |

All route read totals reconcile with usage_daily. Route writes plus two instrumentation writes per invocation reconcile with internal total writes. Background costs are included in rows but excluded from HTTP. The mean is4,443,823.5reads/day; Nov10 exceeds5M and both-day average exceeds4M headroom. The seven-day/weekend/P95/billing gates remain unmet. Keep Workers Paid. These are internal telemetry totals, not an independent UTC billing reconciliation.

| Route/group | Nov10 requests / reads | Nov11 requests / reads |
|---|---:|---:|
| BACKGROUND cron | 12 /743,752 | 12 /801,919 |
| Full song history, all parameter groups | 26 /496,518 | 11 /513,020 |
| Artist All time, all sorts | 25 /464,806 | 15 /512,092 |
| Overview All time | 2 /294,973 | 1 /294,124 |
| Scoped song-rank history | 200 /209,365 | 43 /91,059 |
| Library metadata, all pages/conflicts | 339 /827,096 | 16 /30,566 |
| Native version | 35 /560 | 29 /493 |
| Native delta imports | 3 /660 | 3 /93 |
| POST playlist ranking | 132 /396 | 8 /23 |
| GET library/playlists | 52 /104 | 3 /6 |

No artwork requests, identity downloads or legacy POST/sync calls were recorded in these two completed days. Misses: Nov10 165 requests/3,548,134reads(65.4% of all reads); Nov11 110/2,499,783(72.2%). Hits:1,517/22,699reads and170/2,343. HTTP workload falls from3,306 to458 and metadata reads decline substantially, while full history and Artist All time reads increase slightly. Therefore the total decline does not establish isolated causal savings from the Nov9 full-history fix; parameter mix, legitimate revisions and workload differ. Daily aggregates cannot assign each miss or caller. Playlist counts show no recurrence at former storm scale, not proof every client is fixed.

Zero5xx/full_sync_required on both days. Four and two metadata library_changed409s respectively; current generation65284 metadata probe returns200/8reads. All six native imports are delta; route writes83 and39 respectively. Latest summary Nov11 11:15:38UTC contains one delta track,changed0,metadata_changed1,removed0. This is not a full fallback. Core580/ratings258/identity12206 remain stable; activity increases307→308 since the Nov10 inspection. No evidence here warrants a new runtime fix.

Current health, usage, native version and metadata probes return200. September full-history responses are both cache hits at7rows under dependency policy, retaining created_at **2026-11-10 21:45:36** more than28hours later, despite the intervening library-activity revision. Payload SHA256 remains a290e869a65eef569a24946358caaa4d72898729ad5ee9f8263ec2c0e360d85b. This is direct evidence of retention across this observed activity change and elapsed age, not proof every key/mutation is covered. Relevant invalidations remain supported by Nov9 regression tests; no production mutation was forced. Native version currently costs17rows/check. Artwork probe misses6669 then hits4 with identical payload; these monitoring requests belong to Nov12, not the completed days, and the miss alone does not establish an invalidation defect.

Dependency cache:2,766entries/111,490,941bodybytes; allocatedD1size134,086,656bytes. Cloudflare rolling24h3,450,029reads/2,801writes is a different time window and not UTCbilling reconciliation. Initial Nov12partial214,405reads/1,170writes/15HTTP+29BG is not a daily forecast.

No runtime changes, new tests/build, Worker deploy, iOS installation or public Site publication in this read-only run. iOS/Sites receipt of Nov5 client fixes remains unverified. No aggregate/play_track_total/budgetguard/downgrade. Continue measuring complete days and route mix; do not extend cache freshness or remove legitimate dependencies based only on miss share. Evidence: artifacts/d1-heartbeat-2026-11-11-{deployments,db,analysis,info,api}.json.

## 2026-11-12 heartbeat completed November 13 — third complete post-rollout day

Worker `4776fce5-55be-4c60-a97f-6c85ff820156` remains production; no intervening deployment was found. Complete Nov12 UTC used **1,094,808 reads / 1,630 writes / 140 HTTP requests plus 38 BACKGROUND invocations**. Route reads reconcile exactly; 1,274 route writes plus 356 instrumentation writes reconcile total writes. Background work is included in rows and excluded from HTTP.

Nov12 contained 21 misses / 303,939 reads and 36 hits / 521 reads. BACKGROUND cron dominated at 743,433 reads; all background work consumed 775,851 reads. Full song history was two cache hits / 14 reads. Song-rank history used 15,424 reads, library metadata 12,200, and the two artwork probes used 6,673. There were no Artist All time, Overview All time, identity downloads, native sync or legacy POST `/sync` requests. The low total therefore reflects a light route mix as well as cache reuse; it is not an isolated estimate of the Nov9 dependency fix.

Playlist settings remained quiet at one POST / three reads; GET `/library/playlists` had five requests / ten reads. There were zero 5xx and zero `full_sync_required`. One metadata request returned the expected `library_changed` 409; the current generation 65,284 probe succeeds at 200 / eight reads. Four cheap 4xx scanner requests targeted credential-like paths and do not indicate an app regression.

Across the three complete post-rollout days Nov10–12, mean reads are **3,327,485/day**. This is encouraging, but Nov10 exceeded 5M and the seven-consecutive-day, weekend, P95, headroom and billing gates remain unmet. Keep Workers Paid. Do not project Nov12's 140 HTTP workload onto ordinary or peak days.

Core580, activity308, ratings258 and identity12,206 are unchanged from the previous inspection. The September full-history key remains a dependency-policy hit at seven rows, retaining created_at `2026-11-10 21:45:36` and the same SHA256 more than 52 hours later. Health, usage, native version and correct-generation metadata probes return200. Dependency cache contains2,781entries /111,609,104 response-body bytes; allocated D1 size is133,849,088bytes. Cloudflare rolling24h1,098,584reads/1,685writes is a different window and not UTC billing reconciliation.

No runtime changes, tests/build, deployment, installation, aggregate, `play_track_total`, budget guard or downgrade occurred. Evidence: `artifacts/d1-heartbeat-2026-11-12-{deployments,db,analysis,info,api}.json`.

## 2026-11-13 near-close checkpoint — broad library revision and read spike

At 23:52UTC Nov13, production remains Worker `4776fce5-55be-4c60-a97f-6c85ff820156`; no intervening deployment was found. Latest `/usage` reached **11,132,156 reads /18,344writes /4,221HTTP requests plus13cron runs**. An earlier same-run route snapshot at11,036,443reads /18,308writes /4,209HTTP plus39BACKGROUND reconciled exactly, but is asynchronous and not the final complete UTC total. Do not replace it with a completed-day claim until the next collection.

The route snapshot contains331 misses consuming9,170,746reads and2,011hits consuming30,637. Major groups include scoped song-rank history1,244,954reads; full song history1,096,250; Artist All time1,216,161; Overview All time588,664; library metadata489,275; and cron761,389. This workload is materially heavier than Nov12 and already breaks the Free/headroom gate.

There was one successful native **full** import at53,386reads /4,146route writes, followed by11delta imports totaling2,848reads /605writes. `full_sync_required` remained zero, so daily telemetry does not show a server-requested fallback. Core revision rose580→792, activity308→328 and identity12,206→12,288. Latest source summary reports3,022tracks versus3,062 in the prior checkpoint; the final delta itself has zero changed/added/removed tracks. Together these facts show a broad library or baseline refresh occurred and legitimately invalidated multiple dependency caches, but the aggregate schema cannot identify whether the original client trigger was a real library change, app rebaseline or another local event. No speculative server change is justified.

All15 recorded5xx responses came from `/discovery/album-tracks`. A bounded current retry for In Flames — Whoracle succeeds200/13reads with a complete MusicBrainz payload, while health and usage also return200. This establishes recovery for the tested album, not the cause of each prior failure; the failures may have involved transient upstream access or different albums. Six metadata `library_changed`409s are expected generation conflicts. Playlist POST rose to87 and GET playlists28 with much larger HTTP workload, still far below the former304,319/day storm.

Keep Workers Paid. No runtime edit, test/build, deployment, installation, aggregate, budget guard or downgrade was performed. Continue monitoring the completed Nov13 total, recurrence of full native imports and album-track5xx. Evidence: `artifacts/d1-heartbeat-2026-11-13-{deployments,db,analysis,info,api,tables}.json`.

## 2026-11-14 heartbeat — high reads persist without another full native import

Nov13 closed at **11,234,829 reads /18,503writes /4,286HTTP plus39BACKGROUND**, exactly reconciled. It contained343misses /9,339,786reads and2,031hits /30,939reads. The one full native import and15 `/discovery/album-tracks`5xx remain as described in the near-close checkpoint; no `full_sync_required` occurred. Mean reads for complete post-rollout Nov10–13 are **5,304,321/day**, above the Free allowance before applying the stricter headroom gate.

At the Nov14 15:58UTC snapshot, the incomplete day had already reached **11,089,888reads /9,512writes /3,125HTTP plus44BACKGROUND**. Route reads and writes reconcile. Misses account for307requests /9,027,729reads; hits1,425 /21,275reads. Main groups are full song history1,450,778reads; Artist All time1,681,266; Overview All time1,177,444; scoped song ranks886,048; library metadata515,820; and cron715,972. There are zero5xx and zero `full_sync_required`, and all ten native imports are delta (6,448reads /980routewrites). Therefore the high cost persists beyond the previous day's full import and transient album-track errors.

Core revision advanced792→793, activity328→357, identity remained12,288 and ratings258. Latest native summary reports3,021tracks and one changed track with no metadata change. A bounded September full-history probe then missed at64,148rows and immediately hit at7rows; its80,878-byte payload and SHA256 stayed identical to the prior cached result. This directly demonstrates that a global core revision can force unchanged historical output to recompute. It does not identify which core field or track changed, nor prove that the mutation was irrelevant to every period/key. Removing the required core dependency globally would risk stale grouping, duration, baseline, eligibility or rank data; no speculative change was deployed. The next safe optimization requires exact core-change attribution or a scoped revision design with regression coverage.

The album-track probe currently succeeds200/4rows and Nov14 has no album-track5xx. Playlist POST55 and GET playlists46 are higher than quiet Nov12 but far below the former storm. One legacy/manual POST `/sync` used64,286reads /118routewrites; aggregate telemetry does not identify its caller, and one request is not a recurrence pattern.

Keep Workers Paid. No runtime edit, tests/build, deployment, installation, aggregate, `play_track_total`, budget guard or downgrade occurred. Evidence: `artifacts/d1-heartbeat-2026-11-14-{deployments,db,analysis,info,api}.json`.

## 2026-11-16 heartbeat — scoped history revision deployed

Nov14 closed at **13,155,884 reads / 11,459 writes / 3,791 HTTP plus 47 BACKGROUND**, exactly reconciled. Nov15 closed at **12,404,864 reads / 12,276 writes / 1,957 HTTP plus 49 BACKGROUND**, also reconciled. Misses consumed 10,545,812 and 10,822,366 rows respectively. The six complete Nov10–15 days average **7,796,339 reads/day**; the Free and headroom gates fail decisively, so Workers remains Paid.

Nov15's largest groups were full song history 2,224,755 reads, Artist All time 1,794,292, Overview All time 1,178,023, scoped song ranks 1,115,639, cron 1,014,292 and metadata 157,667. Two native full imports used 102,357 reads / 3,974 route writes, followed by sixteen deltas using 869 reads / 252 writes. There were zero `full_sync_required` errors, so the server did not request a fallback. The iOS bridge intentionally selects full sync whenever a track is newly added or unidentified because the server delta planner rejects unknown persistent IDs. This explains a plausible full-sync path and the simultaneous core/identity changes, but daily telemetry does not identify each request's exact client trigger. Three 5xx responses were `/discovery/album-tracks`; current health and bounded settings/history probes pass.

The Nov14 September probe proved a global `library-core` change could force a 64,148-row historical recomputation whose payload remained byte-identical. The safe scope is narrower than removing core dependence from statistics generally: historical output can only contain tracks with a nonzero historical baseline, a play row or a song rank snapshot. Added migration `0023_library_history_revision.sql` creates `library-history` and bumps it for core-field insert/update/delete only when the affected track is represented by one of those sources. `/history/songs`, `/history/song-ranks` and `/history/artists` now use this domain. Their existing play, rule, snapshot and scoped native-activity dependencies remain. `library-core` remains unchanged for Artist All time, Overview and all current-library consumers, so grouping, duration, baseline, eligibility and rank changes still invalidate those outputs.

Validation passed **22 focused backend tests** and backend typecheck. Regression coverage proves an unplayed zero-baseline addition or rename leaves history warm while still changing core consumers; adding a play or baseline causes later core changes to invalidate history. The remote migration applied successfully and contains the counter plus three triggers. Production was patched from the exact live Worker bundle, with only two JavaScript dependency lines changed. A first upload from the artifact directory (`bea3d919…`) accidentally attached neighboring evidence modules; it served for 58 seconds and was immediately superseded without a reported probe failure. The final isolated 452KB bundle is Worker **`e1fbc344-98fc-48d9-92cb-ec5c43cfda93`**, deployed **2026-11-16 02:39:30 UTC**.

Post-deploy health, playlist settings and song-ranking settings return 200. September history incurred the expected one-time cold calculation after the dependency signature changed, then hit cache; both responses are 80,878 bytes with SHA256 `a290e869a65eef569a24946358caaa4d72898729ad5ee9f8263ec2c0e360d85b`, identical to the established payload. This validates output preservation and cold-to-warm behavior, not daily savings. Each historical key can warm once under the new revision. Monitor complete UTC days, distinguish signature warming from steady state, and verify that future newly added unplayed tracks no longer evict historical keys. All time/current statistics may still invalidate on a genuine core change and remain candidates only after exact attribution.

Evidence: `artifacts/d1-heartbeat-2026-11-15-{deployments,db,analysis,info}.json` and `artifacts/d1-library-history-2026-11-16-*`. No aggregate, `play_track_total`, budget guard, client install/publication or Free downgrade was performed.

## 2026-11-16 — daily and manual seven-day Last.fm reconciliation

Routine Last.fm sync still rereads today and yesterday in Vietnam time. The first cron sync that completes on each Vietnam day now requests a seven-calendar-day window and stores `sync_state.lastfm_7d_checked`; later cron runs that day return to two days. A deliberate `POST /sync?manual=1` also uses seven days and satisfies that day's reconciliation. Legacy unmarked POST callers remain on two days. The daily marker is written only after the API window is complete, preserving retries after partial pagination or failures. Existing outage catch-up from the last stored scrobble, newest-first pagination, five-page/1,000-scrobble cap, deletion safety checks and current manual/legacy cooldowns remain unchanged.

Three focused Last.fm tests cover the Vietnam-midnight boundaries, daily/manual selection and the actual `from` query plus stored `lookbackDays`. Together with the dependency/freshness suite, **23 tests passed** and backend typecheck is clean. The exact running Worker bundle was patched and syntax checked; its diff contains only the Last.fm window, scheduled marker and manual caller changes. Worker **`602526b1-e61d-483d-99a1-676fe7e6f350`** deployed at **2026-11-16 04:08:57 UTC** from an isolated 443KB bundle.

Production health and playlist settings return 200. The authorized manual verification returned a complete seven-day response: 65 fetched, **48 inserted**, zero deleted and 12 matched, with `lookbackDays: 7`. Remote state records both the seven-day sync mode and `lastfm_7d_checked=2026-11-16`. The inserted rows show the previous two-day routine had missed late scrobbles within the wider window. This is a useful one-time backfill, but it legitimately changes play revisions and may cause Nov16 cache misses; do not treat rollout-day reads as steady-state cost or attribute them to the history-revision rollout.

Evidence: `artifacts/lastfm-seven-day-2026-11-16-*`. No migration, client build/install, aggregate, budget guard or Free downgrade was performed.

## 2026-11-17 heartbeat — first complete seven-day reconciliation rollout day

Worker **`602526b1-e61d-483d-99a1-676fe7e6f350`** remains at 100% production traffic; no later deployment was found. Nov16 UTC closed at **15,241,845 reads / 15,228 writes / 2,838 HTTP plus 45 BACKGROUND invocations**, with route totals and the 5,766 instrumentation writes reconciling exactly. Misses consumed **13,278,795 rows (87.1%)**; hits used 21,350 rows. The complete Nov10–16 window now averages **8,859,983 reads/day**, so the Free and headroom gates remain failed and Workers stays Paid.

Nov16 is a rollout/backfill and dependency-signature warming day, not steady state. The intentional manual seven-day Last.fm reconciliation itself used 64,678 reads and inserted the 48 late scrobbles reported above. The resulting play revision changes could legitimately cold-start play-dependent keys. Large groups were Artist All time 2,796,026 reads, Overview 2,655,996, full song history 2,213,490, scoped song ranks 1,012,068, cron 844,885 and artist history 450,737. One native full import used 51,538 reads / 2,818 total native-sync route writes with 21 small deltas; there was no `full_sync_required` error. This route mix means Nov16 cannot isolate either the direct cost or savings of the two Nov16 deployments.

The Nov17 partial state confirms the daily reconciliation control is active: `lastfm_7d_checked=2026-11-17`, while the latest completed Last.fm state at 02:00:56 UTC reports `lookbackDays:2`, 33 fetched and zero inserted/deleted. Thus a completed seven-day check was followed by routine two-day operation. Daily route telemetry also records one manual sync, but it does not retain per-cron lookback or marker history, so it cannot prove that exactly one seven-day fetch occurred if a manual call overlaps the first cron. No duplicate insert/delete is visible in the latest state. Do not add another manual probe merely to count the daily scan.

Nov16 recorded nine `/discovery/album-tracks` 5xx responses; the bounded In Flames — Whoracle retry currently succeeds 200 with 12 tracks, and Nov17 has zero errors so far. Nine metadata `library_changed` conflicts were expected generation races. Playlist settings stayed far below storm scale at 23 POSTs and 12 library-playlist GETs. Current health, usage, settings, native-version and album-track probes return 200. Dependency cache contains 3,537 entries / 133,632,129 body bytes; D1 allocated size is 158MB. Cloudflare's 14,228,622 rolling-24-hour reads use a different window from UTC billing.

No code change, deployment, migration, client install/publication, aggregate, `play_track_total`, budget guard or downgrade was made in this monitoring run. Measure complete Nov17 and later days before judging steady-state daily seven-day reconciliation cost or the history revision savings. Evidence: `artifacts/d1-heartbeat-2026-11-17-{deployments,db,probes,album-probe}.json` and `artifacts/d1-heartbeat-2026-11-17-d1-info.txt`.

## 2026-11-17 near-close checkpoint — high reads continue without core/history revision movement

At 16:25UTC, the incomplete Nov17 day had already reached **11,447,507 reads /15,303writes /4,640HTTP plus45BACKGROUND**. Route totals reconcile exactly; 451 misses consumed **9,505,440reads (83.0%)**, while2,116 hits used37,093. This already exceeds both the5M Free allowance and4M headroom target, so the result is actionable for plan status even though the final UTC total is still pending.

The main read groups were Artist All time1,745,632; album history1,451,904; full song history1,353,948; Overview1,045,738; cron606,223; metadata578,680; artist history341,273 and scoped song ranks303,280. The largest single class was54 new album-history cache misses consuming1,304,258rows. Dependency-cache entries rose3,537→3,727 while `library-core=820` and `library-history=24` remained unchanged; activity alone advanced405→409. This pattern is consistent with a larger set of previously unwarmed request keys, particularly per-album history, rather than another broad core/history invalidation. It does not prove which user/client opened each key, and no cache dependency is safe to remove from this aggregate evidence.

All11 native imports were deltas (780reads /163routewrites), with zero full fallback. Last.fm's latest completed state at16:00:56UTC remained routine two-day mode:66fetched, zero inserted/deleted; the daily marker still reads2026-11-17. Playlist traffic increased with workload but stayed far below storm scale:84POST settings,220GET settings and32GET playlists. Four current-day5xx were again `/discovery/album-tracks`; a bounded Whoracle retry returns200/12tracks, and health, usage, settings and native-version probes all return200. Twenty-seven metadata409s are expected generation conflicts.

No code/deploy/install change was justified. Keep Paid, close the Nov17 UTC total on the next run, and continue separating newly warmed per-entity keys from repeated invalidation before considering an aggregate. Evidence: `artifacts/d1-heartbeat-2026-11-17-evening-{deployments,db,probes}.json`.

## 2026-11-18 heartbeat completed November 19 — two steady days remain above Free

Worker **`602526b1-e61d-483d-99a1-676fe7e6f350`** remains at100% production. Nov17 closed at **12,065,572reads /15,464writes /4,690HTTP plus46BACKGROUND**. Nov18 closed at **10,230,102reads /17,732writes /6,715HTTP plus45BACKGROUND**. Both days reconcile exactly. The two complete days after the Nov16 rollout average **11,147,837reads/day**, while Nov16–18 including the rollout averages12,512,506/day. Free/headroom therefore fails independently of the one-time48-row backfill.

Nov17 misses consumed9,874,547reads (81.8%); Nov18 misses7,660,493 (74.9%). Nov18's largest groups were Overview1,608,963reads, Artist All time1,403,857, full song history1,263,155, library metadata1,009,808, cron786,712, album history584,253, scoped song ranks286,531 and artist history229,622. Compared with Nov17, album-history cold cost fell1.452M→584K, but metadata rose588K→1.010M and Overview1.048M→1.609M; the lower total still reflects a different route mix, not an isolated cache-savings measurement.

Core revision820 and history revision24 remained unchanged across both completed days; only activity advanced to418. Dependency cache grew to3,947entries /140,893,268bodybytes. This supports the previous conclusion that the dominant misses include new parameter/entity keys and current-period working-set expansion, rather than another broad core/history eviction. It does not establish that every miss is necessary or identify the caller. D1 allocated size is166MB; rolling24h8,386,981reads is a different window from UTC billing.

Nov18 had eight native delta imports (551reads /158routewrites), no full import/fallback, zero5xx and25 expected metadata `library_changed`409s. The daily Last.fm marker advanced to Vietnam date2026-11-19 at17:00:57UTC; the latest routine two-day run fetched17 with zero inserts/deletes. No duplicate play mutation is visible. Playlist traffic stayed far below former storm scale. Current health, usage, settings, native-version and Whoracle album-track probes return200.

No code, migration, deployment, client install/publication, aggregate, budget guard or downgrade was performed. Keep Workers Paid and continue collecting the seven-day steady-state window. Evidence: `artifacts/d1-heartbeat-2026-11-18-{deployments,db,probes}.json` and `artifacts/d1-heartbeat-2026-11-18-d1-info.txt`.

## 2026-11-19 heartbeat — restored missing All time ranking settings endpoint

Production changed outside the monitor three times at08:27,09:04 and09:07UTC, ending on Worker `290c8a53-1c75-4273-90e2-90e7b09c11e5` without deployment annotations. Nov19 is therefore a mixed-deployment day and remains incomplete at the checkpoint. It had already reached **10,014,313reads /26,967writes /11,953HTTP plus43BACKGROUND**, exactly reconciled. Misses consumed5,942,548reads; bypass routes3,930,804. Core820/history24 remained stable while activity advanced428.

The new clients generated685 GETs to `/settings/presentation` and113 GETs to `/settings/alltime-ranking` that returned4xx. The current09:07 Worker had already restored `/settings/presentation` (bounded probe200), but `/settings/alltime-ranking` still returned404 and the corresponding implementation existed only in the active app/server source branch. This was a confirmed feature regression, not an inferred cache problem.

The production Worker source was updated to restore the All time ranking settings module, GET/POST route, user-token POST authorization and no-cache classification. Identical formula saves are idempotent; real formula changes persist and bump data version, preserving the client behavior. Three focused tests cover defaults/normalization, no-op writes and route wiring. Together with cache-dependency and Last.fm suites, **22 tests passed** and backend typecheck is clean.

Worker **`12c1a4cc-da0c-47be-bfe8-a55d33ac16db`** deployed at **2026-11-19 16:03:13UTC** with message `Restore All time ranking settings endpoint`. Post-deploy health, usage, playlist settings, presentation settings, All time ranking settings, native version and Last.fm discovery probes all return200. No migration, client install/publication, aggregate, budget guard or Free downgrade occurred.

The incomplete day also recorded23 Last.fm discovery5xx responses; the current bounded In Flames/Jotun request succeeds200, so an ongoing provider outage is not reproduced. Six native imports were delta, no full fallback. Continue measuring complete UTC days from the new Worker; do not combine Nov19 with the prior steady-state series for a causal deployment comparison. Evidence: `artifacts/d1-heartbeat-2026-11-19-{deployments,db,probes}.json` and `artifacts/d1-heartbeat-2026-11-19-postdeploy-{deployments,probes}.json`.

## 2026-11-20 heartbeat — settings endpoint fix holds under live traffic

Worker `12c1a4cc-da0c-47be-bfe8-a55d33ac16db` remains production. The mixed Nov19 UTC day closed at **10,937,315reads /27,608writes /12,187HTTP plus45BACKGROUND**; it is not a clean post-deploy comparison because the settings fix deployed at16:03UTC. Nov20 remained incomplete at16:04UTC with **3,984,045reads /14,955writes /6,794HTTP plus43BACKGROUND**. Route totals and instrumentation reconcile for both samples.

The restored endpoint is now exercised successfully: Nov20 recorded251 All time ranking settings requests and3,873 presentation settings requests with **zero errors**. Last.fm discovery also recorded12 requests with zero5xx; current bounded probes for health, usage, playlist settings, presentation settings, All time settings, native version and Last.fm all return200. The Nov19 error totals therefore remain pre-fix/mixed-day evidence rather than an ongoing regression.

Nov20 misses used3,049,207reads, led by current and past All time Overview (1,181,385 combined), Artist All time389,474, full song history278,521 and album history243,628. Core820, history24, activity428 and ratings258 remained unchanged, so no broad dependency invalidation occurred. Three native imports were deltas (39reads /45routewrites), with zero full fallback. Latest Last.fm routine two-day run fetched10 and changed no plays; the daily marker is Vietnam date2026-11-20.

The partial total is below5M but cannot be called a complete Free-tier day or projected. No code, deployment, migration, client install/publication, aggregate, guard or downgrade was performed. Keep Paid and close Nov20 before drawing a savings conclusion. Evidence: `artifacts/d1-heartbeat-2026-11-20-{deployments,db,probes}.json` and `artifacts/d1-heartbeat-2026-11-20-d1-info.txt`.

## 2026-11-21 heartbeat — first complete day after settings fix remains above Free

Worker `12c1a4cc-da0c-47be-bfe8-a55d33ac16db` remains production with no later deployment. Nov20 is now complete at **6,662,610reads /25,366writes /11,753HTTP plus45BACKGROUND**. Route reads reconcile exactly;1,770 route writes plus two instrumentation writes for each HTTP/background invocation reconcile to the daily write total. Misses used **5,153,729reads (77.4%)**, so the first complete UTC day after the settings fix still fails the5M Free limit and the4M headroom gate.

Nov20's largest groups were Overview1,837,139reads, Artist All time973,083, full song history647,688, album history390,002, metadata210,999 and cron774,272. The settings repair remains healthy under real traffic:325 All time ranking settings requests,7,165 presentation settings requests and21 Last.fm discovery requests completed with zero errors/5xx. Six native imports were deltas (96reads /89routewrites), with zero full fallback. The day's23 errors were16 expected metadata `library_changed`409s plus seven cheap external `.env` scans, not server5xx.

Nov21 is incomplete at16:00UTC but has already reached **7,065,198reads /24,661writes /10,859HTTP plus47BACKGROUND**, so it also exceeds Free before close. Misses used4,950,428reads; Overview855,604, Artist All time1,139,848, full song history741,534, album history661,460, song ranks190,588, metadata321,742 and cron808,764. Its25 errors are all expected metadata `library_changed`409s; there are zero5xx. Settings endpoints remain error-free (254 All time and3,562 presentation requests), as do20 Last.fm discovery requests.

Core820 and history24 remain stable; activity advanced428→438 while ratings258 stayed stable. Twenty-six Nov21 native imports were deltas (768reads /398routewrites), with zero full fallback; the latest summary reports3024tracks and zero added/removed/changed/metadata changes. Last.fm's latest routine two-day run fetched14 and changed no plays; the daily marker is Vietnam date2026-11-21. Current health, usage, playlist settings, presentation settings, All time settings, native version and Last.fm probes all return200. Dependency cache contains4,437entries /159,135,924 body bytes; allocated D1 size is185MB. Cloudflare rolling24h9.40Mreads uses a different window from UTC billing.

No code, deployment, migration, client install/publication, aggregate, `play_track_total`, budget guard or downgrade was performed. Keep Workers Paid and continue complete-day measurement; the settings fix is stable, but it does not solve the dominant statistics misses. Evidence: `artifacts/d1-heartbeat-2026-11-21-{deployments,db,probes}.json` and `artifacts/d1-heartbeat-2026-11-21-d1-info.txt`.

## 2026-11-22 heartbeat completed November 23 — light day does not change Paid decision

Worker `12c1a4cc-da0c-47be-bfe8-a55d33ac16db` remains production. Nov21 closed at **10,434,127reads /33,823writes /15,097HTTP plus49BACKGROUND**, exactly reconciled. Misses consumed **7,589,975reads (72.7%)**. Its largest groups were Artist All time1,661,664, Overview1,281,226, full song history1,112,244, album history1,076,166, cron1,064,918 and metadata382,885. All29 errors were expected metadata `library_changed`409s; there were zero5xx. Thirty-two native imports were deltas (923reads /486routewrites), with zero full fallback.

Nov22 closed much lower at **1,235,879reads /4,352writes /1,684HTTP plus49BACKGROUND**. This is a complete day under5M, but its workload was exceptionally light: cron alone used1,042,696reads, while all misses combined used only84,374rows and heavy statistics were almost absent (Overview1,311, Artist All time992, full history603 and album history624). The day therefore demonstrates that the warm/idle server can fit Free, not that normal interactive workload has been optimized. Complete Nov20–22 averages **6,110,872reads/day**, and two of three days exceed5M; the seven-day/headroom gate remains failed.

The restored settings endpoints remain stable. Nov21 recorded360 All time and5,011 presentation settings requests; Nov22 recorded34 and834 respectively, all with zero errors. Last.fm discovery had21 zero-error requests on Nov21 and none on Nov22. Nov22's sole error was one expected metadata `library_changed`409. Five native imports were deltas (63reads /73routewrites), with zero fallback. Core820, history24, activity438, ratings258 and identity12,291 remain stable. The latest library summary reports3024tracks and zero added/removed/changed/metadata changes; latest Last.fm routine two-day run fetched1 and changed no plays. Current health, usage, playlist settings, presentation settings, All time settings, native version and Last.fm probes all return200.

At the later Nov23 13:36UTC collection, the incomplete day was740,545reads /1,065writes /77HTTP plus40BACKGROUND; do not project it. Dependency cache contains4,600entries /166,256,386 body bytes and allocated D1 size is192MB. Cloudflare rolling24h1.23Mreads uses a different window from UTC billing.

No code, deployment, migration, client install/publication, aggregate, `play_track_total`, budget guard or downgrade was performed. Keep Workers Paid and continue complete-day measurement with workload/route-mix attribution. Evidence: `artifacts/d1-heartbeat-2026-11-22-{deployments,db,probes}.json` and `artifacts/d1-heartbeat-2026-11-22-d1-info.txt`.

## 2026-11-23 heartbeat — incomplete day remains near the Free limit

Worker `12c1a4cc-da0c-47be-bfe8-a55d33ac16db` remains production. At16:04UTC, Nov23 was incomplete at **4,470,931reads /5,279writes /1,991HTTP plus43BACKGROUND**; route reads and instrumentation writes reconcile exactly. The total is below5M at this checkpoint but cannot be called a complete Free-tier day or projected.

Misses consumed3,709,437reads (83.0%), while hits used8,046. Major groups were Artist All time940,017reads, Overview837,899, full song history672,383, cron522,218, artist history151,926, album history146,218, metadata70,334 and song ranks44,436. All six errors were expected metadata `library_changed`409s; there were zero5xx. No native sync or fallback occurred.

The settings repair remains stable:59 All time ranking and1,143 presentation settings requests completed with zero errors; two Last.fm discovery requests also succeeded. Core820, history24, activity438, ratings258 and identity12,291 remain unchanged. Last.fm's latest routine two-day run fetched one and changed no plays. Current health, usage, playlist settings, presentation settings, All time settings, native version and Last.fm probes return200. Dependency cache contains4,657entries /168,225,677 body bytes; allocated D1 size is195MB. Cloudflare rolling24h4.75Mreads uses a different window from UTC billing.

No code, deployment, migration, client install/publication, aggregate, `play_track_total`, budget guard or downgrade was performed. Keep Workers Paid and close Nov23 before drawing a conclusion. Evidence: `artifacts/d1-heartbeat-2026-11-23-{deployments,db,probes}.json` and `artifacts/d1-heartbeat-2026-11-23-d1-info.txt`.

## 2026-11-24 heartbeat — third normal-workload day exceeds Free

Worker `12c1a4cc-da0c-47be-bfe8-a55d33ac16db` remains production. Nov23 closed at **5,683,849reads /8,083writes /3,350HTTP plus44BACKGROUND**, exactly reconciled. Misses consumed **4,666,239reads (82.1%)**. Major groups were Artist All time1,312,812reads, Overview853,849, full song history829,162, cron761,318, artist history227,665, album history170,524 and metadata70,334. All six errors were expected metadata `library_changed`409s; there were zero5xx and no native sync/fallback.

Complete Nov20–23 averages **6,004,116reads/day**, and three of four days exceed5M. Nov22 remains the lone low-workload exception; the accumulating evidence keeps both the Free and headroom gates failed.

At18:02UTC, Nov24 remained incomplete at **3,756,707reads /3,420writes /1,072HTTP plus44BACKGROUND**. Misses used2,987,116reads, led by Overview823,684, Artist All time664,343, full history580,910, cron517,145 and album history146,200. Four errors were expected metadata409s; the other six were one-row external `.env` scans. There were zero5xx. Four native imports were deltas (311reads /71routewrites), with zero fallback. The latest summary reports one changed and one metadata-changed track; core820 and history24 stayed stable while activity advanced438→445, matching the intended dependency split.

The settings repair remains stable: Nov23 recorded71 All time and2,413 presentation requests; Nov24 currently has36 and196, all zero-error. Last.fm's latest routine two-day run fetched7 and changed no plays. Current health, usage, playlist settings, presentation settings, All time settings, native version and Last.fm probes return200. Dependency cache contains4,751entries /172,317,359 body bytes; allocated D1 size is198MB. Cloudflare rolling24h4.39Mreads uses a different window from UTC billing.

No code, deployment, migration, client install/publication, aggregate, `play_track_total`, budget guard or downgrade was performed. Keep Workers Paid and close Nov24 before drawing a complete-day conclusion. Evidence: `artifacts/d1-heartbeat-2026-11-24-{deployments,db,probes}.json` and `artifacts/d1-heartbeat-2026-11-24-d1-info.txt`.

## 2026-11-25 server check — healthy runtime, second low-read day

Worker `12c1a4cc-da0c-47be-bfe8-a55d33ac16db` remains production. Nov24 closed at **3,996,149reads /3,465writes /1,082HTTP plus45BACKGROUND**, exactly reconciled. Misses used2,987,116reads and cron756,211. This is the second complete day below5M, but complete Nov20–24 still averages **5,602,523reads/day**, with three of five days above5M. The Free/headroom decision therefore remains unchanged: keep Workers Paid.

At06:18UTC, Nov25 was incomplete at **1,730,876reads /6,989writes /2,783HTTP plus40BACKGROUND**. Misses used1,075,811reads; bypass routes615,669; hits18,332. Main groups were metadata378,574, Artist All time227,659, cron182,978, full history157,087, album history122,715 and artist history77,190. There were zero5xx and zero full fallback. Twenty-one errors were expected metadata `library_changed`409s. One additional GET `/library/metadata/version` returned404; that route is absent from current server/client source and only one request is recorded, so it is evidence of an isolated stale or unknown caller rather than an active feature regression. Monitor recurrence before adding an alias endpoint.

Core820, history24, activity445, ratings258 and identity12,291 remain stable; no native sync occurred today. The latest Last.fm routine two-day run fetched7 and changed no plays. Current health, usage, playlist settings, presentation settings, All time settings, native version and Last.fm probes return200. Dependency cache contains4,807entries /175,395,976 body bytes; allocated D1 size is202MB. Cloudflare rolling24h5.36Mreads uses a different window from UTC billing.

No code or deployment was justified. Evidence: `artifacts/server-check-2026-11-25-{deployments,db,probes}.json` and `artifacts/server-check-2026-11-25-d1-info.txt`.

## 2026-11-25 heartbeat — restore the shared song-rank replay cache

Multiple deployments and migrations 0026–0030 landed outside the monitor after the morning check. At the evening checkpoint, production was `b2d4f108-4c25-4129-953d-5d960ca0bc1c` (14:12:22 UTC). Nov25 UTC was still open with **137,373,844 reads / 42,555 writes / 15,096 HTTP + 43 background invocations**. Route reads and writes reconciled: 12,277 route writes plus 30,278 instrumentation writes. Cloudflare independently showed 138,139,064 rolling-24h reads; that is a different window, not a UTC billing total. Nov20–24 remained at 5,602,523 reads/day on average, with three days above 5M.

Misses consumed 132,681,123 reads (96.6%). `/history/song-ranks` accounted for 51,038,767 reads across 419 misses (up to 926,067 reads on one request) versus 8,148 across 298 hits. The no-`asOf` bucket of `/history/songs` used another 10,594,848 miss reads. The direct native-play upload route used 43 reads for 10 requests (4 client errors, zero server errors); this does not rule out indirect cache invalidation from genuine edits. The `library-core`/`library-history` revisions increased to 947/151 from 820/24. Full-day aggregates mix workloads, edits, and deployments; they cannot attribute all reads or errors to one release. Four recorded 5xx were on song-ranking settings; no new ones relative to the earlier in-thread observation. Current GET probes succeeded. The missing metadata-version path recorded three 404s; caller remains unidentified.

Confirmed in the downloaded live Worker: monthly replay generated `songs-at-v2|date|formula`, but the cache dependency matcher only recognized `songs-at|date`. The new memo therefore used the legacy cache, which can be cleared by settings writes, instead of surviving unrelated changes. Added revision-based caching for the v2 key, retaining the formula signature and core/rules/play-through-date dependencies. Typecheck and 37 focused tests passed. The exact-live SQLite regression returned identical payloads, avoided recalculation after an unrelated legacy purge, and recalculated after an in-period play. Deployed the two-line change on the verified exact live bundle as Worker **`2df6645b-77ff-4b9e-b431-8330f28343a1`** at **16:05:49 UTC**.

Production replay with identical inputs and two distinct response-cache keys read **760,933** rows cold and **715** while reusing warm monthly memos; repeating the second response read **15** rows. All payloads matched the pre-deploy SHA-256 (`3812c559…`), and 17 v2 memo entries were written to the durable dependency cache. Health, usage, both settings, native version and Last.fm now-playing probes returned 200. These are bounded probes, not a savings estimate; the later Nov25 snapshot (138,484,486 reads) includes deliberate cold warming. D1 contained two native play rows before the fix, neither with a Last.fm link. Successful capture through locked/offline device playback and matching real scrobbles remain unverified.

Keep Workers Paid. Close Nov25 as a mixed day and measure complete UTC days after the new Worker from Nov26 onward. Track `history/song-ranks` reads per miss and total misses separately, new memo warming, legitimate rank-setting edits, and recurrence of existing errors. No migration, production test-play insert, client build/install/publish, aggregate, budget guard, or downgrade in this run.

## 2026-11-27 heartbeat — local-first rollout makes Nov26 a mixed workload day

Read-only deployment inspection at 2026-11-26 17:49 UTC confirms production Worker **`6dfa9110-94be-4183-ac1c-7dd36c4b9b9b`**, deployed at 13:09:32 UTC with the APP-token-only playlist projection seed. Remote migration inspection reports no pending migrations, including the `0036` materialized-play counter correction. The day includes Workers `01cb888d`, `382a9b44`, `3786e115` and `6dfa9110` after two late-Nov25 versions, so neither Nov25 nor Nov26 is a clean comparison window for the final Worker.

Nov25 UTC closed at **147,825,281 reads / 52,266 writes / 19,391 HTTP plus 45 background invocations**, exactly reconciled: route telemetry records 147,825,281 reads and 13,394 business-route writes; adding two instrumentation writes for all 19,436 HTTP/background invocations yields the daily write total. Misses consumed **141,746,540 rows (95.9%)**, hits 84,738. Scoped song-rank misses remained the largest route at 51,412,958 reads across 467 requests, followed by full song history at 11,810,322. This complete total includes six Worker deployments, migrations and deliberate replay/cache verification, so it closes the mixed day but is not a post-fix savings measurement. There were 129 errors: 77 expected metadata `library_changed` 409s, 48 other 4xx and four settings-write 5xx; zero `full_sync_required` errors. Four native library imports were delta mode (443 reads / 119 route writes), with no full fallback.

Nov26 remained incomplete at the 17:49 UTC sample with **6,966,600 reads / 13,673 writes / 5,370 HTTP plus 42 background invocations**, also exactly reconciled. Misses consumed **4,578,002 rows (65.7%)**, hits 36,942 and bypass routes the remainder. All 15 recorded errors were 4xx: ten expected metadata `library_changed` conflicts and five other client/not-found responses; there were **zero 5xx and zero full fallback**. Background work used 351,228 reads. Seven native imports were delta mode (805 reads / 190 route writes), with no native full import.

Local-first rollout and acceptance work is a material part of the Nov26 load: `/local-sync/manifest`, paged snapshot and delta routes made **1,508 requests and read 1,109,259 rows (15.9% of the partial total)**. That includes 206 manifest requests, 1,215 snapshot page requests and 87 delta requests. The manifest bucket also spans pre/post materialization behavior, while the snapshot traffic includes the authenticated clean disposable restore and repeated client/protocol verification. It is therefore not representative of ordinary verified-mirror startup, which should only pull a small delta, and the partial total cannot be used as causal evidence for local-first savings or projected to a complete day.

No manual Last.fm sync, page/cache warming, production mutation, runtime edit or deployment was performed by this heartbeat. The only application request was the bounded authenticated `/usage` read; detailed reconciliation used read-only D1 queries. Keep **Workers Paid**: Nov26 already exceeds the 5M Free daily limit before close, the final Worker has not yet produced a complete ordinary-workload UTC day, and the seven-day/headroom/billing gates remain unmet. Resume complete-day measurement after rollout/restore activity settles, separating local-sync bootstrap traffic from steady delta traffic and ordinary statistics reads.

## 2026-11-27 installed suspended-playback/local-state follow-up — Mac 215 and iPhone 225

Signed universal Stats macOS 2.0 (215), executable SHA-256 prefix `8a22b8b0`, is installed and opens successfully. Its SQLite store passes `quick_check` at cursor 1638. Signed Stats iOS 2.0 (225) was re-audited after renewing the app and widget development profiles, then installed in place at 21:45:56 Vietnam time. Inventory reports build 225, the database UUID remains `A9C64922-D2F9-4CC4-9809-DF12D9A38793`, and copied pre/post-install main DB and WAL files are byte-identical. The copied database passes `quick_check` at cursor 1637, so installation did not rebuild or alter the user's mirror. The renewed profile expires 2026-12-04 21:41 Vietnam time.

The frozen release includes deterministic suspended-play recovery gated by durable start and native last-played/play-count evidence, exact-PID album last-played overlay with targeted history invalidation, bounded chronological route/scroll restoration across a WebView remount, and clear ordinary album artwork. Focused packet tests, native recovery tests, Swift typecheck, web/Mac builds, frozen manifests, signatures, embedded frameworks, icons and binary recovery markers passed independent review. One automatic iPhone launch was denied by iOS Security because the renewed developer profile has not yet been explicitly trusted by the user; no retry was made. Therefore physical iPhone recovery, artwork and remount behavior are not yet claimed. The remaining action is for the user to trust the renewed profile and open build 225 normally; do not reinstall, clear data or create a test play. No Worker, D1 row, server setting, Last.fm reconciliation or user playback data changed. Keep Workers Paid.

## 2026-11-27 final local-first acceptance — Mac 203 and iPhone 210

The requested local-first client goal is accepted as complete. The user explicitly confirmed a fresh Wi-Fi-off/airplane-mode reopen on Min Phone: offline data displayed correctly, the expected Aephanemer playlist contained all **37** songs, and the requested Today, Diễn biến/Trend, month and Artists → Điểm pages all rendered. This closes the last physical UI gate; no reinstall or destructive device reset was used.

The accepted artifacts are signed universal Stats macOS **2.0 (203)** and signed Stats iOS **2.0 (210)**. Mac 203 previously rendered Today, Playlist, All Time, Top 100 and Artists → Điểm from a signed offline clone and passed real-profile cross-route timing checks. iPhone 210 was installed in place with its existing container preserved. A quiescent physical SQLite copy passed `quick_check` at cursor **200** and contains one checksum-exact schema-v2 `same-device-complete-v1` playlist roster: **386 playlists, 46,112 ordered item occurrences and 5,820 tracks**. The target 37-song playlist is ordered and duplicate-free.

Supporting protocol evidence remains valid:

- A clean authenticated production restore through the real `CloudPlayStore` imported **28,097 rows** into disposable SQLite, matched all eight manifest tables, restored 3,176 tracks, 17,253 logical plays and 17,254 observations, reassembled the playlist projection, passed `quick_check` and applied the post-snapshot delta tail.
- Ordinary installed-client deltas advanced durable cursors without rebuilding or replacing user data. Verified mirrors skip repeated full chart parity downloads; normal launches push the outbox and pull bounded deltas in the background.
- One genuine installed-mirror logical play is backed by exactly one native and one Last.fm observation inside the reconciliation window, with no duplicate logical play. Migration 0036 keeps materialized play counts exact for ignored duplicate Last.fm inserts.
- Canonical All-time song/artist/album counts matched, and exact real-mirror period comparisons matched October 2026 month-song history, October 2026 ordinary-song history and 2025 artist history, including order and rank histories. This is representative parity evidence rather than an exhaustive week/album-period matrix; exhaustive historical sampling is not a remaining release gate.
- Native Board returned 20 periods with all eight artist-point components; settings, board, notifications and the other primary local routes are covered by the verified native-route and offline view-model suites. Playlist membership/order is now durable in native SQLite rather than depending on an HTML cache or ordinary page HTTP.

Cloudflare remains the authoritative sync, backup and recovery service and continues Last.fm reconciliation. Optional external Apple Music/catalog navigation, remote artwork/enrichment and playback of media that is not downloaded locally still require connectivity, but these optional external actions do not block a Stats screen when the native mirror is ready. Keep **Workers Paid**: the local-first acceptance is not evidence that the D1 Free seven-day/headroom/billing gates have passed, and it does not authorize a plan downgrade.

## 2026-11-27 installed search/UI follow-up — iPhone 217 and Mac 204

Signed iPhone build 217 was independently audited, installed in place at 11:42:46 and opened at 11:43:10 Vietnam time with the existing SQLite container preserved. Its copied DB passes `quick_check` at cursor 266 with 3,176 tracks, 17,253 plays and one roster row; canonical TR00100 has current membership/PID and effective weight 0.75. Signed universal Mac build 204 was independently audited, installed around 11:45 and launched at 11:47:28; its installed executable matches audited SHA prefix `356c5187`, and its copied DB passes `quick_check` at cursor 364 with 3,176 tracks/17,253 plays. Frozen source and artifacts add the local search identity/ranking projection, verified-library Add suppression, 3/4 badge/menu propagation, literal native cloud/offline marker, native-device P/M provenance and iPhone child-route edge-back behavior. Focused coverage passed 18/18; the iPhone and Mac frozen manifests verified 132/132 and 134/134 respectively, with valid deep signatures, expected architectures and dependency paths. Product bundles contain no preview fixture or synthetic removed/search state. This checkpoint does not replace the user's build-216 offline completeness acceptance and does not claim the new UI/search behavior has been physically accepted yet. No Worker, migration, cache warming or plan change was performed; keep Workers Paid.

## 2026-11-27 Mac 206 durable-roster/performance checkpoint

The user has confirmed iPhone build 217 is OK. Mac build 204 remained slow because its SQLite playlist roster had zero rows: Home waited on a cold native Mac playlist snapshot and local-library payload, and the available server playlist candidate was correctly rejected because it belonged to the iPhone namespace. Build 206 keeps the iOS proof unchanged but treats a structurally valid `macOS Media Library` ITLibrary snapshot as the Mac device authority, renders a verified Mac LastGood before background verification, seeds after paint, removes synchronous AppleScript enrichment from the background snapshot path and persists through bounded fragmented-header transport. The combined focused gate passes 62/62; the final rebuilt signed universal artifact matches installed executable SHA prefix `d11dbfb5` and passed 134/134 source-manifest verification. Read-only installed evidence shows `quick_check = ok`, cursor 385 and one schema-v2 `same-device-complete-v1` row with 409 playlists, 94,182 ordered occurrences, 3,330,920 payload bytes and a recomputed/stored checksum; the first seed committed about nine seconds after launch. This closes the missing-persistence cause but is not yet physical steady-state acceptance. Require one ordinary second cold open and Home-return comparison before calling Mac 206 smooth. No Worker/D1/billing change; keep Workers Paid.

## 2026-11-27 Mac 207 primary-library membership checkpoint

Signed universal Mac build 207 was independently audited, installed and launched; executable SHA prefix `8042f964` and release ZIP prefix `2eb59b66` match the frozen artifact, while the build-206 backup remains available. The reported In Flames expansion was not a chart/history error: `ITLibrary.allMediaItems` exposed 67 songs/16 albums, including playlist-only cloud/catalog rows, whereas the primary/master Music Library and SQLite both contained 42/7. Build 207 restricts `/library-local` to verified primary membership, retains playlist-only/cloud membership in the separate roster, preserves canonical data on an unavailable primary library, prevents explicit native nonmembers from being promoted/appended by the positive JS overlay, removes the iPhone-export bootstrap from Mac and applies `in_library` to both the native artist aggregate and early fallback. Installed `/library-local` returned 3,185 rows and In Flames 42/7 with the false representative rows absent; the visible Artist screen shows 39/6 because the existing disliked/archive filters intentionally hide three primary rows. The Mac-only duration layout was also verified from the actual accessibility tree with duration adjacent to the title. The DB remains `quick_check = ok`; the 409-playlist/94,182-occurrence roster and checksum prefix `67b30daf` are unchanged. Focused native/layout coverage passed 8/8 and the artifact/source manifest and clean-resource checks passed. This is installed measured evidence rather than separate user acceptance. iPhone build 217 and the Worker/D1 deployment are unchanged; keep Workers Paid.

## 2026-11-27 catalog-only shortcut crash fix — iPhone 218 and Mac 208

The Mac 207/iPhone 217 crash path assigned an Apple catalog store ID to local `tid`; opening the shortcut sheet then issued local song-detail/ranking reads for a row that could not exist. Mac converted the missing optional row into an invalid top-level `NSJSONSerialization` value and exited with `SIGABRT`. The reviewed client fix keeps catalog and local identities separate, preserves Add/play/queue actions and accepts fallback local identity only for a single exact edition match. Both native JSON bridges now serialize missing optional rows as `null`, accept valid fragments and reject unsupported/non-finite values with a controlled 500. Independent source/artifact review passed for signed iPhone 218 (arm64 app/widget, executable prefix `4a53fdf0`, IPA prefix `84f19b70`) and universal Mac 208 (executable prefix `2f6df60f`, ZIP prefix `5dd68231`); manifests, signatures, frameworks/runpaths and active product JS matched the frozen source with no demo fixture injection.

iPhone 218 was installed in place at 14:25:42 Vietnam time with its DB UUID preserved and inventory reports 2.0/218; its one automatic launch attempt failed only at the remote tunnel (`0xE8000112`), so do not claim physical iPhone UI acceptance yet. Mac 208 is installed and running. The exact catalog-only flow that previously crashed—In Flames → Apple Music catalog → Foregone bonus edition → “The Beginning of All Things That Will End” → shortcut menu—now opens, closes and navigates back without terminating the process; no new crash log appeared. Direct missing catalog song-detail/ranking reads return JSON `null` and the native process remains alive. No Worker/D1/billing change occurred; keep Workers Paid.

## 2026-11-27 actionable reconciliation — iPhone 219 and Mac 209

Signed iPhone build 219 was independently audited, installed in place at 14:51:53 Vietnam time with the build-218 database UUID preserved, and launched successfully at 14:51:56; inventory reports 2.0/219. Signed universal Mac build 209 was independently audited, installed and restarted with executable SHA prefix `48d98192`; the build-208 rollback remains available. Both frozen artifacts passed deep signing, architecture, dependency/runpath, provisioning, source-manifest and product-resource checks. The active bundles contain the reviewed reconciliation controls and no preview fixture injection.

Settings → Đối soát and “Mở tất cả” now show `Xử lý` only for a row with a positive safe server play ID. The control merely starts the existing review selection; the user must explicitly choose OK, Merge or Xoá, and Xoá retains its confirmation prompt. Outside-library/null-track rows remain actionable through the server play ID without inventing a catalog or Stats track identity. Duplicate events remain distinct, local unsynced native UUIDs are excluded, review selection cannot mix with playback/native-queue selection, failures retain the selection, and only acknowledged success clears/invalidate it. No reconciliation outbox was added: offline failure is visible and retryable, never reported as applied. Focused callback/render/identity coverage passes 11/11 and the web build passes.

On actual Mac 209, the Last.fm-only “Em Múa Em Ca” row exposed “Chọn nhiều lượt nghe”; selecting it displayed a checkbox plus `1 lượt / OK / Merge / Xoá`. Escape cancelled the selection and no reconcile request was submitted. Settings itself opened, but the current live pending count was zero, so the inline `Xử lý` button is covered by source/render/callback tests rather than a live-data click. No production play, server, Worker/D1 or billing mutation occurred; keep Workers Paid.
## 2026-11-28 UTC D1 heartbeat

Production is Worker `228529f0-8af4-4b59-9fba-80bffe81b11a` at 100%, deployed 12:04:30 UTC. Nov 26 closed at 7,060,774 reads / 13,860 writes / 5,425 HTTP + 43 background, with zero 5xx. Nov 27 closed at 21,485,358 reads / 32,914 writes / 8,426 HTTP + 42 background, with five 5xx (four song-rank and one song-detail request). At the Nov 28 route snapshot, the partial day reached 35,257,945 reads / 23,204 writes / 9,195 HTTP + 40 background, with five history 5xx. Zero full-sync-required errors across all three days. Route reads reconcile exactly. Route writes were 2,924 / 15,978 / 4,734 respectively, and instrumentation accounts for another two writes per invocation.

Nov 27 misses accounted for 17,557,949 reads, led by current song history (8,245,031). Nov 28 misses accounted for 22,871,246 reads, led by artist history (10,122,942 across 211 misses). Three existing manual sync requests accounted for 4,258,799 reads. Snapshot calls fell from 1,215 on Nov 26 to zero on Nov 27 and returned to 284 on Nov 28. The daily buckets cannot attribute these requests to a caller or place the failures before or after the final deploy. All three days combined multiple Worker versions and rollout or reconciliation work.

Health, authenticated usage, status and manifest returned 200. The manifest served cursor 2677 with 3,176 tracks and 17,271 plays. Last.fm reports a completed seven-day fetch at 12:07:34 UTC with 31 fetched and zero insertions/deletions/reconciliations. Cloudflare's rolling 24h showed 37,697,075 reads and 26,962 writes, a separate window from UTC telemetry. Keep Workers Paid and measure complete days after the final deployment. This check ran no manual sync or expensive history probes.

## 2026-11-29 UTC D1 heartbeat

Worker `00edff3d-461c-4ad3-9cb1-f5cba7f7d1cd` reached 100% at 02:30:53 UTC. Nov 28 closed at 48,263,348 reads / 40,573 writes / 12,102 HTTP + 42 background, with 30,317,807 miss reads, five history 5xx, and 19 metadata revision conflicts. The Nov 29 partial snapshot reached 12,776,441 reads / 14,737 writes / 1,206 HTTP + 38 background, with 6,964,329 miss reads, eight metadata revision conflicts and zero 5xx. Zero full-sync-required errors both days. Route totals reconcile exactly with daily totals after adding two instrumentation writes per invocation. Both days include deployments. These are Worker meters, with no current independent Cloudflare billing reconciliation.

Nov 29 partial has zero snapshot page requests, 55 manifests / 660 reads and 39 delta requests / 746,858 reads. Current song-history misses cost 4,264,988 and cron cost 3,702,250. Two native full requests cost 103,432 reads, with no evidence of server-forced fallback. Health, usage, status and authenticated manifest responded successfully, and the manifest reached cursor 6006. The latest recorded Last.fm result has 24 fetched and seven inserted. Keep Workers Paid. This check used read-only telemetry and bounded probes.

Case-specific reconciliation audit: Raise All Thy Horns server rows 17274 (native iOS, Last.fm timestamp 11:20:56 VN) and 17293 (Last.fm at the same 11:22:39 VN completion as 17274) share track TR03107 and album. Cry Thunder rows 17284 (recovered iOS, with Last.fm) and 17294 (native Mac library) share track TR03234 and server native start, with completions one second apart. Both pairs are also present in the build-246 iPhone SQLite audit copy. The user reports one iPhone play. No manual sync or reconciliation action was run during this check.

## 2026-11-30 UTC D1 heartbeat

Production Worker `148e6ae8-274e-4b7f-8acd-927fd9565e9b` reached 100% at 15:30:05 UTC. Health returned 200. Nov 29 closed at 21,706,085 reads / 27,190 writes / 2,999 HTTP plus 40 background invocations. The Nov 30 partial sample had 26,329,761 reads / 30,571 writes / 9,152 HTTP plus 39 background invocations. Reads reconcile exactly with route telemetry, and route writes reconcile after adding two instrumentation writes per invocation. These are internal counts. Nov 30 includes deployments and manual sync traffic and is not a steady-state day.

Both UTC buckets had zero 5xx, full-sync-required errors and snapshot page requests. Delta reads fell from 1,217,732 over 61 requests to 452,675 over 153 requests. Nov 30 cron accounted for 7,030,283 reads, artist-history misses for 3,037,707 and today song-history misses for 2,578,060. Of the 183 Nov 30 4xx responses, 147 were playlist-ranking projection POSTs and 34 were metadata revision conflicts. Daily telemetry cannot identify the projection response bodies or place the errors before versus after deploy. The projection table confirms newer successful submissions after deploy from both iOS (253 playlists, one positive session timestamp) and Mac (258 playlists). Keep Workers Paid and track the projection error count at the next check. This check issued no manual sync or production write.

## 2026-12-01 UTC D1 heartbeat

Worker `e133e69b-1158-46ae-85f8-5b388721d081` reached 100% at 08:16:45 UTC and health returned 200. Nov 30 closed at 29,925,409 reads / 33,921 writes / 10,610 HTTP plus 40 background invocations. Dec 1 at about 16:24 UTC had 25,634,207 reads / 41,076 writes / 14,276 HTTP plus 37 background invocations. Daily and route reads match. Writes reconcile after adding two telemetry writes per HTTP/background invocation. These are internal UTC counts. Nov 30 included deploys and manual sync. Dec 1 is partial and includes a deploy.

There were zero snapshot page requests and zero full-sync-required errors in both buckets. Delta cost 507,876 reads over 156 requests on Nov 30 and 751,897 over 152 so far on Dec 1. Dec 1 artist-history misses and cron each accounted for about 5.1M reads. Nov 30 closed with 192 4xx and zero 5xx. Dec 1 had 108 4xx, including 77 projection POSTs and 13 metadata conflicts, plus 27 5xx confined to Discovery (17 Last.fm, nine similar-albums and one similar-track request). The Discovery route maps upstream/source failures to 503, but the daily meter does not identify the exception or place failures before or after deploy. Continue tracking both error groups. Workers Paid stays in place. The check used read-only D1 queries and one health probe.

## 2026-12-02 UTC D1 heartbeat

Worker `e133e69b-1158-46ae-85f8-5b388721d081` remains at 100%. Dec 1 closed at 26,332,073 reads / 49,061 writes / 18,209 HTTP plus 39 background invocations. Dec 2 at about 16:08 UTC had 11,783,713 reads / 22,434 writes / 9,186 HTTP plus 35 background invocations. Route counts reconcile exactly to the internal UTC meter, including two instrumentation writes per invocation. Dec 1 includes deployments and Dec 2 is partial. Keep Workers Paid.

Both dates recorded zero snapshot pages and zero full-sync-required errors. Dec 2 delta reads were 122,944 across 146 requests, compared with 751,921 across 153 requests on Dec 1. Dec 2 had 137 4xx, including 135 projection POSTs and two metadata conflicts, and 37 5xx, including 35 similar-album requests and two recorded manual sync requests. All 35 similar-album requests returned 5xx in this sample. The meter does not identify upstream causes or callers. No manual sync was triggered for this check.

## 2026-12-03 UTC D1 heartbeat

Production Worker `6f27b4b6-6ede-4da5-9c73-ac3dba040036` reached 100% at 13:32:08 UTC. Dec 2 closed at 17,801,875 reads / 40,342 writes / 15,128 HTTP plus 37 background invocations. Dec 3 at about 15:58 UTC had 17,760,644 reads / 24,421 writes / 8,969 HTTP plus 35 background invocations. Route reads match the daily meter. Route writes reconcile after adding two instrumentation writes per invocation. Dec 3 is partial and includes a deployment. Both dates exceed the Free daily read limit on the internal meter. Keep Workers Paid and assess billing separately.

Both dates show zero snapshot page requests and zero full-sync-required errors. Dec 3 delta reads reached 730,435 over 98 requests, versus 367,978 over 178 requests on Dec 2. Dec 3's largest costs were cron (4,633,248), today's song history (3,553,644) and short Recent requests (2,711,442). Dec 2 closed with 38 5xx, including 35 similar-album requests and three manual-sync requests. Dec 3 had zero recorded 5xx, 44 playlist projection POST failures (4xx, none 409), and 12 artist-detail 4xx for Visions of Atlantis accounting for 1,067,448 reads. Daily telemetry cannot place the failures before or after deploy or establish the response codes beyond these recorded classes. This check used read-only production queries.

## 2026-12-04 UTC bounded Recent and Bonus lookups

Migration `0043_bound_play_lookups.sql` applied additive indexes. Worker `b8e0f357-56c3-4cdc-8a27-73139caecac1` reached 100% at 02:27:29 UTC. The dry bundle differed from the prior live Worker only in the four reviewed areas. Recent splits exact timestamp and bounded normalized-identity checks and preserves the original ordering, status and limit. One production request for 25 rows went from 207,682 to 69 reads with identical response SHA-256. Independent same-state SQL comparison after index creation gave identical 25 rows and 350 to 68 reads. Production query plans use bounded ranges for both fuzzy checks and the existing unique index for exact timestamps.

Bonus neighbor lookups use completion-order indexes and preserve the date window and award rules. Cron logs D1 counts per step while keeping existing daily accounting. Song history shares the formula-keyed current chart memo and reads snapshot source precedence once per response. Exact prior/new bundle parity passed on a 3,100-track, 17,000-play fixture for Recent limits 1/25/200 and three history projections. The three history projections built the current chart once. Typecheck and 43 focused tests pass. The broader suite has 27 failing assertions out of 224, including old Last.fm and historical fixtures. Production health, Recent and authenticated schema-2 manifest returned 200. Daily cron and history savings await ordinary workload. Keep Workers Paid.

