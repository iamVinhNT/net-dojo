# Spec: Giai đoạn C (dind, kind, module 11–12, follow-up còn mở)

Doc: NETDOJO-SPC-003    Version: v1    Updated: 2026-12-17 20:26 +0700
Status: approved    Type: spec    Owner: lead (Claude)    Approved by: người dùng, 2026-12-17 (duyệt v0.1 không sửa, kèm mặc định của OQ1–OQ4)

Căn cứ:
- PRD `docs/PRD.md` (NETDOJO-PRD-001 v5): AC25–AC27, cùng phần của AC6, AC7, AC10, AC12–AC14, AC22, AC30, AC34 dành cho dind và kind.
- `docs/ARCHITECTURE.md`: D3, D5, D7, D8 và các mục "net-dojo-dind", "net-dojo-workstation + kind", "Reset của dind".
- Design `docs/specs/2026-12-15-net-dojo-design.md`: mục 7.3, 7.4 và bảng module 11–12.

Spec này không lặp lại các quyết định đó. Khi spec và PRD lệch nhau thì PRD thắng, và lead báo lại người dùng.

## Problem

Giai đoạn A và B đã xong, đã gộp vào `main` và push (`9f8d119`). App có 31 lab của module 0–10 và bài thi thử. Còn thiếu:
- Module 11 (Docker networking) và module 12 (Kubernetes networking), gồm môi trường `net-dojo-dind`, cluster kind `net-dojo-k8s`, workstation và loại check `resource`.
- API `/api/env` mới chỉ phục vụ `sandbox`. Với `dind` và `k8s`, `GET` trả `absent` và `DELETE` trả 404.
- PRD Outcome 2 đòi ít nhất 37 lab, nên còn thiếu ít nhất 6.
- Các follow-up từ review A và B:
  - test host-diff chưa báo khi app tạo network không mang tiền tố `net-dojo-` (D7);
  - kind chưa có `DOCKER_HOST` mặc định;
  - `ExamGatedControl` chưa có tên truy cập;
  - tên sự cố dài trên trang Result chưa có `title`;
  - 3 regex của m03 còn chạy bậc hai, mất 46–110 ms trên 64 KiB;
  - luật lint chưa bắt được spread và options truyền qua biến khi gọi tiến trình.

## Outcomes

1. Người học làm được module 11 và module 12 hoàn toàn trong app: đọc bài, mở terminal, Check, Reset. Module 12 có thêm bảng xem rule kube-proxy trên node kind.
2. Lộ trình đủ 13 module và ít nhất 37 lab. Lệnh coverage cho module 0–12 trả exit 0.
3. dind và kind chỉ tạo, sửa, xóa tài nguyên `net-dojo-*`. Host, `~/.kube/config`, Kube Dojo và network `kind` không đổi.
4. Các follow-up kể ở Problem đều được đóng.
5. Công việc chạy song song bằng Orca worker như mục Constraints. Mỗi worker chỉ verify phần mình đổi. Lead chạy `verify full` một lần ở cuối.

## Non-goals

- Bài thi có sự cố Docker hay Kubernetes. Design 7.5 và AC24 giữ bài thi v1 ở module 1–10.
- Shell tương tác vào node kind (D3).
- Q-BH1: PID namespace và `/srv/lab` riêng cho từng sự cố. Việc này cần thiết kế lại `node-shell`, nên để sau.
- AC15 của PRD (ghi nguồn văn bản lấy từ giáo trình): vẫn chờ Q1. Lesson module 11–12 viết mới, không chép văn bản nguồn.
- Nhiều phiên bản Kubernetes, CNI khác kindnet, hoặc Calico (kindnet đã thực thi NetworkPolicy).
- Chạy dind và kind trên Docker rootless hay cgroup v1. Preflight hiện có đã báo lỗi cho các trường hợp đó.

## Constraints

- Mọi invariant trong `AGENTS.md` vẫn giữ. Riêng giai đoạn này:
  - dind và node kind là container privileged duy nhất (D8);
  - mọi lệnh kind và kubectl đều mang `--kubeconfig .data/kubeconfig`;
  - mọi lệnh dọn bên trong dind có dạng `docker exec net-dojo-dind docker ...`, không bao giờ `prune`;
  - kind chỉ dùng network `net-dojo-kind`.
