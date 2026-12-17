# Net Dojo: thiết kế

Doc: NETDOJO-DES-001
Version: 1.2
Updated: 2026-12-17 08:00 +0700
Status: approved    Type: design
Approved by: người dùng, 2026-12-15 (duyệt v0.2 không sửa; 1.0 chỉ đổi phần đầu)
Lịch sử: 0.1 bản đầu (20:45); 0.2 thêm quyết định sau builder check, đánh dấu "Claude quyết"; 1.0 duyệt; 1.1 thêm đính chính mục 7.2 theo D8 và D11 (người dùng đồng ý 2026-12-15); 1.2 đổi cách tính điểm thi: check giữ nền không có điểm (người dùng chọn 2026-12-17, review toàn giai đoạn B vòng 1).
Owner: người dùng (người học duy nhất) · Tác giả: Claude (Opus 5.5)
Căn cứ: trao đổi ngày 2026-12-15; mã và tài liệu `~/DEV/kube-dojo` (README, PRODUCT.md, DESIGN.md, AGENTS.md, `labs/networking/`); giáo trình nguồn `~/Downloads/a-to-z-of-networking source code/a-to-z-of-networking-main` (11 module, MIT).

## 1. Ý định và lý do

Người dùng hiện chưa biết gì về mạng và muốn học mạng để đi sâu vào DevOps. Họ đã có Kube Dojo, một app cục bộ dạy Kubernetes và CKAD bằng lab thật, có Check/Reset. Họ muốn có một app tương tự cho mạng: học bằng cách làm trên sandbox thật, có chấm điểm, đi từ con số 0 đến mức hiểu phần mạng bên dưới Docker và Kubernetes.

Net Dojo là repo và app riêng, tách khỏi Kube Dojo (người dùng chọn ngày 2026-12-15). Lý do: lộ trình, sandbox và bất biến an toàn khác Kube Dojo. Ghép chung sẽ kéo theo quá nhiều ngoại lệ.

## 2. Người dùng

Chỉ có một người: chủ dự án, học một mình trên máy Linux của mình, có Docker. Người này:

- chưa biết gì về mạng;
- dùng được terminal Linux cơ bản (cd, cat, sudo, sửa file), vì đã học qua Kube Dojo (đây là giả định, xem mục 9);
- chưa dùng cloud nào.

Không có người dùng thứ hai, không đăng nhập, không chế độ hosted.

## 3. Mục tiêu, ngoài phạm vi, phản mục tiêu

### Mục tiêu

1. Đưa người học từ con số 0 đến mức tự dựng và tự debug được mạng Linux, Docker và Kubernetes ở mức DevOps.
2. Mỗi kỹ năng có lab thật trên sandbox, được chấm bằng check khai báo, có lời giải tham chiếu và Reset.
3. Mỗi chủ đề có hai nhịp: lab "dựng để hiểu" trước, sau đó lab "xử lý sự cố" (có lỗi sẵn, phải tìm và sửa).
4. Cuối khóa có bài thi thử dạng sự cố, bấm giờ.
5. Học xong thì sang được phần mạng của Kube Dojo, CKA và CKS mà không phải học thuộc.

Thước đo thành công (đề xuất, người dùng sửa được): hoàn thành mọi module chỉ bằng app, và đạt từ 70% trở lên ở bài thi thử sự cố.

### Ngoài phạm vi (v1)

- Track Software Engineer. Phần SWE có ích cho DevOps (timeout, retry, keep-alive, TLS phía client) được lồng vào các bài liên quan.
- Chế độ hosted, nhiều người dùng, đăng nhập, trang admin.
- Cloud thật (AWS/GCP/Azure). Mạng cloud chỉ dạy ở mức khái niệm, kèm mô phỏng trung tính.
- Thiết bị mạng của hãng (Cisco, Juniper), chứng chỉ mạng (CCNA và tương tự).
- Lab CDN và proxy forward. Hai phần này chỉ có bài giảng khái niệm.
- three.js và hình 3D.

