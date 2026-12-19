# Spec: Gia cố cuối giai đoạn C (sửa mọi follow-up còn mở)

Doc: NETDOJO-SPC-005    Version: v2    Updated: 2026-12-19 16:25 +0700
Status: approved    Type: spec    Owner: lead (Claude)    Approved by: người dùng, 2026-12-19 ("fix hết": sửa mọi follow-up còn mở của giai đoạn C trước khi gộp vào `main`)

Căn cứ: follow-up trong mục Status của T2–T17 (`docs/plans/2026-12-17-phase4-stage-c.md`), báo cáo review T17 vòng 1–2 và `livrables/reviews/2026-12-19-labs-m11-m12-ac21.md`. Spec giai đoạn C (`docs/specs/2026-12-17-phase4-stage-c.md`) vẫn có hiệu lực; spec này chỉ thêm việc.

## Problem

Giai đoạn C đã qua review, nhưng còn khoảng 50 follow-up nhỏ: lỗ hổng test, rủi ro mất cluster của người học, chữ UI lệch trạng thái, check và hint của lab m11/m12 lỏng hoặc lộ đáp án. Người dùng muốn sửa hết trước khi gộp.

## Non-goals

- Không đổi id lab hay competency id (tiến độ đã lưu dùng id). Chỉ đổi `title`, `description`, hint, lesson.
- Không thêm lab, không đổi spec giai đoạn D.
- Không gỡ các giới hạn người dùng đã chấp nhận: credential ttyd trong argv của ttyd bên trong container, shell dind sống qua Reset, giới hạn lint T8b.

## Acceptance criteria

API và lifecycle (worker `sh-api`):
- AC1: Tạo cluster chỉ rollback xóa cluster khi chính job đó đã tạo node (so danh sách node hoặc container trước và sau `kind create`); `kind create` lỗi "already exist" không dẫn tới xóa. — verify: unit test `env-k8s` cho cả hai nhánh.
- AC2: Start lab k8s bị từ chối (409 `JOB_RUNNING` hoặc lỗi hiện có tương ứng) khi job tạo hay xóa cluster đang chạy. Bắt đầu thi đóng cả phiên terminal dind và workstation. DELETE sandbox giải phóng cổng ttyd (`reservedPorts`). — verify: unit test cho từng ý.
- AC3: Mỗi bước setup của lab dùng timeout đủ cho lệnh chờ của chính nó (lab k8s chờ `--timeout=90s` không bị cắt ở 30 s); timeout vẫn có trần. — verify: unit test runtime; harness m12 qua.
- AC4: Job và tải công cụ: `ctx.emit` không nhận `done`/`error`; `job.error` cắt theo byte; tải công cụ có hạn tổng 10 phút cho mọi lần thử, không retry khi 4xx, test phủ lỗi ghi giữa chừng. Tràn stderr của view node chỉ báo `truncated` khi thật sự bị cắt. — verify: unit test.
- AC5: dind: ID container và network lấy từ dind phải khớp `^[0-9a-f]{12,64}$` trước khi dùng; `hasAllDindImages` so Id với digest ghim; kiểm drift cả container đang chạy; bỏ `docker save` khi cache dind đã đúng digest. Kind: kiểm sha256 manifest Envoy Gateway trước khi tạo cluster; nhánh image host khác digest nạp được (`ctr import` với digest hoặc retag). Workstation bị xóa trước network `net-dojo-kind`. Evaluator so NotFound theo `"<name>" not found`. — verify: unit test cho từng ý.

Test tích hợp (worker `sh-int`):
- AC6: `ttyd-credential.int.test.ts` kiểm credential trên mọi lệnh docker đã ghi (cả phần hex), có probe tương tự cho dind và workstation. — verify: test int.
- AC7: Test cô lập thêm: network kind của test bị xóa sau `deleteCluster`; không container `net-dojo-*` nào ở network `kind`; node privileged có label `io.x-k8s.kind.cluster`; DELETE+DELETE cluster; view node ngoài `nft-ruleset`; nhánh no-op của `ensureWorkstation`; `docker exec` thiếu `/usr/bin/timeout` trả lỗi rõ. Decoy chạy `--network none`. — verify: test int.
- AC8: Harness lab: nhánh dind chụp trạng thái host trước và sau; `ensureSharedK8s` chạy trong `beforeAll`; harness nạp danh sách image mặc định; test gateway cắt Internet của `net-dojo-kind` (hoặc chứng minh không pull bằng sự kiện). — verify: `test:int` qua `flock`.

