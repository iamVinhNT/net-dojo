# Plan: phase 4, giai đoạn B (module 4–10, thi thử sự cố)

Doc: NETDOJO-PLN-004
Version: v1.1
Updated: 2026-12-16 21:45 +0700
Status: approved    Type: plan
Approved by: người dùng, 2026-12-16 (duyệt v0.1 không sửa, gồm các đề xuất trong plan: Task 1 sửa regex m03, bộ đề mỗi module 3–10 một sự cố, cách chạy ở mục "Cách chạy"); v1.1 duyệt 2026-12-16 không sửa: cách chạy bằng Orca worker Antigravity, D-B1, D-B2, D-B3
Spec: `docs/PRD.md` (v5, đã duyệt), phạm vi B. Cách làm: `docs/ARCHITECTURE.md` v4.9. Nền: `main` `ac14512` (giai đoạn A và gia cố H1–H5 xong).
Review: chưa có vòng nào.

## Overview

Giai đoạn B (PRD, Scope): 21 lab của module 4–10 (mỗi module 2 lab dựng và 1 lab sự cố), engine thi thử chạy 8 sự cố cùng lúc trong một sandbox, trang Exam và Result, và bộ đề v1 gồm 8 sự cố. Xong B khi các AC trong bảng "AC coverage" đạt cho phạm vi B, `verify.sh full` qua, và review độc lập PASS.

Không thuộc B: dind và kind (AC25–AC27), module 11–12 (giai đoạn C), AC15 (chờ Q1).

## Architecture decisions

- Sự cố thi là lab riêng, không lấy lại lab sự cố của module. Một bộ đề nằm ở `labs/mock/<mock-id>/mock.yaml` cùng 8 thư mục `iN-<slug>/` (`lab.yaml`, `lesson.md`, `solution.yaml`), giống cách Kube Dojo `ce7085b` đặt bài thi. Lý do: đổi tên node và địa chỉ của lab có sẵn một cách tự động phải viết lại cả argv, file cấu hình và check, dễ sai; còn lab sự cố của module thì người học đã thấy lời giải.
- Quy tắc sự cố thi (loader kiểm): mọi node và bridge của sự cố N bắt đầu bằng `iN-` (còn tối đa 12 ký tự sau tiền tố); `module` thuộc 1–10 (AC24); dải địa chỉ của 8 sự cố không chồng nhau, kể cả các dải tài liệu; giữa các sự cố không có link. Sự cố thi không nằm trong danh mục lab, và mọi route lab từ chối id của nó.
- Engine thi chép từ Kube Dojo `apps/api/src/exam/` nhưng chỉ giữ kiểu phiên `mock` (bỏ luyện từng task, bỏ phiên bản Kubernetes, bỏ chọn ngôn ngữ). Start bài thi dựng hợp của 8 topology trong một sandbox mới, rồi chạy setup của từng sự cố. Đồng hồ và việc khóa bài nằm ở server; `session` và `results` khóa và chấm phiên quá hạn khi được gọi (như Kube Dojo).
- Sandbox chỉ có một chủ tại một thời điểm: lab đang chạy hoặc phiên thi. Terminal và Topology hỏi chủ hiện tại để biết danh sách node hợp lệ. Hợp đồng này chốt ở Task 3 trước khi làm engine.
- Không thêm loại check. HTTPS có CA riêng, SNI và mTLS (module 6) dùng `exec-output` với `/usr/bin/curl --cacert ... --cert ... --resolve ...`; route qua `wg0` (module 9) dùng `exec-output` trên `ip -j route get`. Chỉ mở lại schema nếu Task 2 chứng minh cách này không chấm đúng.
- Công cụ mới cho image sandbox chỉ thêm sau spike (Task 2) và khi người dùng duyệt, kèm review `sandbox-isolation-reviewer`.
- Nội dung viết mới theo tài liệu chính thức; không chép văn bản nguồn cho tới khi Q1 có câu trả lời.

## Task List

### Wave 1 (nền, song song được)

### Task 1: Ngân sách thời gian cho mọi regex của lab, sửa 3 regex m03
Type: implement    Size: S
Covers: AC15 của `docs/specs/2026-12-16-stage-a-hardening.md` (regex dưới 100 ms trên 64 KiB), AC12
Description: Thêm một unit test nạp mọi lab thật và mọi check `exec-output` có `regex`, dựng payload 64 KiB lặp lại các token của chính regex đó (cùng vài payload bệnh lý chung), và đòi mỗi lần khớp dưới 100 ms. Sửa các regex bậc hai ở `labs/m03/nat-conntrack-incident/lab.yaml` (dòng 120, 136), `labs/m03/dnat-port-forward/lab.yaml:97` và xem `labs/m03/snat-masquerade/lab.yaml:98` thành dạng tuyến tính. Lab mới của giai đoạn B tự được test này kiểm.
Acceptance: - [ ] test mới fail trên regex m03 hiện tại, pass sau khi sửa - [ ] harness m03 vẫn pass (Check fail lúc đầu, pass sau lời giải)
Verify: - [ ] `npx vitest run apps/api/test/lab-regex-budget.test.ts` - [ ] `NET_DOJO_HARNESS_MODULE=3 flock -w 900 /var/tmp/net-dojo-int.lock npm run test:int -- labs` - [ ] review correctness và `lab-content-reviewer`
Depends on: none
Write scope (sole owner): `apps/api/test/lab-regex-budget.test.ts`, `labs/m03/`    Off limits: `apps/api/src/`, `packages/shared`
Shared interface/resource: Docker của host (harness qua `flock`)
Review: vòng 1 correctness PASS (follow-up đã làm: payload chung cho regex không có literal dài, lấy min 3 lần đo, control dừng ở payload đầu vượt ngưỡng); `lab-content-reviewer` vòng 1 BLOCK: regex mới đánh trượt lời giải đúng khi bật conntrack accounting (`packets= bytes=` giữa hai tuple). Đã sửa bằng nhóm tùy chọn ở cả 3 regex, thêm test dòng conntrack theo thứ tự field của libnetfilter_conntrack. Vòng 2 PASS. Ngưỡng test 25 ms (AC15 là 100 ms; regex bậc hai đo 33–103 ms nên 100 ms chỉ qua nhờ may). Harness m03: 1 lần `snat-masquerade` fail khi máy đang chạy unit test song song (log mất), 3 lần chạy lại đều qua. `verify changed` PASSED tree `9b2656845230`. Để sau: `zone-orig=` cũng nằm giữa hai tuple (lab m03 không dùng ct zone).
Status: ACCEPT

