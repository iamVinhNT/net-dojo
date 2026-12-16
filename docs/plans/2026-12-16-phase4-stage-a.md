# Plan: phase 4, giai đoạn A (sandbox, trang chính, module 0–3)

Doc: NETDOJO-PLN-002
Version: v1.1
Updated: 2026-12-16 20:20 +0700
Status: approved    Type: plan
Approved by: người dùng, 2026-12-16 (cách chạy: một phiên, Orca chỉ cho nội dung wave 4 nếu người dùng đồng ý lúc đó; Task 10 song song wave 1)
Spec: `docs/PRD.md` (v3, đã duyệt), phạm vi A. Cách làm: `docs/ARCHITECTURE.md` v4.1. Khung: commit `b3f2984`.
Review: chưa có vòng nào.

## Overview

Giai đoạn A (PRD, Scope): sandbox mạng chạy thật, engine lab (loader, evaluator, runtime, harness), terminal có thanh chọn node, Topology, các trang Environment, Labs, LabDetail, Path, và 10 lab của module 0–3 (module 0: 1 lab sự cố; module 1–3: mỗi module 2 lab dựng và 1 lab sự cố). Xong A khi các AC trong bảng "AC coverage" đạt cho phạm vi A, `verify.sh full` qua, và review độc lập PASS.

Không thuộc A: bài thi (AC20–AC24, giai đoạn B), dind và kind (AC25–AC27, giai đoạn C), module 4–12.

## Architecture decisions

- Chép từ Kube Dojo `ce7085b` khi task cần, theo bảng `context/kube-dojo-reuse.md`; ghi file đã chép vào `docs/ARCHITECTURE.md` dưới D6.
- Hợp đồng chung đi trước (Task 2): schema lab, topology, check, API lab nằm trong `packages/shared`. Các task sau chỉ dùng, không sửa; muốn đổi thì quay lại Task 2.
- Mọi lệnh tới sandbox đi qua một hàm duy nhất của runner (`docker exec net-dojo-sandbox <argv tuyệt đối>`); lệnh trên node đi qua `node-shell` hoặc `ip -n`, không bao giờ `ip netns exec` (D11).
- Test tích hợp cần Docker dùng tiền tố tên `net-dojo-test-<x>` và khóa `flock` như Kube Dojo, để không đụng sandbox đang dùng thật. `test:int` chạy được khi không có Docker thì skip có báo, không pass rỗng.
- UI: chạy `impeccable` (init đã có `PRODUCT.md`) để định nghĩa layout và component vào `DESIGN.md` trước khi dựng trang (Task 11).
- Nội dung: viết mới theo tài liệu chính thức; không chép văn bản nguồn cho tới khi Q1 (giấy phép) có câu trả lời.

## Task List

### Wave 1 (nền, song song được)

### Task 1: Image sandbox và node-shell
Type: implement    Size: M
Covers: AC6, AC16 (phần node-shell), AC17 (phần sandbox)
Description: `images/sandbox/Dockerfile` từ `debian:bookworm-slim` ghim digest với bộ công cụ của ARCHITECTURE (Stack), không có `/etc/netns`; `node-shell` đúng 6 bước của ARCHITECTURE; ttyd 1.7.7 ghim sha256; `npm run sandbox:build` dựng với tag là hash nội dung, ghi `.data/sandbox-image.tag`.
Acceptance: - [ ] image dựng lại cho cùng tag khi nội dung không đổi - [ ] test tích hợp lặp lại các probe của S1b và các probe bổ sung ở ARCHITECTURE (AC coverage, dòng AC16–AC17) và tất cả bị chặn - [ ] probe `--cap-drop ALL` + cap cần thiết + `no-new-privileges` có kết quả ghi vào báo cáo spike (follow-up review vòng 3)
Verify: - [ ] `npm run sandbox:build` - [ ] `npm run test:int -- sandbox-image` - [ ] review `sandbox-isolation-reviewer`
Depends on: none
Write scope (sole owner): `images/sandbox/`, `apps/api/src/cli/sandbox-build.ts`, `tests/int/sandbox-image.int.test.ts`    Off limits: `packages/shared`
Shared interface/resource: Docker của host (tên `net-dojo-test-*`)
Review: vòng 1 (`sandbox-isolation-reviewer`) BLOCK B1: ba probe không thể fail (đua symlink `resolv.conf`, mở `/proc/<pid>/mem`, cap của dịch vụ lab). Đã sửa: probe in dấu khi ghi được, kiểm `CapEff` của nginx, control đủ quyền cho `environ`. Kèm follow-up: F1 (`/run/netns/<node>` phải là mountpoint, không symlink), F2 (mở `resolv.conf` một lần rồi bind fd), F3 (`bash -p`), F5–F7 (ghi chú report và ARCHITECTURE), F8 (helper từ chối tag cũ), F9 (dọn container khi `docker run` lỗi). Để sau: F4 (`LIBMOUNT_UTAB`, không có lỗ hổng), F10 (prompt `[node]`, Task 8). Vòng 2 PASS. Ghi cho Task 6: check `http` gọi bằng `URL.href` đã chuẩn hóa (WHATWG và curl có thể đọc host khác nhau, ví dụ `http://10.0.0.1\\@evil.com/`). Vòng 2 PASS (mỗi probe được chứng minh fail được với hành vi cũ). Follow-up vòng 2 đã làm: node-shell mở file namespace một lần, kiểm inode rồi `nsenter --net=/proc/self/fd/4`; bind `resolv.conf` lỗi thì giữ bản của image; control mở `mem` của tiến trình con. Ghi cho Task 4: Reset phải nói rõ terminal đang mở xử lý thế nào (shell mở trước khi node được tạo có thể `rm /run/netns/<node>` mới, chỉ phá lab của chính mình).
Status: ACCEPT

