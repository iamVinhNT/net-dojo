# Plan: Giai đoạn C (dind, kind, module 11–12, follow-up)

Doc: NETDOJO-PLN-006    Version: v1    Updated: 2026-12-17 20:40 +0700
Status: approved    Type: plan    Owner: lead (Claude)    Approved by: người dùng, 2026-12-17 (duyệt v0.1 không sửa)
Spec: `docs/specs/2026-12-17-phase4-stage-c.md` (NETDOJO-SPC-003 v1, approved 2026-12-17)

## Overview

Spec có 26 AC. Plan chia chúng thành 18 task:
- 3 task của lead (T0, T1, T17);
- 15 task cho worker Antigravity, chạy theo 4 wave.

Lead giữ ba việc:
- spike kiểm D5;
- hợp đồng dùng chung (schema, tên tài nguyên, file khóa phiên bản);
- tích hợp cuối, `verify full` và quan sát AC23.

Worker làm phần còn lại. Mỗi worker chỉ ghi trong write scope của mình.

Nhánh tích hợp: lead tạo `phase4-stage-c` từ `main` (`9f8d119`). Worker tách nhánh `sc-<task>` từ đầu `phase4-stage-c` tại lúc start. Lead gộp `--no-ff` vào `phase4-stage-c`. Gộp vào `main` và push do người dùng quyết.

Thứ tự phụ thuộc:

```text
T0 spike D5 ──┐
T1 hợp đồng ──┴─> wave 1: T2 tools, T3 jobs, T4 dind-env, T5 evaluator, T6 web, T7 m03, T8 lint
                  wave 2: T9 workstation (T2), T10 k8s-cluster (T2, T3), T11 dind-runtime (T4, T5)
                  wave 3: T12 k8s-runtime (T9, T10, T11), T13 lab m11 (T11), T14 isolation tests (T4, T9, T10)
                  wave 4: T15 lab m12a (T12), T16 lab m12b (T12)
                  cuối:   T17 tích hợp, review toàn giai đoạn, verify full, AC23
```

## Architecture decisions

Lead ghi các quyết định này vào `docs/ARCHITECTURE.md` v6 ở T1.

- C-D1: Lab `env: dind` hoặc `env: k8s` vẫn dùng trường `node` của step và check, nhưng `node` là tên đích:
  - `dind` cho env dind;
  - `workstation` cho env k8s.
  
  Đích của env khác bị loader từ chối (AC11).
  - `FileStep` ghi vào `/srv/lab/<file>` trong container đích, bằng `docker exec -i <container> tee` với argv cố định.
  - Ở hai env này chỉ cho dùng check `exec-output`, cộng `resource` cho k8s. Các loại `reachable`, `dns-answer`, `http`, `route-via` cần `node-shell` của sandbox, nên bị loader từ chối. Lab kiểm mạng bằng `exec-output` với `docker exec <c> wget ...` hoặc `kubectl exec ...`.
- C-D2: Lab k8s khai `namespaces: [lab-...]`, gồm 1 đến 3 mục, tên khớp `^lab-[a-z0-9-]{1,40}$`. Reset chỉ xóa rồi tạo lại các namespace này (AC13).
- C-D3: Tên tài nguyên:
  - `OWNED_NAMES` thêm `net-dojo-dind-net`;
  - cluster tên `net-dojo-k8s`, node khớp `^net-dojo-k8s-(control-plane|worker[0-9]*)$`;
  - test dùng `net-dojo-test-dind-<run>` và cluster `net-dojo-test-k8s-<run>`, khớp regex test sẵn có.
  
  Hàm xóa cluster chỉ nhận đúng các tên này.
- C-D4: Phiên bản ghim:
  - `versions/tools.lock.json`: kind, kubectl, ttyd, mỗi binary một sha256;
  - `versions/images.lock.json`: image dind, node kind và mọi image của lab module 11–12, mỗi image một digest.
  
  Chép dạng file của Kube Dojo `ce7085b`.
- C-D5: Job nền và SSE chép từ Kube Dojo `apps/api/src/jobs/`. Tại một thời điểm chỉ có một job cho mỗi env. Gọi `POST` lần hai khi job đang chạy thì API trả 409 kèm `jobId` (AC6).
- C-D6: Thứ tự gộp theo `WORKTREE.md`: hợp đồng trước, rồi runtime và API, cuối cùng là web và lab. Worker không đổi `packages/shared`. Nếu thiếu hợp đồng, worker gọi `ask` lead.

## Cách chạy

### Worker

- Lệnh start, cho từng task:
  ```text
  orca orchestration worker-start --environment local --agent antigravity --model gemini-4-hydrogen --effort medium --worktree new-child --base-branch phase4-stage-c --name sc-<task> --spec-file <brief>
  ```
- Brief nằm ở `/tmp/claude-1000/s/213548264680/scratchpad/briefs/sc-<task>.md`. Nó dẫn spec, AC id và số task của plan này. Dòng cuối là `Placement: this machine (local), the user named it.`
- Worker commit trên nhánh `sc-<task>`. Worker không push, không gộp nhánh, không sửa `docs/`, `AGENTS.md`, `CHANGELOG.md`, `change-log/` hay `packages/shared`. Đoạn cần ghi vào các file đó thì nộp trong báo cáo.

### Số worker cùng lúc

Theo spec, mục "Cách chạy song song". Trước mỗi lần start, lead chạy `nproc; free -b; cat /proc/loadavg` rồi tính:

```text
RAM_free = MemAvailable − 4 GiB − Σ test_RAM của các worker đang chạy test Docker
         (kind: 3 GiB; dind: 1 GiB)
CPU_free = nproc − load1
slots    = min(4, floor(RAM_free / 1.5 GiB), floor(CPU_free / 2))
```

- Lead chỉ start worker mới khi `slots` lớn hơn số worker đang chạy.
- Trong cùng wave, task nằm trên đường găng start trước: T4, rồi T2, T3, T5, rồi T6, T7, T8.
- Lead ghi số đo của mỗi lần start vào bảng "Nhật ký chạy" cuối plan.

### Verify của worker (chỉ phần đổi)

- Lần đầu trong worktree: `npm ci && npm run build`. Mỗi worktree có `.data/` riêng.
- Sau khi sửa: `~/.agents/bin/verify-receipt run changed -- bash scripts/verify.sh changed`.
- Nếu task có test tích hợp, chỉ chạy file của task hoặc module của task, và luôn qua khóa chung:
  - `flock -w 3600 /var/tmp/net-dojo-int.lock npm run test:int -- <file|labs>`;
  - với lab, thêm `NET_DOJO_HARNESS_MODULE=<n>`.
- Worker không chạy `verify.sh full`. Lệnh này chạy `test:int` không qua `flock`.
- Worker không gọi `docker rm`, `prune`, `sudo`, `modprobe` hay `kind delete` bằng tay. Test tự dọn tài nguyên mang tên test của nó.

### Gộp, review và dọn

1. Worker báo `worker_done`. Lead review bằng subagent Claude, khác provider với người viết:
   - `reviewer` (correctness) cho mọi task có mã;
   - `sandbox-isolation-reviewer` cho T4, T8, T9, T10, T11, T12, T14;
   - `security-and-hardening` cho T2 (tải binary từ mạng) và T12 (route nhận tên node);
   - `lab-content-reviewer` cho T7, T13, T15, T16;
   - `impeccable` critique/audit rồi `ui-ux-checklist` cho T6.
   
   Lỗi cần sửa gửi lại worker bằng `orca orchestration send --to dispatch:<id>`. Mỗi task tối đa hai vòng sửa; sau vòng 2, lead báo người dùng.
2. Khi review PASS, lead làm theo thứ tự:
   - rebase nhánh lên `phase4-stage-c`;
   - chạy `verify changed`;
   - gộp `--no-ff`;
   - chạy lại test tích hợp của task qua `flock`.
