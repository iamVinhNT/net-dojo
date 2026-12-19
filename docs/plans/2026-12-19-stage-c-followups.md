# Plan: Gia cố cuối giai đoạn C

Doc: NETDOJO-PLN-008    Version: v2    Updated: 2026-12-19 19:25 +0700
Status: approved    Type: plan    Owner: lead (Claude)    Approved by: người dùng, 2026-12-19 ("fix hết")

Spec: `docs/specs/2026-12-19-stage-c-followups.md` (NETDOJO-SPC-005, approved).

## Cách chạy

- Worker `antigravity` / `gemini-helium` / `medium`, worktree `new-child` với `--base-branch phase4-stage-c`, tên `sh-<task>`; commit trên nhánh của mình, không push, không gộp, không sửa `docs/`, `AGENTS.md`, `CHANGELOG.md`, `change-log/`.
- Test tích hợp và harness luôn qua `flock -w 3600 /var/tmp/net-dojo-int.lock`; worker không chạy `verify.sh full`.
- Review bằng subagent Claude, tối đa hai vòng; gộp `--no-ff` vào `phase4-stage-c` theo thứ tự xong trước gộp trước, rebase khi cần.
- Song song: D2 vòng 3 của giai đoạn D (`sd-platform`) chạy cùng lúc; không chung file.

## Task List

| Task | Worker | Covers | Write scope | Review |
|---|---|---|---|---|
| H1 | `sh-api` | AC1–AC5 | `apps/api/src/`, `apps/api/test/`, `packages/shared/src/` (chỉ khi cần trường `env` cho AC10) | correctness, sandbox-isolation |
| H2 | `sh-int` | AC6–AC8 | `tests/int/` | correctness, sandbox-isolation |
| H3 | `sh-web` | AC9–AC11 | `apps/web/`, `tests/e2e/` | correctness, UI |
| H4 | `sh-content` | AC12–AC15 | `labs/`, `apps/api/test/lab-regex-budget.test.ts` | `lab-content-reviewer`, correctness cho check |
| H5 | lead | AC16, AC17 | `context/`, `docs/`, `CHANGELOG.md`, `change-log/` | — |

AC10 cần trường `env` trong response lab: H1 thêm vào `packages/shared` và API; H3 dùng nó. H3 start cùng lúc, đọc trường `env` khi có và báo lại nếu H1 chưa gộp.

H2 chạy test tích hợp nặng, nên start sau khi H1 có bản đầu để tránh sửa test hai lần trên cùng hành vi.

## Review

