# PersonalOS – M6a (iOS nhập từ ảnh Screen Time, giao diện Windows | iOS)

Tauri 2 + React/TypeScript + Rust + SQLite. Windows 10/11.

## M6a.6: sửa lỗi không đọc được URL (nguyên nhân đã xác định)
Báo cáo chẩn đoán cho thấy hai nguyên nhân: (1) Chrome mới không còn lớp `OmniboxViewViews` (ô địa chỉ giờ là phần tử Edit có `class="truncate"`), (2) cờ "đang có focus" của ô địa chỉ gần như luôn báo đúng nên 1819/1856 lần đọc bị loại nhầm là "đang gõ". Bản này nhận biết "đang gõ" bằng cách so sánh với phần tử đang giữ focus hệ thống (`GetFocusedElement`), và báo cáo chẩn đoán in thêm id/tên/cờ focus của từng ô Edit.

## M6a.5: sửa đọc URL và chẩn đoán
- Đọc ô địa chỉ **bền hơn**: tự thử lại tối đa 3 lần (cây giao diện của Chrome đôi khi chưa dựng xong), có thêm cách tìm dự phòng (ô Edit nào có giá trị giống địa chỉ web) khi tên lớp `OmniboxViewViews` không còn đúng.
- Dự phòng thứ ba: trang đang tải hiện chính URL làm tiêu đề ("github.com/a/b - Google Chrome") thì lấy URL từ tiêu đề.
- **Cài đặt → Chung → Chẩn đoán đọc URL trình duyệt:** liệt kê các cửa sổ Chrome/Edge/Brave đang mở, thử từng cách đọc, in thống kê (thành công / đang gõ / không thấy ô địa chỉ / lỗi), lỗi gần nhất và một phần cây giao diện; có nút sao chép để gửi lại. Nếu URL vẫn không hiện, đây là thông tin cần để xác định nguyên nhân.

## M6a.4: mục tiêu tuần, sắp xếp, nhiều khung giờ tập trung
- **Mục tiêu tuần = mục tiêu ngày × 7** (theo thiết lập ngày gần nhất); không còn ô nhập "Mỗi tuần". Các mục tiêu tuần đã nhập trước đây bị bỏ (thay bằng giá trị suy ra). Biểu đồ Progress chế độ Tuần dùng giá trị này.
- **Chủ đề & Phân loại:** cột "Tên chủ đề" đổi thành **Nhóm**. Có ô **Sắp xếp theo**: ở tab Chủ đề theo *Tên nhóm* hoặc *Loại*; ở tab Phân loại theo *Ưu tiên (thứ tự xét, mặc định)*, *Tên nhóm* hoặc *Loại* (loại của nhóm). Lựa chọn được nhớ. Danh sách quy tắc hiện thêm loại của nhóm bên cạnh tên nhóm.
- **Hôm nay → Khung giờ tập trung trong ngày:** liệt kê **mọi** khung giờ tập trung (đoạn liên tục từ `focus_window_min_minutes` = 10 phút ở nhóm loại Có giá trị), kèm thanh thời gian 00–24 và nhãn **Deep Work** cho phiên từ 25 phút trở lên. Thẻ "Khung giờ tập trung" hiện số khung và số phiên Deep Work. Nhận xét trong ngày liệt kê các khung dài nhất.

## M6a.3: Kế hoạch dạng lịch
- **Kế hoạch** là lịch việc cần làm với ba chế độ xem **Ngày | Tuần | Tháng** (nút ‹ Hôm nay ›, nhãn kỳ đang xem).
  - **Tháng:** lưới T2–CN, mỗi ô có ngày, tối đa 3 thẻ (màu theo chủ đề, gạch ngang khi xong), "+N nữa", tiến độ x/y; bấm số ngày để mở chế độ Ngày.
  - **Tuần:** 7 cột theo ngày (tiêu đề có tiến độ và giờ ước lượng, ô thêm nhanh ở cuối cột) và cột **Chưa lên lịch**.
  - **Ngày:** form thêm việc (chủ đề, ước lượng, nút nhanh 15m–2h, tùy chọn "Chưa lên lịch"), danh sách Cần làm / Đã xong, tiến độ ngày, kho Chưa lên lịch bên phải ("Đưa vào ngày này").
