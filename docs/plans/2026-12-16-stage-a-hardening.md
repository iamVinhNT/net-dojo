# Plan: gia cố cuối giai đoạn A

Doc: NETDOJO-PLN-003
Version: v1.2
Updated: 2026-12-16 20:20 +0700
Status: approved    Type: plan
Approved by: người dùng, 2026-12-16 (2 wave × 2 worker Antigravity)
Spec: `docs/specs/2026-12-16-stage-a-hardening.md` (v2, approved). Gốc: `main` sau commit chứa spec này và phần sửa UI B1–B3.
Review: chưa có vòng nào.

## Overview

Spec có 18 AC, gom thành 4 task chạy trong 2 wave, mỗi wave 2 worker Antigravity qua Orca (`gemini-4-hydrogen`, effort medium, như wave 4 của plan NETDOJO-PLN-002). Lead viết brief, merge và review.

Q-H1 dự kiến 3 worker song song. Đọc code thì thấy chia như vậy làm ba phần cùng sửa `runtime/service.ts`, `evaluator`, `terminal/session-manager.ts` và schema lab. Chia thành 2 wave × 2 task thì phạm vi ghi không chồng nhau.

## Architecture decisions

- Bỏ hẳn `learner.sysAdmin` và cờ `--sysadmin` (spec, Decisions). Container vẫn giữ `SYS_ADMIN` theo D12, để app tạo namespace của node.
- `netns-veth`: các node `host`, `ns-a`, `ns-b` do app tạo. Người học chuyển veth vào namespace bằng `ip link set <dev> netns <ns>`. Spike 2026-12-16 xác nhận lệnh này chạy được khi không có `SYS_ADMIN`; còn `ip -n` và `ip netns add` thì bị chặn.
- Tên sandbox dùng cho test lấy từ biến môi trường `NET_DOJO_SANDBOX_CONTAINER` và `NET_DOJO_SANDBOX_NETWORK`, phải khớp `^net-dojo-test-`. Không đặt biến thì dùng tên thật.
- Trường `atStart: pass` là tùy chọn trên mỗi check, mặc định là phải fail lúc Start.
- File dùng chung giữa task cùng wave: Task H1 chỉ xóa dòng `sysAdmin` trong `apps/api/src/labs/runtime/service.ts`, `apps/api/src/routes/labs.ts` và `packages/shared/src/labs-api.ts`. Phần còn lại của ba file đó do Task H3 sở hữu. Lead gộp các hunk khi merge.

## Task List

### Wave 1 (song song)

