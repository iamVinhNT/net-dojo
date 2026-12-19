# Mạng Pod và vai trò của CNI (kindnet)

## 1. Kiến thức nền tảng

### Khái niệm cơ bản trong Kubernetes

Đây là bài lab Kubernetes đầu tiên trong khóa học. Một số thuật ngữ bạn sẽ gặp xuyên suốt module 12:

- **Node (`control-plane` / `worker`)**: máy chủ (trong `kind` là các container giả lập node) chạy thành phần điều khiển (`control-plane`) hoặc chạy workload của ứng dụng (`worker`).
- **Pod**: đơn vị triển khai nhỏ nhất của Kubernetes, chứa một hoặc nhiều container dùng chung một Linux network namespace và một địa chỉ IP.
- **Manifest & `kubectl`**: `manifest` là tệp YAML mô tả tài nguyên Kubernetes mong muốn; `kubectl` là công cụ dòng lệnh để gửi manifest và truy vấn trạng thái cluster.
- **Deployment, `label` và `selector`**: `Deployment` quản lý số lượng bản sao Pod; `label` là cặp khóa–giá trị gắn trên Pod để `selector` (của Deployment hoặc Service) tìm đúng tập Pod.
- **`nodeName`**: trường trong `spec` của Pod cho phép chỉ định trực tiếp tên node sẽ chạy Pod, **bỏ qua bộ lập lịch (scheduler)**.
- **Kubernetes `namespace` vs Linux network namespace**: `namespace` trong Kubernetes (như `lab-pod-cni`) chỉ là phạm vi gom nhóm và phân tách tài nguyên ở tầng API của cluster — **không phải** Linux network namespace (`ip netns`) mà bạn đã học ở module 2.

### Mô hình mạng Pod và CNI (`kindnet`)

Trong mô hình mạng của Kubernetes, mọi Pod trong cluster đều có một địa chỉ IP riêng và có thể giao tiếp trực tiếp với mọi Pod khác trên bất kỳ node nào **không qua NAT**:

- **PodCIDR trên từng node**: mỗi node trong cluster được cấp một dải IP riêng (ví dụ `10.244.1.0/24`, `10.244.2.0/24`).
- **Vai trò của container runtime và CNI (Container Network Interface)**: từ Kubernetes 1.24, việc quản lý CNI không còn nằm trong `kubelet`. Khi một Pod được tạo trên node, `kubelet` yêu cầu **container runtime** (`containerd` trong `kind`) tạo Pod, và `containerd` gọi plugin **CNI** để đấu nối mạng. Trong `kind`, `kindnet` sử dụng plugin `ptp` (tạo cặp `veth` nối network namespace của Pod với node) và `host-local` (cấp IP từ `PodCIDR` của node), cấu hình tại `/etc/cni/net.d/10-kindnet.conflist` trên mỗi node.
- **`kindnet` định tuyến xuyên node**: thay vì đóng gói overlay (như VXLAN), `kindnetd` cấu hình định tuyến L3 trực tiếp: trên mỗi node, nó thêm các route tới `PodCIDR` của các node khác với `via <IP_node_đích> dev eth0`.

## 2. Cách quan sát

Trong terminal `workstation`, bạn có thể kiểm tra cấu trúc mạng Pod và node bằng `kubectl`:

1. Xem `PodCIDR` của từng node và địa chỉ IP nội bộ (`INTERNAL-IP` trên mạng `net-dojo-kind`):

```sh
kubectl get nodes -o wide
kubectl get nodes -o custom-columns=NAME:.metadata.name,PODCIDR:.spec.podCIDR
```

2. Xem Pod `web` (đã được tạo sẵn trong namespace `lab-pod-cni`) đang nằm trên node nào và mang IP gì:

```sh
kubectl -n lab-pod-cni get pod web -o wide
```