### Task 2: Hợp đồng chung: schema lab, topology, check, API lab
Type: implement    Size: M
Covers: AC9 (schema), AC10 (tập loại check), AC6 của plan phase 3 (regex)
Description: Chép `lab.ts`, `labs-api.ts`, `progress-api.ts`, `terminal-api.ts`, `curriculum.ts` từ Kube Dojo; thay `setup.manifests` bằng `topology` + `setup.steps`; 5 loại check mạng (`exec-output`, `reachable`, `dns-answer`, `http`, `route-via`; `resource` để giai đoạn C) với `timeoutMs`, `retryMs`; `learner.sysAdmin`; luật của ARCHITECTURE "Schema lab" (regex tên, cấm `sw-`, cấm tên bridge trùng namespace gốc, dải địa chỉ cho phép).
Acceptance: - [ ] fixture hợp lệ parse được, fixture sai báo đúng trường - [ ] loại check lạ bị từ chối - [ ] địa chỉ ngoài `10.0.0.0/8` và các dải tài liệu bị từ chối
Verify: - [ ] `npx vitest run packages/shared` - [ ] `npm run typecheck`
Depends on: none
Write scope (sole owner): `packages/shared/src/`, `packages/shared/test/`    Off limits: `apps/`
Shared interface/resource: đây là hợp đồng; các task sau chỉ đọc
Review: vòng 1 (correctness) BLOCK: (1) IP Internet/LAN lọt qua làm đích check vì `DnsName` nhận dãy số; (2) `safeParse` throw khi interface ref sai. Đã sửa: tên DNS của lab phải có hậu tố dành riêng (`.test`, `.example`, `.internal`, `.home.arpa`, reverse zone), URL của check `http` chỉ tới địa chỉ hoặc tên lab, prefix phải nằm trọn trong dải cho phép và không có số 0 đầu, `splitInterfaceRef` trả `undefined`. Để Task 5 (loader): kiểm `dev` của route và check với interface thật, `prerequisites` tự trỏ, bước solution so với topology. Chờ vòng 2.
Status: ACCEPT

### Task 3: Gọi tiến trình, Docker runner, preflight
Type: implement    Size: M
Covers: AC5, AC8, AC35
Description: Chép `tools/exec.ts`, `docker/` (runner, host), `preflight/` từ Kube Dojo; runner chỉ nhận tên `net-dojo-*` chính xác, cấm `prune`; preflight kiểm Docker, quyền, cgroup v2, AppArmor, RAM, cổng; route `GET /api/preflight`. Sửa câu chữ bất biến trong AGENTS.md thành "`execFile` hoặc `spawn` với argv, không bao giờ shell" (plan phase 3, Rủi ro).
Acceptance: - [ ] test container mồi `kube-dojo-decoy` và container không tiền tố còn nguyên - [ ] runner giả cho từng lỗi preflight trả mã và hướng dẫn đúng - [ ] lint cấm shell vẫn qua trên mã đã chép
Verify: - [ ] `npx vitest run apps/api/test/docker apps/api/test/preflight` - [ ] `npm run test:int -- decoy` - [ ] review `sandbox-isolation-reviewer`
Depends on: none
Write scope (sole owner): `apps/api/src/{tools,docker,preflight}/`, `apps/api/src/routes/preflight.ts`, test tương ứng, `AGENTS.md` (một dòng bất biến)    Off limits: `packages/shared`
Shared interface/resource: `apps/api/src/routes/index.ts` (mỗi task thêm đúng một dòng đăng ký route; gộp tuần tự)
Ghi chú: không có probe cổng (API chỉ trả preflight khi đã giữ 4100; Vite `strictPort` báo lỗi khi 5273 bận). AppArmor: probe LSM, SELinux enforcing là cảnh báo. Ranh giới tiến trình: chỉ `tools/exec.ts` được import `child_process` trong `apps/api/src` (luật ESLint).
Review: vòng 1 correctness PASS, `sandbox-isolation-reviewer` PASS. Follow-up đã làm: `--context default` trừ khi đối số đầu là `--context`; bỏ `--volumes` khi xóa container; ESLint chặn thêm `getBuiltinModule`/`binding` qua mọi object, `import()` không literal, `worker_threads`, `vm`; câu bất biến AGENTS.md; preflight đo đĩa ở `/var/lib/docker`. Để sau: `DOCKER_HOST` mặc định cho kind (giai đoạn C), decoy sống qua toàn bộ test bằng globalSetup (Task 4), code của check đã đạt (UI).
Status: ACCEPT

### Checkpoint: sau wave 1
- [x] `verify.sh full` qua; image sandbox dựng được; probe node-shell bị chặn hết; hợp đồng shared được duyệt nhanh trước khi sang wave 2 (2026-12-16: full PASSED, 223 unit + 62 tích hợp; review Task 1–3 PASS; D12 và `DESIGN.md` v2 do người dùng chốt)

### Wave 2 (engine, sau wave 1)

