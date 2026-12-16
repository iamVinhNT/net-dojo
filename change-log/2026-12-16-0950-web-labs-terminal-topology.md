# Trang Labs, LabDetail, panel Terminal và tab Topology (Task 11b)

Ngày: 2026-12-16 10:07
Loại: Added
Tác giả: Gemini 4 Hydrogen (worker task_d460461bf9d0, task_074f35497731)

## Tóm tắt
Hoàn thiện phần giao diện thực hành cho Net Dojo gồm trang danh mục lab (`/labs`), trang chi tiết lab (`/labs/:id`) với thanh công cụ Start/Check/Hint 1→3/Solution/Reset (icon + chữ, hộp xác nhận cho Restart/Start đè lab/Solution/Reset), bài giảng Markdown đã sanitize (chặn ảnh ngoài, link an toàn), kết quả check từng mục có live region `role="status"` và focus vào tiêu đề kết quả, panel Terminal (xterm.js + chọn node, tối đa 4 phiên, dọn phiên khi unmount/mount, tự mở lại sau Start/Reset 1001, thoát bàn phím Shift+Tab), và tab Topology SVG vẽ ở tỉ lệ >= 1 kèm bảng Interfaces/Routes bên dưới.

## File
- `apps/web/src/components/terminal/`: `protocol.ts` (WS URL cổng 4100 trên Vite dev/preview, frame ttyd, phân loại close 1001), `theme.ts`, `types.ts`, `TerminalView.tsx`, `NodeTerminalPanel.tsx`, `index.ts`.
- `apps/web/src/components/topology/`: `topology-layout.ts` (bố cục cột theo số hop, hộp node >= 260 px), `TopologyPanel.tsx` (SVG `minWidth = viewBox.width`, `role="img"`, link down nét đứt + chữ `down`, địa chỉ thiếu màu warning, bảng Interfaces & Routes, Refresh), `index.ts`.
- `apps/web/src/components/lab/`: `LabMarkdown.tsx` (`react-markdown` + `remark-gfm` + `rehype-sanitize`, chặn ảnh remote), `LabCheckResultList.tsx` (phân biệt lỗi hạ tầng `error: true` với fail của người học, `formatCheckSummary`).
- `apps/web/src/components/layout/ConfirmDialog.tsx`: trả focus về nút mở dialog khi đóng bằng Cancel/Escape.
- `apps/web/src/components/layout/PageState.tsx`: render inline `` `...` `` thành `<code>` thay vì ký tự backtick thô.
- `apps/web/src/pages/Labs/`: `LabsPage.tsx` (nhóm theo module, lọc theo kind và status, nút lọc >= 44 px dưới 1024 px), `index.ts`.
- `apps/web/src/pages/LabDetail/`: `LabDetailPage.tsx` (layout 2 cột từ 1024 px, toolbar `lg:sticky` nền đặc `bg-background`, live region `role="status"`, khôi phục hints/solution sau reload, tab Terminal/Topology giữ nguyên mount, ghi chú `sysAdmin`, ConfirmDialog cho Restart/Solution/Reset), `index.ts`.
- `apps/web/src/routes.tsx`, `apps/web/src/lib/{api,contrast,errors,query-keys}.ts`, `apps/web/src/components/ui/{tabs,toggle,toggle-group}.tsx`: nối route thật, xóa `PlaceholderPage.tsx` và code thừa.
- `apps/web/package.json`, `package-lock.json`: thêm `@xterm/xterm@6.0.0`, `@xterm/addon-fit@0.11.0`, `react-markdown@10.1.0`, `rehype-sanitize@6.0.0`, `remark-gfm@4.0.1`.
- `apps/web/test/*`, `tests/e2e/{lab,shell,environment-path}.e2e.test.ts`: 13 file unit test (41 tests) và 29 test Playwright e2e.

## Tác động
- Trang `/labs` và `/labs/:id` thay thế các route giữ chỗ của Task 11a.
- Không sửa `packages/shared`, `apps/api`, `DESIGN.md`, root `package.json`, `scripts/` hay `CHANGELOG.md`.

## Kiểm chứng
- `npx vitest run apps/web`: 13 file, 41 test đạt.
- `python3 -I ~/.agents/skills/personal-brand/scripts/brand_check.py scan apps/web/src`: `clean` (exit 0).
- `npm run test:e2e` (chạy 2 lần liên tiếp): 29 test Playwright đạt cả 2 lần.
- `flock /tmp/net-dojo-docker.lock ~/.agents/bin/verify-receipt run full -- bash scripts/verify.sh full`: chạy sau khi hoàn tất file.
