# Mở liên kết artist Apple Music ngoài Zalo

Ngày ghi nhận: 05/10/2026.

## Hiện trạng ổn định

- Server vẫn tìm đúng liên kết artist. Kiểm tra với `In Flames` trả về HTTP 200 và URL artist Apple Music chính xác.
- Luồng artist đã được trả về giống bài hát: chỉ bắt đầu tìm link khi người dùng nhấn **Open in Music**; sau khi tìm được sẽ mở hộp thoại chia sẻ hệ thống.
- Song và album tiếp tục dùng cùng hộp thoại chia sẻ.

## Các phương án đã thử

1. `openWebview` mở được URL nhưng chỉ dùng trình duyệt nội bộ của Zalo.
2. `openOutApp` với URL HTTPS đã tìm được nhưng Zalo không mở được trình duyệt ngoài trên iPhone thử nghiệm.
3. Giữ link để gọi `openOutApp` ở lần chạm thứ hai đã được chuẩn bị nhằm bảo toàn thao tác người dùng, nhưng hướng này không giải quyết được lỗi mở ngoài trong lần thử hiện tại.
4. Deep link Chrome `googlechromes://` đã được dựng và kiểm tra ở mức mã nguồn nhưng chưa được xác nhận hoạt động trong Zalo Testing; thay đổi này đã được gỡ khi khôi phục luồng chia sẻ.

## Giới hạn đã xác định

- Việc tìm link và việc mở link là hai bước độc lập. Lỗi nằm ở bridge mở ứng dụng ngoài của Zalo, không nằm ở API tìm Apple Music.
- Apple Music dùng Universal Link nên URL HTTPS có thể được iOS chuyển sang Music thay vì trình duyệt.
- Không nên hiển thị lỗi mở ngoài như lỗi tìm link.

## Hướng tiếp tục sau này

- Ghi lại mã lỗi thật từ `openOutApp` trên thiết bị thay vì thông báo tổng quát.
- Kiểm tra quyền/access token mà `OPEN_OUTAPP` yêu cầu trên Zalo Mini App.
- Nếu bridge hỗ trợ deep link tùy biến, thử Chrome trong một bản Testing riêng và có fallback về hộp thoại chia sẻ.
- Nếu cần mở ngoài ngay từ lần chạm đầu tiên, cân nhắc endpoint chuyển hướng trên server để bridge được gọi đồng bộ trước khi bắt đầu tra cứu.