Giao diện (worker `sh-web`):
- AC9: Environment và job panel: tiêu đề panel theo trạng thái (không còn "Creating" khi xong); log không đọc từng dòng (`aria-live="off"`, dòng trạng thái là vùng live duy nhất); đồng hồ dùng `startedAt` của job khi gắn lại; Reconnect có fallback khi job mất; badge không kẹt "Creating" khi stream đứt; alert Retry cuộn vào khung nhìn ở 375 px; nút dismiss là `IconButton` có tooltip, cao 44 px dưới 640 px, một tên duy nhất cho một hành động; tiêu đề section không lặp với tiêu đề card; dind `creating` hiện tiến độ; chấm trạng thái `creating` dùng màu `warning`. — verify: unit test web và e2e.
- AC10: Trang lab: dòng trạng thái k8s theo `k8s.state` (`creating`, `error`, `absent`); Start lab k8s chưa start cũng hiện hộp xác nhận (phiên terminal sẽ đóng); test hộp xác nhận kiểm cả dòng "sessions close" và dòng Kept; lỗi `getKindNodes` hiện thông báo; nút Refresh không làm mất focus; tab Topology ẩn với lab không có topology; `labEnv` lấy từ trường `env` của API, không suy từ số module. — verify: unit test web và e2e.
- AC11: `apps/web/test/labs.test.tsx` không còn chập chờn khi tải cao (nguyên nhân gốc, không chỉ tăng timeout). — verify: chạy 10 lần liên tiếp cùng lúc với một tải CPU nền, 10/10 qua.

Nội dung lab (worker `sh-content`):
- AC12: Check chặt và đúng: regex `network-app-net` không nhận `api-x`; `container-ip-http` gọi docker bằng đường dẫn tuyệt đối; `no-shortcuts` của `coredns-ndots-incident` fail khi sửa thẳng `/etc/resolv.conf` của `client` hoặc Corefile. — verify: harness m11, m12 qua; mỗi check mới có ca fail trong harness hoặc unit test.
- AC13: Không lộ đáp án: hint cấp 1 chỉ gợi hướng (`docker-bridge-ports`, `user-defined-dns`); hint 2 không dài và lộ hơn hint 3 (`gateway-netpol`); lesson và title bài sự cố nói theo triệu chứng, không nêu loại lỗi (`docker-nat-incident`, `coredns-ndots-incident`, `nat-conntrack-incident`, `m01-subnet-debug`). — verify: `lab-content-reviewer` PASS.
- AC14: Lesson đúng và đủ: `service-kube-proxy` lấy dòng ruleset in thật làm ví dụ chính; FQDN có dấu chấm cuối hoặc gọi "tên đầy đủ" ở `coredns-ndots-incident` (lesson và `lab.yaml`); giải thích `dnsPolicy: None`; nguồn cho `URLRewrite`, `parametersRef`, câu `nameserver 8.8.8.8`; giải thích các cờ iptables `-S`, `-nvL`, `--line-numbers`, `-D` khi m11 dùng lần đầu. — verify: `lab-content-reviewer` PASS.
- AC15: `lab-regex-budget.test.ts` bỏ assert `^(?=`. — verify: `npm test`.
- AC18: Reset của `coredns-ndots-incident` trả ConfigMap `kube-system/coredns` về Corefile mặc định của image node kind đã ghim (chỉ ConfigMap này, chỉ để khôi phục; CoreDNS chạy lại với Corefile đó trước khi setup báo xong). Corefile mặc định ghi trong repo, không đọc từ cluster đang chạy. — verify: harness m12: sửa Corefile (thêm `rewrite`), Reset, `no-shortcuts` qua lại và bài vẫn chứng minh lỗi lúc đầu; test so Corefile ghi trong repo với Corefile của cluster test mới tạo.

Lead:
- AC16: Ghi vào `context/` và ARCHITECTURE: `docker save` không `--platform` phụ thuộc Docker 29; kind tải module `nf_tables`/`nft_*` lần đầu (D8); image `envoyproxy/ratelimit` chưa ghim vì không bật rate limit. — verify: `check-context.sh`.
- AC17: Mỗi worker qua review khác provider (correctness; sandbox-isolation cho `sh-api`, `sh-int`; UI cho `sh-web`; `lab-content-reviewer` cho `sh-content`), tối đa hai vòng. Sau khi gộp: `verify full` PASSED có receipt trên `phase4-stage-c`. — verify: báo cáo review; `verify-receipt check full --root .`.

## Open questions

None. Mặc định đã chọn: giữ id lab và competency id (Non-goals).

## Decisions

- 2026-12-19 16:25 — Người dùng chọn cách 1 cho lỗi review H4 vòng 1 (check `no-shortcuts` đọc Corefile ở `kube-system` nhưng Reset không khôi phục): Reset của `coredns-ndots-incident` khôi phục Corefile mặc định (AC18). Ngoại lệ hẹp của C-D2, ghi vào `docs/ARCHITECTURE.md`. Loại: bỏ phần kiểm Corefile (để lọt lối tắt sửa Corefile).
