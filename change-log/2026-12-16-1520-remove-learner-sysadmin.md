# Bỏ learner.sysAdmin và chuyển netns-veth sang node do app tạo

Ngày: 2026-12-16 15:20
Loại: Security
Tác giả: worker-h1

## Tóm tắt
Bỏ hoàn toàn `learner.sysAdmin` và cờ `--sysadmin` khỏi `node-shell`, schema lab, API và UI (E1: giữ `CAP_SYS_ADMIN` trong container AppArmor unconfined cho phép người học remount `/proc/sys` rw và ghi sysctl toàn cục của host). Viết lại `labs/m02/netns-veth` dùng ba node `host`, `ns-a`, `ns-b` do app tạo sẵn.

## File
- `images/sandbox/node-shell`, `images/sandbox/node-shell-stage2`: bỏ cờ `--sysadmin`; mọi shell luôn drop `cap_sys_admin` và dùng `--propagation private`.
- `packages/shared/src/lab.ts`, `packages/shared/test/lab.test.ts`: bỏ `learner` khỏi schema `Lab`; thêm test loader/schema từ chối khóa `learner`.
- `packages/shared/src/labs-api.ts`, `apps/api/src/routes/labs.ts`: bỏ `sysAdmin` khỏi `LabDetailResponse`.
- `apps/api/src/env/sandbox.ts`, `apps/api/src/labs/evaluator/index.ts`, `apps/api/src/labs/runtime/service.ts`, `apps/api/src/terminal/session-manager.ts`, `apps/api/src/terminal/PROTOCOL.md`: bỏ tham số `sysAdmin` và cờ `--sysadmin`.
- `apps/web/src/pages/LabDetail/LabDetailPage.tsx`, `apps/web/test/lab-detail.test.tsx`, `apps/web/test/shell.test.tsx`, `tests/e2e/lab.e2e.test.ts`: bỏ banner và mock `sysAdmin`.
- `labs/m02/netns-veth/`: chuyển sang topology `host`, `ns-a`, `ns-b` do app tạo; cập nhật bài giảng và lời giải.
- `apps/api/test/fixtures/labs/m02/fixture-netns/` và `apps/api/test/*.test.ts`, `tests/int/labs.int.test.ts`, `tests/int/host-diff.int.test.ts`, `tests/int/sandbox-env.int.test.ts`: bỏ `sysAdmin`/`learner`.
- `tests/int/sandbox-image.int.test.ts`: bỏ test `--sysadmin`; thêm probe AC2 (`mount -o remount,rw /proc/sys`, `mount -t proc`, `ip netns add`, `nsenter --net=/proc/1/ns/net`, kiểm `CapBnd` không có bit 21).
- `docs/ARCHITECTURE.md`, `AGENTS.md`: cập nhật D1, chuyển D13 sang superseded, bỏ ngoại lệ `learner.sysAdmin` khỏi invariant.

## Tác động
- Schema `Lab`: khóa `learner` không còn hợp lệ (loader từ chối).
- API `GET /api/labs/:id`: bỏ trường `sysAdmin`.
- Mọi shell người học, bước setup/solution và check đều chạy không có `CAP_SYS_ADMIN`.

## Kiểm chứng
- `bash scripts/check-context.sh`: pass
- `npm run sandbox:build`: pass
- `npm run typecheck`, `npm run lint`, `npm run labs:validate`: pass
- `flock /var/tmp/net-dojo-int.lock env NET_DOJO_HARNESS_MODULE=2 npm run test:int -- labs`: pass
- `flock /var/tmp/net-dojo-int.lock npm run test:int -- sandbox-image`: pass
- `flock /var/tmp/net-dojo-int.lock ~/.agents/bin/verify-receipt run full -- bash scripts/verify.sh full`: pass
