# Gia cố terminal và evaluator (Task H4: token, Origin, giới hạn regex, credential ttyd)

Ngày: 2026-12-16 17:01
Loại: Security
Tác giả: worker (Task H4)

## Tóm tắt
Bỏ token khỏi `GET /api/terminal/sessions`, bật kiểm `Origin` và `Sec-Fetch-Site` cho mọi route `/api/terminal/*` kể cả GET, giới hạn độ dài input regex của check `exec-output` ở 64 KiB đầu, và chuyển credential `ttyd` từ argv của `docker exec` sang biến môi trường `NET_DOJO_TTYD_CREDENTIAL` qua `ttyd-wrapper`.

## File
- `apps/api/src/terminal/session-manager.ts`: bỏ `token` khỏi `listSessions()`, dùng `ttyd-wrapper` và truyền `NET_DOJO_TTYD_CREDENTIAL` qua `docker exec -e NET_DOJO_TTYD_CREDENTIAL`.
- `apps/api/src/server/guards.ts`, `apps/api/src/server/server.ts`: thêm `isTerminalPath` và áp dụng guard `Origin`/`Sec-Fetch-Site` trong `preParsing` cho mọi route `/api/terminal/*`.
- `apps/api/src/labs/evaluator/index.ts`: cắt chuỗi regex `exec-output` tối đa 64 KiB đầu và cắt `preview()` trước khi `sanitizeText()`.
- `apps/api/src/tools/exec.ts`: thêm `NET_DOJO_TTYD_CREDENTIAL` vào `ALLOWED_ENV_VARS`.
- `images/sandbox/ttyd-wrapper`, `images/sandbox/Dockerfile`: thêm wrapper đọc `NET_DOJO_TTYD_CREDENTIAL` từ môi trường để gọi `ttyd`.
- `apps/web/src/lib/api.ts`: cập nhật schema `getTerminalSessions` bỏ `token`.
- `apps/api/src/terminal/PROTOCOL.md`: cập nhật tài liệu hợp đồng token và HTTP guard.
- `apps/api/test/*`, `apps/web/test/node-terminal-panel.test.tsx`, `tests/int/ttyd-credential.int.test.ts`: thêm test đơn vị và probe `/proc/*/cmdline` cho AC14–AC16.

## Tác động
`GET /api/terminal/sessions` không còn trường `token`; token chỉ trả về khi `POST /api/terminal/sessions`. `ttyd 1.7.7` bên trong container vẫn giữ `-c` trong `/proc/<pid>/cmdline` của chính nó (rủi ro tồn dư được loại trừ khỏi probe host theo quyết định AC16).

## Kiểm chứng
Chạy `flock /var/tmp/net-dojo-int.lock ~/.agents/bin/verify-receipt run full -- bash scripts/verify.sh full`.