- **Thẻ việc:** ô tích hoàn thành, tên, chủ đề, ước lượng, số việc con, ghi chú. **Kéo thả** thẻ sang ngày khác (tuần, tháng) hoặc vào/ra khỏi Chưa lên lịch. Bấm vào thẻ mở khung chi tiết: tên, ngày, chủ đề, ước lượng, **ghi chú**, **việc con** (checklist), xóa.
- **Việc quá hạn** (chưa xong ở ngày đã qua) được tô đỏ; thanh cảnh báo có nút "Chuyển tất cả sang hôm nay".
- **Lọc:** theo chủ đề, trạng thái (Tất cả / Chưa xong / Đã xong), tìm theo tên hoặc ghi chú. Dải tóm tắt cho kỳ đang xem: số việc xong và ước lượng.
- Trang Hôm nay vẫn dùng danh sách việc của hôm nay (tích hoàn thành ngay tại đó).
- Cửa sổ Tauri bật kéo thả HTML5 (`dragDropEnabled: false`), đồng thời giúp kéo thả ảnh vào trang Nhập dữ liệu iOS hoạt động.
- Chưa có: việc lặp lại (làm ở đợt sau).

## M6a.2: menu và tên gọi
- Menu Windows: **Hôm nay, Kế hoạch, Báo cáo, Chủ đề & Phân loại, LOG, Cài đặt** (Dòng thời gian đổi tên thành **LOG** và nằm ngay trên Cài đặt). Menu iOS: Hôm nay, Nhập dữ liệu, Kế hoạch, Báo cáo, Chủ đề & Phân loại, Cài đặt.
- **Chủ đề & Phân loại** gộp Mục tiêu và Quy tắc & Danh mục, gồm 3 tab:
  - **Chủ đề** (trước là Danh mục): tên, màu, loại (Có giá trị / Trung tính / Xao nhãng), thêm cột **thời gian mỗi ngày / mỗi tuần** cho từng chủ đề (mục tiêu của thiết bị đang chọn ở thanh bên; chủ đề Xao nhãng là giới hạn tối đa).
  - **Phân loại** (trước là Quy tắc): giữ nguyên.
  - **Chưa phân loại**: giữ nguyên.
- Trang Hôm nay: biểu đồ đổi tên thành **Progress**, bỏ dòng chú thích dưới biểu đồ.

## M6a.1: chỉnh trang Hôm nay (Windows)
- **Mục tiêu so với thực tế** thay cho "Kế hoạch so với thực tế": mỗi cột là mục tiêu của một nhóm (viền cột), thời gian thực tế tô bên trong cột. Vượt mục tiêu tối thiểu hiện phần nhạt phía trên cột; vượt giới hạn tối đa (nhóm xao nhãng) hiện màu đỏ. Chuyển **Ngày | Tuần**; nút **Chọn cột** chọn các nhóm được hiển thị (lựa chọn được nhớ). Chỉ các nhóm đã đặt mục tiêu mới có cột.
- **Phân bổ thời gian:** chú giải hiện số giờ và phần trăm bên cạnh từng nhóm.
- Bỏ bảng "Hoạt động gần đây" (đã có ở Dòng thời gian).

