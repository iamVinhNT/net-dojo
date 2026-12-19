# Plan: Giai đoạn D (UI, API, pilot m01 và lý thuyết các module còn lại)

Doc: NETDOJO-PLN-007    Version: v2    Updated: 2026-12-19 16:35 +0700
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
Status: done (2026-12-19, nhánh `iamVinhNT/sd-m01`, `52e50a4`, `9c50d6c`). `lab-content-reviewer` vòng 1 PASS kèm 11 follow-up và 7 luật viết R1–R7; worker sửa cả 11; vòng 2 PASS. Chờ D3 gộp.

### D2 (`sd-platform`): API, loader, UI và test cấu trúc
Type: code    Size: M
Covers: AC1–AC10, cơ chế kiểm AC11 (`tests/unit/theory-content.test.ts`), AC16
Description: Hai route lý thuyết, loader `theory.md`, tab `Lesson | Theory`, trang `/path/:moduleId` có mục lục, khối `answer` và `diagram`, khóa khi thi, fixture cho fake API e2e.
Write scope: `packages/shared/src/`, `apps/api/src/`, `apps/web/src/`, `tests/unit/`, `tests/e2e/`.
Review: `reviewer` correctness; `reviewer` UI; `reviewer` security cho hai route mới.
Status: review xong (2026-12-19, nhánh `iamVinhNT/sd-platform`). Vòng 1: correctness BLOCK (so lệnh lộ đáp án theo đường dẫn tuyệt đối), security BLOCK (ReDoS regex tách heading), UI PASS kèm follow-up. Vòng 2: correctness PASS, security BLOCK (regex bậc hai trong `stripInlineMarkdown`), UI BLOCK (StrictMode làm id thêm `-2`, mục lục hỏng ở `npm run dev`). Người dùng yêu cầu sửa hết: vòng 3 (`8a171ec`, plugin rehype gán id sau sanitize, mục lục lấy từ heading đã render) UI PASS, security BLOCK (slugger bậc hai với heading trùng); vòng 4 (`3cf9926`, Map hậu tố, id khối đáp án `th-ans--<id>--`) security PASS. Còn nới ngưỡng thời gian của test 50k heading. Chờ D3 gộp.

### D3 (lead): Tích hợp pilot và cổng AC17
Covers: AC17, AC18 cho phần pilot
Description: Gộp D1 và D2 vào `phase4-stage-d`, chạy app, kiểm m01 trên UI, chạy `verify full`, mời người dùng đọc m01. Ghi ngày duyệt và chỉnh sửa (độ dài, bố cục) vào spec (Decisions) và plan.
Status: in progress (2026-12-19). Đã gộp D1 (`a037279`) và D2 (`dc6a315`) vào `phase4-stage-d` trong worktree `sd-integrate`, không xung đột; `tests/unit/theory-content.test.ts` 4/4 qua trên nội dung m01; `verify changed` PASSED (848 test, tree `f64f15e39065`). App chạy từ `sd-integrate` (`npm run dev`): `GET /api/modules/1/theory` 200, trang `/path/1` 200. Người dùng duyệt pilot m01 lúc 16:30 (AC17). Theo yêu cầu của người dùng khi đọc pilot (2026-12-19), lead đổi trang lý thuyết module: rộng `max-w-6xl`, chỉ mục dính bên trái gồm mục h2 và mục con h3, đánh dấu mục đang đọc (`eddca2d`, `ad4ac5a`, `ceab6da`); e2e 55/55, `verify changed` PASSED (tree `f0851947778e`); review UI độc lập vòng 1 BLOCK (đánh dấu mục đang đọc lệch một mục dưới lg do `scroll-mt-16` cộng với `scroll-padding-top`; mục cuối không được đánh dấu ở màn cao), lead sửa (`0ce9506`), kiểm lại PASS (0 lệch ở 1024, 1280, 1440, 1920 và 375 px). Follow-up chờ người dùng: dòng chữ dài khoảng 118 ký tự ở 1440 px; tiêu đề `#` đầu bài lặp tiêu đề trang. `verify full` để sau khi giai đoạn C gộp vào `main` và `main` được gộp vào `phase4-stage-d`.

### D4, D5, D6 (`sd-mXX`): Lý thuyết các module còn lại, ba đợt
Type: content    Size: M mỗi module
Covers: AC11, AC12 (hàng của module trong bảng T), AC13, AC14 (các bài sự cố của module), AC15, AC16; luật R1–R7 (spec, Decisions 16:30)
Description: Mỗi worker làm một module như D1: `labs/mXX/theory.md`, `theory.md` của từng lab, rút phần khái niệm của các `lesson.md`. Brief theo mẫu D1, thêm R1–R7 và danh sách nguồn chính thức gợi ý cho module.
- D4 (đợt 1): m00 (`debug-flow-layers`), m02 (`bridge-forward`, `linux-net-debug`, `netns-veth`), m04 (`ss-tcpdump`, `tcp-udp-states`, `timeout-refused-incident`), m05 (`dns-ttl-cache-incident`, `dnsmasq-auth-cache`, `resolv-dig`).
- D5 (đợt 2): m06, m07, m08, m09; start khi một worker đợt 1 xong.
- D6 (đợt 3): m10, m03, m11, m12; m03, m11, m12 start sau khi phần gia cố giai đoạn C gộp vào `phase4-stage-d`.
Write scope: `labs/mXX/theory.md`, `labs/mXX/*/theory.md`, `labs/mXX/*/lesson.md` của đúng module được giao.
Review: `lab-content-reviewer` mỗi module, báo cáo `livrables/reviews/2026-12-DD-theory-mXX-rN.md`; tối đa hai vòng, người dùng đã yêu cầu sửa hết nên lead mở vòng 3 hẹp khi còn lỗi chặn.
Gộp: vào `phase4-stage-d` qua worktree `sd-integrate`, `verify changed` sau mỗi lần gộp.
Status: in progress (2026-12-19 16:35, start đợt 1).

## Nhật ký chạy

| Thời điểm | Việc | nproc | load1 | MemAvailable | slots | Worker đang chạy |
|---|---|---|---|---|---|---|
| 2026-12-19 12:40 | Start D1 (nội dung, không build hay Docker); D2 chờ T17 | 22 | 5,70 | 10 GiB | 2 | 1 (T17) |
| 2026-12-19 16:35 | Pilot m01 duyệt; start D4 (m00, m02, m04, m05: nội dung, chỉ chạy `verify changed`) | 22 | — | — | 4 | `sh-content` (AC18, harness m12) |
| 2026-12-19 17:30 | m00, m02, m04–m10 gộp vào `phase4-stage-d` (review r2 PASS từng module); `verify changed` PASSED tree `9b33573eed8a`; dọn worktree `sd-m00`…`sd-m10`. Người dùng: "Không cần" thêm test H1 hay sửa backlog `lab.yaml` (m00 `debug-flow-layers`, m02 `linux-net-debug`, m09 `mtu-pmtud-incident`, m04 `udp-unconn-server`) trong giai đoạn D. m03, m11, m12 chờ giai đoạn C | 22 | — | — | 0 | `sh-content` (AC18) |