- Phiên bản ghim:
  - `docker:29-dind` theo digest;
  - kind v0.33.0;
  - `kindest/node:v1.37.0@sha256:a1ed56cf…` (S3);
  - kubectl khớp minor 1.37;
  - ttyd 1.7.7 tĩnh, cùng sha256 với image sandbox.
  
  Binary ghim sha256 trong `versions/tools.lock.json`, cài vào `.data/bin/`, chép cách làm của Kube Dojo `ce7085b` (D6).
- Thêm dependency npm hoặc đổi image sandbox: hỏi người dùng trước.
- Lab chạy offline sau lần tải image đầu (AC7). Image mà lab module 11–12 dùng được ghim digest và nạp sẵn: vào dind bằng `docker save | docker exec -i net-dojo-dind docker load`, vào node kind theo D5.
- Test tích hợp dùng tên riêng: `net-dojo-test-dind-<run>` cho dind, cluster `net-dojo-test-k8s-<run>` cho kind. Test có kind hoặc dind chạy tuần tự qua một khóa `flock` chung. Một lượt test dùng chung một cluster (global setup), không tạo cluster cho từng lab.
- Máy 8 GB RAM vẫn phải chạy được: sandbox, dind và cluster 3 node không cần chạy cùng lúc. App không tự xóa môi trường mà người dùng chưa bấm Delete.

### Cách chạy song song (người dùng chọn 2026-12-17)

- Worker: Orca worker Antigravity, model `gemini-4-hydrogen`, effort `medium`. Mỗi task có một worker, một worktree `--worktree new-child` và một nhánh riêng tách từ `main` (hoặc từ nhánh tích hợp của giai đoạn C nếu plan chọn như vậy).
- Lead (Claude) giữ việc thuộc ưu tiên an toàn:
  - runner Docker, các hàm tạo và xóa dind và kind;
  - schema dùng chung trong `packages/shared`;
  - gate thi;
  - `docs/`, `AGENTS.md`, `CHANGELOG.md`, `change-log/`.
  
  Lead viết brief, gộp nhánh, chạy review và chạy `verify full` ở cuối. Worker không sửa file ngoài write scope trong brief.
- Mỗi worker chỉ verify phần mình đổi:
  - `~/.agents/bin/verify-receipt run changed -- bash scripts/verify.sh changed`;
  - cộng test tích hợp đã lọc theo phần đổi, nếu task có test tích hợp. Ví dụ: `NET_DOJO_HARNESS_MODULE=11 npm run test:int -- labs`, hoặc chỉ file `*.int.test.ts` mà task thêm hay sửa.
  
  Worker không chạy `verify full`.
- Sau khi gộp hay bỏ một worker, lead dọn:
  - worktree và nhánh của worker;
  - container, volume, network và cluster mang tên test của worker;
  - file khóa của worker.
  
  Theo mục Cleanup trong `WORKTREE.md`. Worktree chưa gộp không bị xóa khi chưa hỏi người dùng.
- Số worker chạy cùng lúc tính theo tài nguyên đo ngay trước mỗi lần start, bằng `free -b`, `nproc` và `/proc/loadavg`:
  - `RAM_free` = `MemAvailable` − 4 GiB để dành cho host − tổng `test_RAM` của các task đang chạy test có Docker. Mỗi worker tính 1,5 GiB cho agent và unit test. `test_RAM` = 3 GiB khi task chạy kind, 1 GiB khi task chạy dind, 0 cho các task khác.
  - `CPU_free` = `nproc` − `load1`. Mỗi worker tính 2 CPU.
  - Số worker = min(4, floor(`RAM_free` / 1,5 GiB), floor(`CPU_free` / 2)). Lead start worker mới chỉ khi số này lớn hơn số worker đang chạy.
  - Ví dụ: đo lúc 20:18 ngày 2026-12-17 được 22 CPU, load 4,4, `MemAvailable` 18 GiB, cluster Kube Dojo đang chạy. Kết quả là 4 worker; nếu một task chạy kind thì còn 4 hay ít hơn tùy lần đo sau.

## Commands

- Verify theo tier: `~/.agents/bin/verify-receipt run <fast|changed|full> -- bash scripts/verify.sh <tier>`.
- Lab: `npm run labs:validate`; `npm run curriculum:coverage`; `NET_DOJO_HARNESS_MODULE=<n> npm run test:int -- labs` (chạy sau `npm run build`).
- Web: `npx vitest run apps/web`; `npm run test:e2e`.

## Touch points