## M6a: iOS (nhập từ ảnh Screen Time) và giao diện Windows | iOS
iOS không cho app theo dõi hay xuất dữ liệu Screen Time, nên dữ liệu iPhone được **nhập mỗi ngày** (từ ảnh chụp hoặc nhập tay), rồi phân loại, tổng hợp và đánh giá như phía Windows.
- **Thanh chuyển Windows | iOS** ở thanh bên (nhớ lựa chọn lần trước). Quy tắc, danh mục, Kế hoạch và Cài đặt dùng chung; Hôm nay, Mục tiêu, Báo cáo hiển thị theo thiết bị đang chọn. Mục tiêu của Windows và iPhone được đặt riêng.
- **Nhập dữ liệu (iOS → Nhập dữ liệu):** chọn ngày, kéo thả hoặc dán (Ctrl+V) 1–4 ảnh Screen Time, bấm "Đọc bằng AI" (cần bật AI và dùng model có hỗ trợ ảnh, ví dụ dòng Gemini). AI điền ngày, tổng thời gian và từng ứng dụng; bạn **kiểm tra và sửa** trong bảng rồi bấm Lưu. Có thể nhập tay hoàn toàn; ô thời lượng hiểu các dạng `7g 39ph`, `35ph`, `1h20`, `1:20`, `90`.
- **Lưu một ngày = thay thế dữ liệu cũ của ngày đó** (nhập lại không bị cộng trùng). Tổng ngày có thể lớn hơn tổng các ứng dụng liệt kê; phần chênh hiện là "Không rõ (chưa liệt kê)".
- **Phân loại theo từng ứng dụng** bằng quy tắc "Ứng dụng bằng …" (danh mục của Apple bị bỏ qua). Đã thêm ~50 quy tắc mặc định cho app phổ biến (TikTok, Facebook, X, YouTube, Messenger, Zalo, Notion, ChatGPT, Cài đặt, Ảnh...) kể cả tên tiếng Việt. Ứng dụng chưa có quy tắc xuất hiện ở tab **Chưa phân loại** (cùng hàng chờ với Windows) và được AI gợi ý như bình thường.
- **Hôm nay (iOS):** tổng thời gian màn hình, xao nhãng (nhóm loại Xao nhãng), ứng dụng nhiều nhất, tiến độ mục tiêu, danh sách ứng dụng, phân bổ theo nhóm, thanh giới hạn/mục tiêu. **Báo cáo (iOS):** 7/14/30 ngày, biểu đồ cột chồng, bảng kèm cột thời gian hoạt động Windows để so sánh (không nên cộng thẳng vì có lúc dùng song song).
- Không có Deep Work và Đổi nhóm việc cho iOS vì ảnh Screen Time không có thời điểm từng lần dùng.
- Mẹo chụp ảnh: chụp vào sáng hôm sau cho ngày hôm qua (iPhone đã cập nhật đầy đủ); chụp màn hình tổng quan và màn hình danh sách sau khi bấm "Hiển thị thêm".
- Quyền riêng tư: chỉ ảnh bạn chọn được gửi tới nhà cung cấp AI đã cấu hình; ảnh không được lưu lại trong PersonalOS, chỉ lưu số liệu bạn đã duyệt.

## M5: Kế hoạch, Mục tiêu, chỉ số hiệu quả, Báo cáo
- **Kế hoạch:** danh sách việc cần làm theo ngày (tên, nhóm, thời gian ước lượng), tích hoàn thành, sửa/xóa, "Chuyển việc chưa xong từ ngày trước". Dùng nút ‹ › để chọn ngày.
- **Mục tiêu:** số giờ mong muốn cho từng nhóm mỗi ngày hoặc mỗi tuần (thứ Hai–Chủ nhật), kèm thanh tiến độ. Nhóm loại "Xao nhãng" là giới hạn tối đa (đỏ khi vượt), các nhóm khác là mức tối thiểu.
- **Trang Hôm nay:** thẻ Thời gian tập trung, Kế hoạch (x/y việc xong), Tiến độ mục tiêu; panel Chỉ số hiệu quả; biểu đồ Kế hoạch so với thực tế theo nhóm; Nhận xét trong ngày (tính bằng quy tắc, không dùng AI); Ưu tiên trong ngày (tích hoàn thành ngay tại đây).
- **Báo cáo:** 7/14/30 ngày gần nhất: biểu đồ cột chồng theo nhóm, bảng chỉ số từng ngày và trung bình.
- **Định nghĩa chỉ số** (đổi được trong `config/settings.json`):
  - *Thời gian tập trung (Focus Time)* = tổng thời gian ở các nhóm loại "Có giá trị".
  - *Deep Work* = phần Focus Time nằm trong các phiên liên tục từ `deep_work_min_minutes` (25) phút trở lên; chen ngang không có giá trị ngắn hơn `deep_work_tolerance_secs` (60s) được bỏ qua; khoảng trống dài hơn `deep_work_gap_secs` (120s) kết thúc phiên.
  - *Xao nhãng* = tổng thời gian ở các nhóm loại "Xao nhãng".
  - *Đổi nhóm việc* = số lần chuyển sang nhóm khác giữa hai lần ghi nhận liên tiếp; bỏ qua đoạn dưới `switch_noise_secs` (5s), mục chưa phân loại, và khoảng trống dài hơn `switch_gap_secs` (600s). Lần/giờ = số lần ÷ số giờ hoạt động (cần ít nhất 10 phút dữ liệu).
  - *Tiến độ mục tiêu ngày* = tổng min(thực tế, mục tiêu) ÷ tổng mục tiêu của các nhóm có mục tiêu tối thiểu theo ngày.