### Task 2: Spike S4, công cụ của module 4–10 dưới D12
Type: explore/research    Size: M
Covers: AC2, AC7, AC12 (điều kiện để viết lab module 4–10)
Description: Trong sandbox test `net-dojo-test-*` với đúng cap D12 và bộ lọc egress D14, thử và ghi kết quả từng mục: `tcpdump` ghi và đọc pcap trong `/srv/lab/<node>/` (profile AppArmor của host có thể gắn vào binary); quan sát `TIME_WAIT` (thời lượng cố định 60 s trong Linux, check không được chờ); `tc qdisc ... netem` (cần module `sch_netem` của host); dnsmasq `auth-zone` và chế độ chuyển tiếp có cache, cùng câu hỏi dnsmasq có dạy được phân giải đệ quy từ root cục bộ hay phải thêm `unbound`; openssl tạo CA, nginx với SNI và mTLS, curl `--cacert`/`--cert`; `nft` `log` trong netns con (kernel không ghi log của netns khác khi `nf_log_all_netns=0`) so với `counter` và `nft monitor trace`; haproxy health check và header `X-Forwarded-For`; WireGuard bằng `wg setconf` + `ip` (không `wg-quick`); sshd và tunnel `-L`/`-R`, `ProxyJump` cho bastion; MTU và PMTUD với ICMP "fragmentation needed"; thời gian Start một topology 7–8 node (module 10). Ghi báo cáo, liệt kê gói cần thêm vào image (nếu có) và cách thay thế khi một công cụ không chạy.
Acceptance: - [ ] báo cáo `livrables/reports/2026-12-16-spike-s4-module-tools.md` có kết quả từng mục kèm lệnh và đầu ra quyết định - [ ] mỗi module 4–10 có cách chấm khả thi cho 3 lab, hoặc nêu rõ chỗ phải đổi thiết kế - [ ] đề xuất thêm gói (nếu có) kèm lý do và bề mặt tấn công mới
Verify: - [ ] lead đọc báo cáo và chạy lại 2–3 lệnh quyết định - [ ] người dùng chọn có thêm gói hay không
Depends on: none
Write scope (sole owner): `livrables/reports/`    Off limits: mã, `images/`
Shared interface/resource: Docker của host (tên `net-dojo-test-*`, qua `flock`)
Kết quả: báo cáo `livrables/reports/2026-12-16-spike-s4-module-tools.md`. Không cần gói mới, không cần loại check mới. Phát hiện: kernel host tự nạp `sch_netem`, `wireguard`, `nft_log`, `nfnetlink_log`, `nf_log_syslog` khi spike chạy; AppArmor host gắn vào `tcpdump` (chỉ `*.pcap`/`*.cap`) và `wg` (dùng `/dev/stdin`); dnsmasq không phát referral (không dạy đệ quy bằng `dig +trace`); `log` của nft không hiện trong netns con; TIME_WAIT 60 s; bộ đề 8 sự cố dựng khoảng 16–20 s. Chờ người dùng quyết ở checkpoint wave 1: module host, `unbound`.
Status: candidate

