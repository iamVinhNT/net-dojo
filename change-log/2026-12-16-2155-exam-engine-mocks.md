# Nạp bộ đề thi thử và engine thi (Task 6, 7a)

Ngày: 2026-12-16 21:55
Loại: Added
Tác giả: agent (Claude, lead)

## Tóm tắt
Loader nạp bộ đề `labs/mock/<id>/` (8 sự cố `iN-*`) tách khỏi danh mục lab, có route `GET /api/mocks`. Engine thi (`apps/api/src/exam/`) và 7 route `/api/exam/*` theo mục "Thi thử" của ARCHITECTURE: Start nền dựng 8 topology trong một sandbox, đồng hồ ở server, Check từng sự cố, Submit hoặc hết giờ thì khóa và chấm, abandon xóa phiên. Gate AC22 và chủ sandbox (Task 7b) chưa nối.

## File
- `apps/api/src/labs/loader/index.ts`, `apps/api/src/cli/labs-validate.ts`: `validateMocks`, `getLoadedMocks`, kiểm quy tắc sự cố.
- `apps/api/src/routes/mocks.ts`, `apps/api/src/routes/exam.ts`, `apps/api/src/routes/index.ts`: route mới, `examGateOpen` (chưa dùng).
- `apps/api/src/exam/`: `ExamEngine`, lỗi thi.
- `apps/api/src/env/sandbox.ts`: `startSandbox` nhận nhiều lab.
- `apps/api/src/progress/file.ts`, `apps/api/src/config/paths.ts`, `apps/api/src/labs/runtime/{lock,service}.ts`, `apps/api/src/routes/labs.ts`: hàm hỗ trợ được export.
- `packages/shared/src/exam-api.ts`: `ExamSessionView.status` bỏ `abandoned`.
- `docs/ARCHITECTURE.md`: mục "Thi thử" đồng bộ (abandon giữ khóa, body `{}`, bỏ `infraError`).
- Test: `apps/api/test/mocks-loader.test.ts`, `apps/api/test/exam-engine-races.test.ts`, fixture `apps/api/test/fixtures/mocks/`, harness `tests/int/labs.int.test.ts` (`NET_DOJO_HARNESS_MODULE=mock`); `apps/web/test/topology.test.tsx` không cứng số lab.

## Tác động
Hợp đồng API thêm `/api/mocks` và `/api/exam/*` (mọi route thi là `mutating`, kể cả GET `session`, `results`). Lab thường không được có id `iN-`.

## Kiểm chứng
- `npx vitest run apps/api/test/{mocks-loader,routes-registry,labs-routes,exam-engine-races}.test.ts`: qua; 3 test hồi quy fail khi hoàn nguyên phần sửa.
- Harness `NET_DOJO_HARNESS_MODULE=mock`: 10 passed (trước khi sửa engine; engine không dùng trong harness).
- `verify.sh changed`: PASSED.
- Review correctness: vòng 1 BLOCK (hết giờ lúc đang giữ khóa trả 409; abandon trong lúc chấm làm phiên sống lại), vòng 2 PASS.
