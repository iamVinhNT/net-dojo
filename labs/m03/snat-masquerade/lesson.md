# Cấu hình SNAT và MASQUERADE với nftables

## 1. Khái niệm và lý do

Các mạng nội bộ thường dùng dải địa chỉ riêng (RFC 1918, chẳng hạn `10.0.0.0/8`). Các router trên Internet không định tuyến các dải riêng này: nếu một gói tin mang địa chỉ nguồn `10.30.1.10` đi tới máy chủ `198.51.100.10`, máy chủ đó không biết đường gửi gói trả lời về `10.30.1.10`.

**Source NAT (SNAT)** giải quyết vấn đề này tại `router`: trước khi gói tin rời khỏi giao diện hướng ra ngoài (`eth1`), router thay địa chỉ nguồn riêng (`10.30.1.10`) bằng địa chỉ công cộng của chính router (`198.51.100.1`), đồng thời ghi lại ánh xạ vào bảng **conntrack** (connection tracking — bảng theo dõi trạng thái các kết nối đang mở). Khi gói trả lời quay về `198.51.100.1`, conntrack tự động dịch ngược địa chỉ đích thành `10.30.1.10` rồi chuyển tiếp về `client`.

### nftables trong một phút

Trong Linux hiện đại, `nftables` tổ chức tập luật theo cấu trúc **table → chain → rule** (chi tiết hơn được học ở module 7):

- **Table và family**: mỗi bảng thuộc một họ địa chỉ, phổ biến là `ip` (chỉ IPv4) hoặc `inet` (cả IPv4 lẫn IPv6).
- **Regular chain và base chain**: *regular chain* chỉ để nhóm rule do người dùng tự gọi; *base chain* được gắn vào một **hook** của Netfilter nên kernel tự động đẩy gói tin đi qua.
- **Type và hook**: với NAT, chain dùng `type nat`; đường đi của gói tin chuyển tiếp qua router là `prerouting` → `forward` → `postrouting`, còn gói gửi tới chính router đi qua `prerouting` → `input`.
- **Priority và policy**: nhiều base chain có thể gắn cùng một hook; `priority` quyết định thứ tự chạy (số nhỏ chạy trước, ví dụ `dstnat` = `-100`, `filter` = `0`, `srcnat` = `100`). `policy` (`accept` hoặc `drop`) là hành vi mặc định khi gói đi hết chain mà không khớp rule kết thúc.

### SNAT và MASQUERADE

Vì chỉ sau khi định tuyến xong kernel mới biết gói tin sẽ đi ra giao diện nào, dịch địa chỉ nguồn nằm ở hook **`postrouting`** với `priority srcnat`:

- **`snat to <ip>`**: chỉ định rõ địa chỉ nguồn mới (phù hợp khi router có IP tĩnh cố định, ví dụ `snat to 198.51.100.1`).
- **`masquerade`**: tự động lấy địa chỉ IP hiện tại của giao diện mà gói tin đi ra làm địa chỉ nguồn mới (phù hợp khi IP ngoài có thể thay đổi qua DHCP).

*(So sánh nhanh với công cụ cũ `iptables`: `iptables -t nat -A POSTROUTING -s 10.30.1.0/24 -o eth1 -j MASQUERADE` làm việc tương đương, nhưng hệ thống Linux hiện đại dùng `nftables` làm mặc định.)*

Lưu ý quan trọng về **conntrack**: chỉ **gói tin đầu tiên** (trạng thái `NEW`) của một luồng kết nối đi qua chain `nat`. Các gói tin tiếp theo của cùng luồng (và gói trả về) được conntrack đối chiếu trực tiếp và tự động dịch địa chỉ mà không cần đánh giá lại rule NAT.

## 2. Cách quan sát

Trước khi cấu hình NAT, nếu đứng trên `client` gửi yêu cầu HTTP tới `server`:

```sh
curl -m 2 http://198.51.100.10/who
```

Lệnh sẽ hết thời gian chờ (timeout). Nếu dùng `tcpdump` (công cụ bắt và in các gói tin đi qua giao diện mạng) trên `server` với lệnh `tcpdump -ni eth0 tcp port 80`, bạn sẽ thấy gói `SYN` (gói khởi tạo kết nối TCP) đến từ `10.30.1.10`, nhưng `server` không có route tới `10.30.1.0/24` nên không thể gửi gói xác nhận `SYN-ACK` về:

```text
IP 10.30.1.10.45122 > 198.51.100.10.80: Flags [S], seq ...
```

Trên `router` (và `server`), kiểm tra bảng định tuyến, tham số chuyển tiếp và tập luật `nftables` hiện tại:

```sh
ip route
sysctl net.ipv4.ip_forward
nft list ruleset
conntrack -L
```

## 3. Nhiệm vụ

Trên node **`router`**, hãy cấu hình NAT bằng `nftables` để dịch địa chỉ nguồn cho mạng nội bộ `10.30.1.0/24` khi đi ra giao diện `eth1`:

1. Tạo bảng `ip nat`.
2. Tạo chain `postrouting` trong bảng `ip nat` gắn hook `postrouting` với priority `srcnat` (`{ type nat hook postrouting priority srcnat; policy accept; }`).
3. Thêm rule `masquerade` (hoặc `snat to 198.51.100.1`) áp dụng cho `ip saddr 10.30.1.0/24` đi ra `oifname "eth1"`.

*(Lưu ý: không sửa bảng định tuyến trên `server` — giải pháp đúng phải thực hiện NAT tại `router`.)*

## 4. Cách tự kiểm tra

1. Trên `client`, gửi lại yêu cầu HTTP tới endpoint `/who` của `server` (endpoint này trả về `$remote_addr` mà `server` nhìn thấy):

```sh
curl -s http://198.51.100.10/who
```

Kết quả mong đợi:

```text
198.51.100.1
```

2. Trên `router`, kiểm tra bảng `nftables` và bảng theo dõi kết nối `conntrack` (trong `conntrack(8)`, `--dport` là tên viết tắt của `--orig-port-dst`):

```sh
nft list table ip nat
conntrack -L -p tcp --dport 80
```

Bạn sẽ thấy một mục `tcp` có cặp gốc `src=10.30.1.10 dst=198.51.100.10` và cặp trả lời `src=198.51.100.10 dst=198.51.100.1`.

## Nguồn

- nftables wiki — Performing Network Address Translation (NAT): https://wiki.nftables.org/wiki-nftables/index.php/Performing_Network_Address_Translation_(NAT)
- nftables wiki — Netfilter hooks: https://wiki.nftables.org/wiki-nftables/index.php/Netfilter_hooks
- `iptables-extensions(8)` man page (mục `MASQUERADE`): https://man7.org/linux/man-pages/man8/iptables-extensions.8.html
- conntrack-tools manual (`conntrack(8)`, `--dport` là alias của `--orig-port-dst`): https://manpages.debian.org/bookworm/conntrack/conntrack.8.en.html
- RFC 1918 — Address Allocation for Private Internets: https://datatracker.ietf.org/doc/html/rfc1918
- RFC 3022 — Traditional IP Network Address Translator (Traditional NAT): https://datatracker.ietf.org/doc/html/rfc3022