### Task 4: Vòng đời sandbox và dựng topology
Type: implement    Size: L
Covers: AC1, AC2, AC4, AC5, AC6, AC7
Description: `env/sandbox`: tạo network `net-dojo-net --internal`, chạy container với đúng cờ (D1, D9), dựng topology (netns, veth vào thẳng namespace đích, bridge trong `sw-<tên>`, địa chỉ và route bằng `ip -batch` mỗi node, `ip_forward=0`, sysctl và file qua node-shell), xóa; `GET /api/env`, `DELETE /api/env/sandbox`.
Acceptance: - [ ] `ip -j addr` và `ip -j route` từng node khớp topology của 3 lab mẫu - [ ] Start dưới 10 s - [ ] host-diff (route, link, nft) không đổi sau Start, Reset, Delete; `docker inspect` đúng AC6
Verify: - [ ] `npm run test:int -- sandbox-env host-diff` - [ ] review `sandbox-isolation-reviewer`
Depends on: 1, 2, 3
Write scope (sole owner): `apps/api/src/env/`, `apps/api/src/routes/env.ts`, `tests/int/sandbox-env.int.test.ts`, `tests/int/host-diff.int.test.ts`    Off limits: `packages/shared`
Shared interface/resource: Docker của host; chạy tuần tự với Task 7 khi test
Review: vòng 1 (commit `dc1f481`) correctness BLOCK: Start lỗi ở bước dựng topology để lại container dựng dở vẫn chạy; `sandbox-isolation-reviewer` BLOCK: test nft khi chạy root không so sánh gì. Cờ chạy, tên, vào node, `ip -batch` đều đạt; Start khoảng 5 s. Đã giao worker sửa kèm: kiểm `net-dojo-net` là internal, tag image theo regex và `--pull never`, host-diff có bước Reset và lọc hẹp, từ khóa `name`/`dev` trong batch, tên peer bridge không trùng tên bridge, decoy sống qua cả lượt test (globalSetup). Phát hiện: `wg-quick` bị từ chối do profile AppArmor `wg-quick` của host gắn theo đường dẫn vào binary trong container (vì `apparmor=unconfined`), không phải thiếu cap; D12 giữ nguyên, lab gọi `bash /usr/bin/wg-quick` hoặc `wg setconf` + `ip`; ghi vào ARCHITECTURE khi merge. dnsmasq, haproxy, sshd chạy được với D12. Để Task 7: khóa Start/Delete chạy song song, đóng phiên terminal khi Reset. Khi merge: đưa `EnvStatusResponse` vào shared.
Vòng 2 (commit `d1b794a`): `sandbox-isolation-reviewer` PASS (decoy sống qua lượt test, `docker events` chỉ thấy đối tượng của test); correctness BLOCK: host-diff chập chờn khoảng 1/9 lần vì vitest chạy song song file `sandbox-env` tạo network giữa lúc host-diff chụp trạng thái. Mọi mục sửa khác đạt. Hết 2 vòng. Người dùng quyết (2026-12-16): worker sửa nhỏ `fileParallelism: false` cho test tích hợp, lead tự kiểm bằng chạy lặp, không mở vòng 3 (`ctx_24588fd91553`); phần nft của AC4 ghi là khoảng trống, bảo đảm bằng thiết kế (app không gọi nft/iptables trên host), không có test tự động; merge cả Task 4, 5, 6 sau khi Task 4 xong.
Sửa nhỏ `ed3255e`: worker chạy lặp 14/15 (một lần lệch route IPv6 kernel); lead chạy lại 20/20 riêng `host-diff` và 20/20 cặp `sandbox-env host-diff`; nguyên nhân còn lại là bốn lệnh `ip` chạy đồng thời nên veth của container khác có thể vào bảng route trước bảng link, lead sửa lọc route theo tên lúc merge.
Status: ACCEPT (merge `62e0bb6`, 2026-12-16)

### Task 5: Loader lab và `labs:validate`
Type: implement    Size: M
Covers: AC9
Description: Chép `labs/loader` (bỏ helm, mock), nạp `labs/<module>/<id>/lab.yaml`, `lesson.md`, `solution.yaml`; kiểm chéo node trong check và setup thuộc topology; CLI `npm run labs:validate`; route `GET /api/labs`, `GET /api/labs/:id`.
Acceptance: - [ ] fixture sai báo tên file và trường - [ ] check tham chiếu node lạ bị từ chối - [ ] route trả danh mục và chi tiết theo schema
Verify: - [ ] `npx vitest run apps/api/test/labs-loader` - [ ] `npm run labs:validate`
Depends on: 2
Write scope (sole owner): `apps/api/src/labs/loader/`, `apps/api/src/cli/labs-validate.ts`, `apps/api/src/routes/labs.ts` (phần GET)    Off limits: `packages/shared`
Shared interface/resource: none
Review: vòng 1 correctness PASS, security PASS (commit `dc72070`). Thư mục module đặt tên `labs/mNN/<id>` (NN hai chữ số), lệch với `module` của lab thì bị từ chối. Follow-up giao lại worker trong cùng nhánh (`ctx_f12da0cb59e4`): báo chu trình prerequisite sai, lỗi dây chuyền prerequisite, giới hạn 256 KiB mỗi file, nạp lab một lần khi API khởi động, gộp đoạn đọc file lặp, test hồi quy alias/tag/`__proto__`/symlink. Đã xong ở `ecc099c` (244 unit qua); khi merge thêm `LAB_CATALOG_INVALID` vào `LAB_ERROR_CODES` của shared (route trả 503 khi danh mục lỗi lúc khởi động). Để sau: `dev` tạo bởi bước setup (vd `wg0`) bị từ chối, xem lại ở module WireGuard; web phải sanitize `lesson.md` khi render.
Status: ACCEPT (merge `ffe5efc`, 2026-12-16)

### Task 6: Evaluator 5 loại check
Type: implement    Size: M
Covers: AC10, AC11
Description: Chép `labs/evaluator`; mỗi loại check thành argv cố định chạy qua node-shell (`exec-output`) hoặc `ip -n` / công cụ trong node (`reachable` dùng `nc`/`ping`, `dns-answer` dùng `dig`, `http` dùng `curl`, `route-via` dùng `ip -j route get`); kết quả theo từng check; cửa sổ thử lại.
Acceptance: - [ ] unit test với runner giả cho từng loại, cả đạt và không đạt - [ ] thử lại dừng đúng hạn - [ ] argv không bao giờ chứa giá trị chưa qua schema
Verify: - [ ] `npx vitest run apps/api/test/evaluator`
Depends on: 2, 3
Write scope (sole owner): `apps/api/src/labs/evaluator/`    Off limits: `packages/shared`, `apps/api/src/env/`
Shared interface/resource: interface runner của Task 3
Review: vòng 1 (commit `c0e1e56`) correctness BLOCK, `sandbox-isolation-reviewer` BLOCK: (1) check quá hạn chỉ giết client `docker exec` trên host, lệnh trong container vẫn chạy; (2) ICMP `expect: timeout` đạt với mọi mã thoát khác 0 của ping (xóa route cũng đạt). Đã giao worker sửa kèm: chỉ khớp lỗi Docker trên stderr của docker, mã 64/65 phải có tiền tố `node-shell:`, runner tự kiểm `NodeName`, `dns-answer` đọc status (SERVFAIL/REFUSED không đạt), test tích hợp dùng đủ cap D12 và có ca âm. Để sau: `bodyContains` không kèm `status` đạt cả 5xx; ngân sách 120 s có thể cắt các check cuối; so `via` IPv6 theo chuỗi.
Vòng 2 (commit `0ce6d0f`): correctness PASS, `sandbox-isolation-reviewer` PASS. Probe thật: check quá hạn thoát 137, không còn tiến trình sót trong container; test mới fail trên mã vòng 1 (5/14). Để sau thêm: mã 124 từ chính lệnh lab bị coi là timeout; dnsmasq `--no-resolv` trả REFUSED cho tên lạ nên `expect: []` phải dùng tên dnsmasq biết; profile AppArmor của host có thể gắn vào `dig`, `nc`, `ip` trong sandbox.
Status: ACCEPT (merge `70fe759`, 2026-12-16)