### Task H1: Bỏ sysAdmin, lab netns-veth dùng node do app tạo
Type: implement    Size: L
Covers: AC1, AC2, AC3, AC4
Description: Bỏ `--sysadmin` khỏi `node-shell` và `node-shell-stage2`; mọi đường gọi luôn drop `cap_sys_admin`. Bỏ `learner` khỏi schema lab; loader từ chối khóa này. Bỏ tham số `sysAdmin` ở `env/sandbox.ts`, evaluator và `terminal/session-manager.ts`. Viết lại `labs/m02/netns-veth` (lab, lesson, solution) theo node `host`, `ns-a`, `ns-b`. Thêm probe AC2 vào `tests/int/sandbox-image.int.test.ts`. Sửa test và fixture còn dùng sysAdmin. Cập nhật D1 và D13 (superseded) trong `docs/ARCHITECTURE.md`, cùng dòng invariant trong `AGENTS.md`.
Acceptance: - [x] AC1–AC4 có bằng chứng - [x] harness module 2 pass - [x] `lab-content-reviewer` PASS cho `netns-veth`
Verify: - [x] `NET_DOJO_HARNESS_MODULE=2 npm run test:int -- labs` - [x] `npm run test:int -- sandbox-image` - [x] `bash scripts/verify.sh full`
Depends on: none
Write scope (sole owner): `images/sandbox/`, `packages/shared/src/lab.ts`, `packages/shared/test/lab.test.ts`, `apps/api/src/env/sandbox.ts`, `apps/api/src/labs/evaluator/`, `apps/api/src/labs/loader/`, `apps/api/src/terminal/session-manager.ts`, `labs/m02/netns-veth/`, `apps/api/test/fixtures/labs/m02/`, `tests/int/sandbox-image.int.test.ts`, `docs/ARCHITECTURE.md`, `AGENTS.md`; test của các file đó.
Shared: chỉ xóa dòng `sysAdmin` trong `runtime/service.ts`, `routes/labs.ts`, `packages/shared/src/labs-api.ts`, `tests/e2e/lab.e2e.test.ts`.    Off limits: `apps/web/`, `apps/api/src/progress/`, `tests/int/labs.int.test.ts`, `tests/int/host-diff.int.test.ts`.
Review: correctness, `sandbox-isolation-reviewer` (bắt buộc), `lab-content-reviewer`.
Status: ACCEPT (merge `7068fca`, 2026-12-16). Commit `50d0be6` và `8020c1b`; `verify full` PASSED tree `f5ab96cab8f8`. Vòng 1: correctness PASS, sandbox-isolation PASS (F1 thành AC19/H5), nội dung BLOCK (B1 `lo`, B2 tham chiếu lab 1). Vòng 2: nội dung PASS, correctness PASS. Lead sửa khi merge: câu cảnh báo `netns 1` và câu về `lo` trên `host` (follow-up F1, F2 vòng 2 nội dung). Để sau: probe ngoài AC2 chưa có đối chứng và chưa kiểm stderr; objective 1 chưa có bước chạy `ip netns add`.

### Task H3: Tiến độ không mất im lặng, badge Passed, topology xếp chồng
Type: implement    Size: L
Covers: AC6, AC7, AC8, AC9, AC18
Description: Store tiến độ dời file hỏng sang chỗ khác một lần rồi dùng file mới. `recordCheck` trả kết quả ghi; response Check có `progressSaved`. Check có kết quả `error` thì không ghi attempt. Start hoặc Reset lỗi trước khi xóa container thì giữ `activeLabId`. Trang lab hiện cảnh báo khi `progressSaved: false`; badge lấy từ `lab.passed` hoặc `assisted` đã lưu. Topology xếp chồng: mỗi cạnh có đường đi riêng, nhãn interface sát box của node, không đè nhau; viền focus `focus-visible:outline-solid` cho hint, solution và Check results.
Acceptance: - [x] AC6–AC9, AC18 có test hỏng trước và qua sau - [x] kiểm trên trình duyệt thật `bridge-forward` và `debug-flow-layers` ở 1280 và 390 px, dùng `NET_DOJO_DATA_DIR` tạm
Verify: - [x] `npx vitest related --run <files>` - [x] `npm run test:e2e` - [x] `bash scripts/verify.sh full`
Depends on: none
Write scope (sole owner): `apps/api/src/progress/`, `apps/api/src/labs/runtime/`, `apps/api/src/routes/labs.ts`, `packages/shared/src/labs-api.ts`, `apps/web/src/`, `apps/web/test/`, `tests/e2e/`; test của các file đó.    Off limits: mọi file thuộc phạm vi của H1 (trừ xung đột merge do lead xử lý).
Review: correctness, UI.
Status: ACCEPT (merge vào `main`, 2026-12-16). Commit `c4967bf`, `e3da84c` (merge `main`), `0990005`; `verify full` PASSED tree `544b7a4cacf2`. Vòng 1: correctness BLOCK, UI BLOCK (AC18: cạnh `brnode`→`router` xuyên box `server` khi chia 2 cột). Vòng 2: correctness PASS (quét 10 lab ở 320–1280 px: 0 cạnh xuyên box, 0 nhãn đè), UI PASS. Để sau: cuộn ngang tối đa 56 px ở hai dải bề rộng (`bridge-forward` 668–703 px, `linux-net-debug` 1028–1063 px); chữ `down` chạm nét đứt và có thể bị cắt ở mép; code chọn đường có thể gọn lại khoảng 40 dòng; `LAB_BUSY` ngay sau Start hiện lỗi chung chung.

