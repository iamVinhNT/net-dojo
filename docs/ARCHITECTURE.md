# Architecture: Net Dojo
Doc: NETDOJO-ARC-001    Version: v6.5    Updated: 2026-12-19 17:50 +0700
Status: approved    Owner: Claude (Lead), người dùng duyệt    PRD: docs/PRD.md
Approved by: người dùng, 2026-12-15 (v4)

v6.3: ghi nhận vận hành sau giai đoạn C (spec NETDOJO-SPC-005 AC16): module kernel mà kind tải, `docker save` của Envoy Gateway, image ratelimit chưa ghim. Không đổi thiết kế.

v6.2: lint quanh `child_process` (AC26) là hàng rào chống code lỡ tay, không phải biên bảo mật (người dùng quyết 2026-12-17). Không đổi thiết kế.

v6.1: C-D7, kubectl chỉ chạy trong workstation; kubeconfig nội bộ.

v6.0: giai đoạn C (spec `docs/specs/2026-12-17-phase4-stage-c.md`, plan NETDOJO-PLN-006): đích của step và check theo env, check `resource`, namespace của lab k8s, tên cluster, file khóa phiên bản, job, route xem node kind (C-D1…C-D6); D5 đã kiểm đạt trên Docker 29 (spike S5). Hợp đồng ở `packages/shared/src/{lab,api}.ts`.

v5.2: vòng đời thi theo spec gia cố cuối giai đoạn B (`docs/specs/2026-12-17-stage-b-hardening.md`): xóa sandbox khi thi xong, phiên mất bộ đề thì kết thúc như Abandon, không mở shell trong lúc chấm, điểm lưu làm tròn xuống, `guardBroken`.

v5.1: điểm thi chỉ tính check cần sửa; check `atStart: pass` không có điểm, fail thì sự cố về 0%; so ngưỡng bằng điểm chưa làm tròn; file thi giữ 100 kết quả mới nhất (người dùng chọn 2026-12-17).

v5.0: thi thử (giai đoạn B, Task 3): bộ đề `labs/mock/<id>/`, quy tắc sự cố `iN-`, chủ của sandbox (lab hoặc phiên thi), Start bài thi chạy nền với tiến trình, hợp đồng trong `packages/shared/src/exam-api.ts`. Phần mới, chưa qua duyệt lại; các mục cũ không đổi.

v4.9: D14, lọc egress ở netns gốc của sandbox (`nft` `netdev egress` trên `eth0`: IPv4 chỉ qua khi đúng IP nguồn và `meta skuid 0`, ARP qua mark ngẫu nhiên mỗi lần Start) chặn thoát qua macvlan/ipvlan (Task H5, AC19).

v4.8: schema lab có `atStart: pass`, `argv[0]` tuyệt đối; biến `NET_DOJO_SANDBOX_CONTAINER`/`NET_DOJO_SANDBOX_NETWORK` cho test (Task H2, AC5, AC10, AC13).

v4.7: credential ttyd đi qua biến môi trường và `ttyd-wrapper`, không còn trong argv của tiến trình API chạy trên host; ghi rủi ro còn lại (Task H4, AC16).

v4.6: bỏ `learner.sysAdmin` (E1), D13 chuyển superseded (người dùng quyết định 2026-12-16).

v2: sửa ba lỗi chặn và các follow-up của review bảo mật vòng 1 (`livrables/reviews/2026-12-15-architecture-security-r1.md`).

v3: người dùng chấp nhận D8 và cách sửa N1 của review vòng 2 (`livrables/reviews/2026-12-15-architecture-security-r2.md`) ngày 2026-12-15. node-shell dùng `nsenter`, bỏ `/etc/netns`, dịch vụ lab chạy qua node-shell (D11, spike S1b).

v4.5: mã lỗi `PROGRESS_STATE_UNREADABLE` (Task 7). Không đổi thiết kế.

v4.4: thư mục lab là `labs/mNN/<id>`; ghi chú profile AppArmor của host gắn vào binary trong sandbox (Task 4). Không đổi thiết kế.

v4.3: D12, sandbox chạy `--cap-drop ALL` cộng danh sách cap cố định và `no-new-privileges` (người dùng chọn 2026-12-16).

v4.2: tiến trình host chỉ chạy qua `tools/exec.ts` (`spawn` + argv, chép từ Kube Dojo); ví dụ schema lab khớp `packages/shared/src/lab.ts` (route dạng cấu trúc, `reachable.expect` là `reachable|refused|timeout`, bước ghi file, `solution.yaml`). Không đổi thiết kế.

v4.1: ghi danh sách file đã chép từ Kube Dojo ở phase 3 (dưới D6). Không đổi thiết kế.

v4: review bảo mật vòng 3 PASS (`livrables/reviews/2026-12-15-architecture-security-r3.md`); áp dụng các follow-up: sysctl và file lab đi qua node-shell, cấm tên node `sw-`, ghi chú `/sys`, thêm probe cho phase 4.

Căn cứ: PRD NETDOJO-PRD-001 v2 (đã duyệt), design NETDOJO-DES-001 v1.0, báo cáo spike `livrables/reports/2026-12-15-spikes-s1-s3.md`, mã Kube Dojo (`context/kube-dojo-reuse.md`). Tài liệu này trả lời cách đáp ứng PRD, không nhắc lại PRD.

## Components

```text
Trình duyệt ── HTTP/WS ──> web (Vite dev 127.0.0.1:5273; bản build do API phục vụ)
                              │
                              ▼
                     API Fastify 127.0.0.1:4100  ── file JSON ──> .data/
                              │  execFile + argv
                              ▼
                       Docker Engine của host (chỉ API dùng socket)
          ┌───────────────────┼──────────────────────┬────────────────────────┐
          ▼                   ▼                      ▼                        ▼
  net-dojo-sandbox      net-dojo-dind         net-dojo-workstation     kind net-dojo-k8s
  (module 0–10, thi)    (module 11)           (module 12, kubectl)     (module 12, 1 cp + 2 worker)
  node = netns          docker bên trong      mạng net-dojo-kind       node = container kind
  mạng net-dojo-net (--internal)                     (KIND_EXPERIMENTAL_DOCKER_NETWORK=net-dojo-kind)
```

- **web**: React SPA. Trang Environment, Labs, LabDetail, Terminal, Topology, Path, Exam, Result. Chỉ nói chuyện với API.
- **API**: một tiến trình Node. Các module, phần lớn chép từ Kube Dojo:
  - `server`: guard Host/Origin, validation;
  - `routes` + `registry`: mỗi route khai `mutating`;
  - `tools/exec`;
  - `docker` (runner, đặt tên `net-dojo-*`);
  - `env`, mới, gồm vòng đời ba môi trường:
    - `sandbox`: tạo, xóa, dựng topology;
    - `dind`;
    - `k8s`: kind, kubeconfig riêng;
  - `labs`: loader, evaluator, runtime;
  - `exam`, `progress`, `jobs` (job nền và SSE);
  - `terminal` (ttyd và proxy WS).