### Task 3: Hợp đồng thi: schema bộ đề, API thi, chủ của sandbox
Type: implement    Size: M
Covers: AC20, AC21, AC22, AC24 (schema), AC33 (allow-list)
Description: Chép `exam-api.ts` và phần mock của Kube Dojo vào `packages/shared`, chỉ giữ kiểu phiên `mock`: `MockId`, `mock.yaml` (`id`, `title`, `minutes: 60`, `passPercent: 70`, `incidents`: đúng 8 mục `{ lab, weight }`), `ExamSession` (bộ đề, giờ bắt đầu, hạn, sự cố đang chọn, trạng thái khóa), `ExamResult` (điểm từng check của từng sự cố, tổng phần trăm, đạt hay không), mã lỗi (`EXAM_ACTIVE`, `EXAM_NOT_ACTIVE`, `EXAM_MOCK_NOT_FOUND`, `EXAM_INCIDENT_NOT_FOUND`, `EXAM_BUSY`, cùng `EXAM_IN_PROGRESS` và `EXAM_STATE_UNREADABLE` đã có). Thêm hàm thuần kiểm quy tắc sự cố thi (tiền tố `iN-`, module 1–10, dải địa chỉ không chồng nhau). Ghi vào `docs/ARCHITECTURE.md` phần "chủ của sandbox" (lab hoặc phiên thi) và cách Terminal, Topology hỏi danh sách node.
Acceptance: - [ ] fixture bộ đề hợp lệ parse được; bộ đề 7 hoặc 9 sự cố, sự cố module 0 hoặc 11, node thiếu tiền tố, dải chồng nhau đều bị từ chối với đúng trường - [ ] id bộ đề và id sự cố qua regex allow-list - [ ] ARCHITECTURE có mục chủ của sandbox, người dùng xem lướt trước wave 2
Verify: - [ ] `npx vitest run packages/shared` - [ ] `npm run typecheck`
Depends on: none
Write scope (sole owner): `packages/shared/src/`, `packages/shared/test/`, `docs/ARCHITECTURE.md` (mục exam và chủ sandbox)    Off limits: `apps/`
Shared interface/resource: đây là hợp đồng; Task 5–8 chỉ đọc, muốn đổi thì quay lại Task 3
Review: vòng 1 correctness PASS. Follow-up đã làm: mã lỗi không lặp với `ERROR_CODES`, `ExamSessionResponse` là response của mọi route thi trừ `check`/`results`/`mocks`, bỏ `infraError` (suy từ `error` của check), ARCHITECTURE nói rõ vòng đời (cổng `EXAM_ACTIVE`, sau `abandon`, Start lỗi, khởi động lại API, khóa trong lúc Start), dựng lần lượt từng sự cố (giới hạn 24 node theo sự cố), Terminal nhận node của cả 8 sự cố; ghi cho Task 6 (lab thường không có id `iN-`, thư mục bằng id) và Task 16 (địa chỉ trong setup nằm trong dải sự cố). Người dùng chọn (2026-12-16): Check trong lúc thi trả kết quả từng check. Chờ người dùng xem lướt mục "Thi thử" của ARCHITECTURE.
Status: candidate

### Task 4: Thiết kế giao diện Exam và Result (impeccable)
Type: implement    Size: S
Covers: AC23, AC29, AC31, AC32 (định nghĩa)
Description: `impeccable` shape rồi ghi vào `DESIGN.md`: trang Exam (đồng hồ đếm ngược ở server, danh sách 8 sự cố có trạng thái, chuyển sự cố, terminal và Topology của sự cố đang chọn, Check, Submit có xác nhận, mất kết nối, hết giờ), trang Result (điểm từng check của từng sự cố, tổng phần trăm, ngưỡng 70%), mục Exam trong navigation; trạng thái rỗng, đang tải, lỗi. Sửa câu "Exam joins at stage D" thành giai đoạn B. Người dùng duyệt trước Task 8.
Acceptance: - [ ] `DESIGN.md` có layout và component của Exam, Result - [ ] người dùng duyệt
Verify: - [ ] `bash scripts/check-context.sh`
Depends on: none
Write scope (sole owner): `DESIGN.md`    Off limits: mã
Shared interface/resource: none
Status: ACCEPT (brief shape 4 câu chọn mặc định, người dùng duyệt 2026-12-16; ghi vào `DESIGN.md` Layout và Components)

### Checkpoint: sau wave 1
- [ ] `verify.sh full` qua; báo cáo S4 được người dùng đọc và chọn gói (nếu có); hợp đồng thi và `DESIGN.md` được duyệt

### Wave 2 (engine thi và trang thi; Task 5 chỉ làm khi S4 đòi)

### Task 5: Thêm công cụ vào image sandbox (tùy S4)
Type: implement    Size: S
Covers: AC6, AC12 (module 4–10)
Description: Thêm đúng các gói người dùng duyệt ở checkpoint wave 1 vào `images/sandbox/Dockerfile`, giữ `--read-only` và D12; probe của `sandbox-image` vẫn bị chặn hết; ghi vào ARCHITECTURE (Stack). Bỏ task nếu S4 không đòi gói nào.
Acceptance: - [ ] image dựng lại được, tag đổi theo nội dung - [ ] mọi probe `sandbox-image` và `sandbox-egress` vẫn qua - [ ] gói mới chạy được qua `node-shell` với D12
Verify: - [ ] `npm run sandbox:build` - [ ] `npm run test:int -- sandbox-image sandbox-egress` - [ ] review `sandbox-isolation-reviewer`
Depends on: 2
Write scope (sole owner): `images/sandbox/`, `tests/int/sandbox-image.int.test.ts`, `docs/ARCHITECTURE.md` (Stack)    Off limits: `apps/`, `packages/shared`
Shared interface/resource: Docker của host
Status: skipped (D-B2: S4 không đòi gói mới; không thêm `unbound`)

