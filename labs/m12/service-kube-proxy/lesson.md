# Service ClusterIP và định tuyến qua kube-proxy (nftables)

## 1. Kiến thức nền tảng

Địa chỉ IP của Pod có thể thay đổi mỗi khi Pod bị xóa hoặc tạo lại. **Service** cung cấp một địa chỉ IP ảo ổn định (**ClusterIP**) và một tên DNS nội bộ đứng trước tập hợp các Pod khớp với `selector` của Service đó.

Chuỗi hoạt động từ Service xuống tầng mạng của node:

1. **Selector và EndpointSlice**: controller trong control plane theo dõi các Pod khớp `spec.selector` của Service và ghi danh sách IP/cổng của chúng vào tài nguyên **EndpointSlice**.
2. **kube-proxy**: chạy trên mỗi node, theo dõi các Service và EndpointSlice rồi lập trình quy tắc chuyển tiếp gói tin (DNAT và cân bằng tải) từ ClusterIP sang IP của các Pod backend.
3. **Các chế độ của kube-proxy**: trên Linux, `kube-proxy` hỗ trợ chế độ **`nftables`** (mặc định được bật trong cluster `kind` v1.37 của bài này), **`iptables`** (dùng chuỗi netfilter và trạng thái conntrack của nhân Linux) và **`ipvs`**. Ở chế độ `nftables`, `kube-proxy` tạo bảng `table ip kube-proxy` với các map tra cứu trực tiếp ClusterIP → chain dịch vụ → danh sách endpoint để DNAT gói tin.

## 2. Cách quan sát

Trong terminal `workstation`, kiểm tra trạng thái hiện tại của namespace `lab-svc-kp`:

```sh
kubectl -n lab-svc-kp get pods --show-labels
kubectl -n lab-svc-kp get service web-svc -o wide
kubectl -n lab-svc-kp get endpointslices -l kubernetes.io/service-name=web-svc
```

Bạn sẽ thấy Deployment `backend` có 2 Pod mang nhãn `app=backend` đang chạy, nhưng `web-svc` đang có selector sai (`app=wrong-app`) nên `EndpointSlice` không có địa chỉ Pod nào.

Tiếp theo, mở bảng xem node **`nft-ruleset`** trên một node trong giao diện Net Dojo (ví dụ `net-dojo-k8s-worker`) và tìm `table ip kube-proxy`. Khi Service chưa có endpoint, gói tin tới ClusterIP sẽ bị từ chối/rớt; sau khi bạn sửa selector, `kube-proxy` sẽ cập nhật các chain `service-...` và `endpoint-...` với địa chỉ IP của 2 Pod `backend` để DNAT lưu lượng vào cổng `80` của Pod.

## 3. Nhiệm vụ

Trong namespace `lab-svc-kp`:

1. Kiểm tra lại nhãn của Deployment `backend` và selector hiện tại của Service `web-svc`.
2. Sửa `spec.selector.app` của Service `web-svc` thành **`backend`** để Service chọn đúng các Pod của `backend`.
3. Mở bảng xem node **`nft-ruleset`** và quan sát bảng `kube-proxy` đã có rule DNAT trỏ tới các Pod `backend`.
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
- nftables wiki: https://wiki.nftables.org/
