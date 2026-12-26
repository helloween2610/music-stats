> **Backend bản chính V2.** Deploy từ `/Volumes/MIN LAB/Pepple app/music-stats-v2/server` tới Worker production hiện có.

# stats — server thống kê nghe nhạc (Cloudflare Workers + D1)

- URL: https://stats.helloween2610.workers.dev
- Database D1: `music-stats` (APAC)
- Lịch đồng bộ Last.fm (giờ Việt Nam, `src/schedule.ts`; cron chạy mỗi giờ, giờ khác bỏ qua):
  - Thứ Hai–Thứ Sáu: 0h, 7h, 9h, 13h, 14h, 18h, 20h, 21h, 22h, 23h
  - Thứ Bảy, Chủ nhật: 0h, 2h, 7h, 9h, 11h–23h
  - Nút "Đồng bộ" trên app: `POST /sync` bất cứ lúc nào (tối đa 1 lần/phút).
- Mỗi lần đồng bộ chỉ đọc lại hôm qua và hôm nay: thêm lượt gửi muộn, xoá lượt đã xoá hoặc đã sửa trên Last.fm (chỉ khi lấy đủ cả cửa sổ và số lượt mất không quá một nửa). Server ngừng nhiều ngày thì lấy tiếp từ lượt cuối cùng đang lưu. Sau đó ghép lượt nghe với thư viện, lấy thêm 15 ảnh.
- Thư viện Apple Music: chỉ khi bấm nút "Đồng bộ thư viện" trên app (`POST /library/sync-request`); máy Mac kiểm tra `GET /library/sync-request` mỗi 3 phút, thấy yêu cầu thì đọc `Songdata.txt` trên iCloud và đẩy lên (`sync/library_sync.py --poll`).

## Nguồn dữ liệu

| Giai đoạn | Nguồn |
|---|---|
| trước 2/12/2024 | nhật ký Lark (`Song PC MM data+`), nhập một lần |
| từ 2/12/2024 | Last.fm (`user.getrecenttracks`) |
| thư viện | Lark `Song data` (nhập một lần), sau đó tự cập nhật từ file xuất Apple Music `Songdata.txt` trên iCloud Drive (xem "Đồng bộ thư viện") |

## API (cần header `Authorization: Bearer <APP_TOKEN>`, trừ /health)

