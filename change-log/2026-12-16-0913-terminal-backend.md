# Backend terminal với thanh chọn node (Task 8)

Ngày: 2026-12-16 09:13
Loại: Added
Tác giả: worker (task_0d5c8828543b)

## Tóm tắt
Bổ sung module `terminal` (quản lý phiên ttyd, xử lý HTTP Upgrade WebSocket và viết lại frame đầu tiên) cùng các route `/api/terminal/sessions`, gắn hook đóng phiên khi sandbox khởi động/reset/xóa, và sửa prompt `[<node>]` trong `images/sandbox`.

## File
- `apps/api/src/terminal/*`: thêm `session-manager.ts`, `upgrade-handler.ts`, `first-frame.ts`, `errors.ts`, `index.ts`, `PROTOCOL.md` (chuyển từ Kube Dojo `ce7085b` cho `net-dojo-sandbox` và `node-shell`, tối đa 4 phiên).
- `apps/api/src/routes/terminal.ts`, `apps/api/src/routes/index.ts`: thêm 4 route `POST/GET/DELETE /api/terminal/sessions` và `GET /api/terminal/sessions/:id/ws`.
- `apps/api/src/server/guards.ts`, `apps/api/src/server/index.ts`, `apps/api/src/server/server.ts`: khôi phục `verifyUpgradeGuards` và gắn `attachTerminalUpgradeHandler` cùng hook đóng phiên khi server đóng.
- `apps/api/src/labs/runtime/service.ts`, `apps/api/src/routes/env.ts`: gọi `closeSandboxSessions` trước khi tạo lại hoặc xóa container sandbox.
- `images/sandbox/bashrc`, `images/sandbox/node-shell-stage2`, `images/sandbox/Dockerfile`: nạp rc file cố định qua `--rcfile` để `/etc/bash.bashrc` không ghi đè `PS1="[<node>] \w# "`.
- `apps/api/test/terminal-*.test.ts`, `apps/api/test/routes-registry.test.ts`, `tests/int/terminal.int.test.ts`: thêm unit test và integration test cho A1–A6.

## Tác động
- Bổ sung API mở, liệt kê, đóng và kết nối WebSocket tới shell của từng node trong sandbox (`env: "sandbox"`). `dind` và `k8s` trả `409 ENV_NOT_READY`.
- Thay đổi `images/sandbox/` nên cần dựng lại image sandbox (`npm run sandbox:build`).

## Kiểm chứng
- `npx vitest run apps/api/test/terminal apps/api/test/routes-registry.test.ts`: 5 file, 26 test đạt.
- `flock /tmp/net-dojo-docker.lock npm run test:int -- terminal sandbox-image`: 2 file, 58 test đạt.
- `flock /tmp/net-dojo-docker.lock ~/.agents/bin/verify-receipt run full -- bash scripts/verify.sh full`: kiểm tra toàn bộ trước khi báo cáo.