- API:
  - `apps/api/src/env/` thêm `dind.ts`, `k8s.ts`, `workstation.ts`;
  - `apps/api/src/tools/` (installer, resolver, chép từ Kube Dojo);
  - `apps/api/src/jobs/` (job nền, SSE);
  - `apps/api/src/docker/` (tên được phép);
  - `apps/api/src/labs/{loader,evaluator,runtime}/`;
  - `apps/api/src/terminal/session-manager.ts`;
  - `apps/api/src/routes/{env,terminal,labs,topology}.ts`.
- Shared: `packages/shared/src/` (`lab.ts`: đích của step và check theo env, check `resource`; `api.ts`: trạng thái env, job; `terminal-api.ts`).
- Image và công cụ: `images/workstation/` (chép từ Kube Dojo `workstation/`); `versions/tools.lock.json`; danh sách image ghim cho dind và kind.
- Web:
  - `apps/web/src/pages/Environment/`;
  - `apps/web/src/components/{terminal,lab,topology}/`;
  - `ExamGatedControl`;
  - `apps/web/src/pages/Result/`.
- Lab: `labs/m11/`, `labs/m12/`, `labs/m03/` (regex).
- Test:
  - `tests/int/` thêm `dind-env.int.test.ts`, `k8s-env.int.test.ts`;
  - sửa `host-diff.int.test.ts`, `docker-decoy.int.test.ts`, `labs.int.test.ts`;
  - `tests/e2e/`;
  - `tests/unit/` (luật lint).
- Tài liệu (lead): `docs/ARCHITECTURE.md` lên v6 (đích step và check theo env, route xem node, job), `MAP.md`, `CHANGELOG.md`, `change-log/`.

## Boundaries

- Always:
  - Mỗi lần sửa lỗi phải có test fail trước khi sửa và pass sau khi sửa.
  - Worker chỉ verify phần mình đổi. Lead chạy `verify full` một lần ở cuối.
  - Review do provider khác người viết làm: lead chạy subagent Claude (`reviewer`, `sandbox-isolation-reviewer`, `lab-content-reviewer`). Tối đa hai vòng sửa cho mỗi task.
- Ask first:
  - đổi PRD hay design;
  - thêm dependency;
  - đổi image sandbox;
  - dùng thêm image ngoài danh sách ghim;
  - ngoại lệ AC7 cho module 12 nếu D5 thất bại.
- Never:
  - push, gộp vào `main` khi người dùng chưa đồng ý;
  - đụng `kube-dojo-*`, network `kind`, `~/.kube/config`;
  - gọi `docker system prune` hay `docker volume prune` trên host;
  - cho test đụng `net-dojo-sandbox`, `net-dojo-dind` hay `net-dojo-k8s` thật.

## Acceptance criteria

Môi trường dind (PRD AC25, AC6, AC7):
- AC1: Tạo dind sinh đúng các tài nguyên sau:
  - container `net-dojo-dind` từ `docker:29-dind` ghim digest, `--privileged`;
  - volume `net-dojo-dind-cache` mount ở `/var/lib/docker`;
  - network riêng `net-dojo-dind-net`, tạo `--internal`.
  
  Container không mount Docker socket, không mount thư mục host và không dùng `--network host`. — verify: test tích hợp đọc `docker inspect` (`Privileged`, `Mounts`, `NetworkMode`, `Image`).
- AC2: Chạy `docker ps -a` và `docker network ls` trong terminal dind chỉ thấy tài nguyên bên trong dind: không thấy container mồi hay container nào của host. Container tạo bên trong dind không xuất hiện trong `docker ps -a` của host. — verify: test tích hợp so hai danh sách.
- AC3: Reset một lab module 11:
  - xóa mọi container và network do người dùng tạo bên trong dind, chỉ bằng `docker exec <dind> docker rm -f <id...>` và `docker exec <dind> docker network rm <name...>`;
  - giữ nguyên danh sách image.
  
  Không argv nào trên host chứa `prune`. — verify: test tích hợp so `docker images` trước và sau Reset; unit test argv của runner.
- AC4: Lần tạo dind đầu tiên nạp mọi image trong danh sách ghim của module 11 vào cache. Nếu nạp lỗi, dind ở trạng thái `error` kèm tên image, và Start lab module 11 trả lỗi rõ ràng, không treo. Có cache rồi thì lần tạo sau không nạp lại. — verify: test tích hợp, gồm một image giả không có trên host.
- AC5: Trước khi `docker cp` ttyd vào dind, API kiểm sha256 của ttyd. Nếu sha256 sai, không có container hay phiên nào được tạo và API trả mã lỗi riêng. — verify: unit test với file sai hash.