### Task 7: Runtime lab, tiến độ và harness
Type: implement    Size: L
Covers: AC3, AC12, AC28 (backend)
Description: Chép `labs/runtime`, `progress/`, `jobs/` (nếu Start dùng job); route `POST /api/labs/:id/{start,check,reset,hints/:level,solution}`, `GET /api/progress`; harness `tests/int/labs.int.test.ts`: với mỗi lab, Check fail lúc đầu (và sau 30 s vẫn fail), áp lời giải thì pass, Reset thì fail lại; lab sự cố tái hiện lỗi lúc Start.
Acceptance: - [ ] harness chạy với 1 lab fixture - [ ] tiến độ ghi atomic, file hỏng thì báo lỗi không ghi đè - [ ] danh sách route `mutating` cập nhật trong test registry
Verify: - [ ] `npx vitest run apps/api/test/{runtime,progress}` - [ ] `npm run test:int -- labs`
Depends on: 4, 5, 6
Write scope (sole owner): `apps/api/src/labs/runtime/`, `apps/api/src/progress/`, `apps/api/src/jobs/`, `apps/api/src/routes/{labs,progress}.ts` (phần POST), `tests/int/labs.int.test.ts`    Off limits: `packages/shared`
Shared interface/resource: Docker của host
Review: vòng 1 (commit `01f7e8f`) `sandbox-isolation-reviewer` PASS; correctness BLOCK: Start lab B lỗi thì lab A vẫn được coi là đang chạy dù container đã bị xóa (Check A trả check lỗi thay vì `LAB_NOT_STARTED`; không chấm đạt sai). Khóa, ghi tiến độ atomic, `allPassed`, harness đạt. Đã giao worker sửa kèm: body 503 của `GET /api/progress` lộ đường dẫn host, xóa env lỗi giữa chừng vẫn bỏ lab đang chạy, harness kiểm không có check lỗi sau Reset, unit test không đụng `.data` thật, bỏ export thừa. Mã lỗi mới `PROGRESS_STATE_UNREADABLE` chuyển vào shared khi merge.
Vòng 2 (commit `5bf23a0`): correctness PASS; test B1 fail trên `01f7e8f`, pass trên bản sửa; unit test không còn đụng `.data` thật. Để sau: test cho xóa env lỗi giữa chừng; `env-sandbox.test.ts` nên dùng thư mục data tạm.
Status: ACCEPT (merge 2026-12-16)

### Checkpoint: sau wave 2
- [x] gọi API bằng curl: Start lab fixture, Check fail, áp lời giải, Check pass, Reset; host-diff sạch; review `sandbox-isolation-reviewer` cho Task 4 và 7 (2026-12-16, nhánh Task 7 `5bf23a0`, API build chạy với `NET_DOJO_LABS_DIR` = thư mục fixture và data dir tạm: Start 200; Check fail (ICMP timeout); gợi ý 3 trước 1 → 400 `INVALID_HINT_LEVEL`; sửa như người học qua `node-shell` → Check pass, `progress.json` có `passedAt`, `assisted: true`; Reset → Check fail; Reset và DELETE cùng lúc → 409 `LAB_BUSY`; DELETE → container và network biến mất, Check → 409 `LAB_NOT_STARTED`; Origin lạ 403, id sai 400. Host: route IPv4, `resolv.conf` và mọi link không phải veth không đổi; 4 veth trên `docker0` mất lúc 08:55:50 thuộc container khác chạy từ 08:46, không phải của app)

### Wave 3 (terminal, topology, giao diện)

### Task 8: Terminal có thanh chọn node
Type: implement    Size: L
Covers: AC16, AC17
Description: Chép `terminal/` (session manager, upgrade handler, PROTOCOL.md); ttyd chạy trong sandbox bằng argv cố định của ARCHITECTURE, node phải thuộc topology đang chạy, tối đa 4 phiên; upgrade handler tự kiểm Host, Origin và token (proxy Vite không chuyển WebSocket, xem review phase 3); route `POST/GET/DELETE /api/terminal/sessions`. Dev dùng WebSocket thẳng tới API.
Acceptance: - [ ] `ip netns identify` trong shell trả đúng node - [ ] Origin lạ, Host lạ, token sai bị từ chối - [ ] node ngoài topology bị 400
Verify: - [ ] `npm run test:int -- terminal` - [ ] review `sandbox-isolation-reviewer` và review security
Depends on: 4
Write scope (sole owner): `apps/api/src/terminal/`, `apps/api/src/routes/terminal.ts`, `tests/int/terminal.int.test.ts`    Off limits: `packages/shared`, `apps/web`
Shared interface/resource: `terminal-api.ts` (Task 2)
Review: vòng 1 (commit `a497e65`) correctness PASS, `sandbox-isolation-reviewer` PASS (58/58 probe `sandbox-image` + `terminal`; prompt sửa bằng `--rcfile` trong rootfs chỉ đọc, đọc ít file hơn trước), security BLOCK: yêu cầu upgrade WebSocket giả rồi reset socket làm sập tiến trình API (`ECONNRESET` không có listener, không cần token; lỗi có sẵn trong Kube Dojo `ce7085b`). Đã giao worker sửa kèm (`ctx_36ff6a01caee`): giữ port khi kill ttyd lỗi, kill ttyd khi container còn sống, kiểm `session.closed` sau tra IP, test `killTtyd` và hook, bỏ vòng import runtime↔terminal, chờ đủ hex `CapEff`, PATH cố định trong `bashrc`, ghim `Sec-WebSocket-Version: 13`.
Vòng 2 (commit `9019139`): security PASS (probe cũ và 6 kiểu upgrade giả, reset sau 0/1/5 ms: API sống, `/api/health` 200; test hồi quy fail trên `a497e65`), `sandbox-isolation-reviewer` PASS (58/58 probe; kill ttyd chỉ khớp đúng IP và port của phiên, chạy trong `net-dojo-sandbox`). Follow-up giao worker: port bị giữ khi container đã dừng không bao giờ được trả lại. Để sau: socket bị từ chối dùng `end()` thay `destroy()`.
Follow-up port xong ở `b424d7a` (lead đọc diff; worker báo test mới fail trước khi sửa, 40 test qua). Để sau: `closeSandboxSessions` xóa `reservedPorts` ngay sau khi kill, nên nếu kill lỗi rồi xóa container cũng lỗi thì port của ttyd cũ có thể được cấp lại (phiên mới chỉ lỗi 502, không vào được ttyd cũ).
Status: ACCEPT (merge `1368f78`, 2026-12-16)

