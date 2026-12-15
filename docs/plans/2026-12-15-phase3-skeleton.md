# Plan: phase 3, skeleton

Doc: NETDOJO-PLN-001
Version: v1.1
Updated: 2026-12-16 00:05 +0700
Status: approved    Type: plan
Approved by: người dùng, 2026-12-15
Căn cứ: `docs/ARCHITECTURE.md` v4 (đã duyệt), `context/kube-dojo-reuse.md`, skill `new-project` phase 3.
Review: vòng 1 (2026-12-16) correctness BLOCK 2 lỗi, security BLOCK 3 lỗi, đã sửa; vòng 2 (2026-12-16) PASS. v1.1 chỉ sửa lệnh verify của AC9 (`git grep` bỏ sót file chưa track).

## Mục tiêu

Dựng khung mã chạy được, chép từ Kube Dojo commit `ce7085b` (D6), đủ để phase 4 thêm tính năng theo TDD. Cổng của phase: `scripts/verify.sh full` qua `verify-receipt`.

Khung chỉ có những gì phase 4 cần ngay: workspace, server có guard, một route, web rỗng có brand, lint cấm shell, test, verify ba tầng, hook quét secret. Không có Docker, sandbox, terminal, lab, thi.

## Ngoài phạm vi (phase 4)

- `docker` runner, `tools/exec.ts`, preflight, jobs, terminal, labs, progress, exam, `env/*`, `images/sandbox/`, workstation. Lý do: chưa route nào cần, chép sớm thì phải viết test cho mã chưa dùng.
- Các trang web ngoài khung (Environment, Labs, ...). Chỉ có layout và trang chủ hiện trạng thái `/api/health`.
- Test tích hợp có Docker, khóa `flock`, tiền tố test (`NET_DOJO_INT_PREFIX`): thêm khi có mã đụng Docker.

## Task

Thứ tự là thứ tự làm. Mỗi task chép từ `git show ce7085b:<path>` của Kube Dojo, đổi `kube-dojo` thành `net-dojo`, cổng 4000/5173 thành 4100/5273, rồi bỏ phần không dùng.

1. **Workspace gốc.** `package.json` (workspaces `apps/api`, `apps/web`, `packages/shared`; script `dev`, `build`, `typecheck`, `lint`, `test`, `test:int`), `tsconfig.base.json`, `vitest.config.ts`, `eslint.config.mjs`, `.gitignore` (thêm `node_modules`, `dist`, `.data`, `.env`, `coverage`), `.env.example` (chỉ cổng, không secret), `npm install` sinh `package-lock.json`. Phiên bản dependency lấy đúng như Kube Dojo `ce7085b`.
2. **Lint cấm shell (AC35 của PRD).** Thêm vào `eslint.config.mjs` luật `no-restricted-imports` / `no-restricted-syntax` cấm `exec`, `execSync`, `spawnSync`/`spawn` với `shell: true` từ `node:child_process`. Test: một file mẫu vi phạm làm `eslint` báo lỗi.
3. **`packages/shared`.** `ids.ts` rút gọn: regex allow-list cho lab id, tên node (cấm tiền tố `sw-`, D10), tên môi trường (`sandbox`, `dind`, `k8s`); `api.ts`: envelope lỗi `{ error: { code, message } }`, bảng mã lỗi của ARCHITECTURE, schema health. Unit test cho regex (giá trị hợp lệ, `../`, chữ hoa, `sw-x`, chuỗi rỗng, quá dài).
4. **`apps/api`.** `config/paths.ts`, `redact.ts`, `server/` (`guards.ts`, `errors.ts`, `validation.ts`, `server.ts` bỏ terminal upgrade và preflight), `routes/registry.ts`, `routes/health.ts`, `main.ts` bind `127.0.0.1:4100`. Server phục vụ bản build của web khi có. Unit test chép từ Kube Dojo cho guard, registry, redact; thêm test liệt kê route `mutating` (hiện là tập rỗng).
5. **`apps/web`.** Vite + React + Tailwind + TanStack Query; `vite.config.ts` với `host: 127.0.0.1`, `port: 5273`, `strictPort`, `allowedHosts` chỉ loopback, proxy `/api` tới 4100; `index.css` với token brand; `DESIGN.md` và `.impeccable/design.json` chép về gốc repo. Một trang hiện trạng thái API, có trạng thái đang tải và lỗi. Unit test render.
6. **Test tích hợp tối thiểu.** `tests/int/server.int.test.ts`: build rồi chạy API thật, kiểm health 200, Host lạ 403 `FORBIDDEN_HOST`, Origin lạ 403 `FORBIDDEN_ORIGIN`, socket chỉ nghe trên `127.0.0.1`.
7. **Hook quét secret.** `.githooks/pre-commit` gọi `gitleaks git --staged` (gitleaks đã có ở `~/.local/bin`); script `prepare` của npm đặt `git config core.hooksPath .githooks`, nên hook áp cho mọi agent và mọi CLI. Thiếu gitleaks thì hook dừng commit và báo cách cài.
8. **`scripts/verify.sh` ba tầng.** `fast` = context check + spec-lint + `npm run typecheck` + `npm run lint`; `changed` = fast + `vitest related` theo file đổi so với `git merge-base HEAD main` (không có file mã đổi thì chạy toàn bộ unit test); `full` = fast + toàn bộ unit test + `npm run build` + `npm run test:int`.
9. **Tài liệu.** `MAP.md` (cây thư mục mới), `AGENTS.md` (mục Commands: lệnh install, dev, build, test), `README.md`, `docs/ARCHITECTURE.md` (danh sách file đã chép từ `ce7085b`), `docs/STATUS.md`, `change-log/` và `CHANGELOG.md`.
10. **Review.** `reviewer` (correctness, gồm độ đơn giản) và `reviewer` (security: guard Host/Origin, bind, hook secret). Không cần `sandbox-isolation-reviewer` vì phase này chưa có mã exec hay container. Tối đa hai vòng sửa.