Môi trường k8s (PRD AC26, AC27, AC6, AC7):
- AC6: `POST /api/env/k8s` chạy một job nền:
  - tạo network `net-dojo-kind` nếu chưa có;
  - chạy `kind create cluster --name net-dojo-k8s` với 1 control-plane, 2 worker và node image ghim, đặt `KIND_EXPERIMENTAL_DOCKER_NETWORK=net-dojo-kind`;
  - tạo workstation.
  
  Tiến trình và log đi qua SSE. Gọi `POST` lần hai khi job đang chạy thì không tạo job mới; API trả 409 kèm id của job đang chạy. — verify: unit test job; test tích hợp tạo cluster test.
- AC7: Lệnh kind và kubectl:
  - mọi argv đều có `--kubeconfig <.data/kubeconfig>`;
  - `~/.kube/config` không đổi nội dung và mtime qua tạo cluster, Start, Check, Reset lab và Delete; nếu file chưa có thì vẫn không có;
  - kind chạy với `DOCKER_HOST` lấy từ endpoint của context `default`, kể cả khi `DOCKER_CONTEXT` hoặc context hiện tại của người dùng trỏ chỗ khác.
  
  — verify: unit test argv và env; test tích hợp kiểm `~/.kube/config`.
- AC8: Workstation `net-dojo-workstation`:
  - image dựng cục bộ từ bản chép của Kube Dojo `ce7085b`;
  - chạy non-root, không privileged;
  - nối vào network `net-dojo-kind`;
  - chỉ mount `.data/kubeconfig`, ở chế độ chỉ đọc.
  
  — verify: test tích hợp đọc `docker inspect`.
- AC9: Image mà lab module 12 dùng được nạp vào mọi node bằng `ctr -n k8s.io images import` (D5) trước khi lab đầu tiên Start. Manifest của lab dùng `imagePullPolicy: Never` hoặc digest đã nạp. Khi `net-dojo-kind` không có đường ra Internet, harness module 12 vẫn qua. — verify: test tích hợp. Nếu D5 không chạy được trên Docker 29, lead dừng việc này và hỏi người dùng (xem Open questions).
- AC10: `DELETE /api/env/k8s` xóa đúng ba thứ: cluster `net-dojo-k8s` bằng `kind delete cluster --name net-dojo-k8s --kubeconfig …`, workstation, và network `net-dojo-kind`. `DELETE /api/env/dind` xóa container `net-dojo-dind`, network `net-dojo-dind-net` và volume cache. Cluster `kube-dojo-*`, network `kind` và container mồi vẫn còn. — verify: test tích hợp có container mồi và network mồi `kind-decoy-<run>`.

Lab, check và thi (PRD AC9–AC12, AC22):
- AC11: Lab có `env: dind` hoặc `env: k8s` không khai topology. Mỗi step và check exec nêu một đích:
  - `dind` chạy argv bằng `docker exec net-dojo-dind`;
  - `workstation` chạy argv trong workstation dưới user non-root.
  
  Đích không thuộc env của lab bị từ chối khi nạp, kèm tên file và trường lỗi. — verify: `labs:validate` trên fixture sai; unit test loader.
- AC12: Loại check `resource` (chép từ Kube Dojo `ce7085b`):
  - đọc object Kubernetes bằng kubectl trong workstation, `-o json`;
  - hỗ trợ `jsonpath` với `equals`, `matches`, `exists`, `absent`;
  - chỉ hợp lệ trong lab `env: k8s`; ở env khác, loader từ chối.
  
  — verify: unit test evaluator cho từng assertion và cho trường hợp bị từ chối.
- AC13: Mỗi lab module 12 chỉ làm việc trong namespace khai trong `lab.yaml`, tên có tiền tố `lab-`. Reset xóa rồi tạo lại đúng các namespace đó, không xóa cluster, và không đụng `kube-system`, `default` hay namespace của lab khác. — verify: test tích hợp so danh sách namespace và object của `kube-system` trước và sau Reset.
- AC14: Khi một phiên thi đang `active`, các thao tác sau trả 409, giống AC22 của PRD:
  - `POST /api/env/k8s`;
  - `DELETE /api/env/dind` và `DELETE /api/env/k8s`;
  - Start một lab `dind` hoặc `k8s`.
  
  — verify: unit test route.

