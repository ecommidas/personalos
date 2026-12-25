# PersonalOS Sync – máy chủ đồng bộ trên Cloudflare

Worker + D1, chỉ một người dùng. Định dạng bản ghi và luật xung đột: `../docs/SYNC.md`.
API đồng bộ xem `payload` là dữ liệu opaque; riêng bộ lập lịch nhắc việc đọc các trường của Project Task cần thiết (`title`, ngày và `remind_time`). Vì vậy, nếu bật mã hóa đầu cuối sau này, phần nhắc việc cần được thiết kế lại.

## Triển khai (làm một lần)

Cần Node.js 20 trở lên và tài khoản Cloudflare. Chạy trong thư mục `cloudflare`:

```bash
npm install
npx wrangler login                    # mở trình duyệt để đăng nhập Cloudflare
npx wrangler d1 create personalos     # in ra database_id
```

Mở `wrangler.toml`, thay `REPLACE_WITH_DATABASE_ID` bằng `database_id` vừa in ra. Rồi:

```bash
npm run db:init                       # tạo bảng trên D1 (từ xa)
npx wrangler secret put SYNC_PASSWORD # nhập mật khẩu dài, ít nhất 20 ký tự
npm run deploy                        # in ra địa chỉ https://personalos-sync.<tên>.workers.dev
```

Kiểm tra sau khi triển khai:

```bash
node test/smoke.mjs https://personalos-sync.<tên>.workers.dev "<mật khẩu>"
```

Tất cả dòng phải báo `OK`. Bài kiểm tra ghi vài bản ghi `smoke-…` rồi đánh dấu đã xóa; không ảnh hưởng dữ liệu thật.

## Trang web Kế hoạch cho iPhone

Worker phục vụ luôn trang web tại cùng địa chỉ (`https://personalos-sync.<tên>.workers.dev`). Mã nguồn ở `web/`,
mã nguồn ở `web/`; lệnh `npm run deploy` tự build giao diện mới nhất vào `public/` trước khi triển khai Worker.

Trên iPhone: mở địa chỉ bằng Safari → nhập mật khẩu đồng bộ → **Chia sẻ → Thêm vào Màn hình chính** để mở như một ứng dụng.
Trang có 4 màn hình: **Dashboard**, **Daily**, **Project** và **All**. Có thể thêm/sửa/xóa việc, việc con, đổi trạng thái, section, chủ đề, ngày và ghi chú.
Cần có mạng khi dùng; thay đổi chưa gửi được sẽ được giữ lại trên máy và gửi khi có mạng.

Sửa giao diện web: `npm run web:check` (kiểm tra kiểu), `npm run web:build` (build vào `public/`). `npm run deploy` luôn build lại giao diện trước khi deploy.

Kiểm tra chéo PC ↔ web (cần Rust, xem `test/web-e2e.mts`): ứng dụng PC đẩy dữ liệu, trang web đọc và sửa, rồi PC kéo về.

## Nhắc việc bằng thông báo đẩy (iPhone)

Chỉ **Project Task** có **"Nhắc lúc"** mới tạo push notification (đặt ở form Project Task trên Windows hoặc iPhone). Giờ nhắc lấy từ `remind_time` của Project Task và gửi vào ngày hạn (nếu có), nếu không thì ngày lên lịch. Một Project Task chỉ tạo một thông báo, không phụ thuộc có bao nhiêu thẻ Daily liên kết. Daily Routine/Event không tạo thông báo riêng để tránh trùng lặp. Có thêm
bản **tóm tắt việc hôm nay mỗi sáng** (tùy chọn). Máy chủ kiểm tra mỗi phút bằng Cron Trigger rồi gửi Web Push (mã hóa chuẩn
RFC 8291, ký VAPID). Làm một lần:

