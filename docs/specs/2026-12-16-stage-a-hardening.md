# Spec: Gia cố cuối giai đoạn A (bỏ sysAdmin, tiến độ, harness, test, bảo mật nhỏ)

Doc: NETDOJO-SPC-001    Version: v4    Updated: 2026-12-16 17:10 +0700
Status: approved    Type: spec    Owner: lead (Claude)    Approved by: người dùng, 2026-12-16

## Problem

Review toàn giai đoạn A (2026-12-16, diff `b3f2984..5182d58`) tìm ra năm nhóm vấn đề. Người dùng chọn sửa cả năm trước khi đóng giai đoạn A.

1. E1 (sandbox-isolation, mức cao): lab `learner.sysAdmin` (module 2, `netns-veth`) giữ `CAP_SYS_ADMIN` trong container AppArmor unconfined. Shell người học remount được `/proc/sys` rw, ghi được sysctl toàn cục của host (kể cả `kernel.core_pattern`, tức là có đường chạy code root trên host) và vào được netns gốc của container. D13 ghi "thiệt hại chỉ trong sandbox của chính họ"; câu đó sai.
2. Test tích hợp `tests/int/terminal.int.test.ts` dùng tên thật `net-dojo-sandbox` và `net-dojo-net`. Chạy `verify full` khi đang làm lab sẽ xóa sandbox của người học.
3. Tiến độ bị mất mà không báo:
   - Lần ghi lỗi vẫn báo "All checks passed".
   - Gặp file tiến độ hỏng một lần thì mọi lần qua lab sau đó đều mất cho tới khi khởi động lại API.
   - Check lỗi hạ tầng vẫn tính là một lần làm.
   - Start hoặc Reset lỗi trước khi xóa container vẫn xóa lab đang chạy.
   - Badge Passed lấy từ bộ nhớ, nên mất sau Reset hoặc khi khởi động lại.
4. Harness và host-diff còn hở:
   - Harness chỉ kiểm "không phải mọi check đều qua" lúc Start.
   - Vòng đời lab thật không chụp trạng thái host.
   - host-diff bỏ qua mọi `veth*` mới.
   - Lab m01 gọi binary bằng tên tương đối.
5. Bảo mật nhỏ:
   - `GET /api/terminal/sessions` trả token mà không kiểm Origin.
   - Regex của check chạy trên output tới 10 MB, nên có thể làm treo API.
   - Credential của ttyd nằm trong argv của tiến trình host.

Bằng chứng: kết quả review trong `docs/plans/2026-12-16-phase4-stage-a.md` (checkpoint cuối). Spike 2026-12-16: shell người học không có `SYS_ADMIN` vẫn tạo được veth và chuyển được veth vào namespace có sẵn. Còn `ip netns add`, `ip -n <ns>` và remount `/proc/sys` đều bị chặn.

## Outcomes

- Không shell, bước setup hay check nào của người học giữ `CAP_SYS_ADMIN`. Lab namespace vẫn dạy được namespace và veth.
- Test không bao giờ đụng sandbox thật của người học.
- Người học luôn biết khi tiến độ không được lưu. Lần qua lab không bị mất vì lỗi tạm thời.
- Harness bắt được check qua sẵn từ đầu và bắt được thay đổi trên host trong vòng đời lab thật.

## Non-goals

- Thêm user namespace cho lab (đã loại, người dùng chọn bỏ sysAdmin).
- Đổi danh sách cap của container D12. Container vẫn giữ `SYS_ADMIN` để app tạo namespace node; chỉ shell của người học bị drop.
- Các follow-up khác của review (DESIGN.md route, F7 code chết, F8 trạng thái `passed` dính, F9 và F10 log và nạp store): ghi "Để sau".
- Ba follow-up cũ (phiên terminal tồn, preflight thiếu image tag, nút Copy): vẫn "Để sau".

## Constraints

- Mọi invariant trong `AGENTS.md` vẫn giữ.
- Test hoặc cấu hình chỉ dùng tên `net-dojo-test-*`.
- Không ghi vào host. Probe chỉ đọc hoặc chỉ thử quyền (`test -w`, mount trong namespace riêng).
- Bài học tiếng Việt, dẫn nguồn chính thức (`ip-netns(8)`, `ip-link(8)`, `capabilities(7)`).

## Touch points

- `images/sandbox/node-shell`, `images/sandbox/node-shell-stage2`, `Dockerfile` (ttyd).
- `packages/shared/src/lab.ts`.
- `apps/api/src/env/sandbox.ts`, `apps/api/src/labs/{loader,evaluator,runtime}`, `apps/api/src/progress/`, `apps/api/src/terminal/`, `apps/api/src/routes/terminal.ts`.
- `apps/web/src/pages/LabDetail/`.
- `labs/m01/*`, `labs/m02/netns-veth/`.
- `tests/int/{labs,host-diff,terminal,sandbox-image}.int.test.ts`, `tests/int/helpers/`.
- `docs/ARCHITECTURE.md` (D1, D13), `AGENTS.md`.

## Boundaries