### Task 6: Nạp bộ đề và `labs:validate` cho bộ đề
Type: implement    Size: M
Covers: AC9, AC24
Description: Loader nạp `labs/mock/<mock-id>/mock.yaml` và các sự cố `iN-*`, áp quy tắc của Task 3 (tên thư mục bằng id lab; lab thường trong `labs/mNN/` không được có id dạng `iN-`), kiểm chéo node của check và step thuộc topology của chính sự cố; sự cố thi không vào danh mục lab và route lab trả 404 cho id của nó; `npm run labs:validate` kiểm cả bộ đề; route `GET /api/mocks`; harness `tests/int/labs.int.test.ts` chạy cả sự cố thi như lab thường, lọc bằng `NET_DOJO_HARNESS_MODULE=mock`. Dùng một bộ đề fixture 8 sự cố nhỏ cho test.
Acceptance: - [ ] fixture sai (thiếu tiền tố, module 11, dải chồng, 7 sự cố) báo đúng file và trường - [ ] `GET /api/labs/<id sự cố thi>` trả 404 - [ ] `GET /api/mocks` trả bộ đề theo schema
Verify: - [ ] `npx vitest run apps/api/test/labs-loader apps/api/test/mocks` - [ ] `npm run labs:validate`
Depends on: 3
Write scope (sole owner): `apps/api/src/labs/loader/`, `apps/api/src/cli/labs-validate.ts`, `apps/api/src/routes/mocks.ts`, `apps/api/test/fixtures/mocks/`, `tests/int/labs.int.test.ts`    Off limits: `packages/shared`
Shared interface/resource: `apps/api/src/routes/index.ts` (một dòng đăng ký route; gộp tuần tự)
Review: correctness vòng 1 PASS cho Task 6 (cùng lượt với 7a). Harness `mock` 10 passed. Chưa có mock thật nên `labs:validate` mới in "0 mock(s)".
Status: ACCEPT

### Task 7: Engine thi và route thi
Type: implement    Size: L (chia 7a, 7b khi giao việc)
Covers: AC20, AC21, AC22
Description: 7a: `apps/api/src/exam/` chép từ Kube Dojo, chỉ kiểu `mock`: phiên ghi atomic vào `.data/exam-session.json` (đọc lỗi thì 503 `EXAM_STATE_UNREADABLE`, không ghi đè), đồng hồ ở server, khóa và chấm khi hết giờ hoặc Submit, chấm theo từng check và trọng số; route `POST /api/exam/{start,switch,check,submit,abandon}`, `GET /api/exam/{session,results}` khai `mutating` theo ARCHITECTURE. 7b: Start bài thi xóa sandbox cũ, đặt phiên thi làm chủ sandbox, dựng hợp 8 topology và setup từng sự cố; Check chỉ chấm sự cố đang chọn; khi có phiên thi thì `hints`, `solution`, `start`, `reset` của mọi lab và `DELETE /api/env/sandbox` trả 409 `EXAM_IN_PROGRESS`; Terminal và Topology chỉ nhận node của sự cố đang chọn. Test tích hợp với bộ đề fixture: sửa sự cố 1, chuyển sang 2 rồi về 1, Check sự cố 1 vẫn đạt.
Acceptance: - [ ] unit test engine với đồng hồ giả: hết giờ thì khóa và chấm, tải lại (đọc lại file) giữ nguyên giờ và trạng thái - [ ] test API: mọi route bị cấm trả 409 khi đang thi; registry `mutating` cập nhật - [ ] test tích hợp AC20 (chuyển sự cố không mất phần đã làm) và đo thời gian Start bài thi
Verify: - [ ] `npx vitest run apps/api/test/exam` - [ ] `npm run test:int -- exam` - [ ] review correctness và `sandbox-isolation-reviewer`
Depends on: 3, 6
Write scope (sole owner): `apps/api/src/exam/`, `apps/api/src/routes/exam.ts`, `tests/int/exam.int.test.ts`; sửa hẹp ở `apps/api/src/labs/runtime/`, `apps/api/src/routes/{labs,env,terminal,topology}.ts` để hỏi chủ sandbox    Off limits: `packages/shared`
Shared interface/resource: chủ sandbox (Task 3); Docker của host
Review: 7a correctness vòng 1 BLOCK (B1 hết giờ khi đang giữ khóa trả 409 và timer không thử lại; B2 abandon trong lúc chấm làm phiên sống lại), sửa kèm test hồi quy `apps/api/test/exam-engine-races.test.ts`, vòng 2 PASS. Để sau: `switch()` không kiểm hạn; `startSandbox` không kiểm trùng tên node giữa các lab (loader bảo đảm bằng tiền tố `iN-`).
7t (worker `sb-7t`): correctness PASS vòng 1, follow-up test cho đột biến sống đã thêm, gộp `4c778a1`. 7b: correctness vòng 1 BLOCK (Topology 404 cho sự cố khác), vòng 2 PASS; `sandbox-isolation-reviewer` vòng 1 PASS, follow-up F1–F4 đã làm. Test tích hợp AC20 qua, Start 8 sự cố fixture dưới 7 s.
Status: ACCEPT

### Task 8: Trang Exam và Result
Type: implement    Size: L
Covers: AC23, AC29, AC30, AC31, AC32 (Exam, Result)
Description: Chép `apps/web/src/pages/Exam` và `Result` của Kube Dojo theo `DESIGN.md` mới (bỏ chọn ngôn ngữ và kiểu luyện task): bắt đầu thi có xác nhận nêu sandbox sẽ bị thay, đồng hồ lấy hạn từ server, danh sách 8 sự cố, terminal và Topology theo sự cố đang chọn, Check, Submit có xác nhận, mất kết nối, hết giờ chuyển sang Result; Result hiện điểm từng check, tổng phần trăm, ngưỡng 70%. Khi đang thi, trang lab ẩn hint và lời giải và báo đang thi. Mục Exam trong navigation.
Acceptance: - [ ] e2e với API giả: bắt đầu, chuyển sự cố, Check, Submit, Result; hết giờ; lỗi `EXAM_STATE_UNREADABLE` - [ ] kiểm a11y; dùng được ở 1280 px và 375 px - [ ] tải lại trang giữa bài vẫn hiện đúng giờ còn lại
Verify: - [ ] `npx vitest run apps/web` - [ ] `npm run test:e2e` - [ ] review UI (`impeccable` critique, audit, rồi `ui-ux-checklist`)
Depends on: 3, 4 (e2e dùng API giả nên song song được với Task 6, 7)
Write scope (sole owner): `apps/web/`, `tests/e2e/`    Off limits: `apps/api`, `packages/shared`
Shared interface/resource: hợp đồng thi của Task 3
Status: ACCEPT (worker `sb-web`; review đúng/sai và UI: vòng 1 BLOCK, vòng 2 PASS, `livrables/reviews/2026-12-17-web-exam-r{1,2}.md`; lead thêm `CheckResult.description` ở `d502b29`)