- **net-dojo-sandbox**: image tự dựng (`images/sandbox/`). Mỗi node của lab là một network namespace bên trong container. Có ttyd để mở terminal.
- **net-dojo-dind**: `docker:29-dind` ghim digest, `--privileged`, volume cache `net-dojo-dind-cache`.
- **net-dojo-workstation + kind**: chép cơ chế của Kube Dojo. Workstation non-root, kubeconfig mount read-only. Khác Kube Dojo: mọi lệnh kind chạy với `KIND_EXPERIMENTAL_DOCKER_NETWORK=net-dojo-kind` (kind v0.33.0 có biến này), app tự tạo network `net-dojo-kind`, và workstation nối vào đó. Nhờ vậy không dùng chung network `kind` với Kube Dojo (D7). Mọi lệnh `kind create/delete/export` và kubectl dùng `--kubeconfig .data/kubeconfig`.
- **Không có**: database server, đăng nhập, dịch vụ ngoài. Mạng ngoài chỉ cần để tải image và công cụ lần đầu.

### Sandbox mạng (theo spike S1, người dùng chọn phương án 1 ngày 2026-12-15)

- Container chạy `--cap-drop ALL`, rồi `--cap-add` đúng các cap NET_ADMIN, SYS_ADMIN, NET_RAW, NET_BIND_SERVICE, SETPCAP, SETUID, SETGID, CHOWN, DAC_OVERRIDE, FOWNER, KILL, SYS_CHROOT, cùng `--security-opt no-new-privileges --security-opt apparmor=unconfined` (D12; D1 chọn `NET_ADMIN` + `SYS_ADMIN` + AppArmor unconfined, D12 bỏ các cap mặc định khác của Docker), mạng Docker riêng `net-dojo-net` tạo với `--internal` (không có đường ra Internet; host vẫn tới được IP container để proxy terminal), không có `--network host`, không có Docker socket.
- Vì sandbox chạy `apparmor=unconfined`, profile AppArmor của host gắn theo đường dẫn (Ubuntu có profile cho `/usr/bin/wg-quick`, `wg`, `ip`, `dig`, `nc.openbsd`, `tcpdump`, `nft`, `sysctl`) vẫn áp lên binary cùng đường dẫn khi chạy trong container. Ví dụ: `wg-quick` chạy trực tiếp bị từ chối đọc `/srv/lab/<node>/wg0.conf`, còn `bash /usr/bin/wg-quick` thì chạy được. Không sửa bằng cap (không phải lỗi cap) và không sửa profile của host (là thay đổi host). Lab gọi `bash /usr/bin/wg-quick` hoặc `wg setconf` + `ip`; check và lab phải được thử trên máy thật có các profile này (review Task 4, 2026-12-16).
- **Rootfs chỉ đọc (D9)**: `--read-only`, cộng tmpfs `noexec,nosuid,nodev` cho `/tmp`, `/run`, `/var`, `/root`, `/home` và `/srv/lab`. Image không có thư mục `/etc/netns`, và vì rootfs chỉ đọc nên không ai tạo được nó (D11). File cấu hình mà lab cho sửa (nginx, dnsmasq, haproxy, WireGuard, nftables) nằm ở `/srv/lab/<node>/`; dịch vụ được chạy với cờ trỏ tới đó (ví dụ `nginx -c /srv/lab/web/nginx.conf`). Người học không ghi được `/usr`, `/bin`, `/sbin`, `/lib`, `/etc/ld.so.preload`. Vì vậy không đánh tráo được binary mà API chạy với đủ quyền, và không làm Check pass giả. Thêm vào đó, API luôn gọi binary bằng đường dẫn tuyệt đối (`/usr/sbin/ip`, `/usr/sbin/nft`, ...). `ponytail: tập path tmpfs có thể thiếu cho một số dịch vụ; lab nào cần thêm thì thêm vào danh sách này, không bỏ --read-only.`
- Bridge dùng chung giữa nhiều node nằm trong một namespace ẩn `sw-<tên>`, không bao giờ nằm trong namespace gốc của container. Veth được tạo thẳng vào namespace đích (`ip link add ... netns <node> peer ... netns <node2>`). Tên `eth0`, `lo` và mọi tên có sẵn ở namespace gốc của container bị loader cấm làm tên bridge (D10).
- Setup của lab do API chạy bằng `docker exec net-dojo-sandbox <argv>`, giữ đủ quyền: `ip netns add`, veth, bridge, `ip -n <node>`, `nsenter --net=/run/netns/<node> <argv>`, nft. API không bao giờ dùng `ip netns exec`, vì lệnh đó bind file trong `/etc/netns/<node>/` đè lên `/etc` trước khi chạy chương trình (review vòng 2, N1). `ip -n` cũng gọi cùng hàm bind đó, nhưng `/etc/netns` không tồn tại nên không có gì để bind. Mỗi node mới được đặt rõ `net.ipv4.ip_forward=0` (kernel 7.0 để mặc định 1).
- Bước setup đổi sysctl của node chạy qua `node-shell <node> sysctl -w ...`, vì `/proc/sys` trong container là chỉ đọc và chỉ node-shell bind `/proc/sys/net` rw (review vòng 3, follow-up 1). File lab mà API ghi vào `/srv/lab/<node>/` cũng ghi qua node-shell, để symlink người học đặt sẵn chỉ dẫn tới chỗ người học vốn ghi được.
- Dịch vụ dùng cấu hình ở `/srv/lab/<node>/` (nginx, dnsmasq, haproxy, `wg-quick`, ...) luôn được khởi động qua `node-shell <node> <argv>`, tức là đã bỏ cap. Cấu hình do người học viết có thể chạy lệnh (`PostUp` của `wg-quick`, `external-check` của haproxy); lệnh đó chỉ có quyền của chính người học (review vòng 2, F-c).
- Shell của node (terminal và check `exec-output` trên node) dùng một wrapper cố định trong image, `/usr/local/bin/node-shell <node> [argv...]`:
  1. kiểm tên node theo regex và kiểm `/run/netns/<node>` tồn tại;
  2. `unshare --mount --propagation private`, rồi `nsenter --net=/run/netns/<node>`;
  3. bind lại `/proc/sys/net` thành rw;
  4. nếu `/srv/lab/<node>/resolv.conf` là file thường (không phải symlink) thì bind nó lên `/etc/resolv.conf`. Đây là file duy nhất trong `/etc` được thay theo node;
  5. `capsh --drop=cap_sys_admin,cap_sys_module,cap_sys_ptrace,cap_sys_rawio,cap_sys_boot,cap_sys_time,cap_mknod`;
  6. chạy bash hoặc argv.

  Từ bước 1 đến bước 5 chỉ chạy binary trong rootfs chỉ đọc, gọi bằng đường dẫn tuyệt đối, và không đọc file nào người học ghi được ngoài nguồn bind ở bước 4. Wrapper đóng mọi fd lớn hơn 2 trước khi exec, để shell không giữ socket của ttyd.

  `nsenter` không mount lại `/sys`, nên trong node `/sys/class/net` vẫn là của namespace gốc của container. Bài giảng và check dùng `ip`, không đọc `/sys/class/net`; phase 4 kiểm điều này.

  Shell đã bỏ `SYS_ADMIN` không vào được node khác (`ip netns exec`, `nsenter` đều cần cap này). Nhưng với `NET_ADMIN` (D1) nó vẫn tạo được veth có đầu kia nằm ở node khác hoặc ở namespace gốc của container (`ip link add … peer name y netns 1`); host không bị ảnh hưởng, và check không tin vào việc node này cô lập khỏi node kia. Muốn sang node khác thì dùng thanh chọn node. Bài giảng phải nói điều này.