- Always: chạy `scripts/verify.sh full` trước khi báo xong. Mỗi sửa lỗi có test hỏng trước và qua sau.
- Ask first: đổi PRD hoặc design, đổi danh sách cap D12, thêm dependency.
- Never: ghi sysctl hoặc mount trên host, đụng `net-dojo-sandbox` hay `net-dojo-net` từ test, đụng `kube-dojo-*`.

## Acceptance criteria

Bỏ sysAdmin (E1):
- AC1: `node-shell` không còn cờ `--sysadmin`. Mọi shell người học, bước setup và check đều chạy với `cap_sys_admin` đã bị drop khỏi bounding set. Schema lab không còn `learner.sysAdmin`; lab có khóa này bị loader từ chối với lỗi rõ ràng. — verify: unit test loader từ chối `learner.sysAdmin`; `grep -rn sysadmin images apps packages labs` không còn kết quả ngoài test từ chối.
- AC2: Probe tích hợp chạy trong shell `node-shell` của một node. Mỗi lệnh sau đều thất bại: `mount -o remount,rw /proc/sys`, `mount -t proc proc <dir>`, `ip netns add x`, `nsenter --net=/proc/1/ns/net true`. Dòng `CapBnd` không có bit `CAP_SYS_ADMIN`. — verify: `npm run test:int -- sandbox-image` (probe mới).
- AC3: Lab `netns-veth` khai báo node `host`, `ns-a` và `ns-b`, do app tạo. Người học tạo cặp veth rồi chuyển một đầu sang namespace kia bằng `ip link set <dev> netns <ns>`, sau đó cấu hình bên trong mỗi namespace từ terminal của node đó. Mục tiêu học và các check giữ nguyên ý nghĩa (địa chỉ, UP, ping host ↔ ns-a ↔ ns-b). Bài giảng giải thích vì sao `ip netns add` cần `CAP_SYS_ADMIN` và vì sao app tạo sẵn namespace. — verify: `NET_DOJO_HARNESS_MODULE=2 npm run test:int -- labs` (fail trước lời giải, pass sau, Reset về trạng thái đầu); `lab-content-reviewer` PASS.
- AC4: D1 và `AGENTS.md` bỏ ngoại lệ `learner.sysAdmin`. D13 chuyển trạng thái superseded, ghi lý do: E1 cho thấy người học thoát được ra host. — verify: `bash scripts/check-context.sh`; đọc diff.

Cô lập test (F3):
- AC5: Test tích hợp không tạo, xóa hay `exec` vào `net-dojo-sandbox` hoặc `net-dojo-net`. API nhận tên container và network từ biến môi trường chỉ dùng khi test. Giá trị phải khớp `^net-dojo-test-`; khác đi thì API từ chối khởi động. — verify: tạo container mồi tên `net-dojo-sandbox`, chạy `npm run test:int`, ID container mồi không đổi; unit test API từ chối tên không khớp.

Tiến độ (F1–F4):
- AC6: Khi ghi tiến độ thất bại, response Check có `progressSaved: false` và UI hiện cảnh báo. Gặp file hỏng, store dời file sang chỗ khác một lần rồi dùng file mới; các lần qua sau đó được lưu mà không cần khởi động lại. — verify: unit test store và runtime; unit test web cho cảnh báo.
- AC7: Check có bất kỳ kết quả `error: true` nào thì không tăng `attempts` và không đổi trạng thái trên Path. — verify: unit test runtime.
- AC8: Start hoặc Reset lỗi trước khi xóa container (ví dụ thiếu image tag) thì giữ nguyên lab đang chạy: Check vẫn chạy và không trả `LAB_NOT_STARTED`. — verify: unit test runtime với `readSandboxImageTag` ném lỗi.
- AC9: Badge Passed hoặc "Completed with help" ở trang lab lấy từ tiến độ đã lưu, nên còn sau Reset và sau khi khởi động lại API. — verify: unit test web; e2e kiểm badge sau Reset.

Harness và host-diff (F5, F1/F2 sandbox, F4/F6):
- AC10: Lúc Start, harness kiểm từng check đều fail. Riêng check có `atStart: pass` trong lab thì phải pass; trường này nằm trong schema và có tài liệu. — verify: `npm run test:int -- labs`; một lab fixture có check qua sẵn mà không khai báo thì harness fail.
- AC11: Harness chụp trạng thái host trước và sau toàn bộ vòng đời của mỗi lab thật (Start, lời giải, Check, Reset). Ảnh chụp có thêm sysctl net của host: `net/ipv4/ip_forward`, `net/ipv4/conf/all/forwarding`, `net/ipv6/conf/all/forwarding`. Hai ảnh chụp phải không khác nhau. — verify: `npm run test:int -- labs`.
- AC12: host-diff chỉ bỏ qua veth mới khi `master` của nó là một bridge có sẵn từ ảnh chụp đầu, hoặc là bridge của network do app hay Docker tạo. Veth không có master xuất hiện ở netns host thì test fail. — verify: unit test cho hàm lọc với dữ liệu `ip -j link` mẫu.
- AC13: Loader bắt `argv[0]` là đường dẫn tuyệt đối cho bước setup và cho check `exec-output`. Lab m01 được sửa theo. — verify: unit test loader; `npm run labs:validate`.

