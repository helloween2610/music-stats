# Nền tảng cũ đã dọn

Đã lưu và kiểm tra SHA256 từng file trước khi xoá:

- `.sites-v42`
- `zalo-miniapp/music-stats-site-rollout`
- `zalo-miniapp/music-stats/dist`
- `zalo-miniapp/music-stats/www`
- `zalo-miniapp/music-stats/vite.config.mts`
- `zalo-miniapp/music-stats/zmp-cli.json`

Đã bỏ npm login/start/deploy dành cho Zalo và đổi nhãn workspace thành Mac + iPhone. Giữ app-config, zmp-ui, zmp-sdk vì app hiện tại import trực tiếp. Giữ build:web/dist-web, browser preview và lớp mac-ipad vì Mac dùng chúng. Không có source iPad độc lập; giữ device family iOS để tránh thay đổi native khi chỉ dọn source. Không gỡ app trên thiết bị và không thay đổi dịch vụ đã deploy.