### Phản mục tiêu (chạy được nhưng vẫn coi là thất bại)

- App hoặc lab đổi mạng của máy host: route, nftables/iptables, DNS, interface ngoài những gì Docker tự tạo cho container của app.
- Một lab báo đạt khi người học chưa làm, hoặc báo chưa đạt khi đã làm đúng.
- Bài giảng sai hoặc lỗi thời so với tài liệu gốc. Ví dụ đã thấy trong nguồn a-to-z: TCP gửi gói sau mỗi ACK, iptables mode "stateless".
- Bài giảng ngầm giả định kiến thức mà người ở mức 0 chưa có.
- Giao diện giấu câu lệnh sau nút bấm. Người học phải gõ lệnh trong terminal.

## 4. Ràng buộc

- Chạy cục bộ trên Linux (Ubuntu 22.04+ hoặc Debian 12+), có Docker Engine, cgroup v2, Node.js 24+.
- API và web chỉ bind `127.0.0.1`.
- Tài nguyên: chạy được trên máy 8 GB RAM. Mỗi lúc chỉ chạy một sandbox; riêng module Kubernetes thì một cluster kind.
- Brand: hệ thiết kế cá nhân "Bạch Kim Hoàng Thổ" (skill `personal-brand`), giống Kube Dojo.
- Ngôn ngữ: giao diện tiếng Anh (khớp thuật ngữ lệnh), bài giảng tiếng Việt, câu lệnh và output giữ nguyên.
- Nguồn nội dung: giáo trình a-to-z theo giấy phép MIT, phải ghi nguồn và giữ thông báo giấy phép ở phần dùng lại. Phần viết mới dẫn nguồn chính thức (man page iproute2, wiki nftables, tài liệu WireGuard, kubernetes.io, RFC). Mỗi bài giảng qua một lượt review độc lập.
- Dữ liệu công ty không được dùng để huấn luyện mô hình. Dự án này không chứa dữ liệu công ty.

## 5. Phương án đã xét

| Phương án | Được | Mất |
|---|---|---|
| A. Thêm track Network vào Kube Dojo | Dùng lại gần như toàn bộ code; tiến độ học liền mạch sang CKAD | Thêm ngoại lệ cho bất biến "workstation không privileged"; phải ẩn track ở hosted; code gắn với CKAD |
| **B. Repo net-dojo riêng, chép khung Kube Dojo rồi bỏ phần CKAD (đã chọn)** | Lộ trình, sandbox và bất biến riêng, đúng với mục tiêu học mạng | Code bị nhân đôi so với Kube Dojo, lỗi sửa một bên không tự sang bên kia; khối lượng ban đầu lớn hơn |
| C. Docker compose/containerlab + markdown + script chấm, không có web (đã loại) | Nhanh nhất | Mất terminal trong trình duyệt, Check/Reset, giao diện; không còn giống Kube Dojo |

Người dùng chọn B ngày 2026-12-15, vì "phù hợp với lộ trình nhất". Hệ quả: tên Kube Dojo giữ nguyên, không đổi định danh nào bên đó.

## 6. Những điều người dùng đã quyết

- Chỉ chạy cục bộ, một người dùng là chính họ.
- Bắt đầu từ con số 0, mục tiêu là DevOps chuyên sâu.
- Chỉ có track DevOps.
- Chưa dùng cloud nào: mạng cloud dạy theo khái niệm chung, mô phỏng đặt tên trung tính.
- Repo riêng `net-dojo`.
- Giao diện theo brand cá nhân Bạch Kim Hoàng Thổ.

## 7. Thiết kế (đề xuất của Claude, người dùng sửa được)

### 7.1 Stack và cách dựng

Dùng stack của Kube Dojo: npm workspaces, `apps/api` (Fastify 5, zod, yaml), `apps/web` (React, Vite, TypeScript, Tailwind, shadcn/ui, TanStack Query, Zustand), `packages/shared` (schema zod). Repo được dựng bằng cách chép từ Kube Dojo rồi bỏ phần không dùng.

