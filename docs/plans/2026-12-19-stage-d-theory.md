# Plan: Giai đoạn D, đợt pilot (UI, API và lý thuyết m01)

Doc: NETDOJO-PLN-007    Version: v1    Updated: 2026-12-19 12:45 +0700
Status: approved    Type: plan    Owner: lead (Claude)    Approved by: người dùng, 2026-12-19 (yêu cầu duyệt spec và spawn worker `gemini-helium` ngay)

Spec: `docs/specs/2026-12-19-stage-d-theory.md` (NETDOJO-SPC-004 v3, approved). Plan này chỉ phủ đợt pilot đến cổng AC17. Các wave cho module 0 và 2–12 được lập ở v2 của plan, sau khi người dùng duyệt pilot.

## Cách chạy

- Nhánh tích hợp `phase4-stage-d`, tách từ `phase4-stage-c` tại commit có spec này.
- Worker: `antigravity`, model `gemini-helium`, effort `medium`, worktree `new-child` với `--base-branch phase4-stage-d`, tên `sd-<task>`. Brief ở scratchpad của lead; dòng cuối là `Placement: this machine (local), the user named it.`
- Worker commit trên nhánh `sd-<task>`; không push, không gộp, không sửa `docs/`, `AGENTS.md`, `CHANGELOG.md`, `change-log/`. Đoạn cần ghi vào các file đó thì nộp trong báo cáo.
- Số worker cùng lúc theo công thức slots của plan giai đoạn C (`docs/plans/2026-12-17-phase4-stage-c.md`, mục "Số worker cùng lúc"). Task có build, test hay e2e chỉ start khi `verify full` của T17 giai đoạn C không chạy, để không làm nhiễu nó.
- Review bằng subagent Claude, khác provider với worker; mỗi task tối đa hai vòng sửa, sau vòng 2 lead báo người dùng.
- Gộp: rebase nhánh `sd-*` lên `phase4-stage-d`, chạy `verify changed`, gộp `--no-ff`, dọn worktree và nhánh.

## Task List

### D1 (`sd-m01`): Lý thuyết module 1
Type: content    Size: M
Covers: AC11 (phần m01), AC12 (hàng 1 bảng T), AC13 (m01), AC14 (`m01-subnet-debug`), AC15 (3 lesson m01), AC16
Description: Viết `labs/m01/theory.md`, `theory.md` cho `m01-ipv4-cidr`, `m01-arp-gateway` (guided) và `m01-subnet-debug` (incident); rút phần khái niệm của 3 `lesson.md`.
Write scope: `labs/m01/**/theory.md`, `labs/m01/*/lesson.md`, `labs/m01/theory.md`.
Review: `lab-content-reviewer`, báo cáo `livrables/reviews/2026-12-19-theory-m01-rN.md` (lead lưu).
Status: todo

### D2 (`sd-platform`): API, loader, UI và test cấu trúc
Type: code    Size: M
Covers: AC1–AC10, cơ chế kiểm AC11 (`tests/unit/theory-content.test.ts`), AC16
Description: Hai route lý thuyết, loader `theory.md`, tab `Lesson | Theory`, trang `/path/:moduleId` có mục lục, khối `answer` và `diagram`, khóa khi thi, fixture cho fake API e2e.
Write scope: `packages/shared/src/`, `apps/api/src/`, `apps/web/src/`, `tests/unit/`, `tests/e2e/`.
Review: `reviewer` correctness; `reviewer` UI; `reviewer` security cho hai route mới.
Status: todo (start sau khi `verify full` của T17 giai đoạn C xong)

### D3 (lead): Tích hợp pilot và cổng AC17
Covers: AC17, AC18 cho phần pilot
Description: Gộp D1 và D2 vào `phase4-stage-d`, chạy app, kiểm m01 trên UI, chạy `verify full`, mời người dùng đọc m01. Ghi ngày duyệt và chỉnh sửa (độ dài, bố cục) vào spec (Decisions) và plan.
Status: todo

## Nhật ký chạy

| Thời điểm | Việc | nproc | load1 | MemAvailable | slots | Worker đang chạy |
|---|---|---|---|---|---|---|
| 2026-12-19 12:40 | Start D1 (nội dung, không build hay Docker); D2 chờ T17 | 22 | 5,70 | 10 GiB | 2 | 1 (T17) |
