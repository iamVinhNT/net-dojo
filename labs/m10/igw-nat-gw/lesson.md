# Đấu nối internet gateway và NAT gateway cho subnet

## 1. Khái niệm và lý do

Trong kiến trúc VPC, các máy chủ ở **subnet private** thường cần gọi ra ngoài Internet để tải bản vá hoặc kết nối API bên thứ ba, nhưng không được phép nhận kết nối chủ động từ Internet đi vào. Hai cổng đảm nhiệm hai vai trò khác nhau:

- **Internet Gateway (IGW)**: cổng biên nối VPC với Internet. IGW thực hiện định tuyến và dịch địa chỉ (NAT) giữa dải IP công cộng bên ngoài với các tài nguyên nằm trong **subnet public** (ví dụ `pubhost` và chính NAT Gateway).
- **NAT Gateway**: một thiết bị/node đặt **bên trong subnet public** (`10.101.1.3`), nhận lưu lượng từ **subnet private** (`10.101.2.0/24`) qua VPC router, dịch địa chỉ nguồn sang IP của chính nó (`10.101.1.3`) rồi chuyển tiếp qua IGW ra Internet. Nhờ lưu trạng thái trong `conntrack`, gói trả lời quay về được đúng `privhost`, còn kết nối mới từ bên ngoài tới `10.101.2.10` không thể đi vào.

Luồng gói tin từ `privhost` ra `internet` (`198.51.100.10`):

```text
privhost (10.101.2.10)
  -> vpcr (default via 10.101.1.3)
  -> natgw (SNAT 10.101.2.10 -> 10.101.1.3)
  -> igw (SNAT 10.101.1.3 -> 198.51.100.1)
  -> internet (198.51.100.10)
```

## 2. Cách quan sát

1. Trên `pubhost` và `privhost`, thử gọi HTTP tới `internet` (`198.51.100.10/who`; `-m 2` đặt thời gian chờ tối đa 2 giây):

```sh
curl -m 2 http://198.51.100.10/who
```

Lúc đầu cả hai đều timeout vì chưa có NAT trên `igw` và `natgw`, đồng thời `vpcr` chưa có tuyến mặc định đi qua `natgw`.

2. Kiểm tra bảng định tuyến sẵn có trên `vpcr` và `natgw`:

```sh
ip -4 route
```

## 3. Nhiệm vụ

1. Trên **`igw`**, cấu hình `nftables` (`table ip nat`, chain `postrouting` gắn hook `postrouting` priority `srcnat`) để `masquerade` lưu lượng từ subnet public `10.101.1.0/24` đi ra giao diện `eth0`.
2. Trên **`vpcr`**, thêm tuyến mặc định (`default`) trỏ về `natgw` (`10.101.1.3`, giao diện `eth0`) để định tuyến lưu lượng Internet của subnet private đi qua NAT Gateway.
3. Trên **`natgw`**, cấu hình `nftables` (`table ip nat`, chain `postrouting`) để `masquerade` lưu lượng từ subnet private `10.101.2.0/24` đi ra giao diện `eth0`.

## 4. Cách tự kiểm tra

1. Trên `pubhost` và `privhost`, gọi `/who` trên `internet` (`-s` là silent, ẩn thanh tiến trình):

```sh
curl -s http://198.51.100.10/who
```

Cả hai đều trả về `198.51.100.1`.

2. Trên `natgw`, xác nhận `conntrack` ghi nhận phiên kết nối từ `10.101.2.10` đã được dịch sang `10.101.1.3` (`-L` liệt kê bảng theo dõi, `-p tcp` lọc giao thức TCP, `--dport 80` lọc cổng đích gốc 80):

```sh
conntrack -L -p tcp --dport 80
```

## Nguồn

- nftables wiki — Performing Network Address Translation (NAT): https://wiki.nftables.org/wiki-nftables/index.php/Performing_Network_Address_Translation_(NAT)
- `ip-route(8)` man page (iproute2): https://man7.org/linux/man-pages/man8/ip-route.8.html
- conntrack-tools manual (`conntrack(8)`): https://manpages.debian.org/bookworm/conntrack/conntrack.8.en.html
- RFC 3022 — Traditional IP Network Address Translator (Traditional NAT): https://datatracker.ietf.org/doc/html/rfc3022