### Task 9: API Topology
Type: implement    Size: S
Covers: AC18 (backend), AC19
Description: `GET /api/labs/:id/topology`: topology khai báo cộng `ip -j addr`, `ip -j route` thật của từng node; chỉ `GET`.
Acceptance: - [ ] đổi IP trong node rồi gọi lại thì dữ liệu đổi - [ ] route không có trong danh sách `mutating`
Verify: - [ ] `npm run test:int -- topology` - [ ] unit test registry
Depends on: 4
Write scope (sole owner): `apps/api/src/labs/topology/`, `apps/api/src/routes/topology.ts`    Off limits: `packages/shared`
Shared interface/resource: none
Review: vòng 1 (commit `4f0a06a`) correctness PASS: test tích hợp thấy địa chỉ và route mới sau khi đổi trong node; node biến mất giữa chừng trả 409 `LAB_BUSY`, `ip` trả dữ liệu lạ thì 500 với thông báo cố định; không lấy khóa sandbox. Follow-up giao lại worker (`ctx_0392b2f90b78`): regex multicast IPv6 khớp nhầm `ff::/64`, thêm test từ chối node `sw-*`. Để sau: `IP_BIN` khai báo lặp với `env/sandbox.ts`.
Follow-up xong ở `92b325e` (lead chạy lại `npx vitest run apps/api/test/topology`: 13/13).
Status: ACCEPT (merge `cfa066c`, 2026-12-16)

### Task 10: Thiết kế giao diện (impeccable)
Type: implement    Size: S
Covers: AC29, AC31, AC32 (định nghĩa)
Description: `impeccable` (shape, rồi ghi vào `DESIGN.md`): layout app (sidebar, top bar dưới 1024 px), các trang Environment, Labs, LabDetail (bài giảng trái, terminal phải), Topology, Path; trạng thái rỗng, đang tải, lỗi; hộp xác nhận thao tác phá hủy; dấu brand riêng của Net Dojo. Người dùng duyệt `DESIGN.md` trước Task 11.
Acceptance: - [ ] `DESIGN.md` có layout, component và dấu brand - [ ] người dùng duyệt
Verify: - [ ] `bash scripts/check-context.sh`
Depends on: none (chạy song song wave 1–2 được)
Write scope (sole owner): `DESIGN.md`    Off limits: mã
Shared interface/resource: none
Quyết định người dùng 2026-12-16: dấu brand ba node buộc đai; Topology là tab cạnh Terminal trên trang lab; toolbar lab có icon và chữ. `DESIGN.md` v2 được duyệt 2026-12-16.
Status: ACCEPT

