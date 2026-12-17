# Mạng Pod và vai trò của CNI (kindnet)

## 1. Kiến thức nền tảng

Trong mô hình mạng của Kubernetes, mọi Pod trong cluster đều có một địa chỉ IP riêng và có thể giao tiếp trực tiếp với mọi Pod khác trên bất kỳ node nào **không qua NAT**. Cụ thể:

- **PodCIDR trên từng node**: mỗi node trong cluster được cấp một dải IP riêng (ví dụ `10.244.1.0/24` cho node thứ nhất, `10.244.2.0/24` cho node thứ hai).
- **Vai trò của CNI (Container Network Interface)**: khi một Pod được tạo trên node, kubelet gọi plugin CNI để tạo cặp giao diện ảo `veth` nối network namespace của Pod vào không gian mạng của node và cấp cho Pod một IP nằm trong `PodCIDR` của chính node đó.
- **kindnet trong `kind`**: cluster `kind` dùng `kindnetd` làm CNI mặc định. Thay vì đóng gói overlay (như VXLAN), `kindnetd` cấu hình định tuyến trực tiếp (L3 routing): trên mỗi node, nó thêm các route tới `PodCIDR` của các node khác với `via <IP_node_đích> dev eth0`.

## 2. Cách quan sát

Trong terminal `workstation`, bạn có thể kiểm tra cấu trúc mạng Pod và node bằng `kubectl`:

1. Xem `PodCIDR` của từng node và địa chỉ IP nội bộ (`INTERNAL-IP`) của node:

```sh
kubectl get nodes -o wide
kubectl get nodes -o custom-columns=NAME:.metadata.name,PODCIDR:.spec.podCIDR
```

2. Xem Pod `web` (đã được tạo sẵn trong namespace `lab-pod-cni`) đang nằm trên node nào và mang IP gì:

```sh
kubectl -n lab-pod-cni get pod web -o wide
```

3. Trên giao diện Net Dojo, mở bảng xem node **`ip-route`** của các node worker (ví dụ `net-dojo-k8s-worker` và `net-dojo-k8s-worker2`). Bạn sẽ thấy các dòng route mà `kindnet` cài đặt:

```text
10.244.1.0/24 via 172.x.x.x dev eth0
10.244.2.0/24 via 172.x.x.y dev eth0
```

Và cho mỗi Pod đang chạy trên chính node đó, có một route `/32` trỏ thẳng ra giao diện `veth...` tương ứng.

## 3. Nhiệm vụ

Trong namespace `lab-pod-cni`:

1. Kiểm tra node mà Pod `web` đang chạy.
2. Tạo một Pod tên **`client`** dùng image `busybox:1.37` (với `imagePullPolicy: IfNotPresent` và lệnh `sleep 3600`) được lập lịch lên **node worker còn lại** (khác node với `web`, và **không** bật `hostNetwork: true`).
3. Xác nhận `client` nhận IP thuộc `PodCIDR` của node mới và gọi HTTP thành công tới Pod IP của `web` trên cổng `80`.

Ví dụ manifest (thay `<worker-khac>` bằng tên node worker còn lại):

```sh
cat <<'EOF' | kubectl -n lab-pod-cni apply -f -
apiVersion: v1
kind: Pod
metadata:
  name: client
spec:
  nodeName: <worker-khac>
  containers:
    - name: busybox
      image: busybox:1.37
      imagePullPolicy: IfNotPresent
      command: ["sleep", "3600"]
EOF
```

## 4. Cách tự kiểm tra

```sh
kubectl -n lab-pod-cni get pods -o wide
WEB_IP=$(kubectl -n lab-pod-cni get pod web -o jsonpath='{.status.podIP}')
kubectl -n lab-pod-cni exec client -- wget -qO- -T 3 "http://${WEB_IP}:80/"
```

Kết quả mong đợi: `web` và `client` nằm trên hai node worker khác nhau, và lệnh `wget` trả về trang HTML có dòng `Welcome to nginx!`.

## Nguồn

- Kubernetes Docs — Cluster Networking: https://kubernetes.io/docs/concepts/cluster-administration/networking/
- Kubernetes Docs — Pods: https://kubernetes.io/docs/concepts/workloads/pods/
- kind Docs — Configuration & Networking (kindnet): https://kind.sigs.k8s.io/docs/user/configuration/#networking