Phần chép và giữ lại:
- khung web và `DESIGN.md`;
- terminal trong trình duyệt (ttyd, phiên có token, kiểm Origin);
- `tools/exec.ts` (chỉ `execFile` với mảng tham số);
- bộ tải công cụ ghim phiên bản có kiểm sha256;
- engine lab: loader, evaluator, Check/Reset/hint/solution, tiến độ;
- engine thi thử;
- `scripts/verify.sh`;
- khung tài liệu agent (AGENTS.md, MAP.md, change-log).

Mốc chép (Claude quyết): một commit sạch của Kube Dojo, ghi hash vào `docs/ARCHITECTURE.md` của Net Dojo. Ngày 2026-12-15 HEAD là `739d372` nhưng còn 42 thay đổi chưa commit, nên phải chờ có commit sạch rồi mới chép. Sau khi chép, hai repo phát triển riêng, không tách package dùng chung.

Phần bỏ:
- catalog nhiều phiên bản Kubernetes và CKAD curriculum;
- Explorer Kubernetes;
- toàn bộ chế độ hosted (tenant, auth, admin, SQLite, deploy).

### 7.2 Sandbox mạng

- Một container sandbox duy nhất, tên `net-dojo-sandbox`, dựng từ image ghim theo digest. Image chứa: iproute2, nftables, iptables-nft, tcpdump, iputils, traceroute, mtr, ss, conntrack-tools, ethtool, bind9-dnsutils, dnsmasq, curl, openssl, nginx, haproxy, socat, netcat, wireguard-tools, openssh.
- Mỗi lab khai báo một **topology**: các node (mỗi node là một network namespace bên trong sandbox), các link (cặp veth hoặc bridge), địa chỉ và route ban đầu. App dựng topology bằng lệnh `ip` chạy qua `docker exec` với argv cố định.
- Sandbox không bao giờ chạy với `--network host`. Không mount Docker socket. Không mount thư mục host, chỉ có một volume nháp riêng. Mọi thay đổi mạng chỉ xảy ra trong network namespace của container.
- Dùng tập capability nhỏ nhất đủ để chạy `ip netns`, nftables, tcpdump và WireGuard. Dự kiến cần `NET_ADMIN`, `NET_RAW`, và có thể `SYS_ADMIN` cho `ip netns add`. **Spike S1** xác nhận tập này trước khi viết lab (mục 8).
- Reset: xóa và tạo lại container sandbox, rồi dựng lại topology của lab. Không cần dọn từng phần.
- Vòng đời (Claude quyết): mỗi lần Start một lab thì sandbox được tạo mới. Các lab độc lập với nhau; `prerequisites` chỉ là kiến thức cần có trước, trạng thái không truyền từ lab này sang lab khác.
- Không phụ thuộc Internet (Claude quyết): sau lần tải image đầu tiên, mọi lab và check chạy offline. Thứ gì "bên ngoài" đều được mô phỏng trong topology: root DNS và authoritative DNS cục bộ cho bài DNS, "Internet" giả cho bài NAT và cloud, registry cục bộ cho dind. Mục đích là chấm điểm ổn định, không phụ thuộc mạng thật. Sandbox không có đường ra Internet thật trong lúc làm lab.
- Không trùng địa chỉ với mạng thật: topology dùng dải địa chỉ dành cho tài liệu và thử nghiệm (192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24, 2001:db8::/32) cho "Internet" giả, và một dải 10.x riêng cho mạng nội bộ, tránh trùng với LAN hay VPN của máy host.
- Terminal của người học mở shell root bên trong sandbox. Thanh chọn node cho phép vào shell của từng node (`ip netns exec <node> bash`).
  Đính chính 2026-12-15: không dùng `ip netns exec`; shell vào node qua `node-shell` (`unshare --mount` + `nsenter --net`), theo `docs/ARCHITECTURE.md` D11. Ngoài dind, các node kind `net-dojo-k8s-*` cũng chạy privileged (D8), nên câu "ngoại lệ duy nhất" ở mục 7.3 không còn đúng.