### Checkpoint: sau wave 2
- [ ] chạy app thật với bộ đề fixture: bắt đầu thi, làm sự cố 1 trong terminal, chuyển qua lại, tải lại trang, Submit, xem Result; trong lúc thi hint, lời giải, Reset lab và Delete sandbox bị chặn; host-diff sạch; `verify.sh full` qua

### Wave 3 (nội dung, song song theo module)

### Task 9–15: Lab module 4, 5, 6, 7, 8, 9, 10
Type: implement    Size: M mỗi module
Covers: AC2, AC7, AC12, AC13, AC14 (module 4–10)
Description: Mỗi module một task: `labs/mNN/<id>/` gồm `lab.yaml`, `lesson.md` (tiếng Việt, dẫn nguồn chính thức), `solution.yaml`; 2 lab dựng và 1 lab sự cố, phủ 3 competency của module trong `curriculum/net-devops.yaml`. Gợi ý theo competency: m04 handshake và trạng thái (`ss`), bắt gói (`tcpdump`), sự cố timeout và refused; m05 `dig` và `resolv.conf`, dnsmasq authoritative và chuyển tiếp có cache (đệ quy theo kết quả S4), sự cố TTL hoặc cache; m06 nginx và status/header, CA riêng và chuỗi chứng chỉ, sự cố SNI hoặc mTLS; m07 table/chain/hook, stateful default drop, sự cố rule sai thứ tự (đối chiếu iptables trong bài); m08 reverse proxy L4/L7, health check và `X-Forwarded-For`, sự cố timeout hoặc keep-alive (CDN chỉ trong bài); m09 WireGuard (`wg setconf`), SSH tunnel, sự cố MTU; m10 VPC mô phỏng với subnet public/private và route table, internet gateway và NAT gateway, sự cố security group hoặc bastion, tên trung tính. Lab sự cố chỉ nêu triệu chứng và phương pháp, không nêu lỗi cấy sẵn. Không chép văn bản nguồn (Q1); bài m04 không lặp đoạn ACK sai của nguồn, m07 không gọi iptables mode là "stateless".
Acceptance: - [ ] harness pass cho mọi lab của module, Start dưới 10 s - [ ] test ngân sách regex (Task 1) qua - [ ] `lab-content-reviewer` PASS, báo cáo ở `livrables/reviews/`
Verify: - [ ] `npm run labs:validate` - [ ] `NET_DOJO_HARNESS_MODULE=<n> flock -w 900 /var/tmp/net-dojo-int.lock npm run test:int -- labs` - [ ] `npm run curriculum:coverage -- --modules <n>`
Depends on: 1, 2 (và 5 nếu module cần gói mới)
Write scope (sole owner): `labs/mNN/` của module đó    Off limits: mọi thứ khác
Shared interface/resource: Docker của host (harness tuần tự qua `flock`)
Status: ACCEPT (cả 7 module đã gộp). Theo module:
- m04 ACCEPT (`ee88fcb`; review r1 BLOCK, r2 PASS; harness trên nhánh chính 5/5).
- m06 ACCEPT (`df58499`; r1 BLOCK, r2 PASS; harness 5/5).
- m07 ACCEPT (`76a363e`; r1 BLOCK, r2 PASS).
- m08 ACCEPT (`03fa2e6`; r1 BLOCK, r2 PASS).
- m05 ACCEPT (`da92562`; r1 BLOCK, r2 PASS).
- m10 ACCEPT (r1 BLOCK, r2 BLOCK một lỗi B5; người dùng chọn worker sửa, lead kiểm: `livrables/reviews/2026-12-17-labs-m10-lead-verify.md`).
- m09 ACCEPT (`d32f02f`; r2 BLOCK một lỗi B3, worker sửa, lead kiểm: `livrables/reviews/2026-12-17-labs-m09-lead-verify.md`).

Báo cáo review ở `livrables/reviews/2026-12-16-labs-mNN-rN.md`.

### Task 16: Bộ đề v1, sự cố i1–i4
Type: implement    Size: M
Covers: AC12, AC14, AC20, AC24
Description: `labs/mock/net-mock-1/mock.yaml` (60 phút, 70%, 8 sự cố) và 4 sự cố đầu, mỗi sự cố từ một module khác nhau. Đề xuất phân bổ 8 sự cố: một sự cố cho mỗi module 3–10 (module 1–2 đã được kiểm gián tiếp qua địa chỉ và route trong các sự cố khác); người dùng sửa được. Mỗi sự cố có lời giải và qua harness như lab thường, không trùng lỗi của lab sự cố cùng module. Địa chỉ mà setup hay lời giải thêm ngoài `topology.addresses` cũng phải nằm trong dải của sự cố (loader chỉ kiểm `topology.addresses`; reviewer soát phần còn lại).
Acceptance: - [ ] harness pass cho từng sự cố - [ ] `labs:validate` nhận bộ đề (sự cố i5–i8 dùng chỗ giữ fixture cho tới Task 17) - [ ] `lab-content-reviewer` PASS
Verify: - [ ] `npm run labs:validate` - [ ] `NET_DOJO_HARNESS_MODULE=mock flock -w 900 /var/tmp/net-dojo-int.lock npm run test:int -- labs`
Depends on: 6, 7, và lab module tương ứng (Task 9–15)
Write scope (sole owner): `labs/mock/net-mock-1/` (`mock.yaml`, `i1-*` đến `i4-*`)    Off limits: mọi thứ khác
Shared interface/resource: Docker của host
Status: ACCEPT (worker `sb-i14`; review r1 BLOCK, r2 PASS: `livrables/reviews/2026-12-17-mock-i14-r{1,2}.md`)