- Reset: `docker rm -f net-dojo-sandbox`, tạo lại, dựng lại topology. Thi thử: một sandbox, 8 sự cố với tiền tố `i1-`…`i8-`, mỗi sự cố dùng một dải địa chỉ riêng.
- **Chủ của sandbox**: tại một thời điểm sandbox thuộc đúng một chủ, hoặc lab đang chạy (`{ kind: lab, lab }`), hoặc phiên thi (`{ kind: exam, session, current }`). API giữ chủ trong bộ nhớ, cùng chỗ với lab đang chạy hiện nay; khi API khởi động lại, phiên thi còn hiệu lực trong `exam-session.json` lấy lại quyền chủ. Terminal chỉ mở phiên tới node thuộc topology của chủ: với lab là các node của lab, với phiên thi là node của cả 8 sự cố (web chỉ hiện node của sự cố `current`; `switch` không đóng shell đang mở). `GET /api/labs/:id/topology` phục vụ id của lab đang chạy, hoặc id của sự cố `current` khi phiên thi là chủ; id khác trả 409 `LAB_NOT_STARTED`. Đổi chủ (Start lab, Start bài thi, Delete sandbox) đóng mọi phiên terminal đang mở.

### Thi thử

- Bộ đề: `labs/mock/<mock-id>/mock.yaml` (`id`, `title`, `minutes: 60`, `passPercent: 70`, `incidents`: đúng 8 mục `{ lab, weight }`) và mỗi sự cố một thư mục `labs/mock/<mock-id>/<lab-id>/` cùng dạng với lab thường (`lab.yaml`, `lesson.md`, `solution.yaml`). Sự cố thứ N trong danh sách dùng tiền tố `iN-` cho id lab, mọi node và mọi bridge; `kind: incident`; `module` thuộc 1–10 (AC24); địa chỉ trong `topology.addresses` của hai sự cố không chung mạng nào, kể cả các dải tài liệu. Kiểm bằng `MockDefinition`, `incidentIssues`, `overlappingIncidents` trong `packages/shared/src/exam-api.ts`. Sự cố thi không vào danh mục lab; mọi route lab trả 404 cho id của nó, trừ Topology như trên.
- Start bài thi (`POST /api/exam/start`, 202): từ chối với 409 `EXAM_ACTIVE` khi có phiên `active` hoặc một Start đang chạy (phiên `locked`, phiên đã `abandon` và Start `failed` không chặn). Ở nền và giữ khóa sandbox suốt quá trình: xóa sandbox cũ, đặt phiên thi làm chủ, tạo một sandbox mới rồi dựng lần lượt topology và setup của từng sự cố (mỗi sự cố là một `Topology` riêng, nên giới hạn 24 node áp cho từng sự cố). `GET /api/exam/session` trả `starting` (`done`/`total`, lỗi nếu có) cho tới khi phiên tồn tại; `starting` lỗi còn đó tới Start sau. Lỗi khi dựng thì xóa sandbox, không tạo phiên. Phiên chỉ được ghi vào file khi dựng xong, nên API chết giữa chừng để lại một sandbox dở không có chủ; Start sau thay nó.
- Phiên: hạn = giờ bắt đầu cộng 60 phút, tính ở server (AC21). `switch` chỉ đổi `current`; không đụng sandbox, nên phần đã làm của sự cố khác còn nguyên (AC20). `check` chấm các check của sự cố `current` và trả kết quả từng check; không ghi vào `progress.json`. `submit`, hoặc lần gọi `session`/`results` đầu tiên sau hạn, khóa phiên và chấm cả 8 sự cố; điểm sự cố = tỉ lệ trọng số check đạt trong các check không có `atStart: pass`; nếu một check `atStart: pass` fail thì điểm sự cố là 0; điểm bài = trung bình theo trọng số sự cố, đạt khi điểm chưa làm tròn từ 70%. Điểm lưu (bài và từng sự cố) làm tròn xuống 2 chữ số sau khi bỏ nhiễu dấu phẩy động, nên điểm hiển thị không bao giờ chạm ngưỡng khi không đạt; sự cố hỏng check giữ nền mang `guardBroken: true`. `results` giữ 100 lần thi mới nhất. Từ lúc bắt đầu chấm, phiên không còn làm chủ sandbox cho shell mới; hết giờ đúng lúc khóa bận thì terminal đóng ngay và timer chấm lại khi khóa rảnh. `switch` hay `submit` sau hạn chấm theo `time`; `submit` gặp khóa bận sau hạn trả 409 `EXAM_BUSY`. Khi phiên khóa và sau `abandon`, API xóa sandbox (lỗi chỉ ghi log). Phiên trỏ tới bộ đề không còn trong `labs/mock/` (kể cả khi bộ đề không nạp được lúc API khởi động) kết thúc như `abandon` (không lưu kết quả, đóng terminal, xóa sandbox nếu khóa rảnh), nên cổng thi không đóng mãi. Check không chạy được lúc chấm cuối thì tính là không đạt và mang `error`. `abandon` kết thúc phiên không chấm, giữ khóa sandbox như `check`; sau đó `session` là null. POST `check`, `submit`, `abandon` nhận body `{}`. Phiên `locked` còn trả trong `session` (kèm `result`) tới Start sau. `start`, `switch`, `submit`, `abandon` trả cùng dạng với `GET /api/exam/session` (`ExamSessionResponse`). Route thi gặp khóa sandbox đang giữ thì trả 409 `EXAM_BUSY`.
- Khởi động lại API: phiên `active` trong file lấy lại quyền chủ sandbox. Nếu container hay namespace không còn (ví dụ Docker đã khởi động lại), Check trả check lỗi hạ tầng, lúc chấm cuối các check đó tính là không đạt và mang `error`; người học có thể `abandon`.
- 8 sự cố chung một container: chung tmpfs `/run`, `/var`, `/tmp`, `/root` và PID namespace. Vì vậy file pid, lease và unix socket của dịch vụ trong sự cố nằm dưới `/srv/lab/<node>/`, và setup, solution không dừng tiến trình theo tên (`pkill`, `killall`, `nginx -s` không kèm `-c`/pid riêng); `lab-content-reviewer` soát điều này. Sau hạn giờ, phiên không còn là chủ để mở shell mới (`owner()` trả null) dù việc chấm có thể chậm vài giây vì khóa đang bận.
- Trong lúc có phiên chưa khóa (kể cả đang Start): `hints`, `solution`, `start`, `reset` của mọi lab và `DELETE /api/env/sandbox` trả 409 `EXAM_IN_PROGRESS` (AC22).
- `exam-session.json`: `{ version, session, results }`, ghi atomic; `results` giữ các phiên đã chấm, mới nhất trước. Đọc lỗi thì route thi và cổng `EXAM_IN_PROGRESS` trả 503 `EXAM_STATE_UNREADABLE` và file được giữ nguyên.

### Terminal

Giữ giao thức WS của Kube Dojo (`apps/api/src/terminal/PROTOCOL.md` bên đó): token theo phiên, kiểm Origin, proxy tới ttyd qua IPv4 của container trên mạng Docker.