### 7.3 Sandbox cho module Docker và Kubernetes

- **Docker**: một container Docker-in-Docker riêng, `net-dojo-dind`, chạy `--privileged`. Đây là ngoại lệ duy nhất dùng privileged. Container này chỉ tồn tại trong lúc làm lab module Docker, bị xóa khi Reset hoặc khi chuyển module. Người học dùng `docker` bên trong nó, không bao giờ đụng Docker của máy host.
  `ponytail: privileged dind chỉ chấp nhận được vì app chạy cục bộ một người dùng; nếu có chế độ hosted thì phải thay bằng sysbox hoặc rootless.`
- **Kubernetes**: một cluster kind tên `net-dojo-k8s`, ghim phiên bản (1 control-plane, 2 worker, để có traffic giữa các node). Kubeconfig riêng ở `.data/kubeconfig`. Quy tắc an toàn chép từ Kube Dojo: chỉ tạo và xóa cluster mang tên do app sinh ra, mọi lệnh dùng `--kubeconfig` riêng, không đọc `~/.kube/config`. Tên `net-dojo-*` không trùng tiền tố `kube-dojo-*`, nên hai app chạy song song không đụng nhau.

### 7.3a Terminal và "node" trong từng môi trường (Claude quyết, sau builder check)

Một "node" được xác định bằng cặp (môi trường, đích):

- Sandbox mạng: đích là một network namespace trong `net-dojo-sandbox`.
- Docker: đích là chính container `net-dojo-dind` (nơi chạy lệnh `docker`), hoặc một container con bên trong nó (`docker exec` từ trong dind).
- Kubernetes: đích là container workstation `net-dojo-workstation` (có kubectl, gắn vào network `kind` của Docker, giống Kube Dojo), hoặc một node kind.

Terminal và check đều do API mở bằng `docker exec` từ phía host, với argv cố định. Người học không bao giờ được cấp Docker socket; sandbox vẫn không có socket. Thanh chọn node trong Terminal liệt kê các đích của môi trường đang mở. Shell vào node kind dùng để xem rule của kube-proxy (`nft list ruleset`, `iptables-save`), chỉ có trong module 12.

Vòng đời môi trường nặng:

- dind giữ một volume cache image riêng. Reset chỉ xóa container và network bên trong dind, không xóa image. Image cho lab được nạp sẵn từ image ghim, không kéo từ Internet trong lúc làm lab.
- Cluster kind tạo một lần khi vào module 12 (có tiến trình và log như Kube Dojo). Reset từng lab chỉ dọn namespace của lab, như Kube Dojo. Xóa cluster thì phải bấm Delete và xác nhận.

### 7.4 Lab và chấm điểm

- Schema lab chép từ Kube Dojo (`id`, `title`, `track`, `kind: guided|drill|incident`, `level`, `minutes`, `prerequisites`, `objectives`, `checks`, `hints`, lời giải). Thay `setup.manifests` bằng `topology` và `setup.steps`. `setup.steps` là danh sách argv cố định, mỗi bước chạy trên một node.
- Các loại check (tập cố định, khai báo, không có script từ request):
  - `exec-output`: chạy argv trên node X, so `equals` / `contains` / `regex`. Đây là loại chính, giống Kube Dojo.
  - `reachable`: từ node X tới IP/tên Y qua giao thức icmp/tcp/udp/port; mong đợi đến được hoặc bị chặn.
  - `dns-answer`: node X hỏi tên Y kiểu T, mong đợi đáp án Z.
  - `http`: từ node X gửi request tới URL, mong đợi status, header hoặc body.
  - `route-via`: từ node X tới đích Y, mong đợi đi qua next-hop hoặc interface Z (dựa trên `ip -j route get`).
  - `resource` và `exec-output` trên kind, chỉ cho module Kubernetes (chép từ Kube Dojo).
