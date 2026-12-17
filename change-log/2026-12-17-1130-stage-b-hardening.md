# Gia cố cuối giai đoạn B

Ngày: 2026-12-17 11:30
Loại: Fixed
Tác giả: lead (Claude)

## Tóm tắt
Làm hết các follow-up còn mở của giai đoạn B trước khi gộp vào `main`. Spec: `docs/specs/2026-12-17-stage-b-hardening.md`, gồm AC1–AC22. Plan: `docs/plans/2026-12-17-stage-b-hardening.md`.

Các nhóm thay đổi:
- vòng đời thi không còn kẹt;
- điểm và nhãn trang Result khớp với kết quả đạt hay không đạt;
- UI trang thi;
- host-diff không còn fail giả;
- đối chứng ipvlan l3 ổn định;
- các lối tắt và check sai trong lab m05–m10 và bộ đề đã được sửa.

## File
- `apps/api/src/exam/engine.ts`:
  - Submit sau hạn khi khóa bận trả 409.
  - Trong lúc chấm, API không mở shell mới; hết giờ thì đóng terminal ngay.
  - `switch` có kiểm hạn.
  - Phiên mất bộ đề thì kết thúc như Abandon.
  - Xóa sandbox khi thi xong.
  - `floorScore` làm tròn điểm xuống; có thêm `guardBroken`.
- `apps/api/src/terminal/session-manager.ts`: `stopSession` idempotent, nên `DELETE` một phiên đã đóng trả 200.
- `packages/shared/src/exam-api.ts`: thêm `guardBroken` tùy chọn. Kết quả cũ không có trường này vẫn đọc được.
- `apps/web`:
  - badge Result nền đặc, thêm nhãn "Broke a working part";
  - tên sự cố tối đa 2 dòng, chỉ hiện một lần trong vùng nội dung;
  - trạng thái "An exam is running" ở panel Terminal và Topology;
  - link `/labs#module-N`;
  - đồng hồ đếm giờ nằm một dòng;
  - role và lý do khóa cho `ExamGatedControl`.
- `apps/api/src/terminal/session-manager.ts` (tiếp): shell mở xong khi bài thi vừa hết hạn bị kill, không được đăng ký.
- `tests/int/helpers/host-snapshot.ts`: bỏ qua port của bridge thuộc network Docker không mang tên `net-dojo-*`, và bỏ cả bridge đó khi nó xuất hiện hoặc biến mất giữa hai ảnh; bridge ngoài có ở cả hai ảnh vẫn được so. Bỏ qua địa chỉ IPv6 tạm thời.
- `tests/int/sandbox-egress.int.test.ts`: ping gateway từ netns gốc trước khi chạy probe ipvlan l3, kèm assert.
- `labs/`:
  - m05: lesson ghi rõ phần tự luyện;
  - m05: thêm `NS` vào phần tự luyện;
  - m06: check issuer nhận `CN=Lab Root CA` ở mọi vị trí trong tên CA;
  - m07: regex nhận dạng `vmap`; bài học ghi chú stderr của `iptables-translate` và dạng `vmap`;
  - m08: check gửi nonce mới mỗi lần Check và đòi backend đã ghi nhận nonce đó, chặn lối tắt `echo_sleep`. Cách này khác chữ của AC18 (token sinh lúc setup) nhưng chặt hơn;
  - m09: check đọc tiến trình giữ cổng nghe;
  - m10: check conntrack trên `natgw`;
  - bộ đề: i3 chỉ nhận câu trả lời từ bộ nhớ đệm (TTL ≤ 29), i4 nhận SAN ở mọi vị trí.
- `docs/ARCHITECTURE.md` v5.2, `DESIGN.md`.

## Tác động
- Hợp đồng API:
  - `DELETE /api/terminal/sessions/:id` không còn trả 404;
  - `POST /api/exam/switch` sau hạn trả 409 `EXAM_NOT_ACTIVE`;
  - `submit` sau hạn khi khóa bận trả 409 `EXAM_BUSY`.
- Điểm lưu được làm tròn xuống, ví dụ 88,89 thành 88,88. Ngưỡng đạt vẫn so trên điểm chưa làm tròn.
- Sau Submit, hết giờ hoặc Abandon, sandbox bị xóa. Lần Start lab sau sẽ dựng lại sandbox.
- Id check m08 `backend-still-slow` đổi thành `backend-direct-ok`. Tiến độ lưu theo lab, nên không mất.
- Không đổi invariant, danh sách capability D12 hay image sandbox.

## Kiểm chứng
Xem mục "Review" và "Verify" trong plan.
