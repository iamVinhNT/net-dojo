# Trang Exam và Result (Task 8, Task 4)

Ngày: 2026-12-17 01:30
Loại: Added
Tác giả: lead (Claude) viết thiết kế và thay đổi hợp đồng; worker Antigravity `sb-web` viết trang

## Tóm tắt
- Trang `/exam` có các phần:
  - thẻ bộ đề và lịch sử các lần thi;
  - hộp thoại xác nhận Start, nêu sandbox sẽ bị thay;
  - tiến độ dựng sandbox;
  - màn đang thi: danh sách 8 sự cố, Check, tab Terminal và Topology theo sự cố đang chọn, Submit và Abandon có xác nhận;
  - đồng hồ của server: đổi màu ở mốc 10 phút và 2 phút, trình đọc màn hình chỉ báo ở các mốc.
- Trang `/exam/results/:n`: điểm, ngưỡng 70%, 8 sự cố mở ra xem được từng check.
- Sidebar có mục Exam kèm giờ còn lại. Khi đang thi, trang lab và trang Environment khóa các thao tác bị chặn.
- Kết quả check có thêm trường tùy chọn `description` (câu mô tả trong `lab.yaml`). Kết quả đã lưu trước đó vẫn hợp lệ.

## File
- `DESIGN.md`: thêm Navigation, Exam, Exam result, Exam timer. Thiết kế được người dùng duyệt ngày 2026-12-16.
- `packages/shared/src/labs-api.ts`, `apps/api/src/labs/evaluator/index.ts`, `apps/api/src/exam/engine.ts`: thêm `CheckResult.description`.
- `apps/web/src/pages/Exam/`, `apps/web/src/pages/Result/`, shell và sidebar, `LabDetail`, `Environment`: chép từ Kube Dojo `ce7085b` rồi sửa cho hợp đồng của Net Dojo.
- Test: `apps/web/test/exam.test.tsx`, `tests/e2e/exam.e2e.test.ts`, `apps/api/test/evaluator.test.ts`.

## Tác động
Giai đoạn B có đủ giao diện thi thử. Bộ đề thật `net-mock-1` đang được worker `sb-i14` và `sb-i58` viết (Task 16, 17). Kết quả lab cũ không có `description` thì trang hiện id của check.

## Kiểm chứng
- Review đúng/sai: vòng 1 BLOCK (đồng hồ nhảy lùi sau Check, thiếu kiểm a11y trong e2e), vòng 2 PASS.
- Review UI: vòng 1 BLOCK (ARIA của listbox), vòng 2 PASS.
- Báo cáo: `livrables/reviews/2026-12-17-web-exam-r{1,2}.md`.
- Unit `apps/web` 62/62, e2e 38/38, `verify.sh changed` PASSED.
