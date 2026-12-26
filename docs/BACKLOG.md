# Backlog hiện hành

Cập nhật: 19/11/2026

File này chỉ ghi các việc còn mở đã được xác nhận. Checklist trong `KE-HOACH.md` là kế hoạch lịch sử và không còn phản ánh đầy đủ trạng thái hiện tại.

## Để làm sau theo yêu cầu người dùng

### Version hóa công thức xếp hạng bài hát

Trạng thái: **để sau, chưa triển khai**.

- [ ] Chuyển màn chỉnh công thức sang mô hình bản nháp; thay đổi chỉ có hiệu lực khi bấm **Lưu thành version mới**.
- [ ] Lưu version công thức bất biến trên server, gồm số version, công thức, ngày kích hoạt và ghi chú.
- [ ] Gắn `formula_version_id` vào từng snapshot xếp hạng; gắn toàn bộ snapshot hiện có vào Version 1.
- [ ] Rank hiện tại, badge rank, Top 100 và mọi nơi hiển thị rank dùng version đang hoạt động mới nhất.
- [ ] Lịch sử hiển thị mỗi version thành một line riêng; không nối đường giữa hai version.
- [ ] Version mới chỉ có dữ liệu từ thời điểm kích hoạt, không tính ngược lịch sử cũ bằng metadata hiện tại.
- [ ] Snapshot đầu tiên của version mới là baseline; không tạo thông báo tăng/giảm so với version cũ.
- [ ] Chỉ so tăng/giảm và phát thông báo giữa các snapshot thuộc cùng version.
- [ ] Cho phép chọn version cũ và **Khôi phục thành version mới**, không sửa trực tiếp version cũ.
- [ ] Đồng bộ version và bản nháp giữa Mac/iPhone qua server.

### Hoàn thiện tính nhất quán của công thức Top 100

Trạng thái: **source đang có thay đổi cục bộ; chưa triển khai Worker production**.

- [ ] Bảo đảm mọi consumer dùng công thức đang hoạt động: bảng hiện tại, Overview, lịch sử, snapshot, notification và period history.
- [ ] Triển khai quy tắc hạng duy nhất, không đồng hạng: điểm → phút nghe từ 04/2024 → tổng lượt → thời lượng.
- [ ] Tách và kiểm tra bundle Worker an toàn trước khi deploy vì worktree backend hiện có nhiều thay đổi khác.
- [ ] Kiểm tra payload và thứ tự Top 100 trước/sau deploy; không ghi lại snapshot lịch sử cũ.

## Việc vận hành còn mở

### Theo dõi chi phí D1

- [ ] Thu đủ bảy ngày steady-state sau rollout để đánh giá lại mức đọc thực tế.
- [ ] Tiếp tục Workers Paid; chưa hạ Free vì mức đọc hiện vượt ngưỡng an toàn.
- [ ] Tìm attribution chính xác cho các cache miss lớn trước khi làm aggregate hoặc thay dependency rộng.
- [ ] Giữ `play_track_total`/aggregate ở trạng thái deferred cho tới khi có shadow comparison, backfill idempotent và rollback.

## Tính năng để sau đã ghi nhận trước đây

### Listening Fingerprint

Chi tiết nằm trong `KE-HOACH.md`.

- [ ] Biểu đồ radar 5–6 trục và phần giải thích công thức/dữ liệu thiếu.
- [ ] Tái khám phá.
- [ ] Khám phá rồi gắn bó.
- [ ] Độ đổi gu.
- [ ] Đào sâu nghệ sĩ.

## Nợ kỹ thuật đã biết

- [ ] Xử lý các lỗi TypeScript tồn tại từ trước thay vì tiếp tục coi là baseline cho các build mới.
- [ ] Dọn cảnh báo Sass về nội suy tên màu trước khi nâng phiên bản Sass lớn.
