# Curriculum, coverage CLI và lọc module trong harness lab

Ngày: 2026-12-16 10:47
Loại: Added
Tác giả: worker (Task 12)

## Tóm tắt
Thêm file lộ trình `curriculum/net-devops.yaml` (13 module 0–12), module tính coverage `apps/api/src/curriculum/index.ts`, và CLI `curriculum:coverage` để kiểm tra đủ số lượng lab dựng/sự cố và độ phủ competency theo PRD AC13. Bổ sung biến môi trường `NET_DOJO_HARNESS_MODULE` và đo thời gian `startLab` (ngưỡng 10 s theo AC2) trong harness tích hợp `tests/int/labs.int.test.ts`.

## File
- `curriculum/net-devops.yaml`: khai báo 13 module (0–12) và các competency `net.<module>.<skill>` tiếng Việt theo design §7.5.
- `apps/api/src/curriculum/index.ts`: `getDefaultCurriculumPath`, `loadCurriculum`, `computeCoverage`.
- `apps/api/src/cli/curriculum-coverage.ts`: CLI hỗ trợ `--modules`, `--labs-dir`, `--curriculum`.
- `package.json`: thêm script `curriculum:coverage`.
- `apps/api/test/curriculum.test.ts`: unit test schema curriculum, `computeCoverage`, parser `--modules` và CLI.
- `tests/int/labs.int.test.ts`: lọc theo `NET_DOJO_HARNESS_MODULE` và kiểm tra thời gian `startLab` < 10 000 ms cho `env: sandbox`.
- `AGENTS.md`: ghi chú lệnh lọc harness theo module.

## Tác động
- Thiết lập hợp đồng competency id `net.<module>.<skill>` cho các task viết lab (Task 13–16 và giai đoạn B/C).
- Cho phép chạy harness tích hợp theo từng module bằng `NET_DOJO_HARNESS_MODULE=<n>` và kiểm soát ngưỡng Start < 10 s (AC2).

## Kiểm chứng
- `npx vitest run apps/api/test/curriculum.test.ts`: 13/13 passed.
- `npm run curriculum:coverage -- --modules 0-3`: exit 1 (chưa có thư mục `labs/`, báo thiếu lab và competency cho m00–m03).
- `flock /tmp/net-dojo-docker.lock env NET_DOJO_HARNESS_MODULE=1 npm run test:int -- labs`: 2/2 passed (`[harness] fixture-gateway startLab: 690 ms`); `NET_DOJO_HARNESS_MODULE=7` fail như kỳ vọng vì khớp 0 lab.
- `flock /tmp/net-dojo-docker.lock ~/.agents/bin/verify-receipt run full -- bash scripts/verify.sh full`: `verify-receipt: full PASSED (exit 0); tree 4dc8a1d90a85`.