- Lệnh trong file lab chỉ chạy bên trong sandbox, dind hoặc kind, không bao giờ chạy trên host.
- Mỗi check có thời gian chờ và cửa sổ thử lại (Claude quyết; mặc định ví dụ: thử lại đến 10 giây). Lý do: bài TIME_WAIT, TTL và timeout của conntrack phụ thuộc thời gian. Lab nào phụ thuộc thời gian phải đặt timer ngắn khi setup, ví dụ TTL vài giây hoặc `nf_conntrack` timeout ngắn trong namespace, để chấm nhanh và ổn định.
- Mọi lab có lời giải tham chiếu và test tích hợp chứng minh: chưa làm thì Check fail, áp lời giải thì Check pass, Reset đưa về trạng thái đầu. Lab loại "incident" chứng minh thêm: ở trạng thái đầu, lỗi tái hiện được.

### 7.5 Lộ trình (curriculum)

File `curriculum/net-devops.yaml` liệt kê module và competency id (`net.<module>.<skill>`). Mỗi competency có ít nhất một lab guided và một lab drill hoặc incident.

| # | Module | Nội dung chính | Nguồn a-to-z |
|---|---|---|---|
| 0 | Cách học và cách debug | Mô hình tầng, quy trình debug link → IP → route → port → DNS → TLS → app | Không có, viết mới |
| 1 | IP và subnet | IPv4, CIDR, subnet, gateway, ARP, IPv6 cơ bản | 01 (bỏ phần class A/B/C, chỉ giữ làm lịch sử) |
| 2 | Linux networking | interface, `ip addr/route/link`, namespace, veth, bridge, `ip_forward` | Gần như viết mới |
| 3 | NAT và forwarding | SNAT/MASQUERADE, DNAT/port forward, conntrack | Viết mới |
| 4 | TCP/UDP và quan sát | handshake, trạng thái, `ss`, `tcpdump`, timeout và refused, TIME_WAIT | 02 (sửa đoạn ACK) |
| 5 | DNS | `resolv.conf`, `dig`, recursive và authoritative (dnsmasq), TTL, cache | 03 |
| 6 | HTTP và TLS | curl, nginx, status, header, tự dựng CA bằng openssl, chuỗi chứng chỉ, SNI, mTLS | 04 |
| 7 | Firewall | nftables: table, chain, hook, stateful, default drop, log; đối chiếu iptables | 06 (bỏ phần AWS) |
| 8 | Proxy và load balancer | reverse proxy, L4 và L7, health check, header X-Forwarded, timeout, keep-alive; CDN chỉ có khái niệm | 05, 08, 09 (gộp, bỏ phần lặp) |
| 9 | VPN và tunnel | WireGuard, SSH tunnel, MTU | 07 |
| 10 | Mạng cloud (mô phỏng) | VPC, subnet public/private, route table, internet và NAT gateway, security group (nftables), bastion | Viết mới, tên trung tính |
| 11 | Docker networking | bridge, publish port, network tự định nghĩa và DNS nội bộ, rule NAT do Docker tạo | 10 |
| 12 | Kubernetes networking | pod network, Service và kube-proxy (iptables/nftables), CoreDNS và `ndots`, Ingress và Gateway API, NetworkPolicy, CNI | 11 (sửa đoạn "stateless", bỏ Weave) |
| — | Thi thử sự cố | Bấm giờ, nhiều sự cố độc lập, chấm từng phần | — |

Thi thử: đề xuất 60 phút, 8 sự cố, ngưỡng đạt 70%. Hint và lời giải bị khóa trong lúc thi (giống Kube Dojo).

Cách chạy bài thi (Claude quyết, sau builder check):

- Cả 8 sự cố chạy cùng lúc trong một sandbox. Mỗi sự cố có tiền tố tên node riêng (`i1-`...`i8-`) và dải địa chỉ riêng, nên chuyển qua lại giữa các sự cố không mất phần đã làm. Chấm tất cả khi nộp bài hoặc hết giờ, điểm theo từng check. Check giữ nền (`atStart: pass`, đạt sẵn lúc Start) không có điểm; nếu một check như vậy fail thì sự cố đó bằng 0%. Vì vậy bài thi để nguyên được 0%.
- Bài thi v1 chỉ lấy sự cố từ module 1–10 (sandbox), không có Docker và Kubernetes, để không phải chạy dind và kind cùng lúc với sandbox. Phần mạng Docker và Kubernetes được kiểm qua lab incident của module 11–12.