| Endpoint | Việc |
|---|---|
| `GET /health` | kiểm tra sống |
| `GET /status` | số lượt nghe theo nguồn, trạng thái đồng bộ |
| `POST /sync` | nút "Đồng bộ": lấy Last.fm hôm qua + hôm nay ngay, ghép bài (tối đa 1 lần/phút; token chỉ đọc cũng được) |
| `GET /notifications?limit&before` | danh sách thông báo đã lưu, số chưa đọc, cài đặt và cursor trang tiếp theo |
| `POST /notifications/read` | đánh dấu một nhóm ID hoặc tất cả thông báo đã đọc (`USER_TOKEN`) |
| `GET\|POST /notifications/settings` | đọc hoặc cập nhật các nhóm thông báo (`USER_TOKEN` cho POST) |
| `GET\|POST /library/sync-request` | nút "Đồng bộ thư viện": POST tạo yêu cầu, GET xem trạng thái `idle` / `pending` (chờ máy Mac) / `done` (+ `summary`); token chỉ đọc cũng được |
| `POST /match` | ghép thêm 500 lượt chưa thử |
| `GET /summary`, `/recent`, `/daily` | thẻ tổng, lượt nghe gần đây, biểu đồ tuần này |
| `GET /charts/songs?window=7d\|1m\|100d\|week\|month\|at\|ft0424` | bảng xếp hạng bài; `week`/`month` có `previous`, `change` so với kỳ trước |
| `GET /charts/artists?window=at\|ft0424\|7d\|1m\|100d\|week\|month` | bảng xếp hạng nghệ sĩ, `tracks` = số bài đã nghe trong kỳ ("n bài"); `week`/`month` có `previous`, `change` |
| `GET /charts/albums` | xếp hạng album mọi thời đại (mức lv1–lv3, rồi số giờ) |
| `GET /points/artists` | điểm nghệ sĩ "Điểm" = Lark R ALL (pt), trong nhóm `settings.r_all_artists` |
| `GET /board?kind=ww\|mm\|yy&limit` | bảng Top 1–3 theo tuần / tháng / năm (Lark R ALL data+) |
| `GET /board/compute?kind&from&to` | tính lại một kỳ (không lưu), để đối chiếu |
| `GET /artists/alltime?sort=hours\|plays\|points` | nghệ sĩ mọi thời đại + hạng 7D/1M/100D/fT04/24 + cờ Lark "*" (đang nóng) / "!!!" (top 10 fT04/24 nhưng ngoài top 15 cả 7D, 1M, 100D) |
| `GET /artists/week?asOf&limit` | top nghệ sĩ tuần này, lượt theo từng ngày T2…CN |
| `GET /history/artists?months&top` | hạng nghệ sĩ mọi thời đại cuối mỗi tháng + lên/xuống; mỗi tháng có lượt, giờ, hạng trong tháng; `rising` = nghệ sĩ đang lên của 2 tháng gần nhất |
| `GET /artist/<tên>` | chi tiết nghệ sĩ: các hạng, cờ, khoảng cách TB giữa các ngày nghe, giờ theo tháng (so với tổng), lượt theo tuần (26 tuần), top bài, điểm |
| `GET /song/<track id>` | chi tiết bài: thông tin, hạng/mức mọi thời đại, điểm RA, lượt theo tháng, lịch sử hạng |
| `GET /usage` | số dòng D1 đã đọc/ghi hôm nay (ngày UTC) do Worker tự đếm, `level` ok / warn (≥60%) / critical (≥80%), `message` |
| `GET /artwork` | ảnh: `artists[tên]`, `tracks[track_id]` (bìa album của bài), `albums["nghệ sĩ\u001falbum"]` |
| `POST /artwork/fill?n=20` | lấy thêm ảnh ngay (cron tự lấy 10 ảnh mỗi lần chạy) |
| `GET /library` | số bài, đồng bộ Last.fm gần nhất, số lượt chưa khớp, quy tắc |
| `GET /library/unmatched?limit&offset` | lượt Last.fm chưa khớp (gộp theo nghệ sĩ + tên) kèm tối đa 3 gợi ý |
| `POST /library/match` `{artist,title,album,track_id}` | ghép tay: lưu alias + gắn mọi lượt cùng tên |
| `GET /library/search?q` | tìm `artists`, `songs`, `albums`, không phân biệt hoa thường và dấu ("nhat ky" ra "Nhật Ký"); danh sách tìm kiếm giữ trong cache, 1 dòng đọc mỗi lần |
| `GET /library/tracks?offset&limit` | toàn bộ bài (tối đa 1.000 mỗi trang) cho script đồng bộ thư viện |
| `POST /library/import` `{upserts, finish}` | script đồng bộ gửi bài mới / trường thay đổi (≤ 200 dòng mỗi lần); `finish` ghi `sync_state.library`, làm mới cache, ghép lại lượt Last.fm chưa khớp |
| `GET\|POST\|DELETE /library/title-rules` | quy tắc thay thế tên bài: Last.fm gửi `b` → bài thật `c` (nhận `[{b, c}]` hoặc `[{from, to, artist?}]`; DELETE `?from=`) |
| `GET\|POST /settings/rules` | công tắc quy tắc (hiện có: `mergeRemaster` gộp bản remaster) |
| `GET /history/songs`, `/overview`, `/ratings`, `/release-years` | lịch sử hạng, tổng quan (nghệ sĩ có `spark` = giờ 12 tháng theo `sparkMonths`), điểm bài, năm phát hành |
| `POST /snapshots` | chụp hạng tháng còn thiếu + tính bảng Top 1–3 còn thiếu (tối đa 6 kỳ mỗi lần; cron cũng làm) |

## Lệnh thường dùng

Deploy giao diện bằng `zmp deploy` không cập nhật Worker hoặc database. Với API mới, cần áp dụng migration và deploy backend V2 trước, sau đó mới deploy giao diện.

### Lyrics và lịch phát hành

- `GET /discovery/lyrics/<track id>`: lời không chạy theo thời gian từ LRCLIB.
- `GET /discovery/apple-music?id=<release-group>&artist=...&title=...`: ưu tiên link Apple Music đã gắn với bản phát hành trên MusicBrainz, đối chiếu nghệ sĩ/tên album và ưu tiên storefront Việt Nam nếu có. Nếu thiếu, tìm bằng iTunes Search API Việt Nam. Trả link tìm kiếm khi chưa khớp hoặc nguồn giới hạn truy cập; chỉ gọi khi chạm album. Cache MusicBrainz 24 giờ, Apple 1 giờ, giới hạn Apple một truy vấn mỗi 3,2 giây. Không lưu lỗi nguồn thành kết quả thiếu album.
- `GET /discovery/upcoming?cursor=0~0`: lịch phát hành từ MusicBrainz; lấy trang tiếp theo bằng `next` cho đến khi bằng `null`. Chỉ lấy nghệ sĩ trong thư viện có tổng thời gian nghe trên 30 phút.
- Cần migration `0010_discovery_cache.sql`. Cache nguồn đặt tại D1: LRCLIB 7 ngày, MusicBrainz 24 giờ; HTTP 503 kèm `Retry-After` khi nguồn lỗi hoặc giới hạn truy cập.
- Hai API dùng cùng Bearer token và domain của API thống kê. Worker tự gọi nguồn; không cần máy Mac. Preview web dùng middleware riêng nên chạy được tại máy chưa chứng minh backend production đã cập nhật.
- Kiểm tra sau deploy: Lyrics trả HTTP 200 với `status` hợp lệ; lịch phát hành trả HTTP 200 với `rows`, `checked`, `total`, `next`. HTTP 404 `not found` ở cả hai route thường là Worker còn chạy bản cũ.

