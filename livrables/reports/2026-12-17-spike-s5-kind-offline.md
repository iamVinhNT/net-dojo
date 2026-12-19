# Spike S5: nạp image offline cho kind (D5) và kích thước Envoy Gateway

Doc: NETDOJO-RPT-005    Version: v1    Updated: 2026-12-17 20:45 +0700
Task: T0 của plan `docs/plans/2026-12-17-phase4-stage-c.md`. Câu hỏi: OQ1, OQ2 của spec NETDOJO-SPC-003.

## Môi trường

- Docker server 29.1.3, dùng containerd image store.
- kind v0.33.0, lấy từ `.data/bin` của Kube Dojo (đã kiểm sha256). Bản kind trên PATH của máy là v0.31.0 nên không dùng.
- kubectl v1.37.0.
- Node image `kindest/node@sha256:a1ed56cfb0e7b93589bdf97c8cd566405a265939e3620fc4f5de89adff580ae5`, có sẵn trên host.
- Cluster `kube-dojo-1-37` của Kube Dojo đang chạy trong suốt spike.

## Cách làm

1. Tạo network `net-dojo-test-kind-s5`.
2. Tạo cluster `net-dojo-test-k8s-s5`:
   - 1 control-plane và 1 worker, `kubeProxyMode: nftables`;
   - `KIND_EXPERIMENTAL_DOCKER_NETWORK=net-dojo-test-kind-s5`, `DOCKER_HOST=unix:///var/run/docker.sock`;
   - `--kubeconfig` trỏ vào scratchpad.
   
   Cluster lên trong 19 s.
3. Kiểm D5: `docker save --platform linux/amd64 busybox:1.37 | docker exec -i <node> ctr -n k8s.io images import -` trên cả hai node.
4. Đo Envoy Gateway: cài `install.yaml` và `quickstart.yaml` của v1.10.0 theo trang chính thức https://gateway.envoyproxy.io/docs/install/install-yaml/.
5. Xóa cluster và network, rồi so trạng thái trước và sau.

## Kết quả

OQ1 (D5): **đạt.**
- `crictl images` trên worker có `docker.io/library/busybox:1.37`.
- Pod chạy `--image-pull-policy=Never` lên ngay. Event là `Pulled: Container image "busybox:1.37" already present on machine`, log in `d5-ok`.
- `ctr import` báo `total: 0.0 B`, nhưng image vẫn dùng được. Vì vậy test không nên dựa vào dòng báo này.

Cluster:
- Network: node chỉ nối vào `net-dojo-test-kind-s5`, không nối vào `kind`.
- `nft list tables` trên node có `ip kube-proxy`, `ip6 kube-proxy` và `inet kindnet-network-policies`.
- Node có sẵn `iptables-save`, `conntrack`, `ip`, `nft` trong `/usr/sbin`. Đủ argv cho 4 view của AC16.

OQ2 (Envoy Gateway v1.10.0): **dưới ngưỡng, chọn Envoy Gateway.**

Image đo trong containerd của node:

| Image | Digest | Kích thước |
|---|---|---|
| `docker.io/envoyproxy/gateway:v1.10.0` | `sha256:c2243d43518bed91d3ed8c2db849a4b7a14ac9b96eb019f2ab104bb1ca8572b1` | 77 MB |
| `docker.io/envoyproxy/envoy:distroless-v1.40.2` | `sha256:09ca6f2140a61ad8df11779a4a30d52b48433d444466328494f9188c9c35eded` | 44,1 MB |
| `registry.k8s.io/gateway-api/conformance/echo-basic:v0.1.0` | `sha256:640d843263062f4391ecd74effd68673a69800852eb4ff31b8452a3301eae83b` | 5,8 MB |

- Tổng image thêm khoảng 127 MB, dưới ngưỡng 1 GiB.
- `install.yaml` còn khai `docker.io/envoyproxy/ratelimit:5ae0682e`, nhưng image này chỉ chạy khi bật rate limit. Lab không bật nên không cần nạp.
- RAM theo `docker stats` sau khi gateway sẵn sàng: control-plane 928 MiB, worker 292 MiB, tổng khoảng 1,2 GiB. Cluster 3 node ước khoảng 1,5 GiB, dưới ngưỡng 6 GiB.
- Gateway chạy được: `curl -H 'Host: www.example.com' http://<ClusterIP của envoy>/get` từ node trả 200.

## Dọn dẹp

- `kind delete cluster --name net-dojo-test-k8s-s5` xóa đúng hai node. `docker network rm net-dojo-test-kind-s5` xóa network.
- Network sau và trước giống nhau. `kind get clusters` vẫn chỉ có `kube-dojo-1-37`.
- `~/.kube/config` vẫn mang mtime 2026-11-21, không đổi.
- Hai container tạm tên ngẫu nhiên của công cụ khác trên máy (`agitated_kare`, `funny_neumann`) đã tự kết thúc trong lúc spike. Spike không gọi lệnh xóa nào ngoài hai lệnh trên.

## Hệ quả cho plan

- Không cần dừng luồng k8s. T10 dùng D5 như ARCHITECTURE đã ghi.
- T1 thêm vào `versions/images.lock.json`: các image trong bảng trên, cùng `busybox:1.37` và `nginx:1.30.9-alpine` (digest dưới đây) làm image lab.
  - `docker@sha256:ff6bd2b68a433ad63bb88db1db2087d0e6d1a5a913b3ca42dfe3cb3bd6475881` (`docker:29-dind`)
  - `busybox@sha256:a7dbc319b1438115a207e11930dc4bb3e643dcb3ec0bdd694bb36cd8fad289ec`
  - `nginx@sha256:83cc137be6094da4a311e2882a048eb15d463ff06250f4c05dd611d27468bdce`
  
  Các digest trên là digest image trên host (RepoDigests). Digest của Envoy Gateway lấy từ `crictl inspecti` trên node.
- Ba image Envoy Gateway chưa có trên host. Bước chuẩn bị lần đầu cần mạng một lần để `docker pull` theo digest, giống `sandbox:build`. Sau đó cluster chạy offline nhờ D5.
- T16 dùng Envoy Gateway v1.10.0 (`install.yaml` ghim theo sha256 của file) cho lab `gateway-netpol`.
