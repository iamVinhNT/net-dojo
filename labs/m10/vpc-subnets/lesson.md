# Thiết kế VPC với subnet public/private và route table

## 1. Khái niệm và lý do

Một **VPC (Virtual Private Cloud)** là một mạng ảo cô lập, sở hữu một dải địa chỉ lớn (CIDR block, chẳng hạn `10.100.0.0/16`) và chia thành các **subnet** (mạng con). Trên cloud, mỗi subnet gắn với một **route table** đặt tại router của VPC:

- **Route local của VPC**: mọi route table trong cùng VPC đều mặc định có tuyến nội bộ cho toàn dải VPC (`10.100.0.0/16` -> local) và không thể xoá, nên các subnet trong cùng VPC luôn liên lạc được với nhau về mặt định tuyến.
- **Subnet public** (`10.100.1.0/24`): là subnet mà route table có tuyến ra Internet Gateway (cổng nối ra Internet).
- **Subnet private** (`10.100.2.0/24`): là subnet **không** có route tới Internet Gateway (trong thực tế thường chỉ có tuyến nội bộ VPC, hoặc thêm tuyến `0.0.0.0/0` trỏ tới NAT Gateway nếu cần gọi ra ngoài một chiều).

Trong bài thực hành này, VPC router (`vpcr`) dùng tính năng **policy routing** (`ip rule`) của Linux để mô phỏng mỗi subnet có một route table riêng (lưu ý phép giản lược: ở bài này `vpcr` gộp cả vai trò VPC router và biên nối ra `internet`; bài tiếp theo sẽ tách riêng IGW):

| Khái niệm cloud | Thành phần trong lab | Địa chỉ / Bảng |
|---|---|---|
| VPC CIDR | Toàn mạng nội bộ | `10.100.0.0/16` |
| VPC Router | Node `vpcr` (`ip_forward=1`) | `10.100.1.1`, `10.100.2.1`, `203.0.113.1` |
| Subnet public | Bridge `pubnet` (`pubhost`) | `10.100.1.0/24` → `table 100` |
| Subnet private | Bridge `privnet` (`privhost`, `dbhost`) | `10.100.2.0/24` → `table 200` |
| Internet giả lập | Node `internet` | `203.0.113.10/24` |

## 2. Cách quan sát

1. Trên `vpcr`, xem danh sách policy rule và nội dung từng bảng định tuyến (`table 100` cho subnet public, `table 200` cho subnet private):

```sh
ip rule show
ip route show table 100
ip route show table 200
```

2. Trên `pubhost` và `privhost`, thử ping lẫn nhau và thử ping ra `internet` (`203.0.113.10`; `-c 2` gửi 2 gói ICMP rồi dừng):

```sh
ping -c 2 10.100.1.10
ping -c 2 203.0.113.10
```

Ban đầu `privhost` ping được `pubhost` nhờ route nội bộ có sẵn trong `table 100` và `table 200`, còn khi ping `203.0.113.10` cả hai đều nhận lỗi ngay lập tức (`Destination Host Unreachable`, không bị treo timeout) do cả hai bảng đều đang đặt `unreachable default`.

## 3. Nhiệm vụ

Trên **`vpcr`**, cập nhật route table của subnet public (**`table 100`**) để thay tuyến `unreachable default` bằng tuyến mặc định đi ra giao diện `eth2` (hướng tới `internet`), đồng thời giữ nguyên `table 200` của subnet private.

## 4. Cách tự kiểm tra

1. Trên `vpcr`, kiểm tra đường đi giả lập từ IP nguồn của `pubhost` và `privhost` tới `203.0.113.10`:

```sh
ip route get 203.0.113.10 from 10.100.1.10 iif eth0
ip route get 203.0.113.10 from 10.100.2.10 iif eth1
```

`from 10.100.1.10 iif eth0` phải trả về `dev eth2 table 100`, còn `from 10.100.2.10 iif eth1` phải báo `RTNETLINK answers: No route to host`.

2. Trên `pubhost`, ping kiểm chứng tới `internet`:

```sh
ping -c 2 203.0.113.10
```

## Nguồn

- `ip-rule(8)` man page (iproute2 — routing policy database): https://man7.org/linux/man-pages/man8/ip-rule.8.html
- `ip-route(8)` man page (iproute2): https://man7.org/linux/man-pages/man8/ip-route.8.html
- `ip-netns(8)` man page (iproute2): https://man7.org/linux/man-pages/man8/ip-netns.8.html
- RFC 1918 — Address Allocation for Private Internets: https://datatracker.ietf.org/doc/html/rfc1918
- RFC 4632 — Classless Inter-domain Routing (CIDR): https://datatracker.ietf.org/doc/html/rfc4632