### Thông báo

- Server tạo thông báo sau khi đồng bộ Last.fm và sau khi quét lịch phát hành hoàn tất. App chỉ đọc dữ liệu đã lưu; mở app hoặc màn Thông báo không kích hoạt quét.
- Các nhóm hiện có: bài vào Top 100 hoặc tăng qua mốc quan trọng; nghệ sĩ Top 25 quá nhịp nghe; nghệ sĩ chuyển sang `!!!`; bản phát hành mới, đổi ngày, còn 7 ngày hoặc phát hành hôm nay; tóm tắt thay đổi trong ngày.
- Lần chạy đầu chỉ tạo snapshot, không báo lại dữ liệu cũ. `fingerprint` chống tạo trùng khi cron hoặc đồng bộ chạy lại. Lịch sử được giữ 180 ngày.
- Backend mới cần migration `0013_notifications.sql` trước khi deploy Worker. Giao diện có fixture riêng tại `browser.html?notifications=mock` để xem thử mà không ghi dữ liệu server.

```bash
npm run dev                        # chạy thử trên máy (đọc .dev.vars)
npx tsc --noEmit                   # kiểm tra kiểu
npx wrangler d1 migrations apply music-stats --remote
npx wrangler deploy                # đưa lên Cloudflare sau migration
npx wrangler tail                  # xem log trực tiếp
```

## Đồng bộ thư viện (Apple Music → server)

Máy Mac: Music → File → Library → Export Playlist… lưu đè `iCloud Drive/Songdata.txt` (Unicode text).
Agent launchd `com.minlab.music-stats.library-sync` thấy file đổi thì chạy `sync/library_sync.py` (và mỗi giờ thử lại nếu lần trước lỗi):
ghép từng dòng với bài trên server (file không có mã bài: tên + ngày thêm → tên + nghệ sĩ + album → … ), rồi chỉ gửi bài mới và trường thay đổi.

- Bài cũ: cập nhật tên, nghệ sĩ, album, thể loại, thời lượng, năm, comments, lượt/bỏ qua Apple, rating, lần nghe cuối. **Không** đổi `date_added`, `plays_to_12_2024` (giữ số Lark).
- Bài mới: mã TR/AT/AB/GE tiếp theo, `plays_to_12_2024 = 0`.
- Bài không còn trong file: `in_library = 0` (không xoá; số liệu vẫn tính như Lark).
- Chỉ lượt Last.fm chưa khớp được ghép lại; lượt nhật ký Lark giữ nguyên.

```bash
cd ../sync
./install.sh                       # cài / cập nhật agent (chép script vào ~/Library/Application Support/music-stats)
python3 library_sync.py --dry-run  # xem trước sẽ đổi gì (liệt kê bài mới, bài mất, đổi tên)
python3 library_sync.py --force    # chạy ngay dù file chưa đổi
python3 library_sync.py --link 'https://www.icloud.com/iclouddrive/048028e7YleM8fSkv9nSwvBHw#Songdata'  # đọc từ link chia sẻ (không cần máy Mac)
tail -f ~/Library/Logs/music-stats-library-sync.log
./install.sh --uninstall
```

## Việc chờ hạn mức D1 (chạy sau 7:00)

`scripts/apply_pending_remote.sh`: migration còn thiếu, bảng Top 1–3 của Lark, sửa My Rating, khoá NFC, quy tắc thay thế, tính các kỳ còn thiếu, sync. Chạy được nhiều lần (các bước đều ghi đè).

## Nhập lại dữ liệu từ Lark

```bash
python3 scripts/export_lark.py            # xuất 23 bảng ra scripts/out/lark/
python3 scripts/build_import_sql.py       # tạo import_local.sql / import_remote.sql
npx wrangler d1 execute music-stats --local --file scripts/out/import_local.sql
```

Bảng Top 1–3 của Lark (đến WW 22/2026, T05/26, năm 2025) và danh sách 30 nghệ sĩ chấm điểm:

```bash
python3 scripts/build_board_sql.py        # tạo scripts/out/board.sql
npx wrangler d1 execute music-stats --remote --file scripts/out/board.sql --yes
python3 scripts/validate_board.py         # so bảng server tự tính với bảng Lark (cần npm run dev)
```

