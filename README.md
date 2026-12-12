# PersonalOS – M1 (khung ứng dụng + agent theo dõi)

Tauri 2 + React/TypeScript + Rust + SQLite. Windows 10/11.

## M1 gồm
- System Tray: Dashboard, Pause, Resume, Stop, Exit. Click trái vào icon mở Dashboard.
- Dashboard ẩn khi khởi động; đóng cửa sổ chỉ ẩn xuống tray.
- Chỉ chạy một bản (mở lần 2 sẽ hiện Dashboard của bản đang chạy).
- Agent: app foreground, tên tiến trình, đường dẫn exe, tiêu đề cửa sổ, idle 120s (loại khỏi thời gian hoạt động).
- SQLite (WAL) với schema đầy đủ, sẵn cho sync V2 (UUID, device_id, updated_at).
- Ghi "nhịp tim" 5 giây/lần: tắt máy đột ngột mất tối đa vài giây.
- Dữ liệu cạnh EXE: `data/`, `config/settings.json`, `logs/personalos.log`; dự phòng `%APPDATA%\PersonalOS`.
- Dashboard tối giản: thời gian hoạt động hôm nay, đang làm gì, 15 hoạt động gần đây, chip trạng thái chạy nền.

Chưa có: URL Chrome (M3), phân loại/Rule (M2, M4), mục tiêu và chỉ số (M5), Local API và đóng gói portable hoàn chỉnh (M6).

## Cần cài trên máy dev
1. Rust (rustup, toolchain `stable-x86_64-pc-windows-msvc`)
2. Visual Studio Build Tools (Desktop development with C++)
3. Node.js 20+
4. WebView2 Runtime (Windows 11 có sẵn)

## Chạy thử
```
npm install
npm run tauri dev
```
Lần đầu biên dịch Rust mất vài phút. Cửa sổ ẩn lúc khởi động: mở bằng icon dưới khay hệ thống.

## Build exe portable
```
npm run tauri build -- --no-bundle
```
File: `src-tauri/target/release/personalos.exe`. Copy exe sang thư mục bất kỳ rồi chạy.

## Kiểm thử thủ công M1
1. Chạy exe: không có cửa sổ nào hiện ra, có icon trong khay.
2. Chuột phải icon: đủ 5 mục. Dashboard mở được; bấm X thì chỉ ẩn.
3. Chuyển qua lại giữa Chrome, Discord, Notepad: bảng "Hoạt động gần đây" cập nhật đúng app và tiêu đề.
4. Không thao tác 2 phút: thẻ "Đang làm" báo idle; thời gian hoạt động không tăng.
5. Pause rồi Resume: không ghi trong lúc pause.
6. Mở exe lần 2: không tạo thêm tiến trình, Dashboard hiện lên.
7. Kill tiến trình bằng Task Manager rồi mở lại: dữ liệu cũ còn, log ghi "đã đóng phiên bị gián đoạn".
8. Kiểm tra thư mục `data/personalos.db`, `config/settings.json`, `logs/personalos.log`.

## Giới hạn đã biết
- Ứng dụng chạy quyền Administrator: PersonalOS thường không đọc được đường dẫn exe nên app hiện "unknown" (M2 sẽ xử lý).
- Ứng dụng UWP hiện là `ApplicationFrameHost` (M2 xử lý).
- Mã chưa được biên dịch trên Windows: nếu `cargo` báo lỗi, gửi nguyên log để sửa.

## Build không cần cài gì trên máy cá nhân (GitHub Actions)
1. Tạo repo GitHub (private cũng được), đẩy toàn bộ nội dung thư mục này lên nhánh `main`.
2. Vào tab Actions, chạy "Build portable exe" (hoặc tự chạy khi push).
3. Khi xong, tải artifact `PersonalOS-portable` (chứa `personalos.exe`).