- H1 vòng 1 (2026-12-19): correctness PASS, sandbox-isolation PASS. Người dùng yêu cầu sửa hết, nên lead gửi lại 8 follow-up cho `sh-api` (rollback theo tập node trước và sau, kiểm guard trước khi đóng terminal, giải phóng cổng sau khi xóa container, inspect lỗi không coi là drift, `timeoutSec` cho sandbox, bọc `/usr/bin/timeout`, `maxBuffer`, retry 408/429), 1 việc kiểm digest dind trên Docker thật cho `sh-int`, và `timeoutSec` cho các bước k8s có nhiều lệnh chờ cho `sh-content`.
- H1 vòng 2 (hẹp, phần follow-up `08e87c4`, `f160667`): đang review.
- H3 vòng 1: correctness PASS, UI PASS (trình duyệt thật 1280/375 px). Lead gửi 8 follow-up: rebase lên `sh-api` và bỏ fallback `labEnv`, invalidate env khi gắn job đã xong, không tự mở lại panel đã đóng, trả focus sau Dismiss, khoảng thở cho alert Retry kèm e2e 375 px, token badge Disconnected, khóa Delete khi `creating`, e2e `reuseExistingServer: false`.
- D2 giai đoạn D vòng 3: UI PASS, security BLOCK (slugger bậc hai với heading trùng). Người dùng đã yêu cầu sửa hết, nên lead mở vòng 4 hẹp (Map hậu tố, id khối đáp án không trùng thân bài).
- H1 vòng 2: correctness PASS, sandbox-isolation PASS; lead gửi 6 follow-up (`91b8822`). Vòng 3 (hẹp): cả hai PASS; lượt nhỏ cuối sửa lỗi do chính follow-up vòng 2 sinh ra (chạy lại khi exit 127 có thể chạy bước hai lần), code chết, thông báo 137, giải phóng cổng chỉ khi container được tạo lại. Các follow-up còn lại ghi nhận, không sửa thêm.
- H3 vòng 2 (hẹp, `de78174`): đang review correctness và UI.
- H4 (`c4f0c79`, `6f6aa20`): đang review `lab-content-reviewer` và correctness của check.
- H1 vòng 4 (hẹp, `4a2c330`): correctness PASS, sandbox-isolation PASS. H1 ACCEPT; gộp `--no-ff` vào `phase4-stage-c` (`c6fd1d3`); `verify changed` PASSED (843 test, tree `63324218dcb5`). Follow-up để sau, không sửa thêm: hook `onSandboxRecreated` gần như thừa; khớp lỗi thiếu wrapper phụ thuộc dạng stderr của `timeout` (BusyBox, uutils không in đường dẫn); regex "No such" hẹp có thể làm tạo dind báo lỗi nếu Docker 29 báo "network X not found" (`sh-int` kiểm trên Docker thật); chưa có test cho các đường xóa cổng mới; ghi kubeconfig chưa qua file tạm.
- H3 vòng 2: correctness PASS, UI PASS. Lượt nhỏ cuối: focus về tiêu đề card, lý do cho nút Delete bị khóa, nút Retry trong tầm ở 375 px, `--bypass-lock` cho preview e2e, `env` bắt buộc trong `LabSummary`.
- H4 vòng 1: correctness BLOCK (check Corefile của `coredns-ndots-incident` đọc `kube-system`, Reset không khôi phục). Chờ người dùng chọn: Reset khôi phục Corefile, hoặc bỏ phần kiểm Corefile (sửa AC12).
- H3 vòng 3 (hẹp, `deba6fb`): correctness PASS; UI BLOCK (tiêu đề card nhận focus nhưng không có vòng focus vì `outline-none` của Tailwind v4). Người dùng yêu cầu sửa hết, nên gửi lượt sửa nhỏ: bỏ class outline, ngữ nghĩa heading, ref cho nút Create ở trạng thái `absent`. Follow-up để sau: tooltip lý do bị đóng khi focus bằng phím làm trang cuộn (Radix), Retry trùng Create ở trạng thái `absent`, Retry bị khóa khi thi không nói lý do.
- H4 vòng 1 nội dung: `lab-content-reviewer` BLOCK (B1 `dnsPolicy: Default` lọt check; B2 lesson `m01-subnet-debug` lộ lỗi; B3 lesson `nat-conntrack-incident` lộ lỗi) kèm F1–F6; đã gửi sửa, phần Corefile giữ nguyên chờ người dùng.
- Ghi cho D3: khi gộp giai đoạn C vào `phase4-stage-d`, thêm `env: 'sandbox'` vào `SAMPLE_LABS` của `tests/e2e/theory.e2e.test.ts` (`env` bắt buộc sau H3).
- H3 sửa vòng focus (`eca3cef`): UI kiểm lại PASS. H3 ACCEPT; gộp `--no-ff` vào `phase4-stage-c` (`1e2776c`); `verify changed` PASSED (858 test, tree `ac16c3eb7a42`).
- H2 (`sh-int`) nộp lần đầu trên `sh-api` cũ (`f160667`): int lô 1 và lô 2 qua, harness m11 5/5, m12 6/6, digest trong dind khớp bản ghim. Lead yêu cầu rebase lên `phase4-stage-c` và chạy lại trên `sh-api` cuối trước khi review.
- Hồi quy tìm thấy bằng harness m11 trên Docker thật: sau `4a2c330`, Docker 29 báo thiếu network bằng `network <name> not found`, regex hẹp không khớp nên tạo dind lỗi. `sh-api` sửa (`2354b53`, tách regex vắng mặt và regex drift); sandbox-isolation PASS; dind-env 4/4, dind-runtime 1/1, harness m11 5/5; gộp `dcdf66f`; `verify changed` PASSED (tree `79c18ecbc769`). Follow-up đang làm: áp cùng mẫu theo loại tài nguyên cho `docker/index.ts`, `sandbox.ts`, `k8s.ts`.
- H2 (`sh-int`) vòng 1: sandbox-isolation PASS; correctness BLOCK (kiểm cache-hit dind rỗng vì lần gọi thứ hai thoát sớm). Worker sửa (`053f8de`, `1cf3954`) cùng 7 follow-up, trừ DELETE+DELETE qua route HTTP (route nhắm cluster mặc định của người dùng, không phải cluster test); lead đồng ý. Đang chạy lại toàn bộ suite int trên `dcdf66f`.
- H4 vòng 2: B1, B3, F1–F6 đóng, B2 còn lộ; vòng 3 (`e96aaf7`, `1f7ddb0`) đóng B2 trừ objective 3 và `failMessage` của `m01-subnet-debug`; đang sửa hai dòng này.
- H2 vòng 2: correctness PASS (kiểm cache-hit không còn rỗng, có đối chứng). Trên `dcdf66f`: 11 suite int qua, harness m11 5/5, m12 6/6. H2 ACCEPT; gộp `2b206a5`; `verify changed` PASSED (tree `e4bf1e17cf52`).
- H4: hai dòng cuối của `m01-subnet-debug` sửa ở `778c699` đúng chữ reviewer đề nghị; harness m1 6/6. Mọi mục khác của H4 đóng. Chưa gộp: check Corefile của `coredns-ndots-incident` (BLOCK, Reset không khôi phục `kube-system`) chờ người dùng chọn cách sửa.
- Follow-up `sh-api` cuối: hàm `isDockerNotFound(stderr, kind, name)` dùng chung cho `docker/index.ts`, `dind.ts`, `k8s.ts`, `sandbox.ts` (`db73053`), sandbox-isolation PASS (đối chiếu câu báo lỗi thật của Docker 29.1.3), gộp `0e4205f`; lead chạy `tests/int/k8s-env.int.test.ts` qua khóa int: 1/1 qua. Thêm ca Docker 29 cho `ensureKindNetwork` (`d642c55`). H1 xong.