- Mỗi phiên là một tiến trình ttyd do API khởi động bằng argv cố định: `docker exec -d -e NET_DOJO_TTYD_CREDENTIAL net-dojo-sandbox /usr/local/lib/net-dojo/ttyd-wrapper <IP container> <port> <node>`. Wrapper (`images/sandbox/ttyd-wrapper`, `bash -p`, `PATH` cố định) đọc credential từ biến môi trường, xóa biến đó rồi `exec` `/usr/local/bin/ttyd -i <IP> -p <port> -c <cred> -W /usr/local/bin/node-shell <node>`. Tên node phải khớp regex và thuộc topology đang chạy. Credential là chuỗi ngẫu nhiên 128 bit, sinh riêng cho mỗi phiên, đi vào docker client qua môi trường (`tools/exec.ts` chỉ nhận nó từ `overrides`), không nằm trong argv của tiến trình nào API chạy trên host. Rủi ro còn lại: ttyd 1.7.7 chỉ nhận credential qua `-c` và giữ nó trong cmdline của chính nó, nên `ps` trên host vẫn thấy; chấp nhận vì máy chỉ có một người dùng (AC16 của `docs/specs/2026-12-16-stage-a-hardening.md` v4). Hướng nâng cấp: ttyd nghe Unix socket, bỏ `-c`.
- Thanh chọn node mở phiên mới cho node khác. Tối đa 4 phiên mỗi lúc.
- Module 11: ttyd trong `net-dojo-dind`, shell `sh`. Image `docker:29-dind` không có ttyd; lúc tạo dind, API chép bản ttyd tĩnh đã ghim sha256 (`.data/bin/`) vào container bằng `docker cp`. Bản phát hành `ttyd.x86_64` là binary tĩnh; phase 4 kiểm nó chạy được trên Alpine.
- Module 12: ttyd trong workstation như Kube Dojo.
- Node kind **không có shell tương tác** qua app. Thanh chọn node mở bảng chỉ đọc, API chạy một trong các argv cố định trên node: `nft list ruleset`, `iptables-save`, `ip -j route`, `conntrack -L`. Lý do: node kind là container privileged; shell vào đó cho quyền root gần như trên host. Người học vẫn có thể tự vào node bằng `kubectl debug node/...` hoặc Pod privileged, vì kubeconfig là cluster-admin. Đây là rủi ro cùng loại với dind; người dùng chấp nhận ở D8.

### Reset của dind

Mọi lệnh dọn bên trong dind đều chạy dạng `docker exec net-dojo-dind docker ...`: xóa container và network bên trong, giữ image. Runner trên host cấm `prune` và chỉ xóa theo tên chính xác `net-dojo-*`. Lần tạo dind đầu tiên có bước chuẩn bị: nạp các image mà lab module 11 cần từ host vào volume `net-dojo-dind-cache` (`docker save | docker exec -i net-dojo-dind docker load`), để module 11 chạy offline.

## Stack

| Phần | Lựa chọn | Lý do |
|---|---|---|
| Runtime | Node.js 24, npm workspaces, TypeScript | Giống Kube Dojo, chép được nguyên khung |
| API | Fastify 5, zod 4, yaml | Đã chạy ổn ở Kube Dojo; registry route có sẵn |
| Web | React, Vite, Tailwind, shadcn/ui, TanStack Query (dữ liệu server), Zustand (trạng thái UI), xterm.js | Giống Kube Dojo; brand Bạch Kim Hoàng Thổ đã map sẵn |
| Lưu trữ | File JSON trong `.data/`, ghi atomic (tmp + rename) | Một người dùng, vài KB dữ liệu. Database là thừa (không theo mặc định PostgreSQL của template) |
| Terminal | ttyd 1.7.7 (bản ghim sha256 của Kube Dojo) | Giao thức và test đã có |
| Sandbox image | `debian:bookworm-slim` ghim digest; iproute2, nftables, iptables, tcpdump, iputils, traceroute, mtr, iproute2 `ss`, conntrack, ethtool, bind9-dnsutils, dnsmasq, curl, openssl, nginx, haproxy, socat, netcat-openbsd, wireguard-tools, openssh, libcap2-bin, ttyd | Đủ công cụ cho module 0–10; S1 đã chạy trên base này |
| dind | `docker:29-dind` ghim digest | S2 đạt |
| Kubernetes | kind v0.33.0, `kindest/node:v1.37.0@sha256:a1ed56cf…`, kube-proxy `nftables`, CNI kindnet | S3 đạt; kindnet thực thi NetworkPolicy (bài học Kube Dojo) |
| Test | Vitest (unit, tích hợp opt-in), Playwright (e2e với API giả) | Giống Kube Dojo |

Image sandbox dựng cục bộ bằng `npm run sandbox:build` (cần mạng một lần). Tag là hash nội dung, cách làm như workstation của Kube Dojo. Các bước của lab không bao giờ kéo image.

## Data

Mọi thứ nằm trong `.data/` (gitignored), chỉ API đọc và ghi.

| File | Nội dung | Ghi chú |
|---|---|---|
| `progress.json` | `{ version, labs: { <labId>: { passedAt, attempts, lastCheck } } }` | Ghi atomic; đọc lỗi thì báo, không ghi đè |
| `exam-session.json` | `{ version, session, results }`: phiên thi (bộ đề, giờ bắt đầu, hạn, sự cố đang chọn, trạng thái khóa) và các kết quả đã chấm | Cổng `EXAM_IN_PROGRESS` đọc từ đây; đọc lỗi thì đóng cổng với 503 như Kube Dojo |
| `bin/` | kind, kubectl, ttyd ghim sha256 | `versions/tools.lock.json` |
| `kubeconfig` | kubeconfig của `net-dojo-k8s` | Không bao giờ đụng `~/.kube/config` |
| `sandbox-image.tag`, `workstation-image.tag` | tag image đã dựng | |

Không có dữ liệu cá nhân. Không có migration: khi schema đổi thì tăng `version` và chuyển dữ liệu lúc đọc. Lab nằm trong repo: `labs/mNN/<id>/lab.yaml`, `lesson.md`, `solution.yaml` (`NN` là số module hai chữ số `00`–`12`, phải khớp trường `module`; tên thư mục `<id>` khớp `id`). Loader nạp một lần khi API khởi động; lỗi thì ghi log từng file và trường, route lab trả 503 `LAB_CATALOG_INVALID`. Curriculum ở `curriculum/net-devops.yaml`.

### Schema lab (phần mới so với Kube Dojo)

```yaml
env: sandbox            # sandbox | dind | k8s
topology:               # chỉ cho env: sandbox
  nodes: [client, router, server]
  links:
    - { a: client:eth0, b: router:eth0 }
    - { bridge: br-lan, members: [router:eth1, server:eth0] }
  addresses: { client:eth0: [10.10.1.10/24], router:eth0: [10.10.1.1/24] }
  routes: { client: [ { to: default, via: 10.10.1.1 } ] }     # cấu trúc, không phải chuỗi lệnh
setup:
  steps:
    - { node: router, argv: [/usr/sbin/sysctl, -w, net.ipv4.ip_forward=0] }   # chạy qua node-shell router
    - { node: web, file: nginx.conf, content: "..." }               # ghi /srv/lab/web/nginx.conf qua node-shell
checks:
  - { id: c1, type: reachable, from: client, to: 10.10.2.20, proto: tcp, port: 80, expect: reachable, timeoutMs: 3000, retryMs: 10000 }   # expect: reachable | refused | timeout
  - { id: c2, type: route-via, from: client, to: 10.10.2.20, via: 10.10.1.1 }
  - { id: c3, type: dns-answer, from: client, name: web.lab.test, rtype: A, expect: [10.10.2.20] }
  - { id: c4, type: http, from: client, url: http://web.lab.test/, status: 200, bodyContains: ok }
# solution.yaml: { explanation: "...", steps: [ ...cùng dạng với setup.steps ] }
  - { id: c5, type: exec-output, node: router, argv: [/usr/sbin/nft, -j, list, ruleset], contains: "..." }
  - { id: c6, type: exec-output, node: router, argv: [/usr/sbin/nft, list, chain, inet, filter, forward], contains: "policy drop", atStart: pass }   # check giữ nền, đã đạt lúc Start
```