### Task 17: Bộ đề v1, sự cố i5–i8 và chạy thử cả bài
Type: implement    Size: M
Covers: AC12, AC14, AC20, AC24
Description: 4 sự cố còn lại; test tích hợp dựng cả 8 sự cố cùng lúc, áp lời giải của từng sự cố, Submit đạt 100%; không áp gì thì đạt 0% (check `atStart: pass` không có điểm).
Acceptance: - [ ] harness pass cho từng sự cố - [ ] cả bài: 100% sau lời giải, Start bài thi trong ngưỡng đo ở Task 7 - [ ] `lab-content-reviewer` PASS
Verify: - [ ] `npm run test:int -- exam labs`
Depends on: 16
Write scope (sole owner): `labs/mock/net-mock-1/` (`i5-*` đến `i8-*`, `mock.yaml` nếu đổi trọng số), `tests/int/exam.int.test.ts` (ca bộ đề thật)    Off limits: mọi thứ khác
Shared interface/resource: Docker của host
Status: ACCEPT (worker `sb-i58`; nội dung r1 BLOCK, r2 PASS; test r1 và r2 PASS: `livrables/reviews/2026-12-17-mock-i58-r{1,2}.md`; lead sửa follow-up F1 của r2 ở `019fc5e`; chạy cả bài với 8 sự cố thật: Start 7,06 s, 100% sau lời giải)

### Checkpoint cuối giai đoạn B
- [x] `verify.sh full` qua (gồm harness mọi lab module 0–10, bộ đề, host-diff, e2e): PASSED tree `e66ca0488b18` (2026-12-17): unit 522, tích hợp 117 qua + 1 skip, e2e 38; harness bộ đề 18/18, test thi 2/2
- [x] `npm run curriculum:coverage -- --modules 0-10` exit 0 (11 module OK)
- [x] chạy app thật một bài thi với bộ đề v1, xem Result (2026-12-17, lead, qua Playwright): Start, Check sự cố 1 (2/4), chuyển sang sự cố 6, Topology, trang lab hiện "An exam is running" và khóa Start, Hint, Solution, Reset; Submit, Result 34,38% Not passed; chỉ thêm container `net-dojo-sandbox`. Không rút giờ: hết giờ đã có test tích hợp và e2e
- [x] review correctness, security, sandbox-isolation, UI trên diff của giai đoạn B; tối đa hai vòng: vòng 1 correctness BLOCK (điểm thi tính cả check `atStart: pass`, sửa 4/8 sự cố vẫn đạt 77%), ba lượt còn lại PASS; người dùng chọn check giữ nền không có điểm; sửa ở `9e3007a`; vòng 2 correctness và UI PASS (`livrables/reviews/2026-12-17-stage-b-r{1,2}.md`)
- [ ] cập nhật `docs/STATUS.md`, change-log, CHANGELOG; người dùng duyệt rồi mới sang giai đoạn C

## AC coverage

AC2 → 9–15 · AC6 → 5 · AC7 → 9–15 · AC9 → 6 · AC12 → 1, 9–17 · AC13 (module 4–10) → 9–15, checkpoint cuối · AC14 → 9–17 · AC20 → 3, 7, 16, 17 · AC21 → 3, 7 · AC22 → 3, 7, 8 · AC23 → 4, 8 · AC24 → 3, 6, 16, 17 · AC29–AC32 (Exam, Result) → 4, 8 · AC33 (route mới) → 3, 6, 7 · AC35 → review cuối (không có host process mới ngoài `exec.ts`).

Ngoài AC của PRD: AC15 của spec gia cố → 1.

Không thuộc B: AC15 của PRD (Q1), AC25–AC27 và module 11–12 (C). AC1, AC3–AC5, AC8, AC10, AC11, AC16–AC19, AC28, AC34 đã đạt ở A; harness và host-diff trong `verify full` giữ chúng không hồi quy.

## Cách chạy

v1.1 thay cách chạy của v1.0 (lead làm hầu hết, worker chỉ cho nội dung). Task, AC và write scope từng task giữ nguyên, trừ Task 7 tách thành 7a, 7t, 7b như dưới đây.

### Ai làm gì

- Lead (Claude, phiên chính): Task 4 (cần `impeccable` và người dùng duyệt), Task 6 (đã có mã, còn review), Task 7a và 7b (chủ sandbox, gate 409, sửa chéo `routes/{labs,env,terminal,topology}.ts`: thuộc ưu tiên an toàn, không giao). Lead viết brief, review, gộp nhánh, chạy `verify.sh full` ở checkpoint, giữ `docs/`, `CHANGELOG.md`, `change-log/`, `AGENTS.md`, `mock.yaml`.
- Worker: Orca worker Antigravity, mỗi task một worker.
  - Lệnh: `orca orchestration worker-start --environment local --agent antigravity --model gemini-4-hydrogen --effort medium --worktree new-child --name sb-<task> --spec-file <brief>`. Id agent và model lấy từ `orca agent models --agent antigravity`.
  - Mỗi worker có worktree và nhánh riêng `sb-<task>`, tách từ `phase4-stage-b`. Worker commit trên nhánh của mình, không push, không gộp nhánh.
  - Tối đa 4 worker chạy cùng lúc. Worker sau bắt đầu khi có chỗ trống.