3. **(Quan sát)** Trên giao diện Net Dojo, mở bảng xem node **`ip-route`** của các node (ví dụ `net-dojo-k8s-worker` hoặc `net-dojo-k8s-worker2`). Bảng xem trả về JSON từ `ip -j route` (trong đó có các trường `dst`, `gateway`, `dev`, `scope`, cùng vài trường khác như `flags`, `protocol`, `prefsrc`). Trên một node worker, bạn sẽ thấy route tới `PodCIDR` của hai node còn lại qua `eth0`, ví dụ:

```json
[
  {
    "dst": "10.244.0.0/24",
    "gateway": "<IP_node_control_plane>",
    "dev": "eth0"
  },
  {
    "dst": "10.244.2.0/24",
    "gateway": "<IP_node_worker2>",
    "dev": "eth0"
  },
  {
    "dst": "10.244.1.2",
    "dev": "veth1234abcd",
    "scope": "host"
  }
]
```

Trong đó các route `10.244.<n>.0/24` qua `gateway` là IP của node trên mạng `net-dojo-kind` (tùy cấu hình Docker pool trên máy, ví dụ dải `10.200.x.*`) dẫn tới `PodCIDR` của hai node khác, còn các route `/32` với `scope: "host"` trỏ thẳng ra giao diện `veth...` của từng Pod đang chạy trên chính node đó.

## 3. Nhiệm vụ

Trong namespace `lab-pod-cni`:

1. Kiểm tra node mà Pod `web` đang chạy.
2. **(Quan sát)** Mở bảng xem node `ip-route` để đối chiếu `PodCIDR` và gateway (IP node trên `net-dojo-kind`, ví dụ `10.200.x.*`) của các node.
3. Tạo một Pod tên **`client`** dùng image `busybox:1.37` (với `imagePullPolicy: Never` và lệnh `sleep 3600`) được lập lịch lên **node khác node của `web`** (dùng `spec.nodeName`, và **không** bật `hostNetwork: true`).
4. Xác nhận `client` nhận IP thuộc `PodCIDR` của node mới và gọi HTTP thành công tới Pod IP của `web` trên cổng `80`.

*(Lưu ý về `imagePullPolicy: Never`: cluster chạy offline không có Internet; chỉ có `busybox:1.37` và `nginx:1.30.9-alpine` được nạp sẵn trên mọi node, mọi image khác sẽ báo lỗi `ErrImageNeverPull`.)*

Ví dụ manifest (thay `<node-khac>` bằng tên một node khác với node của `web`):

```sh
cat <<'EOF' | kubectl -n lab-pod-cni apply -f -
apiVersion: v1
kind: Pod
metadata:
  name: client
spec:
  nodeName: <node-khac>
  containers:
    - name: busybox
      image: busybox:1.37
      imagePullPolicy: Never
      command: ["sleep", "3600"]
EOF
```

## 4. Cách tự kiểm tra

```sh
kubectl -n lab-pod-cni get pods -o wide
WEB_IP=$(kubectl -n lab-pod-cni get pod web -o jsonpath='{.status.podIP}')
kubectl -n lab-pod-cni exec client -- wget -qO- -T 3 "http://${WEB_IP}:80/"
```

Kết quả mong đợi: `web` và `client` nằm trên hai node khác nhau, cả hai đều không dùng `hostNetwork`, và lệnh `wget` trả về trang HTML có dòng `Welcome to nginx!`.

## Nguồn

- Kubernetes Docs — Services, Load Balancing, and Networking (Pods communicate without NAT): https://kubernetes.io/docs/concepts/services-networking/
- Kubernetes Docs — Cluster Networking: https://kubernetes.io/docs/concepts/cluster-administration/networking/
- Kubernetes Docs — Network Plugins (CNI & container runtime): https://kubernetes.io/docs/concepts/extend-kubernetes/compute-storage-net/network-plugins/
- Kubernetes Docs — Pods: https://kubernetes.io/docs/concepts/workloads/pods/
- Kubernetes Docs — Images (`imagePullPolicy: Never`): https://kubernetes.io/docs/concepts/containers/images/
- kind Docs — Configuration & Networking (kindnet): https://kind.sigs.k8s.io/docs/user/configuration/#networking
