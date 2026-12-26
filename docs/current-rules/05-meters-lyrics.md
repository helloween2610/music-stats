# 05 — VU, Spectrum và lyrics

## Tín hiệu và chuyển động

Meter dùng dữ liệu RMS/bands và clock của pipeline hiện có; không thêm mức giả để kim/cột luôn động. Silence vẫn là silence. Shared sensitivity được lưu, clamp và thông báo thay đổi; không sửa sample nguồn. Visual delay mặc định 250 ms theo test, không đổi input clock.

Calibration VU giảm track lớn về peak +2 VU bằng cùng hệ số cho stereo; track nhỏ/silence không bị khuếch đại. VU response có attack/release theo năng lượng; không đổi mapping góc kim, geometry hay envelope như hệ quả của tối ưu bộ nhớ.

Phân biệt sampling/envelope, animation compositor và display FPS. Native blue/classic dùng helper envelope 45 Hz theo release đã đo; render profile còn có nhánh khác cho browser/dense. Không lấy một số FPS áp cho mọi mode/máy.

## OG và bốn thiết kế

- OG giữ nhịp beat/onset 30 Hz đã chốt; timing-only rollback đã bỏ nhánh original-only spectrumRelease thử nghiệm. Không tự bật lại vì ghi chú smoothing cũ.
- OG iPhone/Mac13 dùng compositor pooled; Mac15 pool transform/brightness của đường tương ứng. Giữ gradient, opacity, geometry và keyframe đã đối chiếu.
- Blue-glass/classic: một animation/effect cho mỗi kim, cập nhật keyframe thay vì tạo mới liên tục. Hidden huỷ chuyển động nhưng giữ pair để reuse; resume tái dùng; dispose bỏ timer/listener/reference.
- Stereo-wave: quản lý WebGL buffer/program theo vòng đời, xoá khi dispose. Không thêm animation chỉ để cùng implementation với VU.
- Switch mode, pause/resume, seek, sensitivity, hidden/visible và unmount đều là đường cần bảo vệ.

## Đọc kết quả hiệu năng

Mac isolated helper và iPhone toàn WebContent là hai phép đo khác nhau. Ví dụ blue/classic fixed chỉ tạo 2 animations, wave 0 Web Animations; số MiB đo được không phải ngân sách cứng hay bảo đảm không leak ở nơi khác. Không dùng forced GC trong giữa phép đo rồi gọi đó là mức RAM vận hành bình thường. Handoff lưu điều kiện/giới hạn và địa chỉ raw evidence.

## UI meter và lyrics

Icon theo thiết kế; mini tap chọn design, giữ mở meter theo gesture hiện có. Active VU màu vàng. iPhone expanded VU ẩn sleep; ordinary player vẫn có. Mac bật lyrics đưa lyrics lên trên meter, không remount meter vì đổi vị trí. Static lyrics 4 cột theo CSS Mac đã chốt; các offset/height cụ thể phải giữ source hiện hành, không lấy intermediate preview cũ.

LRCLIB timed lyrics chỉ nhận khi duration lệch tối đa 3 giây và live classification khớp; plain lyrics fallback. Parser hỗ trợ timestamp lặp, offset, simultaneous lines, blank instrumental. Dùng clock elapsed sẵn, không poll API mỗi tick. Manual scroll tạm ngừng follow 8 giây, lần đổi dòng sau mới resume. Đây là line-sync, không phải word karaoke.

Waiting: blank cue hoặc gap dài theo heuristic; gap >20 giây dim dòng cũ sau 10 giây. Dành sẵn không gian để hiện dots không làm nhảy layout; seek/next cue cập nhật theo clock. Reduced-motion giữ dots tĩnh. Không coi heuristic là timestamp kết thúc giọng hát chính xác.


## Nguồn kiểm chứng

- [docs/session-handoffs/2026-12-08-iphone-og-performance.md](../../docs/session-handoffs/2026-12-08-iphone-og-performance.md)
- [docs/session-handoffs/2026-12-08-mac366-og.md](../../docs/session-handoffs/2026-12-08-mac366-og.md)
- [docs/session-handoffs/2026-12-08-mac367-og-memory.md](../../docs/session-handoffs/2026-12-08-mac367-og-memory.md)
- [docs/session-handoffs/2026-12-08-three-meters-memory.md](../../docs/session-handoffs/2026-12-08-three-meters-memory.md)
- [docs/session-handoffs/2026-12-08-synced-lyrics.md](../../docs/session-handoffs/2026-12-08-synced-lyrics.md)
- [docs/session-handoffs/2026-12-08-lyric-seek.md](../../docs/session-handoffs/2026-12-08-lyric-seek.md)
- [zalo-miniapp/music-stats/src/lib/device-vu-motion.ts](../../zalo-miniapp/music-stats/src/lib/device-vu-motion.ts)
- [zalo-miniapp/music-stats/src/lib/meter-render-profile.ts](../../zalo-miniapp/music-stats/src/lib/meter-render-profile.ts)
- [zalo-miniapp/music-stats/src/lib/vu-calibration.ts](../../zalo-miniapp/music-stats/src/lib/vu-calibration.ts)
- [zalo-miniapp/music-stats/src/lib/vu-response.ts](../../zalo-miniapp/music-stats/src/lib/vu-response.ts)
- [zalo-miniapp/music-stats/src/lib/column-surface.ts](../../zalo-miniapp/music-stats/src/lib/column-surface.ts)
- [zalo-miniapp/music-stats/tests/meter-visual-delay.test.mjs](../../zalo-miniapp/music-stats/tests/meter-visual-delay.test.mjs)
- [zalo-miniapp/music-stats/tests/device-vu-motion.test.mjs](../../zalo-miniapp/music-stats/tests/device-vu-motion.test.mjs)
- [zalo-miniapp/music-stats/tests/vu-calibration.test.mjs](../../zalo-miniapp/music-stats/tests/vu-calibration.test.mjs)