### Task 11: Trang web
Type: implement    Size: L (chia 11a, 11b khi giao việc)
Covers: AC16 (UI), AC18 (UI), AC28, AC29, AC30, AC31, AC32
Description: 11a: khung app, router, Environment (preflight, trạng thái, Delete có xác nhận), Path. 11b: Labs, LabDetail (Start, bài giảng markdown đã sanitize, Check từng check, hint 1→3, lời giải, Reset có xác nhận, ghi chú `learner.sysAdmin`), panel Terminal với thanh chọn node, Topology SVG chia lớp. Chép component từ Kube Dojo khi khớp `DESIGN.md`.
Acceptance: - [ ] mỗi trang có rỗng, đang tải, lỗi (test với API giả) - [ ] Playwright e2e với API giả cho luồng lab, terminal, topology, path; kiểm a11y - [ ] dùng được ở 1280 px và 375 px
Verify: - [ ] `npx vitest run apps/web` - [ ] `npm run test:e2e` - [ ] review UI (`impeccable` critique, audit, rồi `ui-ux-checklist`)
Depends on: 2, 10 (11b cần thêm 8, 9 cho phần thật; e2e dùng API giả nên làm song song được)
Write scope (sole owner): `apps/web/`, `tests/e2e/`    Off limits: `apps/api`, `packages/shared`
Shared interface/resource: hợp đồng API của Task 2
Review 11a: vòng 1 (commit `9d27315`) correctness PASS, security PASS (`npm audit` 0, chữ ký đã kiểm, không thêm install script), UI PASS (critique 32/40, audit 17/20, `brand_check.py` sạch, tương phản AA ở 1280 và 375 px). Follow-up giao worker (`ctx_4ecc64f688d5`): bỏ `tw-animate-css`, ghim version như Kube Dojo, xóa component thừa, e2e chặn mọi `/api/**` chưa mock, e2e Cancel và trạng thái lỗi, `vite preview`, `document.title` theo trang, thứ tự nút dialog ở 375 px, chữ, nút 44 px. Người dùng chọn 2026-12-16: cài Chromium headless shell bản 1254 mà Playwright 1.65.0 ghim; lead bỏ đường dẫn ghi cứng bản 1255 khi merge. `DESIGN.md` nhắc `components/terminal/theme.ts` và test tương phản của nó: 11b tạo các file này.
Follow-up 11a xong ở `733007d` (lead kiểm: `tw-animate-css`, `alert.tsx`, `separator.tsx` đã bỏ; `npx vitest run apps/web` 13/13; worker báo 24 e2e và `verify full` qua). Mục ghim version không làm dù worker báo đủ 14 mục; lead chấp nhận bản mới hơn cùng major (lucide-react 1.92.0, radix-ui 1.8.4, react-router-dom 7.18.7, tailwind-merge 3.7.3, zustand 5.1.0) vì audit và chữ ký sạch. 11a: ACCEPT (merge `76f160c`, 2026-12-16).
Review 11b: vòng 1 (commit `927568c`) security PASS (17 payload markdown không chạy được; token terminal không lưu; dependency đúng pin Kube Dojo); correctness BLOCK và UI BLOCK: terminal trống sau Reset/Restart, phiên terminal không bị xóa khi rời trang (lần thứ 5 bị 409 `TERMINAL_BUSY`), thiếu unit test panel terminal, toolbar dính bị top bar che dưới 1024 px, chữ topology 4–7 px, kết quả Check không được báo, focus mất sau khi đóng dialog. Đã giao worker sửa kèm follow-up (`ctx_b098082129ea`): xác nhận khi Restart, gợi ý còn sau reload, chặn ảnh từ URL ngoài trong bài giảng, e2e mạnh hơn, nút 44 px.
Vòng 2 11b (commit `c7fd9cb`): các lỗi chặn vòng 1 đạt (terminal mở lại sau Reset/Restart, không còn rò phiên qua 7 lần vào trang, chữ topology 12 px, kết quả Check báo bằng `role="status"`, focus quay về nút mở dialog); correctness BLOCK: Reconnect không mở lại phiên mà server đã xóa; UI BLOCK: toolbar không còn dính từ 1024 px, khung topology ở 375 px chỉ cao 61–93 px. Hết 2 vòng. Người dùng quyết (2026-12-16): worker sửa 3 lỗi kèm test, lead tự kiểm bằng script tái hiện của reviewer và `verify full`, không mở vòng 3.
Sửa sau vòng 2 ở `fd8e1bd`; lead tự kiểm bằng script của reviewer: toolbar sau khi cuộn cột 500 px ở top 24 px (trước -357), khung topology 375 px cao 188 px bằng nội dung (trước 61–93), phiên bị đóng 1000 thì Reconnect tạo phiên mới và chuyển node vẫn nối được. Để sau: sơ đồ 1280 px cần cuộn ngang mà không có gợi ý; trạng thái Check lặp cùng kết quả không được đọc lại; sau khi xác nhận Reset/Solution focus rơi về `<body>` vì nút mở đang bị vô hiệu; lỗi refetch chi tiết lab làm unmount panel và xóa phiên; khôi phục gợi ý có thể ghi đè gợi ý vừa bấm; bài giảng chưa có nút Copy cho lệnh.
Status: ACCEPT (11a merge `76f160c`, 11b merge `697ab43`, 2026-12-16)

### Checkpoint: sau wave 3
- [x] chạy app thật: Start một lab fixture, làm trong terminal, xem Topology đổi, Check, Reset; review UI (2026-12-16, `main` `1470133`, API build với lab fixture `fixture-gateway` và data dir tạm, web dev 5273, trình duyệt Playwright: Start → terminal client prompt `[client]`, `ip netns identify` ra `client`, ping server mất gói; Check 1/2; tab Topology hiện địa chỉ `10.10.1.77/24` vừa thêm; terminal router `sysctl -w net.ipv4.ip_forward=1` → Check 2/2, lab Passed; Reset có xác nhận nêu `net-dojo-sandbox` → terminal router nối lại, `ip_forward = 0`, Check 1/2; Delete sandbox có xác nhận → không còn container hay network `net-dojo-*`. Host: route IPv4/IPv6, link không phải veth và `resolv.conf` không đổi. Review UI đã làm ở Task 11a/11b. Quan sát: một lần phiên terminal client bị `DELETE` bởi bước dọn phiên tồn của một view lab khác (log có `GET /api/labs` không do lead thao tác), shell đang mở bị ngắt; Check lặp lại không tái hiện. Hành vi đã biết: tab mới xóa mọi phiên tồn thay vì nhận lại. Ghi chú: data dir tạm thiếu `sandbox-image.tag` thì Start trả `LAB_SETUP_FAILED` trong khi Environment vẫn báo 5/5 check đạt; nên thêm check image tag vào preflight.)

### Wave 4 (nội dung, song song theo module)

### Task 12: Curriculum
Type: implement    Size: S
Covers: AC13 (module 0–3)
Description: `curriculum/net-devops.yaml` đủ 13 module và competency `net.<module>.<skill>`; lệnh `npm run curriculum:coverage` (chép, bỏ phần catalog); phạm vi A kiểm module 0–3.
Acceptance: - [ ] coverage module 0–3 exit 0 khi đủ lab
Verify: - [ ] `npm run curriculum:coverage -- --modules 0-3`
Depends on: 5
Write scope (sole owner): `curriculum/`, `apps/api/src/curriculum/`, `apps/api/src/cli/curriculum-coverage.ts`
Shared interface/resource: none
Review: vòng 1 (correctness) PASS. Worker Antigravity, merge `6dede5c` (2026-12-16). Ngoài plan, theo spec của lead: harness lọc module bằng env `NET_DOJO_HARNESS_MODULE=<n>` (vitest không có cờ `--module`) và assert Start < 10 s (AC2). Luật coverage theo PRD AC13 (module 0: ≥1 incident; module khác: ≥2 guided/drill và ≥1 incident; mỗi competency ≥1 lab). `verify full` PASSED tree `3a2d4ff4d26f`. Để sau: CLI test thiếu ca lab sai và competency lạ end to end; có thể dùng `node:util` `parseArgs`.
Status: ACCEPT

