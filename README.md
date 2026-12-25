# Code Monitoring

Xem code của bạn lớn lên thế nào: số dòng và tốc độ phát triển của từng file, từng commit, lấy từ git history ngay trong VS Code.

## Bắt đầu

1. Mở một folder có git.
2. Bấm `Cmd+Shift+P` (Windows/Linux: `Ctrl+Shift+P`).
3. Chạy **Code Monitoring: Mở thống kê**.

Bạn cũng có thể chuột phải vào một folder trong Explorer và chọn lệnh này.

## Tab File

- Chart số dòng theo thời gian, dòng thêm/xoá và top 15 file.
- Mỗi file: số dòng, thêm, xoá, tăng ròng, dòng/tuần, số commit, lần sửa cuối.
- Bấm vào một file để xem chart riêng và mở file.

## Tab Commit

- Mỗi commit: nội dung, hash, tác giả, ngày, số file, dòng thêm, dòng xoá.
- Chart dòng thêm/xoá và top 15 commit.
- Bấm vào một commit để xem thay đổi ở từng file.

## Lọc và sắp xếp

- **Khoảng thời gian:** 7 ngày, 30 ngày, 90 ngày, 1 năm, toàn bộ.
- **Sort:** theo mọi cột, tăng hoặc giảm dần.
- **Search:** nhiều từ khoá, thêm `-` để loại trừ. Ví dụ `src .ts -test`.

## Cách tính

- **Dòng/tuần** = (dòng thêm − dòng xoá) / số tuần trong khoảng đã chọn. Với "Toàn bộ", tính từ commit đầu tiên của file. Tối thiểu 1 tuần.
- Số dòng gồm cả dòng trống và comment.
- Thêm, xoá và commit chỉ tính phần đã commit, bỏ qua merge commit.
- Tab Commit tính cả file đã bị xoá, nên tổng có thể lệch với tab File.
- Đường số dòng được tính lùi từ số dòng hiện tại, nên số liệu quá khứ là xấp xỉ nếu merge có sửa conflict.

## Cài đặt

`codeMonitoring.exclude`: file và thư mục bị bỏ qua. Mặc định gồm `node_modules/`, `dist/`, `out/`, `build/`, `vendor/`, file lock và file minify. File binary và file trên 2 MB luôn bị bỏ qua.

## Yêu cầu

- VS Code 1.80 trở lên.
- Đã cài git. Folder không có git chỉ hiện số dòng hiện tại.
- Folder phải được đánh dấu tin cậy (Workspace Trust).

## Quyền riêng tư

Extension đọc file và git history trên máy bạn và không gửi dữ liệu đi đâu.