Tên node, interface và bridge theo regex `^[a-z][a-z0-9-]{0,14}$`. Tên node không được bắt đầu bằng `sw-` (dành cho namespace bridge ẩn, D10). Tên interface tối đa 15 ký tự theo giới hạn của Linux. Loader từ chối loại check lạ, node không có trong topology, và dải địa chỉ ngoài `10.0.0.0/8` hoặc các dải tài liệu (192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24, 2001:db8::/32). `argv[0]` của setup step và check `exec-output` phải là đường dẫn tuyệt đối.

`atStart: pass` (tùy chọn): mặc định harness bắt buộc mọi check fail lúc Start; chỉ đặt `atStart: pass` cho check kiểm trạng thái nền hoặc không hồi quy vốn đã đạt từ đầu (ví dụ firewall phải giữ nguyên).

Test tích hợp đặt `NET_DOJO_SANDBOX_CONTAINER` và `NET_DOJO_SANDBOX_NETWORK` để API dùng container và network riêng; giá trị phải khớp `^net-dojo-test-[a-z0-9][a-z0-9-]{0,40}$`, nếu không API từ chối khởi động. Không đặt thì dùng `net-dojo-sandbox` và `net-dojo-net`.

## Contracts

Lỗi luôn có dạng `{ error: { code, message } }`, giống Kube Dojo. Mã lỗi:

| Mã | HTTP | Ý nghĩa |
|---|---|---|
| `VALIDATION_FAILED` | 400 | Request không hợp lệ |
| `FORBIDDEN_HOST` / `FORBIDDEN_ORIGIN` | 403 | Host hoặc Origin lạ |
| `NOT_FOUND` | 404 | Không tìm thấy |
| `EXAM_IN_PROGRESS` | 409 | Đang có phiên thi |
| `ENV_NOT_READY` | 409 | Môi trường chưa sẵn sàng |
| `DOCKER_UNAVAILABLE` | 503 | Docker không chạy hoặc không có quyền |
| `EXAM_STATE_UNREADABLE` | 503 | Không đọc được file phiên thi |
| `PROGRESS_STATE_UNREADABLE` | 503 | `progress.json` hỏng, không đọc được hoặc của phiên bản mới hơn; file được giữ nguyên |
| `JOB_RUNNING` | 409 | Đã có job tạo môi trường này đang chạy; body nêu `jobId` |
| `TOOL_CHECKSUM_MISMATCH` | 500 | Binary ghim (kind, kubectl, ttyd) sai sha256; không chạy gì |
| `IMAGE_PRELOAD_FAILED` | 500 | Không nạp được image ghim vào dind hay node kind; message nêu tên image |
| `INTERNAL_ERROR` | 500 | Lỗi nội bộ |

Route nào làm thay đổi trạng thái đều khai `mutating: true`, và test sẽ liệt kê danh sách các route đó.

| Route | Ghi? | Mô tả |
|---|---|---|
| `GET /api/health`, `GET /api/preflight` | | Docker, quyền, cgroup v2, AppArmor, RAM, cổng |
| `GET /api/env` | | Trạng thái sandbox, dind, k8s |
| `POST /api/env/k8s` | ✓ | Tạo cluster, nạp image (D5), tạo workstation: một job, trả 202 `{ jobId }`; job đang chạy thì 409 `JOB_RUNNING` (C-D5) |
| `DELETE /api/env/:env` | ✓ | Xóa môi trường (`sandbox`, `dind`, `k8s`); UI hỏi xác nhận trước |
| `GET /api/jobs/:id`, `GET /api/jobs/:id/events` | | Tiến trình và log job |
| `GET /api/curriculum` | | Module, competency, số lab |
| `GET /api/labs`, `GET /api/labs/:id` | | Danh mục và chi tiết lab |
| `POST /api/labs/:id/start`, `check`, `reset`, `hints/:level`, `solution` | ✓ | Giống Kube Dojo |
| `GET /api/labs/:id/topology` | | Topology khai báo cùng trạng thái thật (`ip -j addr`, `ip -j route` theo node) |
| `GET /api/env/k8s/nodes` | | Node của cluster (`kind get nodes`, lọc theo `KindNodeName`) |
| `GET /api/env/k8s/nodes/:node/views/:view` | | `view` ∈ `nft-ruleset`, `iptables-save`, `ip-route`, `conntrack`, mỗi view một argv cố định; `node` khớp `KindNodeName` và đang tồn tại (400 sai mẫu, 404 không có); output cắt ở 256 KiB kèm `truncated`; chỉ đọc |
| `GET /api/progress` | | Tiến độ |
| `GET /api/mocks`, `POST /api/exam/start`, `switch`, `check`, `submit`, `abandon`, `GET /api/exam/session`, `results` | ✓ trừ `mocks` | Mục "Thi thử". `session` và `results` khai `mutating` vì chúng khóa và chấm phiên quá hạn. Mã lỗi thêm: `EXAM_ACTIVE`, `EXAM_NOT_ACTIVE`, `EXAM_MOCK_NOT_FOUND`, `EXAM_INCIDENT_NOT_FOUND`, `EXAM_BUSY` (409, `EXAM_MOCK_NOT_FOUND` và `EXAM_INCIDENT_NOT_FOUND` là 404) |
| `POST /api/terminal/sessions` `{ env, node }`, `GET`, `DELETE /:id`, `GET /:id/ws` | ✓ | Phiên terminal |

Màn hình và luồng:

- **Environment**: preflight, rồi trạng thái từng môi trường, các nút Create/Delete (hỏi xác nhận, nêu tên tài nguyên), log của job.
- **Labs → LabDetail**: Start, đọc bài, làm trong terminal ghép bên phải, Check (kết quả từng check), gợi ý 1→3, lời giải, Reset.
- **Topology**: sơ đồ SVG chia lớp (node xếp theo bậc, link là đường thẳng, nhãn IP ở hai đầu), nút Làm mới.
- **Path**: 13 module, lab tiếp theo.
- **Exam**: đồng hồ, danh sách 8 sự cố, chuyển qua lại. **Result**: điểm theo từng check.

Trang nào cũng có trạng thái rỗng (chưa Start lab, chưa có cluster), đang tải và lỗi kèm cách xử lý (ví dụ `DOCKER_UNAVAILABLE` thì nhắc lệnh `systemctl start docker` và nhóm `docker`).

## Non-functional requirements

