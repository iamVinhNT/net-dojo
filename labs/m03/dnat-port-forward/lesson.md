# Cấu hình DNAT và chuyển tiếp cổng với nftables

## 1. Khái niệm và lý do

Khi một dịch vụ chạy trên máy chủ nội bộ (`web` tại `10.30.2.20:8080`), máy khách từ bên ngoài (`client` tại `203.0.113.10`) không thể kết nối trực tiếp tới `10.30.2.20` vì địa chỉ riêng không được định tuyến trên Internet. Thay vào đó, người dùng bên ngoài gửi yêu cầu tới địa chỉ công cộng của `router` (`203.0.113.1`) ở cổng `80`.

**Destination NAT (DNAT)** — còn gọi là **port forwarding** — thay đổi **địa chỉ đích** (và tuỳ chọn **cổng đích**) của gói tin đến trước khi router quyết định định tuyến:

- Nếu gói tin chưa bị đổi đích, router thấy đích là `203.0.113.1` (IP của chính nó) nên giao cho tiến trình nội bộ trên router (hook `input`).
- Nhờ rule DNAT đặt tại hook **`prerouting`** (priority `dstnat`), địa chỉ đích được đổi thành `10.30.2.20:8080` **trước bước tra bảng định tuyến**. Sau đó kernel thấy đích `10.30.2.20` nằm ở mạng nối với `eth1` nên chuyển tiếp gói tin qua `forward` tới `web`.
- Khi `web` trả lời về `203.0.113.10` qua default gateway `10.30.2.1`, **conntrack** trên `router` tự động đổi lại địa chỉ nguồn từ `10.30.2.20:8080` thành `203.0.113.1:80` trước khi gửi ra `eth0` về `client`.

*(So sánh nhanh với `iptables`: `iptables -t nat -A PREROUTING -i eth0 -p tcp --dport 80 -j DNAT --to-destination 10.30.2.20:8080` thực hiện chức năng tương đương.)*

Cũng như SNAT, chỉ **gói tin đầu tiên** của kết nối đi qua rule `prerouting` NAT; mọi gói tiếp theo của phiên được conntrack xử lý tự động.

## 2. Cách quan sát

Ban đầu, thử gửi yêu cầu HTTP từ `client` tới cổng `80` của `router`:

```sh
curl -v http://203.0.113.1/
```

Bạn sẽ nhận lỗi `Connection refused` vì trên `router` không có dịch vụ nào mở cổng `80` và cũng chưa có rule DNAT nào:

```text
* connect to 203.0.113.1 port 80 failed: Connection refused
```

Trong khi đó, trên `router`, dịch vụ nội bộ trên `web` vẫn đang hoạt động bình thường ở cổng `8080`:

```sh
curl -s http://10.30.2.20:8080/
```

Kết quả trên `router`:

```text
internal-web-v1
```

## 3. Nhiệm vụ

Trên node **`router`**, cấu hình DNAT bằng `nftables` để chuyển tiếp lưu lượng TCP cổng `80` từ bên ngoài (`iifname "eth0"`) vào dịch vụ nội bộ `10.30.2.20:8080`:

1. Tạo bảng `ip nat`.
2. Tạo chain `prerouting` gắn hook `prerouting` với priority `dstnat` (`{ type nat hook prerouting priority dstnat; policy accept; }`).
3. Thêm rule `iifname "eth0" tcp dport 80 dnat to 10.30.2.20:8080`.

*(Lưu ý: không chạy dịch vụ web trực tiếp trên `router` — lưu lượng phải được chuyển tiếp tới `web` tại `10.30.2.20:8080`.)*

## 4. Cách tự kiểm tra

1. Từ `client`, truy cập địa chỉ công cộng của `router`:

```sh
curl -s http://203.0.113.1/
```

Kết quả mong đợi:

```text
internal-web-v1
```

2. Trên `router`, kiểm tra rule `nftables` và bản ghi `conntrack`:

```sh
nft list table ip nat
conntrack -L -p tcp --dport 80
```

Trong đầu ra `conntrack -L`, bạn sẽ thấy cặp gốc `src=203.0.113.10 dst=203.0.113.1 ... dport=80` ánh xạ sang cặp trả lời `src=10.30.2.20 dst=203.0.113.10 sport=8080`.

## Nguồn

- nftables wiki — Performing Network Address Translation (NAT): https://wiki.nftables.org/wiki-nftables/index.php/Performing_Network_Address_Translation_(NAT)
- nftables wiki — Netfilter hooks: https://wiki.nftables.org/wiki-nftables/index.php/Netfilter_hooks
- conntrack-tools manual (`conntrack(8)`, `--dport` là alias của `--orig-port-dst`): https://manpages.debian.org/bookworm/conntrack/conntrack.8.en.html
- RFC 5737 — IPv4 Address Blocks Reserved for Documentation: https://datatracker.ietf.org/doc/html/rfc5737
