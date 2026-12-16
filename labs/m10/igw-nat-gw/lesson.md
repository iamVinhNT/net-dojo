# Đấu nối internet gateway và NAT gateway cho subnet

## 1. Khái niệm và lý do

Trong kiến trúc VPC, các máy chủ cần kết nối với Internet sử dụng hai loại cổng khác nhau tuỳ vào việc máy đó có IP công cộng hay không:

- **Internet Gateway (IGW)**: cổng biên nối VPC với Internet. IGW thực hiện **NAT 1:1 tĩnh** giữa địa chỉ IP riêng của một máy trong subnet public với địa chỉ IP công cộng được gán cho chính máy đó (cả chiều ra bằng SNAT lẫn chiều vào bằng DNAT). Một máy **không có IP công cộng** (như các máy trong subnet private) không thể đi qua IGW trực tiếp — đó chính là lý do cần tới NAT Gateway.
- **NAT Gateway**: một thiết bị đặt **bên trong subnet public** và được IGW gán cho một IP công cộng (`10.101.1.3` ↔ `198.51.100.12`). NAT Gateway nhận lưu lượng từ **subnet private** (`10.101.2.0/24`), thực hiện **NAT nhiều-thành-một** (`masquerade` / `snat`) sang IP của chính nó (`10.101.1.3`), rồi gửi qua IGW ra Internet với IP công cộng `198.51.100.12`. Vì không có ánh xạ DNAT 1:1 nào trỏ tới các máy trong subnet private (và `internet` không có route tới `10.101.2.0/24`), không có kết nối mới nào từ bên ngoài đi thẳng vào `privhost` hay `dbhost`.

Luồng gói tin hai chiều qua IGW và một chiều qua NAT Gateway:

```text
pubhost (10.101.1.10) <-> igw (1:1 NAT <-> 198.51.100.11) <-> internet (198.51.100.10)

privhost (10.101.2.10)
  -> vpcr (default via 10.101.1.3)
  -> natgw (many-to-one SNAT 10.101.2.10 -> 10.101.1.3)
  -> igw (1:1 SNAT 10.101.1.3 -> 198.51.100.12)
  -> internet (198.51.100.10)
```

*(Lưu ý phép giản lược: trong lab này `igw:eth0` giữ sẵn các địa chỉ `198.51.100.11` và `198.51.100.12` để trả lời ARP trên liên kết tới `internet`.)*

## 2. Cách quan sát

1. Trên `pubhost` và `privhost`, thử gọi HTTP tới `internet` (`198.51.100.10/who`; `-m 2` đặt thời gian chờ tối đa 2 giây):

```sh
curl -m 2 http://198.51.100.10/who
```

2. Trên `internet`, thử gọi vào IP công cộng `198.51.100.11` của `pubhost`:

```sh
curl -m 2 http://198.51.100.11/
```

Lúc đầu:
- Trên `pubhost`, lệnh bị **timeout** (gói tin tới được `internet` nhưng mang IP nguồn riêng `10.101.1.10` nên `internet` không có đường trả về).
- Trên `privhost`, lệnh báo lỗi ngay (**không kết nối được** vì `vpcr` chưa có tuyến mặc định trỏ tới `natgw`).
- Trên `internet`, lệnh gọi `http://198.51.100.11/` bị **Connection refused** ngay (vì `198.51.100.11` đang gắn trên `igw:eth0` nhưng chưa có rule DNAT chuyển về `pubhost`, và trên `igw` không có dịch vụ lắng nghe cổng 80).

3. Kiểm tra bảng định tuyến sẵn có trên `vpcr` và `natgw` (`-4` chỉ lọc IPv4):

```sh
ip -4 route
```

## 3. Nhiệm vụ

1. Trên **`igw`**, tạo bảng `ip nat` gồm chain `prerouting` (`type nat hook prerouting priority dstnat; policy accept;`) và chain `postrouting` (`type nat hook postrouting priority srcnat; policy accept;`) với hai cặp ánh xạ 1:1 trên giao diện `eth0`:
   - `pubhost`: `10.101.1.10` ↔ `198.51.100.11` (`dnat to 10.101.1.10` khi `ip daddr 198.51.100.11`, và `snat to 198.51.100.11` khi `ip saddr 10.101.1.10`).
   - `natgw`: `10.101.1.3` ↔ `198.51.100.12` (`dnat to 10.101.1.3` khi `ip daddr 198.51.100.12`, và `snat to 198.51.100.12` khi `ip saddr 10.101.1.3`).
2. Trên **`vpcr`**, thêm tuyến mặc định (`default`) trỏ về `natgw` (`10.101.1.3`, giao diện `eth0`).
3. Trên **`natgw`**, cấu hình `nftables` (`table ip nat`, chain `postrouting`) để `masquerade` lưu lượng từ subnet private `10.101.2.0/24` đi ra giao diện `eth0`.

## 4. Cách tự kiểm tra

1. Trên `pubhost` và `privhost`, gọi `/who` trên `internet` (`-s` là silent, ẩn thanh tiến trình):

```sh
curl -s http://198.51.100.10/who
```

`pubhost` phải thấy `198.51.100.11`, còn `privhost` phải thấy `198.51.100.12` (chứng minh lưu lượng đi qua `natgw`).

2. Trên `internet`, gọi lại `pubhost` qua IP công cộng của nó:

```sh
curl -s http://198.51.100.11/
```

Kết quả mong đợi: `pubhost-ok`.

## Nguồn

- nftables wiki — Performing Network Address Translation (NAT): https://wiki.nftables.org/wiki-nftables/index.php/Performing_Network_Address_Translation_(NAT)
- `ip-route(8)` man page (iproute2): https://man7.org/linux/man-pages/man8/ip-route.8.html
- RFC 3022 — Traditional IP Network Address Translator (Traditional NAT): https://datatracker.ietf.org/doc/html/rfc3022