- **Security**: mối đe dọa và biện pháp kiểm soát:

  | Mối đe dọa | Biện pháp |
  |---|---|
  | Trang web lạ gọi API (CSRF, DNS rebinding) | Chỉ bind loopback; guard Host/Origin/Sec-Fetch-Site; token terminal so sánh timing-safe |
  | Giá trị từ request chui vào argv | Regex allow-list; node phải thuộc topology; chỉ `spawn` với argv qua `tools/exec.ts` (lint chặn chỗ khác: allow-list module builtin, cấm `eval`/`Function`/`.constructor`, options của `spawn` phải là object literal; `apps/api/src` chỉ chứa `.ts`). Lint chỉ bắt code lỡ tay; code cố tình né (ví dụ `Reflect.construct(Function, …)`, import URL `data:`) vẫn qua, nên mọi thay đổi về chạy tiến trình vẫn cần review sandbox-isolation |
  | Shell người học sửa kernel host | Bỏ `SYS_ADMIN` và các cap nguy hiểm; chỉ mở rw `/proc/sys/net` |
  | Shell người học giữ `CAP_SYS_ADMIN` | Đã bỏ `learner.sysAdmin` (2026-12-16, E1); mọi shell người học luôn drop `CAP_SYS_ADMIN` |
  | Shell người học (`CAP_NET_ADMIN`) tạo macvlan/ipvlan trên `eth0` qua `link-netnsid` để ra bridge host | Bộ lọc nftables ở netns gốc của container (`arp output` gắn mark ngẫu nhiên 32-bit mỗi lần Start, `netdev egress` trên `eth0` `policy drop`, kiểm MAC của container, ARP phải khớp mark + IPv4, IPv4 phải khớp IP + `meta skuid 0`; D14) |
  | Người học đánh tráo binary mà API chạy với đủ quyền | Rootfs chỉ đọc, tmpfs `noexec`, API gọi binary bằng đường dẫn tuyệt đối (D9) |
  | Người học cài file vào `/etc/netns/<node>/` để chương trình chạy với đủ quyền nạp (ví dụ `ld.so.cache` trỏ tới libc giả) | Không có `/etc/netns`; không dùng `ip netns exec`; node-shell dùng `nsenter` và chỉ bind `resolv.conf` (D11) |
  | Cấu hình dịch vụ do người học viết chạy lệnh với đủ quyền | Dịch vụ lab chỉ khởi động qua node-shell (D11) |
  | dind privileged; node kind privileged; `kubectl debug node` | Rủi ro cùng loại, người dùng chấp nhận 2026-12-15 (D8) |
  | Workstation thấy cluster khác (dùng chung network `kind`) | Network riêng `net-dojo-kind` (D7) |
  | Xóa nhầm tài nguyên không thuộc app | Chỉ xóa theo tên `net-dojo-*` chính xác do app sinh; test với container mồi |
  | Chuỗi cung ứng | Image ghim digest, binary ghim sha256 |
  | Shell vào node kind qua app | Không có; chỉ có view với argv cố định |
  | Vite dev server bị DNS rebinding | `server.host: 127.0.0.1`, `allowedHosts` chỉ loopback; bản build do API phục vụ, có guard |
  | Sandbox có thêm cap mặc định của Docker | Phase 4 thử `--cap-drop ALL` + cap cần thiết + `no-new-privileges`; kèm test `unshare -Urm` trong node-shell không ghi được sysctl host (S1b đạt `unshare -Urm` với cap mặc định cộng thêm; `--cap-drop ALL` + `no-new-privileges` chưa kiểm) |

- **Performance**:
  - Start lab dưới 10 giây (AC2): sandbox tạo từ image có sẵn, topology dựng bằng một lượt `ip -batch` cho mỗi node, đo trong test tích hợp.
  - Check có cửa sổ thử lại, mặc định 10 giây.
  - Cluster kind tạo khoảng 30 giây (S3).
- **Availability**:
  - Docker chết: preflight và `DOCKER_UNAVAILABLE`.
  - Sandbox bị xóa từ bên ngoài: `ENV_NOT_READY`, nút Start lại.
  - File `.data` hỏng: báo lỗi, không ghi đè.
- **Observability**: log của API ra stdout, có redact token và credential (chép `redact.ts`). Job có log stream qua SSE. Không có metric.
- **Backup and restore**: chỉ cần chép `.data/progress.json` (và `exam-session.json`). Không có dịch vụ backup.
- **Running cost**: 0 đồng. Đĩa: khoảng 0,3 GB image sandbox, 0,4 GB dind kèm cache, 1,3 GB node kind.

## AC coverage

| PRD AC | Thành phần |
|---|---|
| AC1, AC2, AC3 | `env/sandbox` (dựng topology, Reset), `images/sandbox` |
| AC4, AC5, AC6 | `docker` runner (đặt tên, cờ chạy, `--read-only`), network `net-dojo-net` và `net-dojo-kind`, `env/*`; test tích hợp host-diff (route, link, danh sách network và volume), container mồi, `ReadonlyRootfs` |
| AC7 | Image dựng sẵn, không kéo image trong lab; `net-dojo-net` tạo `--internal`; dind có bước nạp image vào cache; module 12 theo D5 |
| AC8 | `preflight`, `docker/host` |
| AC9, AC10, AC11 | `labs/loader`, `labs/evaluator` (5 loại mạng và `resource`), `packages/shared` schema |
| AC12, AC13 | Harness lab (tests/int), lệnh `curriculum:coverage` |
| AC14, AC15 | `labs/**/lesson.md`, agent `lab-content-reviewer` |
| AC16, AC17 | `terminal` (ttyd, proxy WS), `node-shell`; test tích hợp lặp lại các probe của S1b (bỏ cap, sysctl host, mount, `unshare -Urm`, không tạo được `/etc/netns`, rootfs chỉ đọc, dịch vụ lab chạy không có `SYS_ADMIN`; thêm theo review vòng 3: `unshare -Urmpf` rồi `mount -t proc`, đọc `/proc/<pid>/environ` và ghi `/proc/<pid>/mem` của ttyd, đổi `resolv.conf` thành symlink giữa lúc kiểm và lúc bind, symlink đặt sẵn trong `/srv/lab`, shell node A mở `/run/netns/<B>`) |
| AC18, AC19 | `GET /api/labs/:id/topology`, trang Topology |
| AC20–AC24 | `exam` (tiền tố `i1-`…`i8-`), trang Exam và Result |
| AC25 | `env/dind`, volume cache |
| AC26, AC27 | `env/k8s` (kind, kubeconfig riêng), workstation, route view của node |
| AC28 | `progress`, trang Path |
| AC29, AC30, AC31, AC32 | `apps/web` (trạng thái, hộp xác nhận, a11y, `DESIGN.md` của brand) |
| AC33, AC34 | `server` (bind, guard, cổng 4100/5273), đặt tên `net-dojo-*` |
| AC35 | `tools/exec`, lint cấm shell; agent `sandbox-isolation-reviewer` |

## Decisions

