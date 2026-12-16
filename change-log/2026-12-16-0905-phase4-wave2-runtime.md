# Phase 4 giai đoạn A, wave 2: runtime lab, tiến độ, harness

Ngày: 2026-12-16 09:05
Loại: Added
Tác giả: worker Antigravity (`gemini-4-hydrogen`, qua Orca) viết; Claude (lead) giao việc, merge; review bởi `reviewer` và `sandbox-isolation-reviewer`

## Tóm tắt
Task 7 của plan `docs/plans/2026-12-16-phase4-stage-a.md`: chơi được một lab qua API (Start, Check, gợi ý, lời giải, Reset), tiến độ lưu bền, và harness chứng minh mọi lab fail lúc đầu, pass sau lời giải, fail lại sau Reset.

## File
- `apps/api/src/labs/runtime/`: một lab chạy trong sandbox tại một thời điểm; một khóa chung cho Start, Check, Reset và xóa sandbox (gọi khi đang bận → 409 `LAB_BUSY`); Start hoặc Reset lỗi thì không lab nào được coi là đang chạy; `allPassed` chỉ đúng khi mọi check đạt và không check nào lỗi hạ tầng.
- `apps/api/src/progress/`: `.data/progress.json` ghi atomic (file tạm `O_EXCL|O_NOFOLLOW`, fsync, rename), đọc không theo symlink, không treo trên FIFO, giới hạn 5 MiB; file hỏng được đổi tên sang bên, không ghi đè; lỗi trả 503 `PROGRESS_STATE_UNREADABLE` không lộ đường dẫn.
- `apps/api/src/routes/labs.ts`, `apps/api/src/routes/progress.ts`, `apps/api/src/routes/env.ts`: `POST /api/labs/:id/{start,check,reset,hints/:level,solution}`, `GET /api/progress`; xóa sandbox đi qua khóa.
- `apps/api/src/env/sandbox.ts`: tách `runSteps` dùng chung cho setup và harness.
- `packages/shared/src/api.ts`: mã lỗi `PROGRESS_STATE_UNREADABLE`. `docs/ARCHITECTURE.md` v4.5.
- Test: `apps/api/test/{runtime,progress}.test.ts`, `tests/int/labs.int.test.ts`.

## Tác động
- Lab chơi được trọn vòng qua API; UI (wave 3) dùng các route này.
- Mỗi lần chỉ một lab chạy trong sandbox; thao tác đồng thời nhận 409 `LAB_BUSY` thay vì xếp hàng.
- Reset dựng lại container nên phiên terminal đang mở sẽ mất (Task 8 phải xử lý).

## Kiểm chứng
- Review: correctness vòng 1 BLOCK (Start lab khác lỗi để lab cũ còn được coi là đang chạy), vòng 2 PASS; `sandbox-isolation-reviewer` vòng 1 PASS.
- Checkpoint wave 2 bằng curl trên API build với lab fixture: Start, Check fail, sửa qua `node-shell`, Check pass, tiến độ ghi `assisted: true`, Reset, Check fail, `LAB_BUSY`, Delete, `LAB_NOT_STARTED`; route IPv4, `resolv.conf` và link không phải veth của host không đổi.
- `verify-receipt run full -- bash scripts/verify.sh full`: PASSED sau merge.
