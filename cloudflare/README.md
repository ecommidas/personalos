# PersonalOS Sync – máy chủ đồng bộ trên Cloudflare

Worker + D1, chỉ một người dùng. Định dạng bản ghi và luật xung đột: `../docs/SYNC.md`.
Máy chủ không đọc nội dung (`payload`), nên sau này bật mã hóa đầu cuối không cần đổi máy chủ.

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