1. `npm install` rồi `npm run db:init` (thêm các bảng nhắc việc, chạy lại nhiều lần không sao).
2. Nếu chưa từng cấu hình VAPID: chạy `npm run vapid`, dán các dòng nó in ra vào PowerShell để lưu hai secret `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`. **Nếu đã cấu hình VAPID trước đây, giữ nguyên hai khóa cũ, không tạo lại** vì subscription trên iPhone được liên kết với public key cũ.
3. Kiểm tra `wrangler.toml` có Cron Trigger `* * * * *` (đã được khai báo sẵn trong cấu hình của repo).
4. Chạy `npm run deploy` để build giao diện 4 menu và deploy Worker.
5. Trên iPhone (iOS 16.4 trở lên): mở địa chỉ bằng Safari → **Chia sẻ → Thêm vào Màn hình chính** → mở ứng dụng từ biểu tượng
   vừa tạo → menu **⋯ → Bật thông báo** → cho phép → bấm **Gửi thử**.

Lưu ý:
- Thông báo chỉ hoạt động khi trang được thêm vào Màn hình chính (giới hạn của iOS). Mở trong thẻ Safari thường sẽ không có nút bật.
- Máy chủ đọc tiêu đề, ngày và giờ nhắc của việc để biết khi nào gửi. Nếu sau này bật mã hóa đầu cuối, phần nhắc việc cần làm theo cách khác.
- Múi giờ lấy từ iPhone khi bật thông báo (mặc định `Asia/Ho_Chi_Minh`); đổi thì giờ nhắc được tính lại.
- Nhắc trễ quá 2 giờ (ví dụ máy chủ lỗi) sẽ bị bỏ; việc đã xong hoặc đã xóa trước giờ nhắc thì không nhắc.
- Mỗi phút máy chủ đọc vài dòng trong D1 và không tính vào hạn mức gói miễn phí đáng kể.

Kiểm tra trên máy (không cần iPhone): `npm run test:recur`, `npm run test:tz`; phần gửi thông báo kèm giải mã và kiểm tra chữ ký VAPID nằm ở `test/push-e2e.mts`
(chạy với `wrangler dev --local --test-scheduled` và `.dev.vars` có `VAPID_*` và `ALLOW_LOCAL_PUSH=1`).

## Chạy thử trên máy

```bash
echo 'SYNC_PASSWORD=mat-khau-thu-nghiem-dai-hon-20-ky-tu' > .dev.vars   # không đưa file này lên git
npm run db:init:local
npm run dev                            # http://127.0.0.1:8787
node test/smoke.mjs http://127.0.0.1:8787 mat-khau-thu-nghiem-dai-hon-20-ky-tu
```

## API

Mọi yêu cầu gửi `Authorization: Bearer <mật khẩu>`.

| Yêu cầu | Việc |
|---|---|
| `GET /api/ping` | Kiểm tra kết nối; trả về `server_time` và `rev` hiện tại |
| `POST /api/push` `{ "records": [...] }` | Đẩy tối đa 100 bản ghi. Mỗi bản ghi trả về `accepted` / `ignored` / `invalid` |
| `GET /api/pull?since=N&limit=200&exclude_device=ID` | Kéo bản ghi có `rev > N`; `more=true` nghĩa là còn nữa |

## Bảo vệ

- Sai mật khẩu 10 lần trong 15 phút từ một địa chỉ IP thì địa chỉ đó bị khóa 15 phút (kể cả khi nhập đúng).
- So sánh mật khẩu theo thời gian không đổi; chỉ chấp nhận HTTPS của Cloudflare.
- Từ chối bản ghi có `updated_at` ở tương lai quá 10 phút, để đồng hồ máy sai không "thắng" mãi.
- Mật khẩu đổi bằng `npx wrangler secret put SYNC_PASSWORD` rồi cập nhật lại trên PC và iPhone.

## Giới hạn gói miễn phí cần nhớ

Mỗi lần chạy Worker chỉ có 10 ms CPU, nên mỗi yêu cầu đẩy tối đa 100 bản ghi và kéo tối đa 200 bản ghi.
D1 gói miễn phí giới hạn dòng đọc/ghi mỗi ngày; máy khách chỉ kéo bản ghi mới (theo `rev`) nên mức dùng rất thấp.