### Task 12b: Lab sysAdmin cho steps, check và namespace người học tạo
Type: implement    Size: S
Covers: AC12 cho lab module 2 tự tạo namespace (D1)
Description: Phát hiện khi viết spec wave 4: `runSteps` và evaluator gọi `node-shell` không kèm `--sysadmin`, nên lời giải mẫu có `ip netns add` fail; `node-shell` dùng `unshare --mount --propagation private` nên namespace người học tạo chỉ thấy trong shell đó và mất khi shell đóng. Sửa: lab `learner.sysAdmin` chạy steps và check với `--sysadmin`; namespace tạo trong shell sysAdmin thấy được từ shell khác và còn sau khi shell đóng; lab fixture module 2 chứng minh qua harness.
Verify: - [ ] `NET_DOJO_HARNESS_MODULE=2 npm run test:int -- labs` - [ ] review `sandbox-isolation-reviewer` và correctness
Depends on: 12
Người dùng chọn 2026-12-16: làm task engine riêng trước lab namespace của module 2.
Review: vòng 1 correctness PASS, `sandbox-isolation-reviewer` PASS (probe Docker riêng: mọi mount của container private trừ `/run/netns`; mount ngoài `/run/netns` trong shell sysAdmin không lộ ra shell khác; `/run/netns` của host trống). Worker Antigravity, commit `fc79dc0`, `verify full` PASSED tree `2383f0af52a4`; merge 2026-12-16. Rủi ro người học bind-mount đè namespace node khác ở lab sysAdmin: người dùng chấp nhận, ghi vào D13. Để sau: probe thêm cho bind `resolv.conf` từ shell sysAdmin; ARCHITECTURE dòng 83 nói mọi mount khác private (`docker-init` là slave của host, chỉ nhận).
Status: ACCEPT


### Task 13–16: Lab module 0, 1, 2, 3
Type: implement    Size: M mỗi module
Covers: AC12, AC13, AC14, AC2 (module 0–3)
Description: Mỗi module một task: `labs/<module>/<id>/` gồm `lab.yaml`, `lesson.md` (tiếng Việt, dẫn nguồn chính thức), `solution.yaml`. Module 0: 1 lab sự cố (quy trình debug link → IP → route → port). Module 1: 2 lab dựng (địa chỉ và subnet, ARP và gateway) + 1 sự cố (sai mask). Module 2: 2 lab dựng (namespace và veth, bridge và `ip_forward`; lab tự tạo namespace dùng `learner.sysAdmin`) + 1 sự cố. Module 3: 2 lab dựng (SNAT/MASQUERADE, DNAT) + 1 sự cố (thiếu rule hoặc conntrack). Không chép văn bản từ giáo trình nguồn (Q1).
Acceptance: - [ ] harness pass cho mọi lab của module - [ ] Start dưới 10 s - [ ] `lab-content-reviewer` PASS, báo cáo ở `livrables/reviews/`
Verify: - [ ] `npm run labs:validate` - [ ] `npm run test:int -- labs --module <n>`
Depends on: 7, 12
Write scope (sole owner): `labs/<module>/`    Off limits: mọi thứ khác
Shared interface/resource: Docker của host (harness chạy tuần tự qua `flock`)
Cách chạy (người dùng chọn 2026-12-16): mỗi module một worker Antigravity; lab namespace của module 2 làm sau khi Task 12b merge. Harness lọc module bằng `NET_DOJO_HARNESS_MODULE=<n> npm run test:int -- labs`.
Review Task 13 (module 0, lab `debug-flow-layers`): correctness PASS vòng 1; `lab-content-reviewer` vòng 1 BLOCK (số tầng OSI tự mâu thuẫn trong bài), vòng 2 PASS. Merge 2026-12-16; lead sửa follow-up R2-F1 (một câu) khi merge. Báo cáo: `livrables/reviews/2026-12-16-labs-m00-r1.md`, `-r2.md`. Để sau: F4 (proxy `socat` trên server qua check mà không sửa nginx), F7.
Review Task 14 (module 1: `m01-ipv4-cidr`, `m01-arp-gateway`, `m01-subnet-debug`): correctness PASS, `lab-content-reviewer` PASS vòng 1. Người dùng chọn sửa follow-up trước khi merge; worker sửa (người học tự tính địa chỉ, regex neo cuối, check default route, bài sự cố không nêu nguyên nhân), lead kiểm diff, không mở vòng review. Merge 2026-12-16. Báo cáo: `livrables/reviews/2026-12-16-labs-m01-r1.md`.
Review Task 15 (module 2: `bridge-forward`, `linux-net-debug`, `netns-veth`): phần 1 correctness và nội dung PASS vòng 1 (12 follow-up); sau Task 12b worker thêm `netns-veth` (`learner.sysAdmin`) và sửa 12 follow-up; phần 2 correctness PASS, nội dung PASS. Merge 2026-12-16; lead sửa R2-F1 (câu về quyền) khi merge. Báo cáo: `livrables/reviews/2026-12-16-labs-m02-r1.md`, `-r2.md`. Để sau: R2-F2 (giải thích `/run/netns/<name>`), R2-F3 (mẫu `ip netns list` chưa xác minh, lấy đầu ra thật), R2-F4, R2-F5 (dòng FDB `33:33:...` là multicast), R2-F6, R2-F7.
Review Task 16 (module 3: `snat-masquerade`, `dnat-port-forward`, `nat-conntrack-incident`): vòng 1 BLOCK (correctness và nội dung: lab sự cố qua check khi xóa sạch firewall; bài dùng khái niệm nftables chưa giải thích), vòng 2 PASS cả hai. Merge 2026-12-16; lead đổi nguồn conntrack (R2-1) khi merge. Báo cáo: `livrables/reviews/2026-12-16-labs-m03-r1.md`, `-r2.md`. Để sau: R2-2 (nghĩa `ct state invalid`, `related`), R2-3 (rule accept-all đầu chain forward vẫn qua check filter), R2-4.
Status: ACCEPT (module 0 `f4352cb`, module 1 `3bc1800`, module 2 `23cb7da`, module 3 `98114a1`; 2026-12-16)

