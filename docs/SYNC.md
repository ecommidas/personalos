# Đồng bộ Kế hoạch (V2) – định dạng bản ghi

Phạm vi: chỉ dữ liệu Kế hoạch. Dữ liệu theo dõi hoạt động (activity_logs, tracking_sessions,
phân loại, quy tắc, iOS usage) **không** đồng bộ và ở lại trên PC.

## Bản ghi (envelope)

Mỗi dòng cần đồng bộ là một bản ghi:

| Trường       | Ý nghĩa |
|--------------|---------|
| `kind`       | `task` · `task_item` · `category` · `goal` · `setting` |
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
- `setting` (synced_settings): value (hiện chỉ có `board_columns`: JSON mảng tên cột)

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