### Checkpoint: sau wave 1
- [x] merge H1, H3 vào `main`; `verify full` qua (2026-12-16, `main` `a0a2a42`, PASSED tree `2258b57a3b18`: 407 unit, 82 int + 1 skip, 29 e2e)
- [x] review H1 (correctness, sandbox-isolation, nội dung) và H3 (correctness, UI); tối đa hai vòng mỗi task (H1: hai vòng, PASS; H3: hai vòng, PASS)

### Wave 2 (song song, sau checkpoint wave 1)

### Task H2: Cô lập test, harness chặt hơn, host-diff, argv tuyệt đối
Type: implement    Size: L
Covers: AC5, AC10, AC11, AC12, AC13
Description: API đọc `NET_DOJO_SANDBOX_CONTAINER` và `NET_DOJO_SANDBOX_NETWORK` (phải khớp `^net-dojo-test-`, khác thì từ chối khởi động). Mọi test tích hợp dùng tên `net-dojo-test-*`. Thêm `atStart: pass` vào schema check. Harness kiểm từng check lúc Start và chụp trạng thái host quanh vòng đời từng lab, có thêm sysctl net của host. host-diff chỉ bỏ qua veth có master là bridge của network khác. Loader bắt `argv[0]` tuyệt đối cho setup và `exec-output`; sửa lab m01.
Acceptance: - [x] AC5, AC10–AC13 có bằng chứng - [x] container mồi `net-dojo-sandbox` giữ nguyên ID sau `npm run test:int`
Verify: - [x] `npm run test:int` - [x] `npm run labs:validate` - [x] `bash scripts/verify.sh full`
Depends on: H1 (schema và loader)
Write scope (sole owner): `apps/api/src/config/`, `apps/api/src/env/sandbox.ts` (chỉ phần chọn tên), `packages/shared/src/lab.ts`, `apps/api/src/labs/loader/`, `labs/m01/`, `tests/int/` (trừ file mới của H4), `scripts/`.    Off limits: `apps/web/`, `apps/api/src/terminal/`, `apps/api/src/labs/evaluator/`.
Review: correctness, `sandbox-isolation-reviewer` (vì có test host-diff).
Status: ACCEPT (merge vào `main`, 2026-12-16). Commit `a40ed54`, `e2f64f9`; `verify full` PASSED tree `bb4e78bfa602`. Vòng 1: correctness PASS, sandbox-isolation BLOCK (AC5, decoy xóa theo tên). Vòng 2: sandbox-isolation PASS. Lead thêm `atStart`, `argv[0]` tuyệt đối và biến `NET_DOJO_SANDBOX_*` vào ARCHITECTURE v4.8. Để sau: `docker run -d` lỗi lúc start bỏ sót decoy (dùng `docker create` rồi `start`); gắn label cho decoy; unit test cho `assertHostSnapshotUnchanged`; file solution m01/m02 còn dùng `ip`/`sysctl` tương đối.