3. Dọn ngay sau khi gộp, hoặc khi người dùng đồng ý bỏ task:
   - `orca orchestration worker-list` để biết worker đã đóng hay còn mở;
   - `orca worktree rm <sc-task>`;
   - `git branch -d sc-<task>`.
   
   Kiểm thêm hai việc:
   - `docker ps -a --filter name=net-dojo-test-` và `kind get clusters` không còn tài nguyên của run đó; còn thì xóa đúng tên;
   - không còn file khóa riêng của worker.
   
   Worktree chưa gộp không bị xóa khi chưa hỏi người dùng.

## Task List

### Wave 0 (lead, tuần tự)

### Task 0: Spike S5, nạp image offline cho kind (D5) và kích thước Gateway controller
Type: explore/research    Size: S
Covers: AC9, OQ1, OQ2
Description: Lead tạo cluster `net-dojo-test-k8s-s5` trên network `net-dojo-test-kind-s5` (dùng `KIND_EXPERIMENTAL_DOCKER_NETWORK`, `--kubeconfig` riêng trong scratchpad), rồi:
- thử `docker save --platform linux/amd64 <img> | docker exec -i <node> ctr -n k8s.io images import -` với một image nhỏ;
- chạy Pod `imagePullPolicy: Never`;
- đo RAM và dung lượng image khi cài Envoy Gateway bản ghim, theo hướng dẫn chính thức.

Xong thì xóa cluster và network. Kết quả ghi vào `livrables/reports/2026-12-17-spike-s5-kind-offline.md`.
Acceptance:
- [ ] D5 chạy hoặc không chạy trên Docker 29, có output làm bằng chứng
- [ ] RAM và dung lượng của Envoy Gateway được đo, kèm kết luận theo ngưỡng của OQ2
- [ ] cluster và network test đã xóa; `kube-dojo-*` không đổi
Verify: - [ ] `kind get clusters` trước và sau  - [ ] `docker network ls` trước và sau
Depends on: none
Write scope (sole owner): `livrables/reports/`    Off limits: mọi mã
Shared interface/resource: Docker host (chạy lúc chưa có worker nào)
Status: done (2026-12-17). D5 đạt, chọn Envoy Gateway v1.10.0; báo cáo `livrables/reports/2026-12-17-spike-s5-kind-offline.md`.
Gate: nếu D5 không chạy, lead dừng luồng k8s (T9, T10, T12, T15, T16) và hỏi người dùng theo OQ1. Luồng dind và follow-up vẫn chạy tiếp.

### Task 1: Hợp đồng dùng chung và ARCHITECTURE v6
Type: implement    Size: M
Covers: AC11 (schema), AC12 (schema), AC13 (schema), AC16 (kiểu), AC17 (kiểu), C-D1…C-D6
Description: Lead thêm vào `packages/shared/src/`:
- `lab.ts`: đích theo env, check được phép theo env, `ResourceCheck` chép từ Kube Dojo, `namespaces`;
- `api.ts`: `EnvState` có `creating` và `error`, kèm `jobId` và `error`; kiểu `Job` và sự kiện SSE;
- `terminal-api.ts`: đích `dind` và `workstation`;
- `NodeView`: enum view và regex tên node.

Lead còn:
- thêm `net-dojo-dind-net` và hàm kiểm tên cluster và node trong `apps/api/src/docker/index.ts`;
- tạo `versions/tools.lock.json` và `versions/images.lock.json` (danh sách image của lab có thể bổ sung ở T13, T15, T16 qua lead);
- cập nhật `docs/ARCHITECTURE.md` lên v6 và `MAP.md`.

Mỗi kiểu có unit test schema.
Acceptance:
- [ ] fixture lab dind và k8s hợp lệ được nạp; fixture sai đích, sai loại check theo env, hay sai tên namespace bị từ chối kèm đường dẫn trường
- [ ] `isOwnedName` nhận `net-dojo-dind-net` và tên test; từ chối `kind`, `kube-dojo-x`
- [ ] ARCHITECTURE v6 ghi C-D1…C-D6
Verify: - [ ] `verify changed`  - [ ] `npx vitest run apps/api/test/labs-loader.test.ts apps/api/test/docker-names.test.ts`
Depends on: none (chạy song song với T0)
Write scope (sole owner): `packages/shared/`, `apps/api/src/docker/index.ts`, `versions/`, `docs/ARCHITECTURE.md`, `MAP.md`, test schema
Off limits: phần còn lại
Shared interface/resource: đây là hợp đồng mà mọi task sau dùng
Status: done (2026-12-17). Commit `75b0910`, `f6ce1cb` (C-D7), `33a5b2f` (follow-up review). Review vòng 1 correctness PASS; follow-up 1–2 sửa ngay, 3–4 giao T5, 5 ghi vào C-D3. `verify changed` PASSED tree `765cd87b4e0b`.

### Checkpoint 0
- [ ] T0 và T1 đã commit trên `phase4-stage-c`; `verify changed` PASS
- [ ] gate D5 đã rõ; brief wave 1 viết xong

### Wave 1 (worker, tối đa 4 cùng lúc theo công thức)

### Task 2 (`sc-tools`): Cài kind, kubectl, ttyd ghim sha256
Type: implement    Size: M
Covers: AC5 (phần kiểm sha), AC7 (đường dẫn binary)
Description: Chép `installer.ts`, `resolver.ts`, `schema.ts`, `tar.ts` từ Kube Dojo `ce7085b` (`git -C ~/DEV/kube-dojo show ce7085b:<path>`) vào `apps/api/src/tools/`, đổi theo `versions/tools.lock.json`. Cài binary vào `.data/bin/`. Sai sha256 thì không ghi file và trả mã lỗi riêng. Không đụng `exec.ts`.
Acceptance:
- [ ] resolver trả đường dẫn tuyệt đối của kind, kubectl, ttyd sau khi cài
- [ ] file tải về sai sha256 bị từ chối, không để lại file trong `.data/bin`
- [ ] không tải lại khi đã có file đúng hash
Verify: - [ ] `verify changed`  - [ ] `npx vitest run apps/api/test/tools-*.test.ts`
Depends on: T1
Write scope (sole owner): `apps/api/src/tools/` (trừ `exec.ts`), `apps/api/test/tools-install*.test.ts`
Off limits: `exec.ts`, `packages/shared`, `versions/`
Shared interface/resource: `versions/tools.lock.json` (chỉ đọc)
Status: ACCEPT. Gộp `2f78753`. Vòng 1: correctness BLOCK (`writeTempFile` báo thành công khi ghi lỗi), security PASS; vòng 2 correctness PASS (`fa04574`). `verify changed` PASSED tree `6b361f3617f7`; worktree và nhánh đã xóa. Follow-up: test ghi lỗi chỉ phủ lỗi lúc mở file; hạn 10 phút tính cho mỗi lần thử; 4xx vẫn retry.

### Task 3 (`sc-jobs`): Job nền và SSE
Type: implement    Size: S
Covers: AC6 (một job mỗi env, 409 kèm `jobId`)
Description: Chép `apps/api/src/jobs/` từ Kube Dojo `ce7085b`, cùng helper SSE để route stream log và tiến trình. Bỏ phần hosted.
Acceptance:
- [ ] tạo job lần hai cho cùng env khi job đang chạy thì trả job cũ, để route trả 409
- [ ] log của job có giới hạn kích thước; job lỗi giữ thông điệp lỗi
- [ ] SSE gửi tiến trình, log, rồi sự kiện kết thúc
Verify: - [ ] `verify changed`  - [ ] `npx vitest run apps/api/test/jobs.test.ts`
Depends on: T1
Write scope (sole owner): `apps/api/src/jobs/`, `apps/api/test/jobs.test.ts`
Off limits: `routes/`
Shared interface/resource: kiểu `Job` trong `packages/shared` (chỉ đọc)
Status: ACCEPT. Gộp `e587d92`; review correctness vòng 1 PASS; `verify changed` PASSED tree `0477c979a5dc`; worktree và nhánh đã xóa. Follow-up cho T10/T12 (route): đặt tên kind của job xóa khớp `NON_ABORTABLE_KINDS` (`manager.ts:19`); route SSE kiểm `after` là số nguyên ≥ 0; gửi `id: <seq>` hoặc client tự dừng khi idle; giới hạn số stream đồng thời. Follow-up nhỏ: `ctx.emit` nhận cả `done`/`error`; `job.error` chưa cắt theo byte.