Terminal và bảng xem node (PRD AC16, AC17, AC27):
- AC15: Thanh chọn đích của terminal:
  - lab module 11: đúng một đích `dind`, shell `sh`;
  - lab module 12: đích `workstation`, cộng mỗi node của cluster một mục "view", lấy từ `kind get nodes` và lọc theo tiền tố `net-dojo-k8s-`.
  
  Quy tắc token, Origin và loopback giữ như AC17 của PRD. — verify: test tích hợp WebSocket cho dind và workstation; e2e trên fake API.
- AC16: Bảng xem node gọi `GET /api/env/k8s/nodes/:node/views/:view`:
  - `view` thuộc `{nft-ruleset, iptables-save, ip-route, conntrack}`, mỗi giá trị ánh xạ một argv cố định;
  - `node` khớp `^net-dojo-k8s-(control-plane|worker[0-9]*)$` và đang tồn tại;
  - node sai mẫu trả 400, node không tồn tại trả 404;
  - output cắt ở 256 KiB, kèm cờ `truncated`.
  
  Route là `GET`, có `mutating: false`. Không route nào mở shell vào node kind. — verify: unit test route và registry; test tích hợp xem `nft-ruleset` trên node có Service thì thấy bảng `kube-proxy`.

Web (PRD AC29–AC31):
- AC17: Trang Environment hiện trạng thái của `sandbox`, `dind` và `k8s` (`absent`, `creating`, `running`, `error`).
  - Nút Create cluster hiện tiến trình và log chạy theo thời gian thực.
  - Delete dind và Delete cluster hỏi xác nhận, nêu đúng các tài nguyên ở AC10.
  - Mỗi env có trạng thái rỗng, đang tải và lỗi; mỗi lỗi nói cách xử lý.
  
  — verify: e2e trên fake API, có kiểm a11y.
- AC18: Trang lab module 11–12:
  - hiện đích terminal và bảng xem node theo AC15;
  - panel Topology hiện "This lab has no network topology", không hiện lỗi;
  - khi env chưa sẵn sàng (cluster chưa có), nút Start dẫn tới trang Environment thay vì báo lỗi chung.
  
  — verify: e2e trên fake API.

Nội dung (PRD AC12–AC14):
- AC19: Module 11 có ít nhất 3 lab (2 dựng, 1 sự cố), phủ cả 3 competency của module. Module 12 có ít nhất 4 lab (3 dựng, 1 sự cố), phủ cả 4 competency. Toàn khóa có ít nhất 37 lab. — verify: `npm run curriculum:coverage` cho module 0–12 trả exit 0.
- AC20: Mọi lab module 11–12 đều qua harness:
  - chưa làm thì Check fail;
  - áp lời giải thì pass;
  - Reset khôi phục trạng thái đầu;
  - với lab sự cố, lỗi tái hiện ngay lúc Start.
  
  — verify: `NET_DOJO_HARNESS_MODULE=11` và `=12 npm run test:int -- labs`, exit 0.
- AC21: Mỗi lesson module 11–12:
  - viết bằng tiếng Việt;
  - dẫn trang nguồn chính thức (docs.docker.com, kubernetes.io, kind.sigs.k8s.io, gateway-api.sigs.k8s.io, nftables wiki);
  - qua `lab-content-reviewer` với kết quả PASS, tối đa hai vòng;
  - không chứa lỗi đã liệt kê trong `context/source-a-to-z.md` (Weave, "ingress-nginx phổ biến nhất", iptables mode "stateless").
  
  — verify: báo cáo trong `livrables/reviews/`; grep các câu sai.

Cô lập và test (PRD AC4–AC6, AC34):
- AC22: Test `docker inspect` của AC6 trong PRD phủ thêm dind, workstation và các node kind:
  - chỉ `net-dojo-dind` (và `net-dojo-test-dind-*`) cùng node `net-dojo-k8s-*` (và `net-dojo-test-k8s-*`) có `Privileged: true`.
  
  Test host-diff:
  - báo lỗi khi trong lúc test xuất hiện một network Docker mới không mang tiền tố `net-dojo-` (follow-up D7);
  - route và link của host không đổi qua tạo và xóa cluster, sau khi lọc bridge của `net-dojo-*`.
  
  — verify: test tích hợp, kèm một ca giả tạo network `kind-decoy-<run>` để chứng minh test báo lỗi.
