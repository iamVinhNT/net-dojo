# Cô lập test sandbox, siết harness lab, host-diff và argv tuyệt đối (Task H2)

Ngày: 2026-12-16 17:05
Loại: Changed
Tác giả: Gemini 4 Hydrogen (Task H2)

## Tóm tắt
Cô lập toàn bộ test tích hợp khỏi sandbox thật `net-dojo-sandbox`/`net-dojo-net` qua biến môi trường `NET_DOJO_SANDBOX_CONTAINER`/`NET_DOJO_SANDBOX_NETWORK` (bắt khớp `^net-dojo-test-[a-z0-9][a-z0-9-]{0,40}$`) và thêm container mồi `net-dojo-sandbox` trong `global-setup.ts`. Siết harness lab để kiểm từng check lúc Start (thêm tùy chọn `atStart: pass`), chụp trạng thái host kèm sysctl `net` trước Start và sau Reset, chỉ bỏ qua `veth*` có `master` là bridge hợp lệ, và bắt `argv[0]` tuyệt đối trong loader.

## File
- `apps/api/src/env/sandbox.ts`: thêm `resolveSandboxName` đọc `NET_DOJO_SANDBOX_CONTAINER` và `NET_DOJO_SANDBOX_NETWORK`.
- `packages/shared/src/lab.ts`: thêm trường tùy chọn `atStart: 'pass'` trong `CheckBase`.
- `apps/api/src/labs/loader/index.ts`: bắt `argv[0]` bắt đầu bằng `/` cho `setup.steps` và check `exec-output`.
- `labs/m01/*/lab.yaml`, `apps/api/test/fixtures/labs/m01/fixture-gateway/lab.yaml`: đổi `ip`/`sysctl` sang `/usr/sbin/ip`, `/usr/sbin/sysctl`; thêm `atStart: pass` cho `client-route` và `filter-forward-preserved` (`labs/m03/nat-conntrack-incident/lab.yaml`).
- `tests/int/global-setup.ts`, `tests/int/terminal.int.test.ts`, `tests/int/topology.int.test.ts`, `tests/int/labs.int.test.ts`, `tests/int/host-diff.int.test.ts`, `tests/int/helpers/host-snapshot.ts`: cô lập tên sandbox, thêm decoy guard, thêm `assertStartChecks`, chụp host-diff quanh từng lab.
- `apps/api/test/{env-sandbox,labs-loader,host-snapshot}.test.ts`, `packages/shared/test/lab.test.ts`, `apps/api/test/fixtures/harness-invalid/`: thêm unit test và fixture âm.

## Tác động
Thay đổi schema check (`atStart: pass` tùy chọn), quy tắc nạp lab (`argv[0]` tuyệt đối) và cấu hình biến môi trường test cho API.

## Kiểm chứng
Chạy `npm run typecheck`, `npm run lint`, `npm run labs:validate`, `flock /var/tmp/net-dojo-int.lock ~/.agents/bin/verify-receipt run full -- bash scripts/verify.sh full`.