### Checkpoint cuối giai đoạn A
- [x] `verify.sh full` qua (gồm harness mọi lab, host-diff, e2e) (2026-12-16, sau gia cố, `main` `ccbd15b`, PASSED tree `986ab5379ebb`)
- [x] AC34: chạy cùng Kube Dojo, tạo sandbox bên này và cluster bên kia, không đụng nhau (2026-12-16, `main` `5182d58`, Kube Dojo `npm run dev`: cả bốn cổng mở trên 127.0.0.1, gồm 4000 và 5173 của Kube Dojo, 4100 và 5273 của Net Dojo, không trùng nhau. Net Dojo: Start `snat-masquerade` 0.87 s, Check fail 0/2 vì chưa làm bài, Reset 200. Kube Dojo: cluster `kube-dojo-1-37` vẫn `ready` 3 node, liệt kê node và pod (250) qua API 4000 trong lúc sandbox chạy. Không tạo được cluster thứ hai bên Kube Dojo: `POST /api/clusters/1.36` trả `OTHER_CLUSTER_EXISTS` (`maxClusters: 1`); không xóa cluster 1.37 của người dùng để tạo lại. So trạng thái trước và sau: chỉ thêm `net-dojo-sandbox`, `net-dojo-net` (10.200.2.0/24), bridge `br-712f9ec20ce2` và route của bridge đó. Ba node `kube-dojo-1-37-*` giữ nguyên ID và vẫn Up; network `kind` (172.31.0.0/16) giữ nguyên ID và 3 container; volume không đổi. Sau đó dừng cả hai server và xóa đúng tên `net-dojo-sandbox` và `net-dojo-net`. Quan sát: tắt API không dọn sandbox; sandbox được xóa bằng Delete sandbox trên app.)
- [x] review correctness, security, sandbox-isolation, UI; tối đa hai vòng (đóng 2026-12-16 qua NETDOJO-PLN-003: mọi task H1–H5 ACCEPT. 2026-12-16, diff `b3f2984..5182d58`. Vòng 1: correctness PASS (10 follow-up), security PASS (6 follow-up, `npm audit` 0), sandbox-isolation PASS nhưng có E1 mức cao: lab `learner.sysAdmin` ghi được sysctl toàn cục của host; người dùng chọn bỏ sysAdmin. UI BLOCK: B1 cuộn ngang ở 390 px, B2 hint và solution không có phản hồi, B3 topology bị cắt ở 1280 px; lead sửa, chưa commit. Vòng 2 UI: B1, B2 PASS; B3 BLOCK N1: trên `bridge-forward` ở panel khoảng 590 px, nhãn của cạnh dọc đè lên nhau và cạnh nối node không kề nhau chạy sau box, nên đọc sai đường nối. Sau vòng 2 dừng, chờ người dùng. Follow-up UI vòng 2: viền focus không hiện do `outline-none` của Tailwind v4, cần `focus-visible:outline-solid`; thẻ hint chưa có role và tên. E1 cùng các follow-up người dùng chọn chuyển sang spec `docs/specs/2026-12-16-stage-a-hardening.md`.)
- [ ] cập nhật `docs/STATUS.md`, change-log, CHANGELOG; người dùng duyệt rồi mới sang giai đoạn B

## AC coverage

AC1 → 4 · AC2 → 4, 13–16 · AC3 → 7 · AC4 → 4 · AC5 → 3, 4 · AC6 → 1, 4 · AC7 → 4 · AC8 → 3, 11a · AC9 → 2, 5 · AC10 → 2, 6 · AC11 → 6, 11b · AC12 → 7, 13–16 · AC13 → 12, 13–16 (module 0–3) · AC14 → 13–16 · AC15 → không làm ở A (Q1 chưa trả lời; mặc định viết mới) · AC16 → 1, 8, 11b · AC17 → 1, 8 · AC18 → 9, 11b · AC19 → 9 · AC28 → 7, 11a · AC29–AC32 → 10, 11 · AC33 → đã có (phase 3), thêm 400 cho id sai ở 5, 8 · AC34 → checkpoint cuối · AC35 → 3 (đã có lint ở phase 3).

Ngoài A: AC20–AC24 (B), AC25–AC27 (C), AC13 cho module 4–12 (B, C).

## Cách chạy

Đề xuất: Lead làm Task 1–9 trong một phiên, theo thứ tự wave, dùng subagent cho phần đọc và review. Lý do: đây là phần an toàn và hợp đồng, sửa chéo nhiều, và chạy song song nhiều agent tốn khoảng 25 lần token (bài học 2026-10-29). Task 10 chạy song song với wave 1 vì chỉ đụng `DESIGN.md` và cần người dùng duyệt sớm. Task 13–16 (nội dung) là chỗ hợp chia cho Orca worker, mỗi module một worker, review bởi provider khác; chỉ làm khi người dùng đồng ý.

## Risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Probe `--cap-drop ALL` làm hỏng lệnh trong node | Phải giữ cap mặc định của Docker | Task 1 làm sớm, ghi kết quả vào báo cáo spike, chọn cấu hình rồi mới làm Task 4 |
| Start quá 10 s khi topology lớn | Không đạt AC2 | Một lượt `ip -batch` mỗi node; đo trong harness từ lab đầu tiên |
| Test tích hợp đụng sandbox đang dùng thật | Mất trạng thái của người học | Tiền tố `net-dojo-test-*`, `flock`, không bao giờ dùng tên `net-dojo-sandbox` trong test |
| Check pass nhầm | Chấm sai (ưu tiên số 2 của dự án) | Harness Check lại sau 30 s ở trạng thái chưa làm; `lab-content-reviewer` soát check |
| Nội dung sai hoặc lỗi thời | Học sai | Dẫn nguồn chính thức; grep các câu sai đã biết trong `context/source-a-to-z.md` |

## Open questions

- Q1 (PRD): giấy phép giáo trình nguồn. Mặc định ở giai đoạn A: viết mới, không chép văn bản.
- Giả định 2 (`context/open-decisions.md`): người dùng đã dùng terminal Linux cơ bản. Nếu sai, module "shell cơ bản" vào trước module 0.