- AC23: Chạy cùng Kube Dojo: khi cluster `kube-dojo-*` đang chạy, tạo sandbox, dind và `net-dojo-k8s`, rồi xóa cả ba. Trước và sau, danh sách container, network và cluster của Kube Dojo giống nhau, và các cổng không trùng. — verify: observation do lead ghi vào plan, kèm output `docker ps` và `kind get clusters` trước và sau.

Follow-up:
- AC24: Phần tử bọc nút bị khóa trong `ExamGatedControl` có tên truy cập nêu lý do khóa. Tên sự cố dài trên trang Result có `title` chứa tên đầy đủ. — verify: unit test web (`getByRole` theo tên, thuộc tính `title`).
- AC25: 3 regex m03 (`nat-conntrack-incident` dòng 120 và 135, `dnat-port-forward` dòng 97) chạy dưới 10 ms trên đầu vào xấu 64 KiB. Harness m03 vẫn qua. — verify: `lab-regex-budget.test.ts` thêm ngưỡng 10 ms cho các regex này; `NET_DOJO_HARNESS_MODULE=3 npm run test:int -- labs`.
- AC26: Luật ESLint báo lỗi ở bất kỳ đâu trong `apps/api/src` (kể cả `exec.ts`) khi:
  - lời gọi `spawn` nhận options không phải object literal;
  - lời gọi `spawn` nhận spread trong mảng argv hoặc trong options mà không qua hàm kiểm của `exec.ts`.
  
  `exec.ts` hiện có vẫn qua lint. — verify: unit test luật lint trong `tests/unit/` với fixture vi phạm và fixture hợp lệ.

## Open questions

- OQ1: D5 (`ctr images import`) chưa được kiểm trên Docker 29. Chủ: lead kiểm ngay ở task đầu của luồng k8s. Mặc định: nếu D5 lỗi, lead dừng và hỏi người dùng giữa hai lựa chọn: cho module 12 cần mạng lúc tạo cluster (ghi ngoại lệ vào AC7 của PRD), hoặc tìm cách nạp khác. Chặn: AC9, AC20 cho module 12.
- OQ2: Lab Gateway API cần một controller. Chủ: lead, sau khi đọc trang chính thức gateway-api.sigs.k8s.io. Mặc định:
  - Envoy Gateway ghim digest, nạp offline;
  - nếu tổng image thêm quá 1 GiB, hoặc cluster cộng controller dùng quá 6 GiB RAM, lab chỉ dạy NetworkPolicy, còn Gateway API chỉ có phần đọc CRD và manifest, không có data plane.
  
  Chặn: một lab của competency `net.12.ingress-gateway-netpol`.
- OQ3: Khi người dùng Start lab module 12 trong lúc dind đang chạy (hoặc ngược lại), app có tự dừng env kia để tiết kiệm RAM không. Chủ: người dùng. Mặc định: không tự dừng; trang Environment hiện RAM ước tính của từng env và gợi ý Delete. Chặn: không chặn.
- OQ4: Phạm vi follow-up. Mặc định: làm AC24–AC26 trong giai đoạn này, để Q-BH1 lại sau. Chủ: người dùng. Chặn: không chặn.

## Decisions

- 2026-12-17 — Người dùng chọn chạy song song bằng Orca worker Antigravity `gemini-4-hydrogen`, effort `medium`; mỗi task chỉ verify phần đổi; dọn worktree sau khi xong; số worker tính theo CPU và RAM — ghi ở Constraints.
- 2026-12-17 — Bỏ follow-up đối chứng ipvlan l3 khỏi danh sách: đã sửa trong gia cố B (AC14 của NETDOJO-SPC-002).
- 2026-12-17 — Người dùng duyệt spec v0.1 không sửa, chấp nhận mặc định của OQ1–OQ4 → v1 approved.
- 2026-12-17 — Làm rõ kỹ thuật khi làm T1, không đổi hành vi người học thấy: regex node của AC16 trong mã là `KindNodeName` (nhận thêm node của cluster test `net-dojo-test-k8s-<run>`, số worker tối đa 2 chữ số); 409 `JOB_RUNNING` của AC6 mang `jobId` trong `error.jobId`; check `resource` trên kind có namespace phải nêu namespace của lab (C-D2).