## Acceptance criteria

- AC1: Cài và build sạch từ đầu. verify: `rm -rf node_modules */*/node_modules && npm ci && npm run build` exit 0.
- AC2: API chỉ nghe `127.0.0.1:4100`; `GET /api/health` trả 200 và body khớp schema health. verify: `tests/int/server.int.test.ts`.
- AC3: Host không phải loopback:4100 trả 403 `FORBIDDEN_HOST`; Origin lạ trả 403 `FORBIDDEN_ORIGIN`; lỗi luôn có dạng `{ error: { code, message } }`. verify: unit test guard và `tests/int/server.int.test.ts`.
- AC4: Mỗi route khai `mutating`; một test giữ danh sách route `mutating` và fail khi danh sách đổi mà test không đổi. verify: unit test registry.
- AC5: `eslint` báo lỗi với `exec`, `execSync` và `shell: true` từ `node:child_process`. verify: unit test chạy ESLint API trên file mẫu.
- AC6: Regex allow-list của shared từ chối `../x`, chữ hoa, chuỗi rỗng, chuỗi quá dài và tên node bắt đầu bằng `sw-`. verify: unit test `packages/shared`.
- AC7: Web dev chạy `127.0.0.1:5273`, `strictPort`, `allowedHosts` chỉ loopback, proxy `/api` tới 4100; trang chủ hiện trạng thái API cùng trạng thái đang tải và lỗi. verify: unit test render và test đọc cấu hình Vite.
- AC8: Commit có secret giả bị hook chặn; commit sạch đi qua. verify: script test tạo repo tạm trong thư mục scratch, đặt `core.hooksPath`, commit thử cả hai trường hợp.
- AC9: Không còn tên `kube-dojo`, `@kube-dojo`, cổng 4000 hay 5173 trong mã và cấu hình. verify: `grep -rn -E 'kube-dojo|\b4000\b|\b5173\b' apps packages tests scripts *.json *.ts *.mjs --exclude-dir=node_modules --exclude-dir=dist --exclude=package-lock.json` không ra dòng nào.
- AC10: `.gitignore` chứa `.env`, `.data`, `node_modules`, `dist`; `.env.example` không chứa secret. verify: `git check-ignore .env .data node_modules apps/api/dist` in đủ bốn dòng; gitleaks quét `.env.example` sạch.
- AC11: Ba tầng verify đều qua. verify: `~/.agents/bin/verify-receipt run full -- bash scripts/verify.sh full` PASSED (và `fast`, `changed`).

## Rủi ro

- Phiên bản dependency của Kube Dojo có thể đã có CVE mới; chạy `npm audit` sau khi cài và báo lại, không tự nâng cấp lớn.
- `exec.ts` của Kube Dojo dùng `spawn` với argv, không phải `execFile`. Bất biến trong AGENTS.md ghi `execFile`. Đề xuất sửa câu chữ bất biến thành "`execFile` hoặc `spawn` với argv, không bao giờ `shell: true`" khi chép `exec.ts` ở phase 4; chưa đổi bây giờ.