### Task 4 (`sc-dind-env`): Vòng đời `net-dojo-dind`
Type: implement    Size: L
Covers: AC1, AC2, AC3, AC4, AC5
Description: Tạo `apps/api/src/env/dind.ts` với các hàm:
- `dindState`, `ensureDind`: tạo network `--internal`, volume cache, container privileged từ digest ghim; `docker cp` ttyd sau khi kiểm sha256 bằng `pinnedTtyd`; nạp image ghim của module 11 khi cache chưa có;
- `resetDindWorkload`: liệt kê rồi `docker exec <dind> docker rm -f <id...>` và `docker network rm <name...>` cho network không phải mặc định; không `prune`;
- `deleteDind`.

Mọi tên đều qua `assertOwnedName`. Hàm nhận tên container, network và volume làm tham số, để test dùng tên `net-dojo-test-dind-<run>`. Viết unit test với runner giả, và `tests/int/dind-env.int.test.ts`.
Acceptance:
- [ ] `docker inspect` khớp AC1; `docker ps -a` trong dind và trên host tách nhau (AC2)
- [ ] Reset giữ danh sách image, xóa container và network của người học; không argv nào chứa `prune` (AC3)
- [ ] image ghim không có trên host thì dind ở trạng thái `error` kèm tên image (AC4); ttyd sai sha256 thì không tạo gì (AC5)
Verify: - [ ] `verify changed`  - [ ] `flock -w 3600 /var/tmp/net-dojo-int.lock npm run test:int -- dind-env`
Depends on: T1
Write scope (sole owner): `apps/api/src/env/dind.ts`, `apps/api/test/env-dind.test.ts`, `tests/int/dind-env.int.test.ts`
Off limits: `env/sandbox.ts`, `docker/`, `routes/`
Shared interface/resource: Docker host (khóa `flock`), test_RAM 1 GiB
Status: ACCEPT. Gộp `ba5b62a`. Vòng 1: correctness BLOCK, sandbox-isolation PASS; vòng 2: correctness PASS, sandbox-isolation PASS. Follow-up: lọc ID từ dind bằng `^[0-9a-f]{12,64}$`; `hasAllDindImages` so Id với digest ghim; kiểm drift cả container đang chạy; bỏ qua `docker save` khi cache dind đã đúng digest (offline); decoy `--network none`.

### Task 5 (`sc-eval`): Loader theo env và check `resource`
Type: implement    Size: M
Covers: AC11, AC12
Description: Thêm vào loader việc kiểm đích theo env và loại check theo env, báo lỗi kèm tên file và trường. Evaluator chạy:
- `exec-output` trên đích `dind` qua `docker exec net-dojo-dind <argv>`;
- `exec-output` trên đích `workstation` qua `docker exec --user <non-root> net-dojo-workstation <argv>`;
- `resource` bằng `kubectl get -o json --kubeconfig <path>` trong workstation, với `jsonpath`, `equals`, `matches`, `exists`, `absent` (chép logic từ Kube Dojo `ce7085b` `labs/evaluator`).

Thêm fixture sai cho `labs:validate`.
Acceptance:
- [ ] mỗi assertion của `resource` có unit test đạt và không đạt
- [ ] `resource` trong lab sandbox hay dind bị từ chối khi nạp
- [ ] argv của evaluator cho đích dind và workstation là mảng cố định, có `--kubeconfig`
Verify: - [ ] `verify changed`  - [ ] `npx vitest run apps/api/test/evaluator.test.ts apps/api/test/labs-loader.test.ts`  - [ ] `npm run labs:validate`
Depends on: T1
Write scope (sole owner): `apps/api/src/labs/evaluator/`, `apps/api/src/labs/loader/`, test và fixture tương ứng
Off limits: `labs/runtime/`, `packages/shared`
Shared interface/resource: none
Status: ACCEPT. Gộp `a5ad90b`. Vòng 1 correctness PASS; phần sửa follow-up (`ffd673d`) re-review PASS. `verify changed` PASSED tree `6ce0fa96f011`; worktree và nhánh đã xóa. Follow-up: so NotFound bằng `"<name>" not found`; kiểm `docker exec` trả 127 hay 126 khi thiếu `/usr/bin/timeout` (T11 int test).

### Task 6 (`sc-web`): Trang Environment, trang lab module 11–12, AC24
Type: implement    Size: L
Covers: AC17, AC18, AC24
Description: Web dùng hợp đồng của T1 và fake API của e2e:
- trang Environment hiện ba env, nút Create cluster kèm tiến trình và log SSE, Delete dind và Delete cluster hỏi xác nhận nêu đúng tài nguyên;
- trang lab hiện đích terminal và bảng xem node;
- panel Topology hiện "This lab has no network topology";
- nút Start khi env chưa sẵn sàng dẫn tới trang Environment.

Thêm vào đó:
- `ExamGatedControl` có tên truy cập nêu lý do khóa;
- tên sự cố trên trang Result có `title`.

Theo `DESIGN.md` và `PRODUCT.md`.
Acceptance:
- [ ] e2e: tạo cluster thấy tiến trình và log; Delete hỏi xác nhận đúng tài nguyên; lỗi có hướng xử lý; a11y qua
- [ ] e2e: lab module 12 hiện `workstation` và các node view; Topology không lỗi
- [ ] unit: `getByRole` tìm được nút bị khóa theo tên; `title` có tên đầy đủ
Verify: - [ ] `verify changed`  - [ ] `npx vitest run apps/web`  - [ ] `npm run test:e2e`
Depends on: T1
Write scope (sole owner): `apps/web/`, `tests/e2e/`
Off limits: `apps/api/`, `packages/shared`
Shared interface/resource: fake API trong `tests/e2e/helpers` (chỉ T6 sửa)
Status: ACCEPT. Gộp `bacab9b`. Vòng 1: correctness BLOCK, UI BLOCK; vòng 2: correctness PASS, UI PASS. Follow-up: Reconnect không có fallback POST khi job mất; badge vẫn "Creating" sau khi stream đứt; ở 375 px alert lỗi Retry nằm ngoài khung nhìn (scrollIntoView); AC24 chữ "tên nêu lý do" lệch với cách tách tên/mô tả (cần làm rõ spec).