### 7.6 Giao diện

Trang chính, mỗi trang có trạng thái rỗng, đang tải và lỗi:

- **Sandbox**: trạng thái của sandbox, dind và kind; Start, Reset, Delete (hỏi trước, ghi rõ sẽ xóa gì).
- **Labs** và **LabDetail**: bài giảng, mục tiêu, Check theo từng check, hint, lời giải.
- **Topology** (chỉ đọc): sơ đồ 2D SVG gồm node, link, IP và route. Dữ liệu lấy từ topology khai báo, cộng trạng thái thật đọc bằng `ip -j addr` và `ip -j route` trên từng node. Đây là thứ thay cho Explorer của Kube Dojo; người ở mức 0 cần thấy được mạng mình đang dựng.
- **Terminal**: shell vào sandbox, có thanh chọn node.
- **Path**: lộ trình theo module và tiến độ.
- **Exam** và **Result**.

Bố cục, màu và font theo `DESIGN.md` của brand (chép từ Kube Dojo). Mức truy cập WCAG 2.2 AA, dùng được ở 1280 px và 375 px.

### 7.7 Bất biến an toàn (sẽ vào AGENTS.md)

- App không bao giờ đổi route, firewall, DNS hay interface của máy host. Chỉ Docker được tạo bridge và rule cho các container của app.
- Chỉ tạo, xóa container, volume và cluster mang tên do app sinh ra (`net-dojo-*`).
- Gọi tiến trình chỉ qua `execFile` với mảng tham số, không dùng shell string trên host.
- API chỉ bind `127.0.0.1`, kiểm Host và Origin. Id lab, tên node và tham số từ request phải qua allow-list regex.
- Check là dữ liệu khai báo thuộc tập loại cố định ở 7.4.
- Không container nào của người học được mount Docker socket. Terminal và check vào container bằng `docker exec` do API gọi với argv cố định.
- Chỉ `net-dojo-dind` được chạy `--privileged`. Sandbox mạng dùng tập capability đã chốt ở spike S1.

## 8. Spike phải làm trước khi lên kế hoạch chi tiết

- **S1. Capability tối thiểu cho sandbox.** Xác nhận `ip netns add`, veth, bridge, nftables, tcpdump, WireGuard và `ip_forward` (theo từng namespace) chạy được với tập capability nào, và không cần `--privileged`. Kết quả quyết định 7.2.
- **S2. Docker-in-Docker trên Docker 29 / cgroup v2.** Xác nhận `net-dojo-dind` chạy được, network của Docker con không lộ ra host, và Reset dọn sạch.
- **S3. kube-proxy nftables trên kind.** Xác nhận phiên bản kind và Kubernetes đã ghim chạy được kube-proxy ở chế độ `nftables` cho bài module 12.

## 9. Giả định cần người dùng xác nhận

- Người dùng đã dùng terminal Linux cơ bản được. Nếu chưa, thêm module "Linux shell cơ bản" trước module 0.
- Thước đo thành công và thông số thi thử (60 phút, 8 sự cố, ngưỡng 70%) là đề xuất.

## 10. Để lại cho builder

- Phân rã task, thứ tự module, số lab cụ thể mỗi competency.
- Chi tiết schema zod của `topology` và các check mới.
- Thuật toán vẽ sơ đồ Topology.
- Phiên bản cụ thể của image sandbox, kind và Kubernetes (ghim theo digest và sha256, kiểm nguồn chính thức lúc làm).
- Cách chia giai đoạn. Gợi ý: A là khung + sandbox + module 0–3; B là module 4–10; C là module 11–12 + thi thử.
