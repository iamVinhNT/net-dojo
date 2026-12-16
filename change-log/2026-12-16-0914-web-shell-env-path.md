# Khung ứng dụng web, trang Environment và trang Path (Task 11a)

Ngày: 2026-12-16 09:14
Loại: Added
Tác giả: Gemini 4 Hydrogen (worker task_e7bd9e92e419, task_a65b5d491aed)

## Tóm tắt
Dựng khung ứng dụng React SPA cho Net Dojo gồm thanh điều hướng (`AppShell`), router, dấu brand `NetDojoMark` (ba node buộc đai theo `DESIGN.md` v2), trang Environment và trang Path, cùng route giữ chỗ cho `/labs` và `/labs/:id`. Mọi trang và panel đều có ba trạng thái loading, empty và error rõ nguyên nhân lẫn bước tiếp theo, tiêu đề trang theo từng route, nút cảm ứng >= 44 px dưới 1024 px, kèm bộ test unit và Playwright e2e dùng API giả (chạy trên `vite preview`).

## File
- `apps/web/src/components/brand/NetDojoMark.tsx`, `apps/web/public/favicon.svg`: dấu brand Net Dojo và favicon theo đúng thông số `DESIGN.md` v2.
- `apps/web/src/components/layout/{AppShell,ConfirmDialog,PageHeader,PageState,RouteErrorBoundary}.tsx`: khung shell responsive (sidebar 224 px / 64 px từ 1024 px kèm ký hiệu trạng thái không chỉ bằng màu; top bar 48 px và drawer dưới 1024 px cho phép xuống dòng không tràn), hộp thoại xác nhận giữ đúng thứ tự tab/hiển thị, tiêu đề `document.title` theo route, trạng thái trang chuẩn.
- `apps/web/src/components/ui/`: các primitive shadcn/Radix cần cho shell, Environment và Path (không dùng `tw-animate-css`).
- `apps/web/src/pages/Environment/`: kiểm tra preflight (`GET /api/preflight`), trạng thái sandbox (`GET /api/env`), xóa sandbox (`DELETE /api/env/sandbox`) có hộp thoại xác nhận nêu rõ `net-dojo-sandbox` và `net-dojo-net` và xử lý 409 `LAB_BUSY`.
- `apps/web/src/pages/Path/`: hiển thị 13 module (0–12), số lab đã đạt trên tổng số từ `GET /api/labs` và `GET /api/progress`, và thẻ Next lab.
- `apps/web/src/pages/PlaceholderPage.tsx`, `apps/web/src/routes.tsx`, `apps/web/src/App.tsx`, `apps/web/src/main.tsx`: định tuyến `/ -> /path`, `/environment` (lazy), `/path`, `/labs`, `/labs/:id`.
- `apps/web/test/{environment,path,shell}.test.tsx`, `apps/web/test/design-tokens.test.ts`: test unit cho các trang, shell và quy tắc token màu/chữ.
- `tests/e2e/`: cấu hình Playwright (`vite preview` trên `127.0.0.1:5280`), `focus-walk.ts`, `shell.e2e.test.ts`, `environment-path.e2e.test.ts`, `route-error.e2e.test.ts`.
- `package.json`, `apps/web/package.json`, `package-lock.json`, `scripts/verify.sh`, `.gitignore`: thêm dependency web (khớp specifier Kube Dojo `ce7085b`) + `@playwright/test@1.65.0`, script `test:e2e` và gắn vào tier `full` của `scripts/verify.sh`.

## Tác động
- `scripts/verify.sh` tier `full` nay chạy thêm `npm run -s test:e2e` sau bước `build`.
- `tests/e2e/playwright.config.ts` dùng `vite preview` trên `127.0.0.1:5280` (không đụng khóa `vite dev`) và fallback tới Chromium revision `1255` có sẵn trong `~/.cache/ms-playwright` khi revision mặc định của `@playwright/test@1.65.0` (`1254`) chưa được tải.
- Không đổi `packages/shared`, `apps/api`, `DESIGN.md` hay `CHANGELOG.md`.

## Kiểm chứng
- `npx vitest run apps/web`: 5 file, 13 test đạt.
- `npm run test:e2e`: 24 test Playwright đạt (1280 px, 375 px, 320 px, light/dark, forced colors, focus walk, trạng thái lỗi trang, route error boundary).
- `flock /tmp/net-dojo-docker.lock ~/.agents/bin/verify-receipt run full -- bash scripts/verify.sh full`: chạy sau khi hoàn tất file.