- Phụ thuộc vào việc phân loại: nhóm chưa đặt loại ("Có giá trị"/"Xao nhãng") thì mặc định là Trung tính. Kiểm tra loại của từng nhóm ở Quy tắc & Danh mục → Danh mục.

## M4b: AI phân loại (tùy chọn, tắt mặc định)
Luồng hybrid: **quy tắc chạy trước**; chỉ website/ứng dụng chưa khớp quy tắc nào (dùng từ 10 giây trở lên, chưa từng hỏi) mới có thể được hỏi AI, mỗi mục **một lần** rồi lưu cache (`ai_suggestions`). Kết quả chỉ là **gợi ý**: bạn duyệt ở tab "Chưa phân loại" (Nhận / Bỏ / Chấp nhận tất cả), chấp nhận sẽ tạo quy tắc thật (nguồn "ai"), nên lần sau không cần hỏi lại.
- **Cài đặt → tab "AI phân loại"** (số phiên bản hiện ở góc dưới thanh bên, dòng "Từ … · v0.5.1"): bật cho phép gửi dữ liệu; địa chỉ API tương thích OpenAI + tên model + khóa (mẫu nhanh: Google Gemini, Groq, Ollama); giới hạn yêu cầu mỗi ngày (mặc định 20, mỗi yêu cầu tối đa 25 mục); tùy chọn tự hỏi nền mỗi ~30 phút; nút Lưu và kiểm tra kết nối. Phần AI áp dụng ngay, không cần khởi động lại.
- **Dữ liệu gửi đi tối thiểu:** tên ứng dụng, tên miền, tối đa 3 tiêu đề đã ẩn danh hóa (bỏ URL, email, địa chỉ ví 0x…, mã dài, số dài, số thông báo; cắt 80 ký tự). Không gửi đường dẫn, query hay token. Nút "Xem trước & hỏi AI…" hiện danh sách mục và nguyên văn nội dung gửi đi trước khi bạn bấm Gửi.
- Lỗi 401/403 (sai khóa), 404 (sai địa chỉ hoặc model), 429 (chạm giới hạn) được báo rõ; mục chưa được trả lời sẽ được hỏi lại lần sau.
- Khóa API lưu dạng chữ thường trong `config/settings.json` trên máy bạn.

## M4a.2 (sửa hàng loạt quy tắc có sẵn)
- Tab Quy tắc: tích chọn nhiều quy tắc (giữ Shift để chọn cả khoảng, hoặc ô chọn tất cả cho các dòng đang hiển thị), lọc theo nhóm bằng ô "Mọi nhóm".
- Thanh thao tác hàng loạt: Đổi nhóm, Đổi ưu tiên, Bật, Tắt, Xóa (bấm hai lần để xác nhận), và **Gộp thành 1**: gộp các quy tắc cùng trường và kiểu khớp (ví dụ 20 quy tắc "Tên miền bằng …") thành một quy tắc nhiều giá trị. Gộp các quy tắc khác nhóm thì cần chọn nhóm đích ở ô bên cạnh.