- Review: provider khác với người viết. Lead chạy subagent Claude: `lab-content-reviewer` cho lab, `reviewer` (correctness) cho mã, `impeccable` critique/audit và `ui-ux-checklist` cho Task 8. Lỗi cần sửa gửi lại đúng worker đó bằng `orca orchestration send --to dispatch:<id>`. Tối đa hai vòng sửa, sau đó báo người dùng.

### Danh sách worker

| Worker | Task | Bắt đầu khi | Write scope | Worker tự verify |
|---|---|---|---|---|
| `sb-7t` | 7t: unit test engine và route thi | L1 xong | `apps/api/test/exam-*.test.ts` | `npx vitest run apps/api/test/exam` |
| `sb-m04` … `sb-m10` | 9–15 (một module một worker) | D-B1 đã commit vào `AGENTS.md`; không chờ L1 hay wave 2 | `labs/mNN/` của module đó | `npm run labs:validate`, `npx vitest run apps/api/test/lab-regex-budget.test.ts`, harness của module, `npm run curriculum:coverage -- --modules <n>` |
| `sb-web` | 8 | `DESIGN.md` được duyệt (Task 4) | `apps/web/`, `tests/e2e/` | `npx vitest run apps/web`, `npm run test:e2e` |
| `sb-i14` | 16 (i1–i4) | Task 7 đã gộp; lab m03–m06 đã gộp | `labs/mock/net-mock-1/i1-*` … `i4-*` | `npm run labs:validate`, harness `mock` |
| `sb-i58` | 17 (i5–i8 và ca cả bài) | Task 7 đã gộp; lab m07–m10 đã gộp | `labs/mock/net-mock-1/i5-*` … `i8-*`, `tests/int/exam.int.test.ts` (ca bộ đề thật) | harness `mock`, `npm run test:int -- exam` qua `flock` |

Task 7 tách:
- 7a (lead): `apps/api/src/exam/`, `routes/exam.ts`, đăng ký route.
- 7t (worker): viết test theo các ca ở mục Next của `HANDOFF.md` và AC của Task 7, không sửa `apps/api/src`. Lỗi tìm thấy trong engine ghi vào báo cáo để lead sửa. Test do một agent khác viết cũng là một góc nhìn độc lập.
- 7b (lead): gate, chủ sandbox, `resume()` lúc khởi động, test tích hợp `tests/int/exam.int.test.ts` (AC20).

### Thứ tự

1. L1 (lead):
   - Review correctness Task 6 và Task 7a.
   - Chạy `verify changed`, rồi commit trên `phase4-stage-b`. Worker tách nhánh từ commit này.
2. Đợt 1 (4 worker): `sb-m04`, `sb-m05`, `sb-m06` chạy ngay khi D-B1 đã commit; `sb-7t` khi L1 xong. Lead làm L1 rồi 7b song song.
3. Đợt 2: `sb-m07`, `sb-m08`, `sb-m09`, `sb-m10`, chạy khi đợt 1 trả chỗ trống. Lead làm Task 4 và chờ người dùng duyệt `DESIGN.md`.
4. Đợt 3: `sb-web`, khi `DESIGN.md` đã duyệt và có chỗ trống.
5. Đợt 4: trước đợt này lead ghi `labs/mock/net-mock-1/mock.yaml` (8 id sự cố, trọng số) cùng 8 thư mục chỗ giữ hợp lệ theo dải địa chỉ dưới đây, để `labs:validate` qua trong lúc hai worker viết song song. Rồi `sb-i14` và `sb-i58` chạy song song, khi điều kiện trong bảng đủ.
6. Checkpoint sau wave 2 và checkpoint cuối giai đoạn B: lead làm, như các mục checkpoint ở trên.

Gộp nhánh: lead gộp `--no-ff` vào `phase4-stage-b` theo thứ tự WORKTREE.md (API trước, rồi web và lab). Sau mỗi lần gộp, lead chạy lại harness của module đó, rồi xóa worktree và nhánh của worker. Lab không đụng mã nên gộp được ngay khi review PASS, không chờ nhau.

### Dải địa chỉ của bộ đề v1 (chốt trước để 2 worker viết song song)

Sự cố `iN` (N = 1…8) lấy từ module N+2 (i1 = m03 … i8 = m10). Mỗi sự cố dùng:
- mạng nội bộ `10.<N>0.0.0/16`: `10.10.0.0/16`, `10.20.0.0/16`, … `10.80.0.0/16`;
- "Internet giả" `198.51.100.<32·(N−1)>/27`: i1 dùng `.0/27`, i8 dùng `.224/27`;
- IPv6 `2001:db8:<N>::/48`.

Không sự cố nào dùng `192.0.2.0/24` hay `203.0.113.0/24`; hai dải này để cho lab module. Địa chỉ mà setup hay lời giải thêm vào cũng phải nằm trong dải của sự cố.

### Quy tắc trong mọi brief worker