`import_local.sql` chứa toàn bộ nhật ký Lark, dùng để đối chiếu bộ tính toán với số liệu Lark.
`build_import_sql.py` còn khôi phục các tên bài bạn đã sửa tay trong Lark bằng cách ghép lượt nghe Last.fm với Lark theo ngày/giờ/phút (cần `scripts/out/lastfm_scrobbles.json`).

Bí mật (`wrangler secret put`): `LASTFM_API_KEY`, `APP_TOKEN` (toàn quyền), `READ_TOKEN` (chỉ GET, dùng cho Claude Design / bản xem thử). Bản sao trên máy ở `.dev.vars` (không đưa lên git).

Gói: **Workers Paid** (5 USD/tháng, từ 02/10/2026). Không còn giới hạn theo ngày; mỗi tháng có sẵn 25 tỷ dòng đọc và 50 triệu dòng ghi D1, 10 triệu request Worker; vượt thì tính thêm theo triệu dòng. (Trước đó gói miễn phí: 5 triệu dòng đọc / 100 nghìn dòng ghi mỗi ngày, server ngừng khi vượt.)

## Ghép lượt nghe với thư viện (src/match.ts)

Chỉ ghép lượt **Last.fm**; lượt trong log Lark giữ nguyên cách ghép của Lark (để khớp số Lark). Thứ tự:
1. bỏ số thứ tự đầu tên ("084 Beyond the Dark Sun 2.1" → "Beyond the Dark Sun 2.1", như `Title (lower)` của Lark);
2. alias: quy tắc thay thế trước, rồi alias học từ Lark / ghép tay;
3. tên + nghệ sĩ khớp bài trong thư viện;
4. bỏ hậu tố "(… Remaster)" (công tắc `mergeRemaster`).
Khoá so sánh chuẩn hoá NFC + chữ thường (`matchKey`): file Apple ghi "é" thành "e" + dấu rời, Last.fm gửi "é".

Quy tắc thay thế của bạn nằm ở `scripts/title_rules.json` (36 quy tắc). Mỗi quy tắc chỉ áp cho nghệ sĩ của bài đích, nên "Time" của Helloween không bị đổi thành "Time 2.1" của Wintersun. Nạp hoặc nạp lại:

```bash
curl -X POST -H "authorization: Bearer $APP_TOKEN" -H "content-type: application/json" \
  --data @scripts/title_rules.json https://stats.helloween2610.workers.dev/library/title-rules
```

Khoá cũ chưa chuẩn NFC: `python3 scripts/fix_nfc_keys.py --remote` rồi `npx wrangler d1 execute music-stats --remote --file scripts/out/fix_nfc_keys.sql --yes`.

## Cảnh báo hạn mức (src/usage.ts)

Worker tự cộng số dòng đọc/ghi của mọi request và lần chạy cron vào `usage_daily` (theo ngày UTC). `GET /usage` cộng cả tháng và so với phần có sẵn của gói trả phí (`level` ok / warn ≥60% / critical ≥80%). Không tính lệnh wrangler chạy tay; số đầy đủ ở Cloudflare GraphQL (`d1AnalyticsAdaptiveGroups`).

## Ảnh (src/artwork.ts)

Bìa album: Last.fm `album.getInfo`, không có thì Deezer. Ảnh nghệ sĩ: Deezer (Last.fm không còn ảnh nghệ sĩ). Cron lấy 10 ảnh mỗi lần chạy, album/nghệ sĩ nghe nhiều trước; không tìm thấy thì thử lại sau 30 ngày.

## Bộ nhớ đệm (src/cache.ts)

Tính lại một bảng mọi thời đại tốn hàng chục đến hàng trăm nghìn dòng đọc, nên mọi GET (trừ các route rẻ trong `NO_CACHE`) được lưu ở bảng `api_cache` theo URL + ngày:
- **nhanh** (summary, daily, artists/week, bảng 7d/1m/100d/tuần/tháng): hết hạn khi có dữ liệu mới;
- **chậm** (mọi thời đại, điểm, lịch sử, chi tiết): giữ tối đa 12 giờ.
Cron chỉ đánh dấu "có dữ liệu mới" tối đa 2 giờ một lần (`bumpThrottled`); ghép tay và đổi quy tắc xoá toàn bộ cache. Các phần dùng chung (hạng nghệ sĩ, bảng bài mọi thời đại, điểm bài, điểm nghệ sĩ, tổng giờ theo tháng) được tính một lần trong `src/memos.ts`.
Header `x-rows-read` cho biết số dòng request đó đã đọc, `x-cache: hit|miss`. Thêm `?nocache=1` để bỏ qua cache khi kiểm tra.