## M4a.1 (chọn nhiều cùng lúc)
- **Quy tắc nhiều giá trị:** mỗi điều kiện nhận nhiều dòng, chỉ cần khớp một trong số đó (ví dụ Tên miền bằng: opensea.io / magiceden.io / blur.io → một quy tắc). Dán danh sách ngăn cách bằng dấu phẩy hoặc chấm phẩy sẽ tự tách dòng (trừ trường Tiêu đề và regex).
- **Chưa phân loại:** tích chọn nhiều mục (hoặc Chọn tất cả), chọn nhóm một lần, bấm Gán: tạo 1 quy tắc cho các website và 1 quy tắc cho các ứng dụng.
- **Dòng thời gian:** tích chọn nhiều dòng (giữ Shift để chọn cả khoảng) rồi Đổi nhóm…: chỉ các lần ghi nhận đã chọn, hoặc một quy tắc chung cho các URL / website / ứng dụng đã chọn.
- Cùng độ ưu tiên thì quy tắc tạo hoặc sửa gần nhất thắng.

## M4a bổ sung (so với M3)
- Trang **Quy tắc & Danh mục** gồm 3 tab:
  - **Quy tắc:** thêm/sửa/xóa, bật/tắt, đổi ưu tiên (số nhỏ xét trước), tìm kiếm; khớp theo Ứng dụng, Tiêu đề, Tên miền, URL; kiểu chứa / bằng / bắt đầu bằng / regex; **điều kiện VÀ** thứ hai (ví dụ youtube.com VÀ tiêu đề chứa IELTS); nút **Thử (30 ngày)** cho biết quy tắc khớp bao nhiêu lần và bao nhiêu thời gian trước khi lưu; xuất/nhập JSON qua clipboard.
  - **Danh mục:** đổi tên, màu, loại (Có giá trị / Trung tính / Xao nhãng), thêm nhóm mới, xóa nhóm (chuyển quy tắc sang nhóm khác hoặc xóa luôn).
  - **Chưa phân loại:** website/ứng dụng chưa khớp quy tắc trong 7 ngày qua, xếp theo thời gian; chọn nhóm rồi bấm Gán để tạo quy tắc.
- **Dòng thời gian:** bấm vào một dòng để đổi nhóm, chọn phạm vi: chỉ lần này / mọi lần truy cập URL đó / cả website / ứng dụng + tiêu đề / cả ứng dụng. Phạm vi rộng tạo quy tắc (đánh dấu "từ sửa tay") và dùng lại về sau.
- Phân loại được tính lúc đọc: đổi quy tắc là toàn bộ lịch sử, biểu đồ và tổng thời gian tự tính lại ngay. Thứ tự ưu tiên: nhóm chọn tay cho từng lần > quy tắc (ưu tiên nhỏ trước) > "Chưa phân loại".
- `x.com` (cả site) và `x.com/abcxyz` (một trang) có thể có nhóm khác nhau: quy tắc cụ thể (URL, ưu tiên nhỏ) thắng quy tắc tên miền.
- Trang **Cài đặt**: idle, nối đoạn, chu kỳ đọc URL, cách lưu URL, ứng dụng bỏ qua, trình duyệt đã biết. Áp dụng sau khi thoát và mở lại.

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

## Kiểm thử thủ công M4a
1. Quy tắc → Thêm: Tên miền bằng `x.com` → Giao tiếp; bấm Thử thấy số lần khớp; Lưu thì Dòng thời gian đổi màu nhóm ngay.
2. Thêm quy tắc URL "bắt đầu bằng" `x.com/<một tài khoản>` → Công việc, ưu tiên 5: trang đó đổi nhóm, các trang x.com khác giữ nhóm cũ.
3. Thêm quy tắc có điều kiện VÀ: tên miền youtube.com VÀ tiêu đề chứa từ khóa bạn chọn.
4. Dòng thời gian: bấm một dòng → đổi nhóm → thử từng phạm vi.
5. Danh mục: tạo nhóm "NFT WL", đổi màu; xóa một nhóm và chuyển quy tắc sang nhóm khác.
6. Chưa phân loại: gán nhóm cho GPMLogin, SnippingTool... và xem danh sách rỗng dần.
7. Xuất JSON, xóa một quy tắc, nhập lại: quy tắc trở lại, không bị nhân đôi.
8. Cài đặt: đổi một giá trị, Exit rồi mở lại, giá trị được giữ.