- 2026-12-15 — D1: Cấu hình sandbox theo phương án 1 của S1 (`NET_ADMIN` + `SYS_ADMIN` + AppArmor unconfined; mọi shell người học luôn bỏ `SYS_ADMIN`, chỉ rw `/proc/sys/net`; ngoại lệ `learner.sysAdmin` ở module 2 đã bỏ ngày 2026-12-16) — người dùng chọn — loại: shell giữ `SYS_ADMIN` (E1 cho thấy thoát ra host); sysbox (phải cài trên host).
- 2026-12-15 — D2: Lưu bằng file JSON, không có database — một người dùng, vài KB — loại: SQLite (Kube Dojo chỉ cần nó cho hosted), PostgreSQL (thừa).
- 2026-12-15 — D3: Node kind chỉ có view chỉ đọc, không có shell — node kind là container privileged — loại: shell tương tác vào node.
- 2026-12-15 — D4: Cổng API 4100, web 5273 — không trùng Kube Dojo — loại: dùng chung cổng (không chạy song song được).
- 2026-12-15 — D5: Image cho lab module 12 nạp offline bằng `docker save --platform linux/amd64 <img> | docker exec -i <node> ctr -n k8s.io images import -`. Đã kiểm đạt trên Docker 29 ở spike S5 (2026-12-17) — loại: `kind load docker-image` (lỗi ở S3).
- 2026-12-15 — D6: Mốc chép Kube Dojo là commit `ce7085b` (2026-12-15 20:56). Cây làm việc lúc chọn chỉ còn một dòng `.playwright-mcp/*` trong `.gitignore`, không ảnh hưởng mã (PRD Q4).
  Phase 3 đã chép (đổi tên `kube-dojo` thành `net-dojo`, cổng thành 4100/5273, bỏ phần preflight, terminal và `verifyUpgradeGuards`): `apps/api/src/server/` (`server.ts`, `guards.ts`, `errors.ts`, `validation.ts`, `index.ts`), `apps/api/src/routes/registry.ts`, `routes/health.ts`, phần đầu `main.ts`, test `server.test.ts`, `server-hardening.test.ts`, `helpers/inject.ts`; `tsconfig*.json`, `vitest.config.ts`, `eslint.config.mjs` (thêm luật cấm shell); `apps/web/src/index.css` (bỏ `tw-animate-css`), `vite.config.ts`; phần token và quy tắc của `DESIGN.md`. Phần còn lại trong bảng của `context/kube-dojo-reuse.md` chép ở phase 4 khi có route cần đến.
