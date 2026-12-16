# Thiết kế VPC với subnet public/private và route table

## 1. Khái niệm và lý do

Một **VPC (Virtual Private Cloud)** là một mạng ảo cô lập được chia thành các **subnet** (mạng con) nhỏ hơn từ một dải địa chỉ lớn (CIDR block, chẳng hạn `10.100.0.0/16`). Điều phân biệt **subnet public** và **subnet private** không phải là dải IP riêng hay công cộng bên trong VPC, mà là **route table** (bảng định tuyến) gắn với subnet đó:

- **Subnet public** (`10.100.1.0/24`): route table có tuyến mặc định (`0.0.0.0/0`, hay `default` trong Linux) hướng lưu lượng ra ngoài VPC (tới Internet Gateway / VPC router).
- **Subnet private** (`10.100.2.0/24`): route table **chỉ** có tuyến nội bộ VPC (`10.100.0.0/16`), giúp các máy chủ ứng dụng hoặc cơ sở dữ liệu giao tiếp được với các subnet khác trong cùng VPC nhưng không có đường đi trực tiếp ra Internet.

Trong bài thực hành này, các thành phần cloud được mô phỏng bằng Linux network namespace và bridge:

| Khái niệm cloud | Thành phần trong lab | Địa chỉ |
|---|---|---|
| VPC CIDR | Toàn mạng nội bộ | `10.100.0.0/16` |
| VPC Router | Node `vpcr` (`ip_forward=1`) | `10.100.1.1`, `10.100.2.1`, `203.0.113.1` |
| Subnet public | Bridge `pubnet` (`pubhost`) | `10.100.1.0/24` |
| Subnet private | Bridge `privnet` (`privhost`, `dbhost`) | `10.100.2.0/24` |
| Internet giả lập | Node `internet` | `203.0.113.10/24` |

*(Lưu ý: node `internet` chỉ có tuyến trả về cho dải public `10.100.1.0/24`, không có tuyến tới dải private `10.100.2.0/24`.)*

## 2. Cách quan sát

1. Trên `pubhost` và `privhost`, kiểm tra bảng định tuyến IPv4 (`-4` chỉ lọc IPv4) hiện tại:

```sh
ip -4 route
```

Lúc đầu, cả hai máy chỉ có tuyến kết nối trực tiếp tới subnet `/24` của chính mình, nên `ping` giữa hai subnet hoặc ra `203.0.113.10` đều báo `Network is unreachable`.

2. Trên `vpcr`, xác nhận kernel đã bật chuyển tiếp gói tin và xem các giao diện gắn vào từng subnet (`-br` là brief, in gọn mỗi giao diện một dòng):

```sh
sysctl net.ipv4.ip_forward
ip -4 -br addr
```

## 3. Nhiệm vụ

1. Trên **`pubhost`** (subnet public), cấu hình route table với tuyến mặc định qua `vpcr` (`10.100.1.1`, giao diện `eth0`) để truy cập được cả `internet` (`203.0.113.10`) lẫn subnet private.
2. Trên **`privhost`** (subnet private), **chỉ** thêm tuyến cho dải nội bộ VPC `10.100.0.0/16` qua `vpcr` (`10.100.2.1`, giao diện `eth0`) để liên lạc với `pubhost` (`10.100.1.10`) mà không thêm `default` route.

## 4. Cách tự kiểm tra

1. Trên `pubhost`, kiểm tra đường đi và ping tới `internet` (`-c 2` gửi 2 gói ICMP rồi dừng):

```sh
ip route get 203.0.113.10
ping -c 2 203.0.113.10
```

2. Trên `privhost`, kiểm tra bảng định tuyến không có `default` và ping tới `pubhost`:

```sh
ip -4 route show default
ip route get 10.100.1.10
ping -c 2 10.100.1.10
```

## Nguồn

- `ip-route(8)` man page (iproute2): https://man7.org/linux/man-pages/man8/ip-route.8.html
- `ip-netns(8)` man page (iproute2): https://man7.org/linux/man-pages/man8/ip-netns.8.html
- RFC 1918 — Address Allocation for Private Internets: https://datatracker.ietf.org/doc/html/rfc1918
- RFC 4632 — Classless Inter-domain Routing (CIDR): https://datatracker.ietf.org/doc/html/rfc4632
