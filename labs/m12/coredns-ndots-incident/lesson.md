# Sự cố phân giải tên miền dịch vụ nội bộ trong Kubernetes

## 1. Bối cảnh sự cố

Trong namespace `lab-dns-inc`, Deployment `api` và Service `api-svc` đang hoạt động bình thường. Tuy nhiên, ứng dụng chạy trên Pod `client` báo lỗi không phân giải được tên miền nội bộ khi gọi `http://api-svc/` hoặc `http://api-svc.lab-dns-inc/`.

Khi kiểm tra nhanh, nếu gọi bằng tên đầy đủ (**FQDN** — *Fully Qualified Domain Name*, tức tên miền đầy đủ kết thúc ở miền gốc cụm) là `http://api-svc.lab-dns-inc.svc.cluster.local/`, kết nối vẫn thành công.

Để hiểu chuyện gì đang xảy ra, cần nắm hai thành phần của DNS trong Kubernetes:

1. **CoreDNS**: máy chủ DNS nội bộ của cụm (thường lắng nghe qua Service `kube-dns` ở IP `10.96.0.10`), quản lý vùng tên `cluster.local` cho các Service và Pod.
2. **`dnsPolicy`, `dnsConfig` và `ndots` trong Pod**:
   - Mặc định, Pod dùng `dnsPolicy: ClusterFirst`. Kubelet sẽ sinh `/etc/resolv.conf` trỏ về CoreDNS (`nameserver 10.96.0.10`) kèm danh sách `search` gồm `<namespace>.svc.cluster.local svc.cluster.local cluster.local` và tùy chọn `options ndots:5`.
   - `ndots` quy định ngưỡng số dấu chấm (`.`): nếu tên miền cần tra cứu có **ít hơn** `ndots` dấu chấm, trình phân giải (resolver) sẽ ghép lần lượt từng hậu tố trong `search` trước khi thử tra cứu tên tuyệt đối.
   - Với mặc định `ndots:5`:
     - `api-svc` (0 dấu chấm) -> thử `api-svc.lab-dns-inc.svc.cluster.local` -> trúng ngay.
     - `api-svc.lab-dns-inc` (1 dấu chấm) -> thử `api-svc.lab-dns-inc.lab-dns-inc.svc.cluster.local` (không có), rồi `api-svc.lab-dns-inc.svc.cluster.local` -> trúng.
     - Tên miền ngoài cụm ít dấu chấm (như `example.com`, 1 dấu chấm < 5) cũng bị thử ghép 3 hậu tố nội bộ trước khi CoreDNS chuyển tiếp (`forward`) ra upstream, nên hay gây chậm nếu gọi nhiều tên miền ngoài.
   - Ngược lại, nếu đặt `ndots: 1` (hoặc `dnsPolicy: None` kèm `dnsConfig` thiếu namespace hiện tại), tên có 1 dấu chấm như `api-svc.lab-dns-inc` bị coi là tên tuyệt đối ngay từ đầu và thất bại. Còn nếu đặt `dnsPolicy: Default`, Pod kế thừa thẳng cấu hình DNS của node và bỏ qua hoàn toàn CoreDNS.

## 2. Cách quan sát

Trong terminal `workstation`, kiểm tra `/etc/resolv.conf` và thử phân giải tên miền từ Pod `client`:

```sh
kubectl -n lab-dns-inc exec client -- cat /etc/resolv.conf
kubectl -n lab-dns-inc exec client -- nslookup api-svc.lab-dns-inc.svc.cluster.local 10.96.0.10
kubectl -n lab-dns-inc exec client -- wget -qO- -T 3 http://api-svc/
kubectl -n lab-dns-inc exec client -- wget -qO- -T 3 http://api-svc.lab-dns-inc/
kubectl -n lab-dns-inc exec client -- wget -qO- -T 3 http://api-svc.lab-dns-inc.svc.cluster.local/
```

Đối chiếu với cấu hình DNS hiện tại của Pod `client`:

```sh
kubectl -n lab-dns-inc get pod client -o yaml
```

Bạn sẽ thấy `client` đang dùng `dnsPolicy: None` với `dnsConfig` trỏ `search` sang `wrong-ns.svc.cluster.local` và đặt `ndots: "1"`.

## 3. Nhiệm vụ

Khôi phục cấu hình DNS đúng cho Pod `client` trong namespace `lab-dns-inc` để cả tên ngắn `api-svc` và tên `api-svc.lab-dns-inc` đều phân giải qua CoreDNS và gọi HTTP thành công.

*(Lưu ý: `spec.dnsPolicy` và `spec.dnsConfig` là các trường bất biến trên Pod đang chạy, nên bạn cần xóa Pod `client` và tạo lại với image `busybox:1.37`, `imagePullPolicy: IfNotPresent`. Không bật `hostNetwork` và không thêm ánh xạ vào `/etc/hosts`.)*

## 4. Cách tự kiểm tra

```sh
kubectl -n lab-dns-inc exec client -- cat /etc/resolv.conf
kubectl -n lab-dns-inc exec client -- wget -qO- -T 3 http://api-svc/
kubectl -n lab-dns-inc exec client -- wget -qO- -T 3 http://api-svc.lab-dns-inc/
```

Kết quả mong đợi: `/etc/resolv.conf` có `search lab-dns-inc.svc.cluster.local svc.cluster.local cluster.local` và `options ndots:5`; cả hai lệnh `wget` đều trả về `Welcome to nginx!`.

## Nguồn

- Kubernetes Docs — DNS for Services and Pods: https://kubernetes.io/docs/concepts/services-networking/dns-pod-service/
- CoreDNS Docs — kubernetes plugin: https://coredns.io/plugins/kubernetes/
