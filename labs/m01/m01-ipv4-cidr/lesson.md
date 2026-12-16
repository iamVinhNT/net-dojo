# Tính toán và gán địa chỉ IPv4 theo CIDR

Bốn máy `pc1`, `pc2`, `pc3`, `pc4` nối chung vào một switch lớp 2 (`br0`), nhưng được chia thành hai subnet IPv4 riêng biệt bằng mặt nạ `/26`. Hiện tại `pc1` và `pc3` đã có địa chỉ, còn `pc2` và `pc4` chưa được cấu hình IP.

## Khái niệm cốt lõi

### Địa chỉ IPv4 và ký hiệu CIDR

Một địa chỉ IPv4 dài **32 bit** (RFC 791), viết thành 4 octet thập phân cách nhau bởi dấu chấm (ví dụ `10.10.10.10`). Theo chuẩn **CIDR** (Classless Inter-Domain Routing, RFC 4632), địa chỉ đi kèm độ dài tiền tố `/N` (prefix length), cho biết `N` bit đầu là **phần mạng (network)** và `32 - N` bit cuối là **phần host**.

> Ghi chú lịch sử: trước khi có CIDR, IPv4 chia cứng theo lớp A (`/8`), B (`/16`), C (`/24`). Cách phân lớp này gây lãng phí địa chỉ và đã bị thay thế hoàn toàn bởi CIDR từ năm 1993.

### Cách tính subnet từ CIDR

Xét ví dụ một địa chỉ `192.0.2.75/26`:

1. **Đổi `/N` sang subnet mask và block size**:
   - `/26` có 26 bit `1` (`11111111.11111111.11111111.11000000`), tức `255.255.255.192`.
   - Octet thứ 4 có giá trị mask `192`, nên **block size** là `256 - 192 = 64` (tương ứng `2^(32-26) = 64` địa chỉ mỗi khối).
   - Các địa chỉ mạng của từng khối sẽ là bội số của `64`: `.0`, `.64`, `.128`, `.192`.
2. **Tìm network address (phép AND với mask)**:
   - `75` nằm trong khoảng `64..127` (hoặc `75 AND 192 = 64`), nên **network address** là `192.0.2.64`.
3. **Tìm broadcast address**:
   - Là địa chỉ cuối cùng trước khối kế tiếp (`64 + 64 - 1 = 127`), tức `192.0.2.127`.
4. **Dải host hợp lệ**:
   - Từ `network + 1` đến `broadcast - 1`: `192.0.2.65` – `192.0.2.126` (`64 - 2 = 62` host). Không gán địa chỉ network hay broadcast cho host.

### Dải địa chỉ Private và Documentation

- **Private IPv4 (RFC 1918)** dùng cho mạng nội bộ, không định tuyến trực tiếp trên Internet công cộng:
  - `10.0.0.0/8` (`10.0.0.0` – `10.255.255.255`)
  - `172.16.0.0/12` (`172.16.0.0` – `172.31.255.255`)
  - `192.168.0.0/16` (`192.168.0.0` – `192.168.255.255`)
- **Documentation IPv4 (RFC 5737)** dành riêng cho tài liệu, ví dụ và bài lab để tránh trùng mạng thật: `192.0.2.0/24` (TEST-NET-1), `198.51.100.0/24` (TEST-NET-2), `203.0.113.0/24` (TEST-NET-3).
- **IPv6 (ghi chú ngắn)**: dùng địa chỉ 128 bit, viết dạng hexa (ví dụ dải tài liệu `2001:db8::/32` theo RFC 3849), và cũng dùng ký hiệu CIDR `/prefix`.

### Cùng switch nhưng khác subnet

Dù cả 4 máy nối chung bridge `br0`, mỗi máy chỉ coi những địa chỉ nằm **cùng subnet** với mình là kết nối trực tiếp (on-link). Không có router đứng giữa thì các máy ở hai subnet khác nhau không thể tự gửi gói tin tới nhau.

## Quan sát cấu hình hiện tại

Trên `pc1` (và tương tự trên `pc3`), xem địa chỉ IPv4 và bảng định tuyến tự sinh theo prefix:

```sh
ip -4 addr show dev eth0
```

Kết quả mẫu trên `pc1`:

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

Dòng `proto kernel scope link` cho thấy kernel tự tạo tuyến on-link cho subnet ngay khi gán địa chỉ kèm prefix.

## Nhiệm vụ

1. Kiểm tra IP hiện tại của `pc1` và `pc3` bằng `ip -4 addr show dev eth0`, sau đó tự tính địa chỉ mạng, broadcast và dải host hợp lệ cho từng subnet `/26`.
2. Trên `pc2`, chọn một địa chỉ host hợp lệ **cùng subnet với `pc1`** (khác IP của `pc1`) và gán lên `eth0` với đúng prefix `/26`:

```sh
ip addr add <IP>/<prefix> dev eth0
```

3. Trên `pc4`, chọn một địa chỉ host hợp lệ **cùng subnet với `pc3`** (khác IP của `pc3`) và gán lên `eth0` với đúng prefix `/26`.

## Kiểm tra kết quả

1. Trên `pc2`, ping tới `pc1` (`10.10.10.10`) phải thành công:

```sh
ping -c 2 10.10.10.10
```

2. Trên `pc4`, ping tới `pc3` (`10.10.10.70`) phải thành công:

```sh
ping -c 2 10.10.10.70
```

3. Thử ping từ `pc2` tới `pc3` (`10.10.10.70`): lệnh báo `Network is unreachable` vì không có route sang subnet còn lại. Bấm **Check** để chấm bài.

## Nguồn

- `ip-address(8)` — Linux manual page: https://man7.org/linux/man-pages/man8/ip-address.8.html
- `ip-route(8)` — Linux manual page: https://man7.org/linux/man-pages/man8/ip-route.8.html
- RFC 791 — Internet Protocol (IPv4): https://datatracker.ietf.org/doc/html/rfc791
- RFC 1918 — Address Allocation for Private Internets: https://datatracker.ietf.org/doc/html/rfc1918
- RFC 4632 — Classless Inter-domain Routing (CIDR): https://datatracker.ietf.org/doc/html/rfc4632
- RFC 5737 — IPv4 Address Blocks Reserved for Documentation: https://datatracker.ietf.org/doc/html/rfc5737
- RFC 3849 — IPv6 Address Prefix Reserved for Documentation: https://datatracker.ietf.org/doc/html/rfc3849