### Task 7 (`sc-m03`): 3 regex m03 chạy tuyến tính
Type: implement    Size: XS
Covers: AC25
Description: Viết lại các regex ở `labs/m03/nat-conntrack-incident/lab.yaml` dòng 120 và 135, và `labs/m03/dnat-port-forward/lab.yaml` dòng 97, để chạy dưới 10 ms trên 64 KiB đầu vào xấu mà vẫn nhận đúng output thật. Thêm ngưỡng 10 ms cho ba regex này vào `lab-regex-budget.test.ts`.
Acceptance:
- [ ] test ngân sách đạt ngưỡng 10 ms
- [ ] harness m03 vẫn qua
Verify: - [ ] `verify changed`  - [ ] `npx vitest run apps/api/test/lab-regex-budget.test.ts`  - [ ] `flock -w 3600 /var/tmp/net-dojo-int.lock env NET_DOJO_HARNESS_MODULE=3 npm run test:int -- labs`
Depends on: T1 (chỉ để tách nhánh sau hợp đồng)
Write scope (sole owner): `labs/m03/`, `apps/api/test/lab-regex-budget.test.ts`
Off limits: mọi mã
Shared interface/resource: Docker host (khóa `flock`)
Status: ACCEPT. Gộp `68ef218`. Lab-content vòng 1 PASS. `verify changed` PASSED tree `cfe6d0289b27` (lần đầu fail `shell.test.tsx` do tải cao, chạy lại pass). Worktree và nhánh đã xóa. Follow-up: bỏ assert `^(?=` trong `lab-regex-budget.test.ts`; nội dung cũ `nat-conntrack-incident/lab.yaml:16` và tiêu đề lộ lỗi cài sẵn (cần sửa theo triệu chứng, đưa vào T17 hoặc task nội dung).

### Task 8 (`sc-lint`): Luật ESLint cho spread và options qua biến
Type: implement    Size: S
Covers: AC26
Description: Mở rộng luật cấm gọi tiến trình trong `eslint.config.mjs`, hoặc rule cục bộ đang dùng. Rule báo lỗi khi `spawn` nhận:
- options không phải object literal;
- spread trong argv hay options.

Ngoại lệ chỉ cho chỗ gọi trong `exec.ts` đã qua hàm kiểm, ghi bằng comment có lý do. `exec.ts` hiện có vẫn qua lint.
Acceptance:
- [ ] fixture vi phạm bị báo lỗi; fixture hợp lệ qua
- [ ] `npm run lint` toàn repo qua
Verify: - [ ] `verify changed` (đổi config nên chạy mọi unit test)  - [ ] `npx vitest run tests/unit`
Depends on: T1
Write scope (sole owner): `eslint.config.mjs`, `tests/unit/` (file của luật), comment trong `apps/api/src/tools/exec.ts` nếu cần
Off limits: logic của `exec.ts`
Shared interface/resource: `exec.ts`: T2 không sửa file này
Status: ACCEPT một phần. Gộp `6f09bc1`. Vòng 1: correctness PASS, sandbox-isolation BLOCK (B1–B5); vòng 2: B1–B5 đóng, sandbox-isolation BLOCK với 3 bypass mới. Người dùng quyết 2026-12-17: gộp và mở T8b.

### Checkpoint 1 (sau wave 1)
- [ ] T2–T8 đã gộp vào `phase4-stage-c`, mỗi task có review PASS
- [ ] lead chạy `verify changed` trên `phase4-stage-c`, cộng `test:int -- dind-env` qua `flock`
- [ ] worktree và nhánh của wave 1 đã dọn

### Wave 2

### Task 9 (`sc-workstation`): Image và container workstation
Type: implement    Size: M
Covers: AC8
Description: Chép `workstation/` của Kube Dojo `ce7085b` vào `images/workstation/`, và phần build cùng run flags từ `apps/api/src/workstation/` vào `apps/api/src/env/workstation.ts`:
- tag theo hash nội dung; kubectl lấy từ resolver của T2;
- container non-root, không privileged, nối vào `net-dojo-kind`;
- chỉ mount `.data/kubeconfig` read-only.
Acceptance:
- [ ] `docker inspect` khớp AC8, với một network test
- [ ] build lại cùng nội dung thì giữ tag
Verify: - [ ] `verify changed`  - [ ] `flock … npm run test:int -- workstation`
Depends on: T2
Write scope (sole owner): `images/workstation/`, `apps/api/src/env/workstation.ts`, test tương ứng
Off limits: `env/k8s.ts`
Shared interface/resource: Docker host (khóa `flock`)
Status: ACCEPT. Gộp `a46da7b`. Vòng 1: correctness BLOCK (`/home/dojo/work` không ghi được), sandbox-isolation PASS; vòng 2 correctness PASS. Checkpoint int `dind-env workstation` 5/5. Follow-up: int test chưa chạy nhánh no-op của `ensureWorkstation` trên Docker thật.

### Task 10 (`sc-k8s-cluster`): Tạo và xóa cluster kind
Type: implement    Size: L
Covers: AC6, AC7, AC9, AC10 (phần k8s)
Description: Tạo `apps/api/src/env/k8s.ts`:
- `ensureKindNetwork`;
- `createCluster` dưới dạng job: file config 1 control-plane và 2 worker, node image ghim, `KIND_EXPERIMENTAL_DOCKER_NETWORK`, `DOCKER_HOST` lấy từ `docker context inspect default`, `--kubeconfig`;
- `importImages` theo D5, theo kết quả T0;
- `clusterState`, `deleteCluster`.

Tên cluster và network là tham số, để test dùng tên test. Viết `tests/int/k8s-env.int.test.ts`. Test đó kiểm `~/.kube/config` không đổi và network mồi `kind-decoy-<run>` vẫn còn.
Acceptance:
- [ ] unit: argv và env của kind có `--kubeconfig` và `DOCKER_HOST` của context default, kể cả khi có `DOCKER_CONTEXT` lạ
- [ ] int: cluster test có 3 node trên network test; Pod dùng image đã nạp chạy được khi không có đường ra ngoài
- [ ] int: delete chỉ xóa cluster và network test; `~/.kube/config`, `kube-dojo-*` và `kind-decoy-<run>` vẫn như cũ
Verify: - [ ] `verify changed`  - [ ] `flock -w 3600 /var/tmp/net-dojo-int.lock npm run test:int -- k8s-env`
Depends on: T0 (gate D5), T2, T3
Write scope (sole owner): `apps/api/src/env/k8s.ts`, `apps/api/test/env-k8s.test.ts`, `tests/int/k8s-env.int.test.ts`
Off limits: `env/workstation.ts`, `routes/`
Shared interface/resource: Docker host (khóa `flock`), test_RAM 3 GiB
Status: ACCEPT. Gộp `f44ec30`. Vòng 1: correctness BLOCK (không rollback khi create lỗi), sandbox-isolation PASS; vòng 2 correctness PASS. `verify changed` PASSED tree `163480814a8e`. Follow-up: (1) nhánh host-tag-khác-digest luôn lỗi (`ctr import` tar lưu theo digest không có tên; dùng `--digests` hoặc retag trên host); (2) `createCluster` trên cluster đang chạy sẽ rollback xóa nó: route T12 phải từ chối khi state không phải `absent`; (3) workstation phải xóa trước network `net-dojo-kind`; (4) cluster kind tải module `nf_tables`/`nft_*` lần đầu trên host mới: ghi vào D8.

### Task 11 (`sc-dind-runtime`): Chạy lab dind, terminal dind, route env dind
Type: implement    Size: L
Covers: AC3 (Reset qua API), AC14 (phần dind), AC15 (phần dind), AC10 (phần dind)
Description: Nối lab `env: dind` vào lab runtime: Start gọi `ensureDind` rồi chạy setup trên đích `dind`; Reset gọi `resetDindWorkload` rồi setup lại; Check dùng evaluator của T5.

Thêm:
- terminal: đích `dind` (ttyd, shell `sh`);
- route: `GET /api/env` trả trạng thái dind; `DELETE /api/env/dind`.