### Task H4: Terminal và evaluator: token, Origin, giới hạn regex, credential ttyd
Type: implement    Size: M
Covers: AC14, AC15, AC16
Description: `GET /api/terminal/sessions` không trả token; mọi route `/api/terminal/*` kiểm Origin và Sec-Fetch-Site. Nếu web đang dùng token từ danh sách thì sửa web cho khớp (chỉ `apps/web/src/components/terminal/` và `apps/web/src/lib/`). Evaluator so regex trên tối đa 64 KiB. Credential ttyd không còn trong argv trên host. Probe tích hợp nằm ở file mới `tests/int/ttyd-credential.int.test.ts`.
Acceptance: - [x] AC14–AC16 có test hỏng trước và qua sau
Verify: - [x] `npx vitest related --run <files>` - [x] `npm run test:int -- terminal ttyd-credential` - [x] `bash scripts/verify.sh full`
Depends on: H1 (session-manager, evaluator), H3 (web)
Write scope (sole owner): `apps/api/src/terminal/`, `apps/api/src/routes/terminal.ts`, `apps/api/src/server/guards.ts`, `apps/api/src/labs/evaluator/`, `images/sandbox/` (nếu cần wrapper ttyd), `apps/web/src/components/terminal/`, `apps/web/src/lib/`, `tests/int/ttyd-credential.int.test.ts`; test của các file đó.    Off limits: phạm vi của H2.
Review: correctness, security, `sandbox-isolation-reviewer` (terminal, process execution).
Status: ACCEPT (merge vào `main`, 2026-12-16). Commit `8cb746a`, `068c7f3`; `verify full` PASSED tree `c13d5b94cab6`. Vòng 1: correctness PASS, sandbox-isolation PASS, security BLOCK (AC15, lookahead không neo). Vòng 2: security PASS. Lead cập nhật bullet Terminal trong ARCHITECTURE v4.7. Để sau: 3 regex m03 (`nat-conntrack-incident:120`, `:135`, `dnat-port-forward:97`) vẫn bậc hai, 46–110 ms trên 64 KiB; guard test chỉ bắt `(?=` ở đầu và payload thời gian không chứa token của m03; probe ttyd nên đòi cmdline có `-c`.

### Task H5: Lọc egress của sandbox (macvlan, ipvlan qua netns gốc)
Type: implement    Size: M
Covers: AC19
Description: Spike trước khi code, trong container tạm `net-dojo-test-*` chạy đúng cờ D12. Xác nhận ba điểm. (1) Đường thoát hiện tại hoạt động: veth vào `netns 1`, rồi `ip link add mv0 link-netnsid 0 link if2 type macvlan mode bridge` (và một lần với `type ipvlan`), rồi ping gateway của network. (2) Một bộ lọc trong netns gốc của container chặn được cả hai đường; ứng viên là nft `table netdev`, chain `egress` trên `eth0`, chỉ cho qua frame có `ether saddr` bằng MAC của container, với IPv4 thì `ip saddr` bằng IP của container, với ARP thì `arp saddr ip` bằng IP đó, và bỏ IPv6 nếu network không dùng; nếu kernel không bắt được thì dùng `tc` egress. (3) Người học không sửa được bộ lọc từ shell. Sau đó đặt bộ lọc trong file mới `apps/api/src/env/egress-filter.ts`. Lệnh chạy bằng `docker exec` vào netns gốc với argv cố định và đường dẫn tuyệt đối, sau khi container chạy và trước khi dựng topology. `startSandbox` thêm đúng một lời gọi. Probe tích hợp nằm ở file mới `tests/int/sandbox-egress.int.test.ts`. Ghi kết quả spike vào ARCHITECTURE thành decision mới D14.
Acceptance: - [x] AC19 có probe hỏng trước và qua sau - [x] harness 10 lab và terminal vẫn pass
Verify: - [x] `flock /var/tmp/net-dojo-int.lock npm run test:int -- sandbox-egress terminal labs` - [x] `bash scripts/verify.sh full`
Depends on: H1 (image, node-shell)
Write scope (sole owner): `apps/api/src/env/egress-filter.ts` (mới), `tests/int/sandbox-egress.int.test.ts` (mới), `apps/api/test/` (test của file mới), `docs/ARCHITECTURE.md` (D14). Một dòng gọi trong `apps/api/src/env/sandbox.ts`; H2 sửa phần chọn tên của file này, lead gộp khi merge.    Off limits: phạm vi của H2 và H4.
Review: correctness, security, `sandbox-isolation-reviewer` (bắt buộc).
Status: ACCEPT (merge vào `main`, 2026-12-16). Commit `47add1a`, `9aac0e3`; `verify full` PASSED tree `0dec1bbc9824`. Vòng 1: correctness PASS, security PASS, sandbox-isolation BLOCK (AC19, người học tự đặt mark; macvlan passthru giữ mark). Vòng 2: sandbox-isolation PASS (probe thật: 5 đường đều mất 100% gói sau lọc; ICMP uid 0 và frame `AF_PACKET` tới `eth0` không mang `skuid 0`; ttyd 200). Lead sửa câu vét cạn mark ARP trong D14. Để sau: đối chứng ipvlan l3 trong test tích hợp có lúc fail lần đầu (cần ping làm nóng hoặc thử lại); cân nhắc giới hạn tốc độ ARP egress.