## Nhật ký chạy

| Thời điểm | Việc | nproc | load1 | MemAvailable | Worker đang chạy |
|---|---|---|---|---|---|
| 2026-12-19 13:45 | Start H1, H3, H4 và D2 vòng 3; H2 chờ H1 | 22 | 5,95 | 13 GiB | 0 |
| 2026-12-19 14:30 | H1 xong (`0028410`), start review H1 (correctness, sandbox-isolation); start H2 trên nhánh `iamVinhNT/sh-api` | 22 | 14,5 | 9 GiB | `sh-web`, `sh-content`, `sh-int` |
| 2026-12-19 14:40 | H3 xong (`1426775`), start review H3 (correctness, UI); e2e chạy qua `flock /var/tmp/net-dojo-e2e.lock` vì cổng 5280 dùng chung | 22 | — | — | `sh-content`, `sh-int` |
| 2026-12-19 19:20 | H1–H4 đã gộp vào `phase4-stage-c` (`00a9c7b`, change-log `8736036`). `verify full` lần 1 FAILED chỉ ở teardown int: `net-dojo-sandbox` bị xóa khi app dev (`sd-integrate`) còn chạy; mọi test pass. Tắt app dev, xóa container sót `net-dojo-test-harness-ws-6a4810`, chạy lại: `verify full` PASSED, tree `e32f62e6e1a9` (unit 862/862, e2e 48/48, int 140 pass + 1 skip) | 22 | — | — | 0 |