Bảo mật nhỏ:
- AC14: Danh sách phiên terminal không trả token; token chỉ có trong response tạo phiên. Mọi route `/api/terminal/*`, kể cả GET, kiểm Origin và Sec-Fetch-Site; Origin lạ nhận 403. — verify: unit test route.
- AC15: Regex của check `exec-output` chỉ so trên tối đa 64 KiB đầu của output. Với output 10 MB, check xong trong vòng 100 ms. — verify: unit test evaluator.
- AC16: Credential ttyd không xuất hiện trong argv của bất kỳ tiến trình nào API chạy trên host (docker client và các tiến trình con của nó). Phần còn lại được ghi trong ARCHITECTURE: với ttyd 1.7.7, credential vẫn nằm trong cmdline của chính tiến trình ttyd trong container, nên `ps` trên host thấy được. — verify: unit test argv của `docker exec`; probe tích hợp kiểm `/proc/*/cmdline` trên host trong lúc tạo phiên, với mọi tiến trình trừ chính ttyd.

Topology (UI review vòng 2, N1):
- AC18: Khi panel hẹp làm các node xếp chồng, mỗi cạnh có đường đi riêng: cạnh nối hai node không kề nhau không chạy sau box của node khác, và không có hai nhãn interface đè lên nhau. Nhãn interface nằm sát box của chính node đó. Box hint và heading solution khi nhận focus hiện viền focus (`focus-visible:outline-solid`). — verify: unit test layout với topology dạng bridge 4 node (`bridge-forward`) ở bề rộng 574 px; kiểm bằng trình duyệt thật ở 1280 px và 390 px trên `bridge-forward` và `debug-flow-layers`; `reviewer` UI PASS.

Lọc egress của sandbox (review sandbox-isolation H1, F1):
- AC19: Từ shell người học, không có cách nào đi ra khỏi sandbox: mọi frame ra khỏi `eth0` của container mà không mang đúng MAC và IP của chính container đều bị bỏ. Ví dụ đường cụ thể đã thấy: đẩy veth vào netns gốc rồi tạo macvlan hoặc ipvlan trên `eth0` để ping IP host trên bridge. API đặt bộ lọc trong netns gốc của container mỗi lần dựng sandbox, ngay sau khi container chạy. Người học không vào được netns đó để sửa bộ lọc. API vẫn nối tới ttyd như trước. — verify: probe tích hợp mới chạy trong shell `node-shell`. Đường macvlan và đường ipvlan (`link-netnsid 0` trên `eth0`) không ping được gateway của network sandbox. Trước khi có bộ lọc, cùng probe đó thì ping được. Kèm theo, terminal và Check của harness vẫn pass.

Không đổi:
- AC17: Danh sách cap D12, mọi lab khác, PRD AC1–AC35 đã đạt và các route API khác giữ nguyên. `verify full` qua, gồm harness 10 lab, host-diff và e2e. — verify: `~/.agents/bin/verify-receipt run full -- bash scripts/verify.sh full`.

## Open questions

None. Q-H1 đã được quyết, xem Decisions.

## Decisions

- 2026-12-16 — Bỏ `learner.sysAdmin`, không làm user namespace, không chấp nhận rủi ro — người dùng chọn sau review sandbox-isolation E1.
- 2026-12-16 — Làm cả bốn nhóm follow-up trước khi đóng giai đoạn A — người dùng chọn.
- 2026-12-16 — Q-H1: ba worker Antigravity qua Orca như wave 4. Phần 1: AC1–AC4 và AC16. Phần 2: AC5 và AC10–AC13. Phần 3: AC6–AC9, AC14, AC15 và AC18. Lead review — người dùng chọn.
- 2026-12-16 — UI review vòng 2 BLOCK N1 (topology `bridge-forward`) gộp vào spec này thành AC18, không mở vòng 3 — người dùng chọn.
- 2026-12-16 — Review sandbox-isolation H1 tìm F1 (có từ trước H1). Người học chỉ có `NET_ADMIN` vẫn tạo được macvlan trên `eth0` của container qua `link-netnsid` và tới được IP host trên bridge. Thêm AC19 (lọc egress trong netns gốc của container) — người dùng chọn, thay vì `--network none` hay để sau.
- 2026-12-16 — AC16 thu hẹp: ttyd 1.7.7 chỉ nhận credential qua `-c` và không xóa khỏi argv; tiến trình trong container hiện trong `/proc` của host. Chỉ đòi argv của tiến trình do API chạy trên host sạch; phần còn lại ghi vào ARCHITECTURE. Đổi kiến trúc terminal (ttyd nghe Unix socket) để sau — người dùng chọn.
- 2026-12-16 — `netns-veth` dùng node do app tạo thay cho `ip netns add` của người học — lead, dựa trên spike (veth chuyển được vào namespace có sẵn khi không có `SYS_ADMIN`).