- Brief tự đủ: task và AC (dẫn plan này và số task), write scope, lệnh verify, nội dung cần nộp.
- Worker đọc `AGENTS.md`, `MAP.md` và file `context/` liên quan. Lab tham khảo: `labs/m03/`.
- Dòng cuối brief: `Placement: this machine (local), the user named it.`
- Lần đầu trong worktree, worker chạy `npm ci && npm run build`. Mỗi worktree có `.data/` riêng.
- Docker dùng chung:
  - Mọi lệnh chạy test tích hợp có dạng `flock -w 3600 /var/tmp/net-dojo-int.lock …`. Chờ đến 3600 s vì có 4 worker xếp hàng.
  - Worker không chạy `verify.sh full`: lệnh này chạy `test:int` không qua `flock`. Worker chạy `bash scripts/verify.sh changed`, cộng harness qua `flock`.
  - Worker không gọi `docker rm`, `docker prune`, `sudo` hay `modprobe`, và không động vào container nào không do harness tạo.
- Nội dung:
  - Bài giảng tiếng Việt, dẫn trang chính thức đã dùng.
  - Không chép văn bản từ `sources/` (Q1).
  - Lab sự cố chỉ nêu triệu chứng, không nêu lỗi đã cấy.
  - Check không phụ thuộc Internet thật.
  - Theo D-B1: không dùng `tc netem`, không dùng `nft log`.
- Báo cáo `worker_done` gồm:
  - commit trên nhánh;
  - từng lệnh verify kèm kết quả;
  - thời gian Start của từng lab;
  - đoạn đề xuất cho `CHANGELOG.md` và `docs/` (lead quyết có ghi hay không);
  - việc làm dở hoặc lỗi gặp ngoài scope.
- Cần đổi gì ngoài write scope, hoặc gặp câu hỏi không tự quyết được: hỏi lead bằng `ask`, không tự sửa.

### Quyết định đã duyệt cùng v1.1 (người dùng, 2026-12-16)

- D-B1: module kernel của host. Chỉ chấp nhận `wireguard` (module 9 cần, đã biết từ S1). Lab tạo timeout bằng nft drop, không dùng `tc netem`. Lab quan sát gói bằng counter hoặc `nft monitor trace`, không dùng `nft log`. Đã ghi vào Traps của `AGENTS.md`.
- D-B2: không thêm `unbound`, bỏ Task 5. Bài DNS dạy đệ quy bằng lý thuyết cộng với `dig` trên dnsmasq, theo đúng vai trò của dnsmasq (S4).
- D-B3: worker dùng Antigravity `gemini-4-hydrogen`, effort `medium`, tối đa 4 worker cùng lúc. Tổng cộng 11 worker: 7t, m04–m10, web, i14, i58.

## Risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Profile AppArmor của host gắn vào `tcpdump` (hoặc binary khác) trong sandbox | Không bắt gói được, module 4 không chấm được | Task 2 thử trước; đường thay thế: ghi pcap vào thư mục profile cho phép, hoặc chấm bằng `ss` và counter |
| Host thiếu module `sch_netem`, hoặc lab WireGuard làm kernel host nạp module `wireguard` | Lab timeout không dựng được; nạp module là thay đổi trạng thái host | Task 2 xác minh; không dùng netem nếu thiếu (tạo timeout bằng rule drop); module `wireguard` đã biết từ S1, ghi rõ trong bài và báo người dùng |
| dnsmasq không phải resolver đệ quy thật | Bài DNS sai so với thực tế | Bài nói đúng vai trò của dnsmasq; S4 quyết có thêm `unbound` hay dạy đệ quy bằng `dig +trace` trên root cục bộ |
| `TIME_WAIT` kéo dài 60 s cố định | Check chờ lâu hoặc chập chờn | Check đọc trạng thái ngay sau thao tác, không chờ hết hạn |
| Start bài thi với 8 topology quá chậm | Người học chờ lâu, request quá hạn | Đo trong Task 7; dựng song song theo sự cố hoặc chạy bằng job có tiến trình nếu quá 30 s |
| Sự cố thi để lộ đáp án qua bài giảng hoặc tên node | Bài thi không đo được gì | Sự cố thi chỉ nêu triệu chứng; `lab-content-reviewer` soát |
| Worker Antigravity vi phạm invariant hoặc viết check pass nhầm | Ưu tiên số 1 và số 2 | Write scope của worker chỉ là dữ liệu lab hoặc test; lab chạy trong sandbox D12; `lab-content-reviewer` (Claude) soát mọi lab; harness kiểm Check fail lúc đầu và pass sau lời giải |
| 4 worker cùng cần Docker | Harness chờ lâu, timeout `flock` | `flock -w 3600`; worker không chạy `verify full`; lead chạy `full` một mình ở checkpoint |
| Hai worker bộ đề đặt địa chỉ chồng nhau | Loader từ chối bộ đề | Dải địa chỉ chốt trước trong mục "Cách chạy"; lead viết `mock.yaml` |
| Check pass nhầm ở lab mới | Chấm sai (ưu tiên số 2) | Harness kiểm từng check lúc Start và sau 30 s; test ngân sách regex; review nội dung |

## Open questions

- Q1 (PRD): giấy phép giáo trình nguồn. Mặc định: viết mới, không chép văn bản.
- Phân bổ 8 sự cố của bộ đề v1: đề xuất mỗi module 3–10 một sự cố. Người dùng sửa ở lúc duyệt plan hoặc trước Task 16.
- Thêm gói cho image sandbox: chờ kết quả S4 (checkpoint wave 1).
