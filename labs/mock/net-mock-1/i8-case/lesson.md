# Sự cố máy chủ ở subnet private không truy cập được Internet

## 1. Bối cảnh sự cố

Trong mô hình VPC, `i8-pub` (`10.80.1.10/24`, subnet public) truy cập được dịch vụ trên `i8-internet` (`http://198.51.100.226/who`). Tuy nhiên, máy chủ ở subnet private là `i8-priv` (`10.80.2.10/24`) khi gọi cùng địa chỉ trên lại bị hết thời gian chờ (timeout).

## 2. Cách quan sát

1. Từ `i8-pub` và `i8-priv`, thử gọi `i8-internet`:

```sh
curl -m 2 http://198.51.100.226/who
```

2. Lần theo đường đi của gói tin từ `i8-priv` qua `i8-vpcr`, `i8-natgw` và `i8-igw` bằng các lệnh kiểm tra định tuyến, giao diện và NAT:

```sh
ip -br addr
ip rule show
ip route show table all
nft list ruleset
tcpdump -ni eth0 host 198.51.100.226
```

## 3. Nhiệm vụ

Tìm và khắc phục nguyên nhân để `i8-priv` truy cập được `http://198.51.100.226/who` qua `i8-natgw` (hiển thị IP công cộng `198.51.100.236`), trong khi vẫn giữ `i8-pub` đi qua `198.51.100.235` và không để `i8-internet` truy cập trực tiếp vào `10.80.2.10`.

## 4. Cách tự kiểm tra

1. Trên `i8-priv`, kiểm tra địa chỉ nguồn thấy được ở `i8-internet`:

```sh
curl -s http://198.51.100.226/who
```

Kết quả mong đợi: `198.51.100.236`.

2. Trên `i8-pub`, xác nhận vẫn thấy `198.51.100.235`:

```sh
curl -s http://198.51.100.226/who
```

## Nguồn

- nftables wiki — Performing Network Address Translation (NAT): https://wiki.nftables.org/wiki-nftables/index.php/Performing_Network_Address_Translation_(NAT)
- `ip-route(8)` man page (iproute2): https://man7.org/linux/man-pages/man8/ip-route.8.html
- RFC 3022 — Traditional IP Network Address Translator (Traditional NAT): https://datatracker.ietf.org/doc/html/rfc3022
