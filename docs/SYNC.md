# Đồng bộ Kế hoạch (V2) – định dạng bản ghi

Phạm vi: chỉ dữ liệu Kế hoạch. Dữ liệu theo dõi hoạt động (activity_logs, tracking_sessions,
phân loại, quy tắc, iOS usage) **không** đồng bộ và ở lại trên PC.

## Bản ghi (envelope)

Mỗi dòng cần đồng bộ là một bản ghi:

| Trường       | Ý nghĩa |
|--------------|---------|
| `kind`       | `task` · `task_item` · `category` · `goal` · `setting` · `routine_template` · `routine_occurrence` · `daily_event` · `schedule_session` |
| `id`         | UUID của dòng (với `setting`: khóa, ví dụ `board_columns`) |
| `updated_at` | Thời điểm sửa cuối (ms). Dùng để chọn bản thắng |
| `deleted`    | 1 = đã xóa (xóa mềm, vẫn đồng bộ để máy khác biết) |
| `device_id`  | Máy sửa cuối; dùng để phân thắng bại khi `updated_at` bằng nhau |
| `payload`    | Phần còn lại của dòng. V2: JSON thường. Về sau E2EE: chuỗi mã hóa, các trường trên giữ rõ |

Máy chủ gán thêm `rev` (số tăng dần) mỗi lần nhận bản ghi; máy khách kéo bằng `rev > con_tro`.

## Quy tắc xung đột: bản sửa sau cùng thắng

Với cùng `kind` + `id`: bản có `updated_at` lớn hơn thắng; bằng nhau thì `device_id` lớn hơn (so sánh chuỗi) thắng.
Bản thắng ghi đè toàn bộ dòng. Bản ghi `deleted = 1` thắng/thua theo cùng quy tắc nên việc sửa sau khi xóa sẽ "hồi sinh" dòng.

## Dòng nào gồm những trường nào (`payload`)

- `task`: title, category_id, est_minutes, planned_date, start_date, due_date, status, section, done, done_at, sort_order, notes, created_at, recur, series_id, remind_time, scheduling_type, priority, min_session_minutes
- `task_item`: task_id, title, done, sort_order, created_at
- `category` (work_categories): name, color, kind, sort_order, created_at
- `goal`: category_id, period, scope, target_minutes, created_at
- `setting` (synced_settings): value (`board_columns`, `availability.v1`)
- `routine_template`: lịch lặp chuẩn, gồm giờ, thời lượng, thứ áp dụng, khoảng hiệu lực, liên kết Project Task và màu
- `routine_occurrence`: nội dung/thực hiện riêng theo ngày, gồm tiêu đề, URL, ghi chú, hoàn thành và màu ghi đè
- `daily_event`: hoạt động một lần theo ngày, gồm giờ, nội dung, liên kết Project Task và trạng thái
- `schedule_session`: phiên được xếp lịch, gồm ngày/giờ, thời lượng, nguồn, khóa và `allocations` (danh sách `{ task_id, minutes }`). Các allocations được đồng bộ cùng phiên để nhóm Micro Tasks không bị tách hoặc mất liên kết.

## Phía PC

- Đẩy: các dòng có `updated_at > sync.last_push_ms` (có chỉ mục `idx_*_updated`).
- Kéo: bản ghi mới từ máy chủ, áp dụng nếu thắng bản cục bộ. Khi áp dụng, giữ nguyên `updated_at` của bản ghi (không ghi lại giờ hiện tại) để không đẩy ngược vòng lặp.
- Ràng buộc cục bộ cần xử lý khi kéo: `goals` có chỉ mục duy nhất (category_id, period, scope) cho dòng chưa xóa; `task.category_id` trỏ tới category phải tồn tại (kéo `category` trước `task`).


## Availability configuration

The weekly availability template and day-level lock exceptions are stored as one versioned
`setting` record with ID `availability.v1`. Its payload contains a JSON `value` with
`templates` and `exceptions` arrays. This deliberately reuses the existing setting sync
kind so older clients safely ignore the new key while current clients can sync it without
adding a new server record kind.

The web editor validates same-day time ranges and prevents overlapping enabled templates
for the same weekday. The first UI supports full-day exceptions; partial-day overrides and
the scheduling engine are not part of this stage.


## Daily và Schedule Sessions (PR5)

- PC và web dùng cùng envelope và quy tắc last-write-wins cho Routine Occurrences, Daily Events và Schedule Sessions.
- Một Schedule Session là một bản ghi nguyên tử; payload chứa toàn bộ allocations tới Project Task gốc. Không tạo Project Task mới khi đồng bộ.
- `source=scheduler` phân biệt phiên do Scheduler tạo; `source=manual` hoặc `locked=1` giữ dấu vết người dùng đã chỉnh/khóa. Các bản ghi xóa dùng tombstone để thiết bị còn lại cũng xóa phiên.
- Khi kéo về PC, Schedule Session chỉ được áp dụng sau Task và Routine Template liên quan. Phiên có allocations tham chiếu Task chưa tồn tại hoặc dữ liệu thời lượng không hợp lệ sẽ bị bỏ qua thay vì tạo liên kết mồ côi.
- Web Daily hiển thị các phiên đã đồng bộ, cho phép khóa/mở khóa và đổi giờ; đổi giờ chuyển phiên thành manual + locked để lần Apply sau không ghi đè.
- Push notification cho Schedule Session không được tự bật trong PR5. Nhắc việc tiếp tục theo cấu hình hiện có; không tự đặt nhắc 5 phút cho mọi phiên.


## Kiểm thử hai chiều Schedule Session trên Windows

Để kiểm chứng luồng thực tế (không chỉ giả lập POST từ PC), chạy Worker local bằng `npm run dev` và ứng dụng PersonalOS Windows đã bật Sync tới cùng địa chỉ. Không cần mở Worker ra Internet.

Trong PowerShell tại thư mục `cloudflare`:

```powershell
$env:SYNC_PASSWORD = 'mật_khẩu_sync'
node test/schedule-session-pc-e2e.mjs http://127.0.0.1:8787 'C:\duong-dan-den-data\personalos.db'
```

Script cần Node.js và Python 3 (module SQLite có sẵn trong Python). Đường dẫn DB là file `personalos.db` mà ứng dụng đang dùng; thường nằm trong thư mục `data` cạnh EXE, `PersonalOS_Data\data`, hoặc `%APPDATA%\PersonalOS\data`.

Bài test sẽ:
1. Tạo một Schedule Session test trên Worker, tham chiếu một Project Task hiện có; người dùng bấm **Đồng bộ ngay** trên PC để xác minh record thực sự được ghi vào SQLite.
2. Sửa giờ và khóa phiên trên Worker; bấm đồng bộ trên PC và xác minh SQLite nhận đúng bản mới.
3. Sửa bản ghi test trong SQLite để mô phỏng chỉnh sửa tại PC; bấm đồng bộ và xác minh Worker nhận payload do PC đẩy lên.
4. Gửi tombstone cho record test; bấm đồng bộ và xác minh PC áp dụng `deleted=1`.

Chỉ thao tác trên một ID ngẫu nhiên có tiền tố `pc-e2e-`; không sửa Project Task thật. Khi hoàn tất, record test được đánh dấu xóa ở cả hai phía. Mật khẩu lấy từ biến môi trường, không truyền trực tiếp trong tham số lệnh và không được ghi vào log.