### Checkpoint cuối
- [x] merge H2, H4, H5; `verify full` qua (AC17) (2026-12-16, `main` `ccbd15b`, PASSED tree `986ab5379ebb`: 436 unit, 86 int + 1 skip, 29 e2e)
- [x] review mỗi task tối đa hai vòng; chạy lại pass UI cho AC18 nếu H4 sửa web (H2, H4, H5 mỗi task hai vòng, PASS. H4 chỉ đổi schema danh sách phiên trong `apps/web/src/lib/api.ts`, giao diện không đổi; e2e qua, nên không chạy lại pass UI)
- [ ] cập nhật `docs/STATUS.md`, change-log, CHANGELOG; tick checkpoint cuối của NETDOJO-PLN-002; người dùng duyệt sang giai đoạn B (STATUS, change-log, CHANGELOG và checkpoint NETDOJO-PLN-002 xong 2026-12-16; chờ người dùng duyệt)

## AC coverage

AC1–AC4 → H1 · AC5 → H2 · AC6–AC9 → H3 · AC10–AC13 → H2 · AC14–AC16 → H4 · AC17 → mọi checkpoint · AC18 → H3 · AC19 → H5.

## Kết quả theo AC

Kiểm trên `main` đã gộp (`ccbd15b`, `verify full` PASSED tree `986ab5379ebb`).

| AC | Kết quả | Bằng chứng |
|---|---|---|
| AC1–AC4 | Đạt | H1: probe trong `sandbox-image.int.test.ts`; `netns-veth` dựng lại; review correctness, sandbox-isolation, nội dung PASS vòng 2 |
| AC5 | Đạt | H2: tên `net-dojo-test-*` qua env, API từ chối tên sai; decoy xóa theo ID; `global-setup.test.ts` |
| AC6–AC9 | Đạt | H3: `progressSaved`, hồi phục file hỏng, Check lỗi hạ tầng không tính lượt, badge từ tiến độ đã lưu |
| AC10–AC13 | Đạt | H2: `atStart: pass` và fixture âm; ảnh chụp host gồm sysctl; bộ lọc veth theo master; `argv[0]` tuyệt đối |
| AC14 | Đạt | H4: GET `/api/terminal/*` kiểm Origin; danh sách phiên không có token |
| AC15 | Đạt, có follow-up | H4: cắt 64 KiB, regex lab neo `^(?=…)`; 3 regex m03 vẫn bậc hai, 46–110 ms trên 64 KiB |
| AC16 | Đạt (v4) | H4: credential qua env và `ttyd-wrapper`; probe `/proc/*/cmdline` trừ chính ttyd |
| AC17 | Đạt | `verify full` trên `main` sau mỗi wave |
| AC18 | Đạt | H3: quét 10 lab ở 320–1280 px, 0 cạnh xuyên box, 0 nhãn đè; viền focus |
| AC19 | Đạt | H5: bộ lọc `netdev egress` với `skuid 0` và mark ARP ngẫu nhiên; probe thật 5 đường mất 100% gói |

## Risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Merge H1 và H3 xung đột ở `service.ts`, `routes/labs.ts`, `labs-api.ts` | Chậm merge | H1 chỉ xóa dòng `sysAdmin`; lead merge H1 trước rồi rebase H3 |
| Harness chặt hơn (AC10) làm lab hiện có fail | Phải sửa lab module 0–3 | H2 được sửa `labs/m01/` và khai báo `atStart: pass` có lý do; lab module khác thì hỏi lead |
| Đổi tên sandbox cho test làm hỏng `verify full` | Chặn checkpoint | H2 chạy `verify full` trong worktree trước khi báo xong |
| Worker chạy test tích hợp song song trên cùng Docker | Test chập chờn | Harness chạy tuần tự qua `flock` như wave 4 |

## Open questions

None.