## Kiểm thử thủ công M4b
1. Cài đặt: chọn mẫu Gemini (hoặc Groq/Ollama), dán khóa, tích cho phép gửi, "Lưu và kiểm tra kết nối": phải báo thành công.
2. Quy tắc → Chưa phân loại → "Xem trước & hỏi AI…": kiểm tra danh sách mục và nguyên văn nội dung gửi (không có URL đầy đủ, mã ví, email).
3. Bấm Gửi tới AI: các mục có cột "Gợi ý AI" kèm phần trăm. Nhận một gợi ý: tạo quy tắc mới (tab Quy tắc, nguồn "quy tắc", tên có "(AI)"), Dòng thời gian đổi nhóm ngay.
4. Bấm lại "Hỏi AI": các mục đã hỏi không bị hỏi lại.
5. Thử khóa sai: báo lỗi rõ ràng. Đặt giới hạn mỗi ngày = 1 và hỏi hai lần: lần hai báo đạt giới hạn.

## Kiểm thử thủ công M5
1. Danh mục: đặt loại cho từng nhóm (ví dụ Công việc, Học tập = Có giá trị; Giải trí = Xao nhãng).
2. Mục tiêu: đặt Công việc 3 giờ/ngày, Giải trí tối đa 0,5 giờ/ngày; Lưu. Dùng máy một lúc: thanh tiến độ tăng dần.
3. Kế hoạch: thêm 3 việc có nhóm và thời gian ước lượng; tích xong một việc; trang Hôm nay hiện "1/3 việc đã xong" và tổng Kế hoạch đúng.
4. Hôm nay: Thời gian tập trung ≈ tổng thời gian ở các nhóm có giá trị; làm liên tục 25+ phút trong nhóm có giá trị thì Deep Work tăng; mở YouTube thì Xao nhãng tăng và Nhận xét hiện cảnh báo nếu vượt giới hạn.
5. Báo cáo: chọn 7 ngày; hôm nay khớp với trang Hôm nay.

## Kiểm thử thủ công M6a
1. Cài đặt → AI phân loại: bật AI, chọn Gemini (hoặc model hỗ trợ ảnh), dán khóa, "Lưu và kiểm tra kết nối".
2. Chuyển sang iOS → Nhập dữ liệu: chọn ngày 13/12, dán ảnh Screen Time ngày đó, "Đọc bằng AI": đối chiếu tổng 7g 39ph và các ứng dụng TikTok, X, YouTube, Facebook; sửa nếu sai; Lưu.
3. iOS → Hôm nay: tổng, xao nhãng (TikTok, YouTube, Facebook thuộc Giải trí), thanh ứng dụng, biểu đồ nhóm. Mục "Không rõ" bằng phần chênh giữa tổng ngày và tổng các ứng dụng.
4. Nhập lại cùng ngày với ít ứng dụng hơn: số liệu được thay thế, không cộng dồn.
5. Quy tắc & Danh mục → Chưa phân loại: có các ứng dụng iOS chưa phân loại; gán nhóm một lần.
6. iOS → Mục tiêu: đặt Giải trí tối đa 1 giờ/ngày: thanh đỏ khi vượt. Chuyển sang Windows: mục tiêu Windows không bị ảnh hưởng.
7. iOS → Báo cáo: biểu đồ nhiều ngày, bảng so sánh với Windows.

## Kiểm thử thủ công: Kế hoạch dạng lịch
1. Kế hoạch → Tuần: thêm vài việc bằng ô "+ Thêm việc, Enter" ở các cột ngày; kéo một thẻ sang cột ngày khác và vào cột Chưa lên lịch.
2. Mở một thẻ: sửa ghi chú, thêm việc con, tích việc con; thẻ hiện "việc con 1/2".
3. Tháng: kiểm tra mỗi ô hiện tối đa 3 thẻ và "+N nữa"; kéo thẻ giữa các ô.
4. Ngày: tích xong một việc, kiểm tra tiến độ ngày; "Đưa vào ngày này" từ Chưa lên lịch.
5. Tạo một việc ở ngày hôm qua và để chưa xong: thấy cảnh báo quá hạn, bấm "Chuyển tất cả sang hôm nay".
6. Chuyển sang Hôm nay: "Ưu tiên trong ngày" khớp danh sách của hôm nay.
