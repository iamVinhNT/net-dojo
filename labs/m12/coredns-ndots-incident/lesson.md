# Sự cố phân giải tên miền dịch vụ nội bộ trong Kubernetes

## 1. Bối cảnh sự cố

Trong namespace `lab-dns-inc`, Deployment `api` và Service `api-svc` đang hoạt động bình thường. Tuy nhiên, ứng dụng chạy trên Pod `client` báo lỗi không phân giải được tên miền nội bộ khi gọi `http://api-svc/` hoặc `http://api-svc.lab-dns-inc/`.

Khi kiểm tra nhanh, nếu gọi bằng tên đầy đủ (**FQDN** — *Fully Qualified Domain Name*, tức tên miền đầy đủ tới miền gốc DNS, có dấu chấm `.` cuối cùng) là `http://api-svc.lab-dns-inc.svc.cluster.local./`, kết nối vẫn thành công.

Để hiểu chuyện gì đang xảy ra, cần nắm hai thành phần của DNS trong Kubernetes:

1. **CoreDNS**: máy chủ DNS nội bộ của cụm (thường lắng nghe qua Service `kube-dns` ở IP `10.96.0.10`), quản lý vùng tên `cluster.local` cho các Service và Pod.
2. **`dnsPolicy`, `dnsConfig` và `ndots` trong Pod**:
   - Mặc định, Pod dùng `dnsPolicy: ClusterFirst`. Kubelet sẽ sinh `/etc/resolv.conf` trỏ về CoreDNS (`nameserver 10.96.0.10`) kèm danh sách `search` gồm `<namespace>.svc.cluster.local svc.cluster.local cluster.local` và tùy chọn `options ndots:5`.
   - `ndots` quy định ngưỡng số dấu chấm (`.`): theo `resolv.conf(5)` (glibc), nếu tên miền cần tra cứu có **ít hơn** `ndots` dấu chấm, trình phân giải (resolver) sẽ ghép lần lượt từng hậu tố trong `search` trước khi thử tra cứu tên tuyệt đối. Nếu có **từ `ndots` dấu chấm trở lên**, trình phân giải sẽ thử tra cứu tên tuyệt đối **trước**, rồi nếu thất bại **vẫn tiếp tục** ghép lần lượt các hậu tố trong `search`.
   - Với mặc định `ndots:5`:
     - `api-svc` (0 dấu chấm) -> thử `api-svc.lab-dns-inc.svc.cluster.local` -> trúng ngay.
     - `api-svc.lab-dns-inc` (1 dấu chấm) -> thử `api-svc.lab-dns-inc.lab-dns-inc.svc.cluster.local` (không có), rồi `api-svc.lab-dns-inc.svc.cluster.local` -> trúng.
     - Tên miền ngoài cụm ít dấu chấm (như `example.com`, 1 dấu chấm < 5) cũng bị thử ghép 3 hậu tố nội bộ trước khi CoreDNS chuyển tiếp (`forward`) ra upstream, nên hay gây chậm nếu gọi nhiều tên miền ngoài.
   - Ngược lại, `dnsPolicy: None` cho phép Pod bỏ qua các thiết lập DNS mặc định của cụm (như `ClusterFirst`) và chỉ dùng đúng cấu hình khai báo trong `spec.dnsConfig` (`nameservers`, `searches`, `options`). Khi kiểm tra sự cố DNS của Pod, cần đối chiếu cả `dnsPolicy`/`dnsConfig` trong Pod spec lẫn `/etc/resolv.conf` sinh ra trong container; lưu ý rằng khi không trúng vùng nội bộ, CoreDNS có thể chuyển tiếp (`forward`) truy vấn ra upstream nên trong môi trường offline lệnh tra cứu lúc đầu có thể phản hồi chậm (câu trả lời của upstream không ảnh hưởng tới kết quả các bài kiểm tra tự động, nhưng một số truy vấn vẫn có thể chờ upstream vài giây khi offline).

## 2. Cách quan sát

Trong terminal `workstation`, kiểm tra `/etc/resolv.conf`, thông số Pod `client` và thử gọi dịch vụ từ `client`:

```sh
kubectl -n lab-dns-inc exec client -- cat /etc/resolv.conf
kubectl -n lab-dns-inc get pod client -o yaml
kubectl -n lab-dns-inc exec client -- nslookup api-svc.lab-dns-inc.svc.cluster.local 10.96.0.10
kubectl -n lab-dns-inc exec client -- wget -qO- -T 3 http://api-svc/
kubectl -n lab-dns-inc exec client -- wget -qO- -T 3 http://api-svc.lab-dns-inc/
kubectl -n lab-dns-inc exec client -- wget -qO- -T 3 http://api-svc.lab-dns-inc.svc.cluster.local/
```

*(Lưu ý: tên `api-svc.lab-dns-inc.svc.cluster.local` không có dấu chấm cuối là tên đầy đủ; khi thêm dấu chấm cuối `api-svc.lab-dns-inc.svc.cluster.local.` thì đó mới là FQDN đúng chuẩn DNS. Ngoài ra, tiện ích `nslookup` của BusyBox không áp dụng danh sách `search` cho tên có dấu chấm, nên có thể báo `NXDOMAIN` ngay cả khi `wget` dùng thư viện hệ thống vẫn phân giải thành công.)*

## 3. Nhiệm vụ

Tìm nguyên nhân và khôi phục cấu hình phân giải tên miền cho Pod `client` trong namespace `lab-dns-inc` để cả `http://api-svc/` lẫn `http://api-svc.lab-dns-inc/` đều truy cập thành công qua CoreDNS.

*(Lưu ý: một số trường cấu hình DNS trên Pod đang chạy là bất biến sau khi tạo, nên bạn có thể xóa Pod `client` và tạo lại với image `busybox:1.37`, `imagePullPolicy: Never`. Cluster chạy offline không có Internet; chỉ có `busybox:1.37` và `nginx:1.30.9-alpine` được nạp sẵn trên mọi node, image khác sẽ báo `ErrImageNeverPull`. Không bật `hostNetwork` và không thêm ánh xạ vào `/etc/hosts`.)*

## 4. Cách tự kiểm tra

```sh
kubectl -n lab-dns-inc exec client -- cat /etc/resolv.conf
kubectl -n lab-dns-inc exec client -- wget -qO- -T 3 http://api-svc/
kubectl -n lab-dns-inc exec client -- wget -qO- -T 3 http://api-svc.lab-dns-inc/
```

Kết quả mong đợi: cả hai lệnh `wget` đều trả về `Welcome to nginx!`.

## Nguồn

- Kubernetes Docs — DNS for Services and Pods: https://kubernetes.io/docs/concepts/services-networking/dns-pod-service/
- CoreDNS Docs — kubernetes plugin: https://coredns.io/plugins/kubernetes/
- Linux man-pages — `resolv.conf(5)`: https://man7.org/linux/man-pages/man5/resolv.conf.5.html
- Kubernetes Docs — Images (`imagePullPolicy: Never`): https://kubernetes.io/docs/concepts/containers/images/
