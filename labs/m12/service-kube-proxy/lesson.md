# Service ClusterIP và định tuyến qua kube-proxy (nftables)

## 1. Kiến thức nền tảng

Địa chỉ IP của Pod có thể thay đổi mỗi khi Pod bị xóa hoặc tạo lại. **Service** cung cấp một địa chỉ IP ảo ổn định (**ClusterIP**) và một tên DNS nội bộ đứng trước tập hợp các Pod khớp với `selector` của Service đó.

Chuỗi hoạt động từ Service xuống tầng mạng của node:

1. **Selector và EndpointSlice**: controller trong control plane theo dõi các Pod khớp `spec.selector` của Service và ghi danh sách IP/cổng của chúng vào tài nguyên **EndpointSlice**.
2. **kube-proxy**: chạy trên mỗi node, theo dõi các Service và EndpointSlice rồi lập trình quy tắc chuyển tiếp gói tin (DNAT và cân bằng tải) từ ClusterIP sang IP của các Pod backend.
3. **Các chế độ của kube-proxy**: trên Linux, chế độ mặc định của `kube-proxy` (và của `kind`) là **`iptables`** (dùng chuỗi netfilter và trạng thái conntrack của nhân Linux); một phiên bản Kubernetes tương lai sẽ chuyển mặc định sang **`nftables`**. Trong môi trường học này, Net Dojo cấu hình sẵn cluster với `kubeProxyMode: nftables`. Ngoài ra còn có chế độ **`ipvs`**, nhưng đã bị đánh dấu lỗi thời (deprecated: tắt mặc định từ v1.40 và loại bỏ ở v1.43).

## 2. Cách quan sát

Trong terminal `workstation`, kiểm tra trạng thái hiện tại của namespace `lab-svc-kp`:

```sh
kubectl -n lab-svc-kp get pods --show-labels
kubectl -n lab-svc-kp get service web-svc -o wide
kubectl -n lab-svc-kp get endpointslices -l kubernetes.io/service-name=web-svc
```

Bạn sẽ thấy Deployment `backend` có 2 Pod mang nhãn `app=backend` đang chạy, nhưng `web-svc` đang có selector sai (`app=wrong-app`) nên `EndpointSlice` không có địa chỉ Pod nào.

Tiếp theo, mở bảng xem node **`nft-ruleset`** trên một node trong giao diện Net Dojo (ví dụ `net-dojo-k8s-worker`) và tìm `table ip kube-proxy`:

- **Trước khi sửa (Service chưa có endpoint)**: địa chỉ `<clusterIP> . tcp . 80` nằm trong `map no-endpoint-services`, trỏ tới `goto reject-chain` (thực hiện hành động `reject`), nên `wget` từ `client` báo lỗi `Connection refused`.
- **Sau khi sửa selector đúng**: `kube-proxy` chuyển Service sang `map service-ips`:

```text
map service-ips { <clusterIP> . tcp . 80 : goto service-<hash>-lab-svc-kp/web-svc/tcp/http }
```

Và bên trong chain `service-<hash>-lab-svc-kp/web-svc/tcp/http`, `kube-proxy` dùng biểu thức chọn ngẫu nhiên để DNAT tới các Pod backend (dưới đây là dòng do `nft list ruleset` in lại):

```text
meta l4proto tcp dnat ip to numgen random mod 2 map { 0 : <podIP_1> . 80, 1 : <podIP_2> . 80 }
```

*(Lưu ý: dạng viết đầy đủ trong mã nguồn `kube-proxy` là `meta l4proto tcp dnat ip addr . port to numgen random mod 2 map { ... }`; `nft list ruleset` in gọn thành `dnat ip to ...`.)*

## 3. Nhiệm vụ

Trong namespace `lab-svc-kp`:

1. Kiểm tra lại nhãn của Deployment `backend` và selector hiện tại của Service `web-svc`.
2. Sửa `spec.selector.app` của Service `web-svc` thành **`backend`** để Service chọn đúng các Pod của `backend` (giữ nguyên kiểu ClusterIP).
3. **(Quan sát)** Mở bảng xem node **`nft-ruleset`** và quan sát `table ip kube-proxy` đã chuyển `web-svc` từ `no-endpoint-services` sang `service-ips` với rule `meta l4proto tcp dnat ip to numgen random mod 2 ...` (dạng viết đầy đủ trong mã nguồn là `dnat ip addr . port to numgen random mod 2 ...`).
4. Kiểm tra kết nối HTTP từ Pod `client` tới `http://web-svc/`.

## 4. Cách tự kiểm tra

```sh
kubectl -n lab-svc-kp get endpointslices -l kubernetes.io/service-name=web-svc
kubectl -n lab-svc-kp exec client -- wget -qO- -T 3 http://web-svc/
```

Kết quả mong đợi: `EndpointSlice` liệt kê đủ 2 IP Pod của `backend`, và lệnh `wget` từ `client` trả về trang HTML có dòng `Welcome to nginx!`.

## Nguồn

- Kubernetes Docs — Service: https://kubernetes.io/docs/concepts/services-networking/service/
- Kubernetes Docs — Virtual IPs and Service Proxies (kube-proxy modes): https://kubernetes.io/docs/reference/networking/virtual-ips/
- Kubernetes Docs — EndpointSlices: https://kubernetes.io/docs/concepts/services-networking/endpoint-slices/
- kind Docs — Networking (kubeProxyMode): https://kind.sigs.k8s.io/docs/user/configuration/#networking
- nftables wiki: https://wiki.nftables.org/
