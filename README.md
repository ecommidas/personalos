# PersonalOS – M3 (đọc URL trình duyệt + phân loại theo tên miền)

Tauri 2 + React/TypeScript + Rust + SQLite. Windows 10/11.

## M3.2 (mỗi URL một lần ghi nhận)
- Dòng thời gian không còn gộp theo nhóm hay "nhiễu": mỗi URL là một dòng riêng (x.com và x.com/abcxyz là hai dòng). Chỉ nối các đoạn liên tiếp của cùng ứng dụng + cùng URL (cách nhau ≤15s, `merge_gap_secs`), nên đổi tiêu đề trong lúc URL chưa đổi không tạo thêm dòng.
- Ứng dụng không có URL được ghi theo ứng dụng + tiêu đề.
- YouTube giữ mã video (`youtube.com/watch?v=...`) để mỗi video là một URL; các tham số khác vẫn bị bỏ.
- Nút "Ẩn đoạn dưới 3 giây" ở Dòng thời gian (mặc định tắt); đoạn bị ẩn vẫn tính vào tổng.
- Cột Website đổi thành cột URL; bảng "Website dùng nhiều nhất" vẫn tổng hợp theo tên miền. Việc gộp hay tách x.com và x.com/abcxyz sẽ do quy tắc quyết định ở M4.

## M3.1 (bản vá sau khi thử thực tế)
- Đọc URL sau khi đổi tab ~0.4s và đọc lại sau ~1.2s (trước đây đọc ngay nên có thể lấy nhầm URL của tab trước); kết quả cũ từ lần xem trước của cùng tiêu đề bị bỏ qua. Chu kỳ đọc định kỳ giảm từ 5s xuống 2s; agent lấy mẫu mỗi 0.5s.
- Dòng thời gian: khác website hoặc khác tiêu đề thì tách khối riêng (trước đây hai tab cùng nhóm như claude.ai rồi github.com bị gộp làm một). Số thông báo ở đầu tiêu đề, như "(3) Home / X", không làm tách khối.
- Trang nội bộ (chrome://extensions...) hiện URL thay vì "—".
- Lưu ý: URL bỏ phần sau `?`, nên mọi video YouTube đều là `youtube.com/watch`; phân biệt video bằng cột Tiêu đề.

## M3 bổ sung (so với M2)
- Đọc URL tab trình duyệt Chromium (Chrome, Edge, Brave, và tự nhận diện thêm trình duyệt khác như GPM) bằng Windows UI Automation, không cần extension. Đọc ở luồng riêng, không làm treo agent.
- Lưu **tên miền + đường dẫn**, bỏ phần sau `?` và `#`, bỏ `user:pass@`. Đổi sang chỉ tên miền: `"url_mode": "domain"` trong `config/settings.json`.
- Cửa sổ ẩn danh/InPrivate: không lưu URL. Đang gõ trong ô địa chỉ: giữ URL cũ.
- 36 quy tắc tên miền mặc định (khớp cả tên miền con). Quy tắc từ khóa "học tập" (IELTS, English...) vẫn được xét trước.
- Dòng thời gian có cột Website; trang Hôm nay có "Website dùng nhiều nhất" và hiện URL đang mở. Chân trang hiện tỉ lệ đọc URL thành công.
- Thanh hoạt động cố định 00:00–24:00.

## M2 bổ sung (so với M1)
- Rule Engine đọc quy tắc từ SQLite; 5 nhóm mặc định (Công việc, Học tập, Giao tiếp, Giải trí, Cá nhân) và 40 quy tắc mẫu. Chưa khớp quy tắc nào thì hiện "Chưa phân loại". (Giao diện sửa quy tắc có ở M4; tạm thời có thể sửa trực tiếp bảng `classification_rules`.)
- Gộp đoạn khi hiển thị: cùng ứng dụng + cùng nhóm cách nhau ≤15s thì gộp; chuyển cửa sổ <3s tính vào đoạn trước. Đổi trong `config/settings.json` (`merge_gap_secs`, `noise_secs`).
- Không ghi PersonalOS (`ignore_apps`) và cửa sổ không tiêu đề (taskbar, popup) không làm đứt đoạn đang ghi.
- Trang Hôm nay: thẻ thời gian hoạt động (so với hôm qua cùng giờ), thanh hoạt động theo giờ, biểu đồ vòng phân bổ, hoạt động gần đây. Trang Dòng thời gian. Chuyển ngày bằng nút ‹ ›.
- Nếu exe nằm ở Desktop/Downloads/Documents, dữ liệu nằm trong thư mục con `PersonalOS_Data` (dữ liệu M1 được chuyển vào tự động).

## M1 gồm
- System Tray: Dashboard, Pause, Resume, Stop, Exit. Click trái vào icon mở Dashboard.
- Dashboard ẩn khi khởi động; đóng cửa sổ chỉ ẩn xuống tray.
- Chỉ chạy một bản (mở lần 2 sẽ hiện Dashboard của bản đang chạy).
- Agent: app foreground, tên tiến trình, đường dẫn exe, tiêu đề cửa sổ, idle 120s (loại khỏi thời gian hoạt động).
- SQLite (WAL) với schema đầy đủ, sẵn cho sync V2 (UUID, device_id, updated_at).
- Ghi "nhịp tim" 5 giây/lần: tắt máy đột ngột mất tối đa vài giây.
- Dữ liệu cạnh EXE: `data/`, `config/settings.json`, `logs/personalos.log`; dự phòng `%APPDATA%\PersonalOS`.
- Dashboard tối giản: thời gian hoạt động hôm nay, đang làm gì, 15 hoạt động gần đây, chip trạng thái chạy nền.

Chưa có: giao diện Quy tắc/Danh mục và AI (M4), mục tiêu và chỉ số (M5), Local API và đóng gói hoàn chỉnh (M6).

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

## Kiểm thử thủ công M3
1. Mở Chrome vào opensea.io, x.com, youtube.com, github.com: Dòng thời gian hiện cột Website đúng tên miền; nhóm đúng (OpenSea → Công việc, X → Giao tiếp, YouTube → Giải trí).
2. Rê chuột vào ô Website để xem URL đầy đủ: không có phần `?...`.
3. Mở tab ẩn danh: Website hiện "—".
4. Mở nhiều cửa sổ Chrome, chuyển qua lại: URL khớp đúng cửa sổ.
5. Dùng 30 phút rồi xem chân trang: tỉ lệ đọc URL nên từ 95% trở lên. Nếu thấp, gửi `logs/personalos.log`.
6. Thử trình duyệt GPM: log sẽ ghi "Nhận diện thêm trình duyệt" nếu đọc được.
