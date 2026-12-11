# Video Editor — Cắt Ghép Video trên điện thoại

Ứng dụng cắt ghép video chạy ngay trên điện thoại (PWA), giống CapCut bản gọn nhẹ. Mọi xử lý chạy ngay trên máy của bạn, không tải video lên mạng.

## Tính năng

- Nhập video từ máy
- Cắt, tách và xóa từng đoạn video
- Thêm chữ lên video (vị trí, căn lề, cỡ chữ, màu chữ, thời gian hiển thị)
- Bộ lọc màu + chỉnh độ sáng, tương phản, bão hòa
- Tốc độ phát 0.5x đến 2x
- Nhạc nền + chỉnh âm lượng gốc
- Xuất video MP4 hoặc WebM (xuất theo thời gian thực)

## Dùng trên iPhone

1. Mở link web bằng Safari
2. Bấm nút Chia sẻ → "Thêm vào Màn hình chính"
3. Mở app "Video Editor" từ màn hình chính, dùng như app thật

## Chạy local

Mở `index.html` bằng một web server tĩnh bất kỳ, ví dụ:

```text
python3 -m http.server 8000
```

Rồi mở http://localhost:8000

## Ghi chú

- Xuất video chạy theo thời gian thực (video 1 phút mất khoảng 1 phút để xuất).
- Bộ lọc `ctx.filter` cần Safari 18 / iOS 18 trở lên; máy cũ hơn vẫn phát và xuất bình thường, chỉ không áp bộ lọc.
- Xuất video cần iOS 14.5+ (MediaRecorder) / 15+ (canvas.captureStream).
- Trên iOS Safari, bấm tải xuống có thể mở video ở tab mới thay vì tải file — dùng link "Tải video xuống" hiện sau khi xuất xong.
