# Sửa lưu tiến độ, badge Passed và topology xếp chồng (Task H3)

Ngày: 2026-12-16 15:25
Loại: Fixed
Tác giả: worker (Task H3)

## Tóm tắt
Khắc phục các lỗi mất tiến độ im lặng, giữ lab đang chạy khi Start/Reset lỗi trước khi xóa container, hiển thị badge Passed/Completed with help từ tiến độ bền vững, và định tuyến cạnh/nhãn interface riêng biệt cho topology xếp chồng khi panel hẹp.

## File
- `packages/shared/src/labs-api.ts`: thêm `assisted` vào `LabSummary` và `progressSaved` vào `LabCheckResponse`.
- `apps/api/src/progress/store.ts`: bỏ nhánh trả sớm cho trạng thái `corrupt` trong `ensureLoaded()` để sau khi dời file hỏng sang bên một lần, các lần lưu sau dùng file mới mà không cần khởi động lại API.
- `apps/api/src/labs/runtime/service.ts`: bỏ qua `progress.recordCheck` khi có check `error: true`; trả `progressSaved` và `assisted`; kiểm tra `sandboxState` trước khi gọi `failStart` khi Start/Reset lỗi.
- `apps/api/src/routes/labs.ts`: trả `assisted` trong `toLabSummary`.
- `apps/web/src/pages/LabDetail/LabDetailPage.tsx`: hiển thị cảnh báo khi `progressSaved: false`, đọc badge từ `lab.passed`/`lab.assisted`, thêm `focus-visible:outline-solid` và `role="group"` + `aria-label` cho hint card.
- `apps/web/src/components/lab/LabCheckResultList.tsx`: thêm `focus-visible:outline-solid` cho tiêu đề Check results.
- `apps/web/src/components/topology/topology-layout.ts`, `apps/web/src/components/topology/TopologyPanel.tsx`: định tuyến cạnh vòng qua node trung gian bằng đường đi riêng và đặt nhãn interface sát box của từng node không đè nhau.
- `apps/api/test/`, `apps/web/test/`, `tests/e2e/lab.e2e.test.ts`, `tests/e2e/environment-path.e2e.test.ts`: thêm và cập nhật test cho AC6–AC9 và AC18.

## Tác động
- Hợp đồng API: `LabSummary` (và `LabDetailResponse`) thêm trường `assisted: boolean`; `LabCheckResponse` thêm trường `progressSaved: boolean`.

## Kiểm chứng
- `flock /var/tmp/net-dojo-int.lock ~/.agents/bin/verify-receipt run full -- bash scripts/verify.sh full`
- Kiểm tra trình duyệt thật trên `bridge-forward` và `debug-flow-layers` ở 1280 px và 390 px.
