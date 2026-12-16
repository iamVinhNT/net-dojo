# Gate thi thử và phiên thi làm chủ sandbox (Task 7b)

Ngày: 2026-12-16 22:30
Loại: Added
Tác giả: agent (Claude, lead); test engine và route do worker Antigravity `sb-7t` viết

## Tóm tắt
Khi có phiên thi đang Start hoặc đang chạy, `hints`, `solution`, `start`, `reset` của mọi lab và `DELETE /api/env/sandbox` trả 409 `EXAM_IN_PROGRESS` (AC22). Phiên thi là chủ sandbox: Terminal nhận node của cả 8 sự cố, Topology chỉ phục vụ sự cố hiện tại. API khởi động lại thì phiên đang chạy lấy lại quyền chủ và hẹn giờ lại.

## File
- `apps/api/src/routes/{labs,env,topology,exam}.ts`: gate và chủ sandbox.
- `apps/api/src/terminal/session-manager.ts`: node hợp lệ lấy từ phiên thi khi có.
- `apps/api/src/exam/engine.ts`: `ExamOwner.incidents`; `owner()` trả null sau hạn giờ; `abandon` đóng terminal trong khóa; Start báo lab runtime trước khi đóng terminal.
- `apps/api/src/main.ts`: engine dùng logger của server, gọi `resume()`.
- `docs/ARCHITECTURE.md`: 8 sự cố chung tmpfs và PID namespace, nên pid/lease/socket nằm dưới `/srv/lab/<node>/` và không dừng tiến trình theo tên.
- `.agents/agents/lab-content-reviewer.md`: thêm mục soát lộ lỗi cấy sẵn và quy tắc tài nguyên chung của sự cố thi.
- Test: `apps/api/test/exam-owner-gate.test.ts`, `apps/api/test/exam-engine-races.test.ts`, `apps/api/test/exam-engine.test.ts`, `apps/api/test/exam-routes.test.ts`, `tests/int/exam.int.test.ts`.

## Tác động
Hợp đồng AC22 có hiệu lực. Web (Task 8) phải xử lý 409 `EXAM_IN_PROGRESS` và 409 `EXAM_BUSY`.

## Kiểm chứng
- `npx vitest run apps/api/test/exam`: 55 passed.
- `flock -w 3600 /var/tmp/net-dojo-int.lock npx vitest run -c tests/int/vitest.int.config.ts exam`: 1 passed trong 7,14 s (Start 8 sự cố fixture, sửa sự cố 1, chuyển sang 2 rồi về 1, Check đạt, Submit, host không đổi).
- `verify.sh changed`: PASSED.
- Review correctness: vòng 1 BLOCK (Topology trả 404 cho sự cố khác thay vì 409), vòng 2 PASS. Review `sandbox-isolation-reviewer` vòng 1 PASS, follow-up F1–F4 đã làm.