Khi có phiên thi đang `active`, Start lab dind và `DELETE /api/env/dind` trả 409, dùng `examGateOpen`. Thêm một lab fixture dind tối thiểu cho test.
Acceptance:
- [ ] unit route: Start và Delete dind khi đang thi trả 409; Delete khi không thi thì xóa đúng tài nguyên của AC10
- [ ] int: Start lab fixture, mở WebSocket tới đích `dind`, chạy `docker ps` chỉ thấy container trong dind; Reset dọn sạch
- [ ] token, Origin và loopback của terminal vẫn như cũ (test cũ qua)
Verify: - [ ] `verify changed`  - [ ] `flock … npm run test:int -- dind-runtime terminal`
Depends on: T4, T5
Write scope (sole owner): `apps/api/src/labs/runtime/`, `apps/api/src/terminal/`, `apps/api/src/routes/{env,labs,terminal}.ts`, test tương ứng, `tests/int/dind-runtime.int.test.ts`
Off limits: `env/dind.ts` (chỉ gọi), `exam/`
Shared interface/resource: `routes/env.ts` (T12 sửa tiếp sau khi T11 đã gộp)
Status: ACCEPT. Gộp `beddf19`. Vòng 1: correctness BLOCK và sandbox-isolation BLOCK (Start lần hai lỗi vì workload cũ); vòng 2: cả hai PASS. `verify changed` PASSED tree `240bce59f098` (791 test). Follow-up (giao T12): đổi tên `closeSandboxSessions` thành `closeAllSessions`, DELETE sandbox chỉ đóng phiên sandbox; sửa chờ `__CRED_DONE__` chập chờn. Ghi nhận: shell dind sống qua Reset (dind vẫn còn); credential ttyd nằm trong argv của ttyd bên trong dind (giống sandbox, đã chấp nhận).

### Task 8b (`sc-lint2`): Đóng các bypass lint còn lại
Type: implement    Size: S
Covers: AC26 (hoàn tất)
Description: Review sandbox-isolation vòng 2 của T8 tìm ra 3 bypass mới (destructure/alias `process`, `eval`/`new Function`, re-export `child_process`). Người dùng quyết 2026-12-17: gộp T8 và mở task này. Sửa: allow-list thuộc tính `process`/`globalThis`/`global`; bật `no-eval`, `no-implied-eval`, `no-new-func`; cấm re-export `child_process`; thêm `inspector` vào danh sách module cấm.
Acceptance:
- [ ] fixture vi phạm của từng bypass bị flag; `npm run lint` sạch, `exec.ts` không đổi
Verify: - [ ] `verify changed`  - [ ] `npx vitest run tests/unit`
Depends on: T8
Write scope (sole owner): `eslint.config.mjs`, `tests/unit/eslint-process-call-args.test.ts`, `tests/unit/eslint-shell-ban.test.ts`
Off limits: mọi file khác
Shared interface/resource: none
Status: ACCEPT (AC26 đạt theo chữ). Gộp `a55a0e6`. Vòng 1 BLOCK; vòng 2 BLOCK với 4 cách cố ý né (`Reflect.construct(Function)`, import URL `data:`/file tự ghi, `.tsx` ngoài glob, `require` trong `.cts`). Người dùng quyết 2026-12-17: gộp, ghi giới hạn. Lead thêm `daf8187`: glob gồm `.tsx`, test chỉ cho `.ts` trong `apps/api/src`, ghi giới hạn vào AGENTS.md và ARCHITECTURE v6.2.

### Checkpoint 2 (sau wave 2)
- [ ] T9–T11 đã gộp; `verify changed` trên `phase4-stage-c`; chạy `test:int -- k8s-env dind-runtime` qua `flock`
- [ ] dọn worktree và nhánh của wave 2

### Wave 3

### Task 12 (`sc-k8s-runtime`): Chạy lab k8s, terminal workstation, bảng xem node
Type: implement    Size: L
Covers: AC6 (route POST, SSE), AC10 (route), AC13, AC14 (phần k8s), AC15 (phần k8s), AC16
Description:
- Route: `POST /api/env/k8s` tạo job (cluster, nạp image, workstation); stream SSE; `DELETE /api/env/k8s`.
- Runtime: lab `env: k8s` xóa rồi tạo lại các namespace `lab-*` đã khai, chạy setup trong workstation.
- Terminal: đích `workstation`.
- Route xem node `GET /api/env/k8s/nodes/:node/views/:view`: argv cố định cho từng view, tên node theo regex và phải đang tồn tại, cắt output ở 256 KiB.
- Gate thi cho `POST` và `DELETE` k8s và cho Start lab k8s.
Acceptance:
- [ ] unit: `POST` lần hai khi job chạy trả 409 kèm `jobId`; node sai mẫu trả 400, node không có trả 404; route view có `mutating: false`
- [ ] int: lab fixture k8s, Reset không đụng `kube-system` và `default`; view `nft-ruleset` của node có Service thấy bảng `kube-proxy`
- [ ] gate thi trả 409 đúng các thao tác của AC14
Verify: - [ ] `verify changed`  - [ ] `flock … npm run test:int -- k8s-runtime`
Depends on: T9, T10, T11
Write scope (sole owner): `apps/api/src/labs/runtime/`, `apps/api/src/terminal/`, `apps/api/src/routes/`, test tương ứng, `tests/int/k8s-runtime.int.test.ts`
Off limits: `env/*.ts` (chỉ gọi), `exam/`
Shared interface/resource: Docker host, test_RAM 3 GiB
Status: ACCEPT. Gộp `28d7300`. Vòng 1: correctness BLOCK và sandbox-isolation BLOCK (POST/DELETE đồng thời chạy hai job k8s, rollback xóa cluster đang dựng); vòng 2: cả hai PASS. Sau gộp, lead sửa test `GET /api/env` phụ thuộc binary kind trong `.data/bin` (`19f9eaa`); `verify changed` PASSED tree `c9144297edcd` (807 test). Follow-up (T17): rollback của createCluster xóa cluster kể cả khi `kind create` lỗi vì cluster đã có (cửa sổ chỉ mở với tác nhân ngoài); tràn stderr cũng báo `truncated`; chưa có test DELETE+DELETE; loader chưa cấm trùng namespace (giao T15); int chỉ phủ view `nft-ruleset`.

### Task 12b (`sc-gateway`): Cài Envoy Gateway vào cluster khi tạo
Type: implement    Size: S
Covers: AC9 (image và manifest offline), OQ2 (đã chọn Envoy Gateway ở T0), tiền đề của T16
Description: Thiếu sót của plan, phát hiện 2026-12-17 khi soạn wave 4: lab `gateway-netpol` cần controller Gateway API nhưng chưa task nào cài. Lab không tự cài được vì AC13 giới hạn lab trong namespace `lab-*` đã khai, còn gói cài tạo CRD và namespace `envoy-gateway-system`; workstation chỉ có một mount (AC8) và `docker cp` không ghi vào tmpfs. Cách làm:
- dựng image workstation kèm manifest `envoy-gateway-install` (tải một lần, kiểm sha256 theo `versions/images.lock.json`, nằm trong content hash) ở `/usr/local/share/net-dojo/envoy-gateway-install.yaml`;
- job tạo cluster thêm bước cuối: `kubectl apply --server-side` manifest đó trong workstation (C-D7), chờ deployment `envoy-gateway` sẵn sàng; image của gói dùng bản đã nạp (D5), không kéo từ Internet.
Acceptance:
- [ ] int: sau job tạo cluster test, deployment `envoy-gateway` Ready và GatewayClass tạo được; pod không kéo image từ mạng
- [ ] manifest sai sha256 thì build workstation lỗi, không tạo gì
Verify: - [ ] `verify changed`  - [ ] `flock … npm run test:int -- workstation k8s-runtime`
Depends on: T12
Write scope (sole owner): `images/workstation/`, `apps/api/src/env/workstation.ts`, bước job trong `apps/api/src/routes/env.ts` (hoặc nơi T12 ghép job), test tương ứng
Off limits: `exam/`, `packages/shared/`
Shared interface/resource: Docker host, test_RAM 4 GiB (cluster cộng controller)
Status: ACCEPT. Gộp `79f5746`. Vòng 1: correctness PASS, sandbox-isolation PASS. `verify changed` PASSED tree `f5a2c857d56f` (815 test). OQ2: RAM cluster + controller 1336 MiB, image thêm 115,5 MiB. Follow-up (T17): kiểm sha256 manifest trước khi tạo cluster (hiện kiểm sau, lỗi thì phải Delete); image `envoyproxy/ratelimit` chưa ghim (chỉ cần nếu bật rate limit); `docker save` không `--platform` phụ thuộc Docker 29 (ghi vào `context/`); int gateway chưa cắt Internet của `net-dojo-kind`; 5 container `kube-dojo-decoy-*` sót từ `tests/int/global-setup.ts` (16–18/12) cần hỏi người dùng trước khi xóa và sửa teardown. Giao T16: proxy Service của Envoy phải là ClusterIP (EnvoyProxy qua parametersRef).