- 2026-12-15 — D7: Network Docker riêng `net-dojo-kind` cho kind và workstation, qua `KIND_EXPERIMENTAL_DOCKER_NETWORK` — tách khỏi network `kind` của Kube Dojo, để app không tạo network ngoài tên `net-dojo-*` (review vòng 1, B1) — loại: dùng chung `kind` như Kube Dojo.
- 2026-12-15 — D8: Người dùng chấp nhận ngày 2026-12-15. Node kind bắt buộc chạy privileged (kind yêu cầu). PRD AC6 (v3) sửa thành "chỉ `net-dojo-dind` và các node `net-dojo-k8s-*` do kind tạo được chạy privileged", và rủi ro cùng loại được chấp nhận: `kubectl debug node` cho root trên node (review vòng 1, B2 và F3) — loại: bỏ module 12 (mất đích cuối của lộ trình).
- 2026-12-15 — D9: Sandbox chạy rootfs chỉ đọc, tmpfs `noexec` cho các path ghi được, cấu hình lab ở `/srv/lab/<node>/`, API gọi binary bằng đường dẫn tuyệt đối — để shell đã bỏ `SYS_ADMIN` không đánh tráo được binary mà API chạy với đủ quyền (review vòng 1, B3) — loại: chỉ dùng đường dẫn tuyệt đối (người học vẫn ghi đè được chính file đó).
- 2026-12-15 — D10: Bridge dùng chung nằm trong namespace ẩn `sw-<tên>`; tên interface của namespace gốc bị cấm (review vòng 1, F9).
- 2026-12-16 — D12: sandbox chạy `--cap-drop ALL` cộng NET_ADMIN, SYS_ADMIN, NET_RAW, NET_BIND_SERVICE, SETPCAP, SETUID, SETGID, CHOWN, DAC_OVERRIDE, FOWNER, KILL, SYS_CHROOT, với `no-new-privileges` và `apparmor=unconfined` — người dùng chọn 2026-12-16 theo báo cáo S1c (cả hai cấu hình qua mọi probe; `SYS_CHROOT` thêm vì `sshd` cần) — Task 4 thử thêm dnsmasq, haproxy, wg-quick, sshd; thiếu cap nào thì sửa D12 có ghi lý do (kết quả 2026-12-16: dnsmasq, haproxy, sshd chạy được; `wg-quick` bị chặn bởi profile AppArmor của host chứ không phải thiếu cap, D12 giữ nguyên) — loại: giữ cap mặc định của Docker cộng D1 (bề mặt rộng hơn, ví dụ `MKNOD`, `AUDIT_WRITE`, `SETFCAP`).
- 2026-12-15 — D11: node-shell vào node bằng `unshare --mount` + `nsenter --net`, không dùng `ip netns exec`; image không có `/etc/netns`; chỉ `resolv.conf` được bind theo node; dịch vụ lab khởi động qua node-shell. Người dùng đồng ý ngày 2026-12-15; spike S1b đạt (`livrables/reports/2026-12-15-spikes-s1-s3.md`) — vì `ip netns exec` nạp file người học ghi được vào `/etc` trước khi bỏ cap (review vòng 2, N1) — loại: giữ `ip netns exec` và chặn ghi `/etc/netns` bằng quyền file (người học là root).
- 2026-12-16 — D13 [superseded 2026-12-16]: Lý do superseded: review sandbox-isolation E1 cho thấy shell người học giữ `CAP_SYS_ADMIN` trong container AppArmor unconfined có thể remount `/proc/sys` rw và ghi sysctl toàn cục của host (kể cả `kernel.core_pattern`), tức là người học thoát được ra host. Người dùng quyết định bỏ `learner.sysAdmin` và `--sysadmin`; `labs/m02/netns-veth` dùng các node do app tạo sẵn. (Trước đó: lab `learner.sysAdmin: true` truyền `--sysadmin` cho `node-shell` với `unshare --mount --propagation unchanged`.)
- 2026-12-16 — D14: API đặt bộ lọc egress bằng `nftables` trong netns gốc của `net-dojo-sandbox` ngay sau khi container chạy và trước khi dựng topology (`apps/api/src/env/egress-filter.ts`): `table arp sandbox_arp_mark` (`output`, `meta mark set <random-32bit>`) và `table netdev sandbox_egress` (`hook egress device eth0`, `policy drop`, thả gói có `ether saddr != <MAC>`, chỉ cho qua ARP khi khớp mark bí mật đó và `arp saddr ip == <IP>`, và chỉ cho qua IPv4 khi `ip saddr == <IP>` và `meta skuid 0`). Spike và review vòng 1 (2026-12-16) trên kernel 7.0.0-48-generic cho thấy: (1) không có bộ lọc thì `macvlan` (`bridge`, `passthru`) và `ipvlan` (`l2`, `l3`) tạo từ `node-shell` qua `link-netnsid 0` đều ping được gateway của bridge; (2) lọc chỉ theo MAC và IP ở `netdev egress` vẫn lọt `ipvlan l2` giả mạo IP của container (dùng chung MAC `eth0`); (3) `macvlan` KHÔNG xóa `skb->mark` khi đi qua ranh giới netns (chỉ `ipvlan l2` xóa), nên dùng `table ip sandbox_mark` với mark cố định `0x1` bị người học vượt qua bằng `macvlan mode passthru` (mượn đúng MAC của `eth0`) cộng `ping -m 1` hoặc `nft` tự gắn mark `0x1`; (4) bỏ `table ip sandbox_mark` và kiểm `meta skuid 0` trực tiếp tại `netdev egress` chặn cả `macvlan passthru` giả MAC+IP+mark lẫn `ipvlan l2/l3` giả IP (kernel không mang `skb->sk` qua `macvlan`/`ipvlan`), trong khi `ttyd` chạy bằng uid 0 ở netns gốc vẫn nhận và trả lời TCP bình thường; còn ARP từ netns gốc được bảo vệ bằng mark ngẫu nhiên 32-bit sinh riêng mỗi lần Start (không ghi log, chỉ truyền qua stdin tới `nft -f -`). Ngoài ra, `IFLA_TARGET_NETNSID` không di chuyển được `eth0` sang netns khác (`EINVAL`/`ENODEV`). Rủi ro còn lại: gói trả lời do kernel tự sinh ở netns gốc (ICMP error, TCP RST) không có `sk` nên bị drop; IPv6 bị drop theo `policy drop`; người học có `NET_ADMIN` vẫn xóa được `eth0` (chỉ gây DoS cho chính mình, không thoát ra được); mark ARP 32-bit vét cạn được trong vài phút tới vài giờ bằng `AF_PACKET` với `SO_MARK` (macvlan giữ mark qua netns), nhưng frame lọt qua vẫn buộc đúng MAC và IP của container nên chỉ là ARP của chính container, không giả được gateway hay host khác, và IPv4 vẫn bị chặn bởi `skuid 0` (review sandbox-isolation vòng 2); bộ lọc dựa vào hành vi kernel về `skb->sk` nên giữ test tích hợp `sandbox-egress.int.test.ts` trong `verify full`. Loại: chuyển sang `--network none` (không nối tới `ttyd` qua mạng được) hoặc `tc` (không cần khi `nft netdev egress` đã hoạt động).
- 2026-12-17 — D5 đã kiểm (spike S5, `livrables/reports/2026-12-17-spike-s5-kind-offline.md`): `ctr -n k8s.io images import` chạy trên Docker 29.1.3, Pod `imagePullPolicy: Never` dùng được image đã nạp. Bỏ ghi chú `ponytail` của D5.
- 2026-12-17 — C-D1: Lab `env: dind` và `env: k8s` không có topology. Trường `node` của step và check là tên đích cố định: `dind` (chạy `docker exec net-dojo-dind <argv>`) và `workstation` (chạy với user non-root của `net-dojo-workstation`); `ENV_TARGETS` trong `packages/shared/src/lab.ts`. `FileStep` ghi `/srv/lab/<file>` trong container đích qua `docker exec -i <c> tee`. Loại check theo env (`ENV_CHECK_TYPES`): sandbox năm loại mạng; dind chỉ `exec-output`; k8s `exec-output` và `resource`. Các loại probe cần `node-shell` nên chỉ có trong sandbox — loại: cho probe chạy trong dind/workstation (phải viết lại toàn bộ lệnh probe cho hai image khác).
- 2026-12-17 — C-D2: Lab k8s khai `namespaces` (1–3 mục, `lab-<tên>`). Reset xóa rồi tạo lại đúng các namespace này; không đụng `kube-system`, `default` hay namespace khác. Check `resource` chỉ được đọc namespace của lab — loại: một namespace chung cho mọi lab (Reset một lab xóa bài của lab khác).
- 2026-12-17 — C-D3: Tên: `net-dojo-dind-net` (network `--internal` của dind) thêm vào `OWNED_NAMES`; cluster `net-dojo-k8s`, test `net-dojo-test-k8s-<run>` (`KindClusterName`, `isOwnedClusterName`). App không tự xóa container node kind, chỉ gọi `kind delete cluster --name <cluster>` với tên đã qua guard. Lệnh `docker exec` vào node kind (bảng xem node) kiểm tên bằng `KindNodeName`, không bằng `assertOwnedName`. Check `resource` trên kind có namespace phải nêu một namespace của lab; kind không có namespace nằm trong `CLUSTER_SCOPED_KINDS`; check kind `Namespace` chỉ đọc namespace của lab. Lỗi `JOB_RUNNING` mang `error.jobId`.
- 2026-12-17 — C-D4: Phiên bản ghim trong `versions/tools.lock.json` (kind v0.33.0, kubectl v1.37.0, ttyd 1.7.7, sha256 như Kube Dojo `ce7085b`) và `versions/images.lock.json` (digest image dind, node kind, image lab, Envoy Gateway v1.10.0 cùng sha256 của `install.yaml`). Image chưa có trên host được `docker pull` theo digest ở bước chuẩn bị lần đầu (cần mạng một lần, như `sandbox:build`); lab không bao giờ kéo image.
- 2026-12-17 — C-D5: Job nền và SSE chép từ Kube Dojo `apps/api/src/jobs/`; mỗi env tối đa một job đang chạy; `EnvState` có thêm `creating` và `error` kèm `jobId` và `error`.
- 2026-12-17 — C-D6: Giai đoạn C chạy bằng Orca worker; thứ tự gộp: hợp đồng (`packages/shared`), runtime và API, rồi web và lab. Worker không sửa `packages/shared`.
- 2026-12-17 — C-D7: Mọi lệnh kubectl của app chạy trong workstation, không chạy trên host: user `dojo` (uid:gid `1000:1000`, chép từ Kube Dojo `ce7085b`), kubeconfig mount read-only ở `/etc/net-dojo/kubeconfig`. Vì vậy `.data/kubeconfig` chứa kubeconfig nội bộ của cluster (`kind get kubeconfig --internal`, server `https://<cluster>-control-plane:6443`), ghi lại sau khi `kind create cluster --kubeconfig .data/kubeconfig`. Đích `workstation` của C-D1 chạy `docker exec --user 1000:1000 net-dojo-workstation <argv>` — loại: kubectl trên host (thêm một đường chạy binary trên host và cần kubeconfig thứ hai).
- 2026-12-19 — C-D2a (ngoại lệ hẹp của C-D2, NETDOJO-SPC-005 AC18): setup của `coredns-ndots-incident` (chạy lúc Start và Reset) ghi lại ConfigMap `kube-system/coredns` bằng Corefile mặc định của image node kind đã ghim rồi chờ CoreDNS chạy lại. Chỉ ConfigMap này và lệnh `rollout restart deployment/coredns` (ghi annotation pod template của deployment `kube-system/coredns`), chỉ để khôi phục bản gốc; không lab nào khác ghi vào `kube-system`. Lý do: check của bài đọc Corefile để chặn lối tắt, nên Reset phải trả được Corefile về ban đầu. Loại: bỏ phần kiểm Corefile.
- 2026-12-19 — Ghi nhận vận hành (NETDOJO-SPC-005 AC16), không đổi thiết kế: (1) lần đầu tạo cluster kind trên một host mới, kernel host tải module `nf_tables` và `nft_*` cho kube-proxy và kindnet; đây là hệ quả của D8 (node privileged dùng kernel của host), cùng loại với `wireguard` ở quyết định D-B1. (2) Bước nạp image Envoy Gateway dùng `docker save` không có `--platform`; cách này chỉ đúng với image store containerd của Docker 29 (giữ một platform), Docker đổi hành vi thì thêm `--platform linux/amd64` như D5. (3) Image `envoyproxy/ratelimit` không ghim trong `versions/images.lock.json` vì app không bật rate limit của Envoy Gateway; bật tính năng đó thì phải ghim và nạp offline trước.
