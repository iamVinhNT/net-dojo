# Tính toán và gán địa chỉ IPv4 theo CIDR

Bốn máy `pc1`, `pc2`, `pc3`, `pc4` nối chung vào một switch lớp 2 (`br0`), nhưng được chia thành hai subnet IPv4 riêng biệt bằng mặt nạ `/26`. Hiện tại `pc1` và `pc3` đã có địa chỉ, còn `pc2` và `pc4` chưa được cấu hình IP.

## Khái niệm cốt lõi

### Địa chỉ IPv4 và ký hiệu CIDR

Một địa chỉ IPv4 dài **32 bit**, viết thành 4 octet thập phân cách nhau bởi dấu chấm (ví dụ `10.10.10.10`). Theo chuẩn **CIDR** (Classless Inter-Domain Routing, RFC 4632), địa chỉ đi kèm độ dài tiền tố `/N` (prefix length), cho biết `N` bit đầu là **phần mạng (network)** và `32 - N` bit cuối là **phần host**.

> Ghi chú lịch sử: trước khi có CIDR, IPv4 chia cứng theo lớp A (`/8`), B (`/16`), C (`/24`). Cách phân lớp này gây lãng phí địa chỉ và đã bị thay thế hoàn toàn bởi CIDR từ năm 1993.

Với khối `/26`:

- Số bit phần mạng: `26` bit (subnet mask tương đương `255.255.255.192`).
- Số bit phần host: `32 - 26 = 6` bit, tức mỗi subnet có `2^6 = 64` địa chỉ.
- Địa chỉ đầu tiên của khối là **network address** (tất cả bit host bằng `0`), địa chỉ cuối cùng là **broadcast address** (tất cả bit host bằng `1`). Hai địa chỉ này không gán cho host, nên mỗi subnet `/26` có `64 - 2 = 62` địa chỉ host hợp lệ.

| Khối CIDR | Network | Dải host hợp lệ | Broadcast |
|---|---|---|---|
| `10.10.10.0/26` | `10.10.10.0` | `10.10.10.1` – `10.10.10.62` | `10.10.10.63` |
| `10.10.10.64/26` | `10.10.10.64` | `10.10.10.65` – `10.10.10.126` | `10.10.10.127` |

### Dải địa chỉ Private và Documentation

- **Private IPv4 (RFC 1918)** dùng cho mạng nội bộ, không định tuyến trực tiếp trên Internet công cộng:
  - `10.0.0.0/8` (`10.0.0.0` – `10.255.255.255`)
  - `172.16.0.0/12` (`172.16.0.0` – `172.31.255.255`)
  - `192.168.0.0/16` (`192.168.0.0` – `192.168.255.255`)
- **Documentation IPv4 (RFC 5737)** dành riêng cho tài liệu, ví dụ và bài lab để tránh trùng mạng thật: `192.0.2.0/24` (TEST-NET-1), `198.51.100.0/24` (TEST-NET-2), `203.0.113.0/24` (TEST-NET-3).
- **IPv6 (ghi chú ngắn)**: dùng địa chỉ 128 bit, viết dạng hexa (ví dụ dải tài liệu `2001:db8::/32` theo RFC 3849), và cũng dùng ký hiệu CIDR `/prefix`.

### Cùng switch nhưng khác subnet

Dù cả 4 máy nối chung bridge `br0`, mỗi máy chỉ coi những địa chỉ nằm **cùng subnet** với mình là kết nối trực tiếp (on-link). Không có router đứng giữa thì `pc1` (`10.10.10.10/26`) không thể gửi gói tin tới `pc3` (`10.10.10.70/26`), vì hai địa chỉ thuộc hai subnet khác nhau.

## Quan sát cấu hình hiện tại

Trên `pc1`, xem địa chỉ IPv4 và bảng định tuyến tự sinh theo prefix:

```sh
ip -4 addr show dev eth0
```

Kết quả mẫu:

```text
2: eth0@if3: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu 1500 qdisc noqueue state UP group default qlen 1000
    inet 10.10.10.10/26 scope global eth0
       valid_lft forever preferred_lft forever
```

Xem bảng định tuyến trên `pc1`:

```sh
ip -4 route show
```

```text
10.10.10.0/26 dev eth0 proto kernel scope link src 10.10.10.10
```

Dòng `proto kernel scope link` cho thấy kernel tự tạo tuyến on-link cho `10.10.10.0/26` ngay khi gán địa chỉ `/26`.

## Nhiệm vụ

1. Mở terminal của `pc2`, gán địa chỉ `10.10.10.20/26` cho giao diện `eth0`:

```sh
ip addr add 10.10.10.20/26 dev eth0
```

2. Mở terminal của `pc4`, gán địa chỉ `10.10.10.80/26` cho giao diện `eth0`:

```sh
ip addr add 10.10.10.80/26 dev eth0
```

## Kiểm tra kết quả

1. Trên `pc1`, ping `pc2` (`10.10.10.20`) phải thành công:

```sh
ping -c 2 10.10.10.20
```

2. Trên `pc3`, ping `pc4` (`10.10.10.80`) phải thành công:

```sh
ping -c 2 10.10.10.80
```

3. Thử ping chéo từ `pc1` tới `10.10.10.80`: lệnh báo `Network is unreachable` vì không có route sang subnet `10.10.10.64/26`. Bấm **Check** để chấm bài.

## Nguồn

- `ip-address(8)` — Linux manual page: https://man7.org/linux/man-pages/man8/ip-address.8.html
- `ip-route(8)` — Linux manual page: https://man7.org/linux/man-pages/man8/ip-route.8.html
- RFC 1918 — Address Allocation for Private Internets: https://datatracker.ietf.org/doc/html/rfc1918
- RFC 4632 — Classless Inter-domain Routing (CIDR): https://datatracker.ietf.org/doc/html/rfc4632
- RFC 5737 — IPv4 Address Blocks Reserved for Documentation: https://datatracker.ietf.org/doc/html/rfc5737
- RFC 3849 — IPv6 Address Prefix Reserved for Documentation: https://datatracker.ietf.org/doc/html/rfc3849