### Task 13 (`sc-m11`): Lab module 11
Type: implement    Size: M
Covers: AC19 (m11), AC20 (m11), AC21 (m11)
Description: Viết 3 lab trong `labs/m11/`:
- `docker-bridge-ports` (guided);
- `user-defined-dns` (guided);
- `docker-nat-incident` (incident: rule NAT hoặc publish port sai).

Mỗi lab có `lab.yaml`, `lesson.md` và `solution.yaml`. Lesson viết tiếng Việt và dẫn docs.docker.com. Image dùng trong lab phải nằm trong `versions/images.lock.json`; thiếu thì gửi `ask` lead.
Acceptance:
- [ ] `labs:validate` qua; `curriculum:coverage --modules 11` qua
- [ ] harness m11: fail trước, pass sau lời giải, Reset khôi phục, sự cố tái hiện lúc Start
- [ ] `lab-content-reviewer` PASS
Verify: - [ ] `verify changed`  - [ ] `flock … env NET_DOJO_HARNESS_MODULE=11 npm run test:int -- labs`
Depends on: T11
Write scope (sole owner): `labs/m11/`; thêm 2026-12-17: nhánh dind của `tests/int/labs.int.test.ts` (harness chưa nối env dind, thiếu sót của plan)
Off limits: mã, `versions/`
Shared interface/resource: Docker host, test_RAM 1 GiB
Status: ACCEPT. Gộp `ee528e0`. Lab-content: vòng 1 BLOCK (2 check lỏng), vòng 2 PASS; review correctness harness vòng 1 PASS. Harness m11 5/5, m3 6/6; `verify changed` PASSED tree `d398125fc08c` (791 test). Follow-up (T17): `docker-bridge-ports/lesson.md:10` câu hairpin không nguồn và dễ hiểu sai (bỏ hoặc nói rule bỏ qua traffic từ `docker0`); regex `network-app-net` dùng `\b` nhận cả `api-x` (đổi `^bridge (?=(?:.* )?api(?: |$))(?=(?:.* )?client(?: |$))`); `container-ip-http` dùng `/usr/local/bin/docker`; nhánh dind của harness không chụp trạng thái host. Lưu ý T15: harness đang `it.skip` lab k8s nên module 12 chạy ra exit 0 dù không lab nào chạy, T15 phải thay bằng nối thật.

### Task 14 (`sc-isolation`): Test cô lập cho dind, workstation và node kind
Type: implement    Size: M
Covers: AC22
Description: Mở rộng hai test:
- test `docker inspect` của AC6 trong PRD: phủ thêm dind, workstation và node kind test; chỉ dind và node kind được privileged;
- `host-diff`: báo lỗi khi xuất hiện network Docker mới không mang tiền tố `net-dojo-`, có ca giả tạo `kind-decoy-<run>` để chứng minh test bắt được; route và link của host không đổi qua tạo và xóa cluster test.
Acceptance:
- [ ] ca giả làm test host-diff fail đúng chỗ, ca thật qua
- [ ] test inspect phủ đủ 3 loại container mới
Verify: - [ ] `verify changed`  - [ ] `npx vitest run apps/api/test/host-snapshot.test.ts`  - [ ] `flock … npm run test:int -- host-diff docker-decoy`
Depends on: T4, T9, T10
Write scope (sole owner): `tests/int/helpers/host-snapshot.ts`, `tests/int/host-diff.int.test.ts`, `tests/int/docker-decoy.int.test.ts`, `apps/api/test/host-snapshot.test.ts`
Off limits: `apps/api/src`
Shared interface/resource: Docker host, test_RAM 3 GiB
Status: ACCEPT. Gộp `74b4e51`. Sandbox-isolation vòng 1 PASS (mutation container privileged bị bắt). Follow-up: kiểm network kind test đã bị xóa sau `deleteCluster`; assert không container `net-dojo-*` nào ở network `kind`; kiểm label `io.x-k8s.kind.cluster` cho node privileged; bộ lọc veth cũ (stage A) dựa vào tên.

### Checkpoint 3 (sau wave 3)
- [ ] T12–T14 đã gộp; `verify changed`; `test:int -- k8s-runtime host-diff` và harness m11 qua `flock`
- [ ] dọn worktree và nhánh của wave 3

### Wave 4

### Task 15 (`sc-m12a`): Lab module 12: Pod và CNI, Service và kube-proxy
Type: implement    Size: M
Covers: AC19 (m12), AC20 (m12), AC21 (m12)
Description: (thêm 2026-12-17) T15 cũng nối nhánh `env: k8s` trong `tests/int/labs.int.test.ts` sau khi T13 gộp nhánh dind. Viết 2 lab guided: `pod-network-cni` và `service-kube-proxy`. Lab thứ hai dùng bảng xem node để đọc rule nftables của kube-proxy. Lesson dẫn kubernetes.io và kind.sigs.k8s.io; không nhắc Weave; không gọi iptables mode là "stateless".
Acceptance:
- [ ] `labs:validate` và harness m12 qua cho 2 lab
- [ ] `lab-content-reviewer` PASS
Verify: - [ ] `verify changed`  - [ ] `flock … env NET_DOJO_HARNESS_MODULE=12 npm run test:int -- labs`
Depends on: T12
Write scope (sole owner): `labs/m12/pod-network-cni/`, `labs/m12/service-kube-proxy/`
Off limits: mã, `versions/`
Shared interface/resource: Docker host, test_RAM 3 GiB; harness m12 chạy mọi lab m12 nên lab của T16 phải hợp lệ hoặc chưa có
Status: ACCEPT. Gộp `2a8470d`. Correctness harness và loader vòng 1 PASS. Lab-content: vòng 1 BLOCK (Service headless qua check; 3 lỗi sự thật); vòng 2 BLOCK còn 2 lỗi chữ (link nguồn network-plugins 404; ví dụ `ip -j route` ghi `scope: link`, node thật là `host`). Người dùng quyết 2026-12-18: lead sửa rồi gộp, không mở vòng 3; lead sửa ở `db4e59f` (kèm 3 câu chữ nhỏ), kiểm link 200, `labs:validate` OK. `verify changed` PASSED tree `071f60125193` (808 test). Follow-up: harness tạm nạp chỉ busybox và nginx (ghi `ponytail`), T16 chuyển sang danh sách mặc định sau khi T12b gộp.

### Task 16 (`sc-m12b`): Lab module 12: CoreDNS và ndots (sự cố), Gateway API và NetworkPolicy
Type: implement    Size: M
Covers: AC19 (m12), AC20 (m12), AC21 (m12)
Description: Viết 2 lab:
- `coredns-ndots-incident` (incident);
- `gateway-netpol` (guided), theo kết luận OQ2 ở T0: có Envoy Gateway, hoặc chỉ NetworkPolicy và đọc CRD.

