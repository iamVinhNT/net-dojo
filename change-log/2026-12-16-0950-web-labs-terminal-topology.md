# Trang Labs, LabDetail, panel Terminal và tab Topology (Task 11b)

Ngày: 2026-12-16 09:50
Loại: Added
Tác giả: Gemini 4 Hydrogen (worker task_d460461bf9d0)

## Tóm tắt
Hoàn thiện phần giao diện thực hành cho Net Dojo gồm trang danh mục lab (`/labs`), trang chi tiết lab (`/labs/:id`) với thanh công cụ Start/Check/Hint 1→3/Solution/Reset, bài giảng Markdown đã sanitize, kết quả check từng mục, panel Terminal (xterm.js + chọn node, tối đa 4 phiên, thoát bàn phím Shift+Tab, báo đóng 1001 khi reset sandbox), và tab Topology SVG kèm bảng Interfaces/Routes bên dưới.

## File
- `apps/web/src/components/terminal/`: `protocol.ts` (WS URL cổng 4100 trên Vite dev/preview, frame ttyd, phân loại close 1001), `theme.ts`, `types.ts`, `TerminalView.tsx`, `NodeTerminalPanel.tsx`, `index.ts`.
- `apps/web/src/components/topology/`: `topology-layout.ts` (bố cục cột theo số hop từ node đầu), `TopologyPanel.tsx` (SVG `role="img"`, link down nét đứt + chữ `down`, địa chỉ thiếu màu warning, bảng Interfaces & Routes, Refresh), `index.ts`.
- `apps/web/src/components/lab/`: `LabMarkdown.tsx` (`react-markdown` + `remark-gfm` + `rehype-sanitize`), `LabCheckResultList.tsx` (phân biệt lỗi hạ tầng `error: true` với fail của người học).
- `apps/web/src/pages/Labs/`: `LabsPage.tsx` (nhóm theo module, lọc theo kind và status), `index.ts`.
- `apps/web/src/pages/LabDetail/`: `LabDetailPage.tsx` (layout 2 cột từ 1024 px, tab Terminal/Topology giữ nguyên mount, ghi chú `sysAdmin`, ConfirmDialog cho Solution và Reset), `index.ts`.
- `apps/web/src/routes.tsx`, `apps/web/src/lib/{api,contrast,errors,query-keys}.ts`: nối route thật, xóa `PlaceholderPage.tsx`, thêm client API lab/terminal/topology và ánh xạ mã lỗi.
- `apps/web/package.json`, `package-lock.json`, `apps/web/src/components/ui/{tabs,toggle,toggle-group}.tsx`: thêm `@xterm/xterm@6.0.0`, `@xterm/addon-fit@0.11.0`, `react-markdown@10.1.0`, `rehype-sanitize@6.0.0`, `remark-gfm@4.0.1`.
- `apps/web/test/{lab-markdown,labs,lab-detail,topology,shell}.test.tsx`, `apps/web/test/{terminal-protocol,terminal-theme-contrast}.test.ts`, `tests/e2e/lab.e2e.test.ts`: test unit và Playwright e2e cho toàn bộ luồng lab, terminal, topology và a11y.

## Tác động
- Trang `/labs` và `/labs/:id` thay thế các route giữ chỗ của Task 11a.
- Không sửa `packages/shared`, `apps/api`, `DESIGN.md`, root `package.json`, `scripts/` hay `CHANGELOG.md`.

## Kiểm chứng
- `python3 ~/.agents/skills/personal-brand/scripts/brand_check.py scan apps/web/src`: `clean` (exit 0).
- `npx vitest run apps/web`: 11 file, 34 test đạt.
- `npm run test:e2e`: 28 test Playwright đạt.
- `flock /tmp/net-dojo-docker.lock ~/.agents/bin/verify-receipt run full -- bash scripts/verify.sh full`: chạy sau khi hoàn tất file.