Lesson dẫn kubernetes.io và gateway-api.sigs.k8s.io. Không gọi ingress-nginx là "phổ biến nhất"; nếu nhắc tới thì ghi rõ trạng thái hiện tại của dự án theo trang chính thức.
Acceptance:
- [ ] `labs:validate` và harness m12 qua cho 2 lab
- [ ] `lab-content-reviewer` PASS
Verify: - [ ] `verify changed`  - [ ] `flock … env NET_DOJO_HARNESS_MODULE=12 npm run test:int -- labs`
Depends on: T12, T12b
Write scope (sole owner): `labs/m12/coredns-ndots-incident/`, `labs/m12/gateway-netpol/`
Off limits: mã, `versions/`
Shared interface/resource: như T15. Hai worker xếp hàng qua `flock`.
Status: ACCEPT. Gộp `6b7c022`. Vòng 1 lab-content BLOCK (4 lỗi), worker sửa `dab3071`. Vòng 2 BLOCK còn 3 lỗi. Người dùng quyết 2026-12-18: lead sửa và một reviewer độc lập kiểm hẹp. Lead sửa `b5e7607`; kiểm hẹp: lỗi 1 và 3 CLOSED, lỗi 2 CLOSED với các input giao nhưng còn biến thể policy chỉ egress `access NotIn [allowed]`; lead sửa tiếp `4227e85` (pod `outsider` ở namespace thứ hai `lab-gw-netpol-out` phải timeout), kiểm hẹp lại CLOSED; lead chặn thêm policy trong namespace thăm dò (`c98fd8c`). Trên nhánh gộp: `verify changed` PASSED (815 test), harness m12 6/6. Harness m12 6/6 trên `b5e7607`. Follow-up (T17): mỗi bước setup k8s bị cắt ở 30 s (`apps/api/src/labs/runtime/service.ts:106`) trong khi script tự chờ `--timeout=90s`, đã thấy Reset lỗi `timedOut` một lần ở lần Reset thứ 4 liên tiếp; chưa chặn sửa thẳng `/etc/resolv.conf` hay Corefile; id `coredns-ndots-incident` gợi sai hướng; dời `ensureSharedK8s` vào `beforeAll`.

### Cuối (lead)

### Task 17: Tích hợp, review toàn giai đoạn, verify full, AC23
Type: review    Size: M
Covers: AC19 (coverage 0–12), AC23, và mọi AC trên bản tích hợp
Description: Lead làm theo thứ tự:
1. Chạy `curriculum:coverage` cho module 0–12.
2. Chạy app thật: tạo dind và cluster, làm một lab m11 và một lab m12 qua UI.
3. Làm AC23 khi cluster Kube Dojo đang chạy; ghi `docker ps` và `kind get clusters` trước và sau vào plan.
4. Review toàn giai đoạn bằng `reviewer` (correctness và UI) và `sandbox-isolation-reviewer`, mỗi lượt tối đa hai vòng.
5. Chạy một lần `~/.agents/bin/verify-receipt run full -- bash scripts/verify.sh full`.
6. Cập nhật `docs/STATUS.md`, `CHANGELOG.md`, `change-log/` và `MAP.md`.
7. Kiểm không còn worktree `sc-*`, nhánh `sc-*` hay tài nguyên `net-dojo-test-*`.
Acceptance:
- [ ] mọi AC có bằng chứng trong bảng AC coverage
- [ ] `verify full` PASSED có receipt
- [ ] không còn worktree, nhánh hay tài nguyên test
Verify: - [ ] `verify-receipt check full --root .`  - [ ] `orca worktree list`, `git branch`, `docker ps -a --filter name=net-dojo-test-`
Depends on: T2–T16
Write scope (sole owner): `docs/`, `CHANGELOG.md`, `change-log/`, `MAP.md`
Off limits: none
Shared interface/resource: toàn bộ Docker host (không còn worker nào chạy)
Status: review xong (2026-12-19), chờ `verify full` cuối trên tree tích hợp và người dùng gộp vào `main`. Review toàn giai đoạn (lead, subagent Claude): vòng 1 correctness BLOCK (bằng chứng AC9, AC21, AC23), UI BLOCK (B1 hộp xác nhận dind/k8s), sandbox-isolation PASS; worker sửa F1–F7; vòng 2 correctness, UI, sandbox-isolation đều PASS. AC21: `lab-content-reviewer` vòng 1 BLOCK (B1 rule nft kube-proxy, B2 `nslookup api` trượt khi có search domain), worker sửa (`388a7d7`, `6c8ca93`), vòng 2 PASS; báo cáo `livrables/reviews/2026-12-19-labs-m11-m12-ac21.md`. Lead sửa thêm: `5b04228` (check-context với `.data/` ở worktree mới), `97d1199` (AGENTS.md). Follow-up còn mở ghi trong báo cáo review và mục dưới. Bằng chứng: `change-log/2026-12-19-1140-phase4-stage-c-t17.md`, `livrables/reports/2026-12-19-ac23-kube-dojo-coexistence.md`.

Follow-up để sau (không chặn): khe hở kiểm-rồi-tạo cluster khi hai tiến trình API cùng chạy (`k8s.ts:442-453`); argv check của test ttyd chỉ phủ lệnh `ttyd-wrapper`; decoy tự thoát sau 4 giờ; câu thông báo Start k8s không bao giờ hiện (`needsStartConfirm`); test web `labs.test.tsx` chập chờn khi tải cao; các follow-up nội dung F4–F10, F12–F14 của AC21.

## AC coverage

| AC | Task | Bằng chứng T17 |
|---|---|---|
| AC1, AC2 | T4 | `dind-env.int.test.ts` PASS trong `verify full` (tree `19fd7c1ea4ff`) |
| AC3 | T4, T11 | `dind-env`, `dind-runtime` PASS; Reset `docker-bridge-ports` qua UI xóa container `web` |
| AC4 | T4 | `dind-env.int.test.ts` PASS |
| AC5 | T2, T4 | `tools-install*.test.ts` + `dind-env.int.test.ts` PASS |
| AC6 | T3, T10, T12 | `jobs.test.ts`, `k8s-env`, `k8s-runtime` PASS; UI Create cluster thấy SSE log (01:22) |
| AC7 | T2, T10 | `env-k8s.test.ts`, `k8s-env.int.test.ts` PASS |
| AC8 | T9 | `workstation.int.test.ts` PASS |
| AC9 | T0, T10 | Spike S5 + `k8s-env.int.test.ts` + `gateway` Ready trong UI |
| AC10 | T10, T11, T12 | `k8s-env`, `dind-runtime`, `k8s-runtime` PASS; xóa 3 env qua UI hộp thoại đúng tài nguyên |
| AC11 | T1, T5 | `labs-loader.test.ts` + `labs:validate` PASS |
| AC12 | T1, T5 | `evaluator-resource.test.ts` PASS |
| AC13 | T1, T12 | `k8s-runtime` PASS; Reset `service-kube-proxy` tạo lại `lab-svc-kp`, khôi phục `selector` |
| AC14 | T11, T12 | `env-k8s-routes.test.ts`, `runtime.test.ts` PASS |
| AC15 | T11, T12 | UI `docker-bridge-ports` hiện `dind`; `service-kube-proxy` hiện `workstation` + 3 node `(view)` |
| AC16 | T1, T12 | UI node view `net-dojo-k8s-worker` `nft-ruleset` hiện bảng `ip kube-proxy` + `web-svc` |
| AC17, AC18 | T6 | `test:e2e` 47/47 pass; UI thật: Environment 3 env, Topology hiện "This lab has no network topology." |
| AC19 | T13, T15, T16, T17 | `npm run curriculum:coverage` exit 0: 13/13 module `[OK]`, 38 lab (m11: 3, m12: 4) |
| AC20 | T13, T15, T16 | `labs.int.test.ts` (m11 + m12, kèm kiểm không có event `Pulling image` ở m12 sau F3) PASS |
| AC21 | T13, T15, T16 | PASS vòng 2: `livrables/reviews/2026-12-19-labs-m11-m12-ac21.md`; grep lỗi nguồn trên m11, m12 không kết quả |
| AC22 | T14 | `host-diff`, `docker-decoy` PASS trong `verify full` |
| AC23 | T17 | Output thô trước/trong/sau tại `livrables/reports/2026-12-19-ac23-kube-dojo-coexistence.md`: `kube-dojo-1-37-*`, `kind get clusters` (`kube-dojo-1-37`), network `kind` giống hệt trước/sau; cổng 4100/5273 không trùng 4000/5173 |
| AC24 | T6 | `apps/web` unit tests PASS trong 815/815 |
| AC25 | T7 | `lab-regex-budget.test.ts` PASS + harness m03 PASS |
| AC26 | T8 | `eslint-process-call-args.test.ts` + `eslint-shell-ban.test.ts` PASS |
| Review toàn giai đoạn (T17 step 4) | T17 | vòng 2 PASS: correctness, UI, sandbox-isolation (2026-12-19) |

Mọi AC có ít nhất một task, và mọi task có ít nhất một AC. Riêng T0 phục vụ AC9 cùng OQ1 và OQ2.

## Risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| D5 không chạy trên Docker 29 | Module 12 không offline (AC7, AC9) | T0 chạy trước; gate hỏi người dùng; luồng dind không bị chặn |
| Nhiều worker chạy kind cùng lúc làm hết RAM, Kube Dojo cũng đang chạy | Máy chậm, test treo | Công thức slots tính test_RAM; khóa `flock` chung; mỗi lượt test chỉ một cluster |
| Worker Antigravity vi phạm invariant (prune, tên lạ, privileged) | Ưu tiên số 1 | Guard `assertOwnedName` và `executeDocker` của lead; `sandbox-isolation-reviewer` cho mọi task đụng Docker; T14 kiểm tự động |
| T11 và T12 cùng sửa `routes/` và `terminal/` | Xung đột khi gộp | T12 chỉ start sau khi T11 đã gộp |
| Hai worker m12 dùng chung harness của module | Harness của worker này fail vì lab dở của worker kia | Mỗi worktree chỉ có lab của mình; lead gộp T15 trước rồi chạy harness m12 đầy đủ |
| Image lab thiếu trong `images.lock.json` | Lab không offline | Worker gửi `ask`; lead thêm digest, commit lên `phase4-stage-c`, worker rebase |
| Envoy Gateway quá nặng | Máy 8 GB không chạy nổi | Ngưỡng OQ2, đo ở T0 |

## Open questions

Không có câu nào chặn plan. OQ1 và OQ2 của spec được T0 trả lời; chỉ khi D5 lỗi mới cần người dùng quyết.

## Nhật ký chạy

| Lúc | Sự kiện | nproc | load1 | MemAvailable | slots | Worker đang chạy |
|---|---|---|---|---|---|---|
| 2026-12-17 20:18 | Đo khi lập plan | 22 | 4,4 | 18 GiB | 4 | 0 |
| 2026-12-17 20:41 | Start wave 1 lượt 1: T4, T2, T3, T5 (Run `run_ff21a188ef53`) | 22 | 6,16 | 18,9 GiB | 4 | 4 |
| 2026-12-17 20:43 | T3 xong; start T6. Sửa `check-context.sh` (`2271108`) cho worktree thiếu `sources/` | 22 | 4,56 | 14,4 GiB | 4 (RAM_free 9,4 GiB sau khi trừ 1 GiB test dind của T4) | 4 |
| 2026-12-17 20:48 | T2, T5 xong; start T7 | 22 | 13,50 | 14,3 GiB | 4 (CPU_free 8,5 → 4) | 4 |
| 2026-12-17 20:52 | T3 gộp và dọn; start T8 | 22 | 13,37 | 15,6 GiB | 4 | 4 |
| 2026-12-17 20:58 | Start wave 2 lượt 1: T10, T9 (T11 chờ T4) | 22 | 7,92 | 14,8 GiB | 4 (RAM_free 9,8 GiB trước T10; 6,8 GiB sau khi tính 3 GiB kind) | 3 |

Ghi chú lead 2026-12-17 21:05:
- `d633626`, `cba7521` (lead, cho T10): `exec.ts` nhận override `KIND_EXPERIMENTAL_DOCKER_NETWORK` chỉ khi là `net-dojo-kind` hoặc `net-dojo-test-*`; `KUBECONFIG` vẫn cấm. Review sandbox-isolation vòng 1 PASS; follow-up (`--kubeconfig` tuyệt đối không rỗng, xóa network kind theo tên) đã gửi T10.
- Test chập chờn khi nhiều worker chạy song song: `apps/web/test/shell.test.tsx` (LabDetailPage, tải cao) và `tools-exec.test.ts` F1 (`pgrep` toàn máy thấy `sleep 4` của worktree khác). Follow-up cho T17: lọc `pgrep` theo PID cha hoặc dùng lệnh có dấu riêng.
| 2026-12-17 21:20 | Checkpoint 1: gộp T4, T6, T8; `verify changed` PASSED tree `c818241df2a6` (718 test). Start T11, T8b | 22 | 4,91 | 18,2 GiB | 4 (RAM_free 10,2 GiB sau khi tính test kind 3 GiB và dind 1 GiB) | 4 |
| 2026-12-17 21:45 | Start T14 (T11 đang chạy, T8b sửa) | 22 | 5,52 | 17,6 GiB | 4 (RAM_free 9,6 GiB sau khi tính test kind 3 GiB và dind 1 GiB) | 3 |
| 2026-12-17 21:55 | Gộp T8b, T14; `verify changed` PASSED tree `6b71a78ea28f` (781 test). Chờ T11 | 22 | – | – | – | 1 |
| 2026-12-17 22:45 | Start T13 sớm (T11 đang review) | 22 | 0,83 | 18,2 GiB | 4 | 2 |
| 2026-12-17 23:05 | Gộp T11; start T12 | 22 | 4,93 | 16,1 GiB | 4 (RAM_free 8,1 GiB sau khi tính test kind 3 GiB và dind 1 GiB) | 2 |
| 2026-12-17 23:55 | Gộp T13; T12 vòng 2 review | 22 | - | - | - | 1 |
| 2026-12-17 23:58 | Gộp T12; start T12b, T15 | 22 | 5,35 | 17,7 GiB | 4 (RAM_free 6,7 GiB sau test kind 4 + 3 GiB) | 2 |
| 2026-12-18 05:45 | Gộp T15; T12b review | 22 | - | - | - | 1 |
| 2026-12-18 06:05 | Gộp T12b; start T16 | 22 | 22,35 (vừa chạy verify) | 18,9 GiB | 1 (chỉ còn T16) | 1 |
| 2026-12-18 09:45 | Gộp T16; mọi worker xong | 22 | - | - | 0 | 0 |
| 2026-12-19 10:33 | Bắt đầu T17 (lead đo) | 22 | 1,46 | 15 GiB | 4 | 0 |
| 2026-12-19 11:40 | T17 bước 1–3, 5–7 xong (`in review`); `verify full` tree `19fd7c1ea4ff` fail duy nhất `ttyd-credential.int.test.ts:163` (chạy riêng PASS 312 ms) | 22 | - | - | - | 0 |
| 2026-12-19 12:01 | T17 vòng sửa 1 (F1–F7): dialog theo env, `ttyd-credential` 5/5 pass, m12 `imagePullPolicy: Never` + harness m12 6/6 pass, báo cáo AC23 thô, decoy `--rm` + `sleep 14400`, chặn rollback cluster có sẵn | 22 | - | - | - | 0 |
| 2026-12-19 13:23 | AC21 vòng sửa nội dung 1 (B1, B2, F1, F2, F3, F11): `labs:validate` OK, tái hiện B2 trước/sau trong dind, harness m11 5/5 & m12 6/6 pass | 22 | - | - | - | 0 |
