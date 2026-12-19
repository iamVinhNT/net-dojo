# Sự cố client không kết nối được tới dịch vụ bên ngoài

## 1. Bối cảnh sự cố

`client` (`10.30.3.10/24`) không truy cập được dịch vụ HTTP trên `server` (`203.0.113.50:80`), mặc dù `router` đã bật `net.ipv4.ip_forward=1` và có sẵn cấu hình tường lửa `nftables`.

Khi gỡ lỗi sự cố NAT, cần phối hợp ba công cụ:

- **`nft list ruleset`**: kiểm tra thứ tự hook, bảng (`table ip nat`, `table inet filter`) và điều kiện khớp (`iifname`, `oifname`, `ip saddr`). Trên `router` đã có sẵn chuỗi `forward` trong `table inet filter` với `policy drop` (mặc định chặn mọi gói đi qua nếu không khớp rule `accept`): `ct state invalid drop` loại bỏ gói tin lỗi, `ct state established,related accept` cho phép gói trả về của các kết nối đã thiết lập, và `iifname "eth0" oifname "eth1" accept` cho phép lưu lượng mới từ LAN đi ra ngoài.
- **`conntrack -L` / `conntrack -E`**: xem kernel có theo dõi được luồng hay không, và cặp địa chỉ **trả lời** (`src=... dst=...`) đã được dịch chưa. Nếu thấy `[UNREPLIED]` (chưa có gói phản hồi nào quay về) và cặp trả lời vẫn giữ IP riêng `10.30.3.10`, tức là gói đi ra chưa được SNAT/MASQUERADE.
- **`tcpdump -ni <iface>`**: công cụ bắt và in trực tiếp các gói tin đi qua giao diện mạng để xác nhận gói ra khỏi giao diện nào và mang IP nguồn nào.

Lưu ý: vì chỉ gói tin đầu tiên (`NEW`) của một luồng đi qua chain `nat`, nếu bạn sửa rule NAT khi một phiên cũ (hoặc luồng UDP) đang kẹt trong conntrack với trạng thái cũ, đôi khi cần xoá mục cũ bằng `conntrack -D` hoặc mở kết nối mới.

## 2. Cách quan sát

1. Trên `client`, thử gọi `server`:

```sh
curl -m 2 http://203.0.113.50/who
```

Lệnh bị timeout.

2. Trên `router`, kiểm tra bảng conntrack ngay sau khi thử `curl` (trong `conntrack(8)`, `--dport` là viết tắt của `--orig-port-dst`):

```sh
conntrack -L -p tcp --dport 80
```

Bạn sẽ thấy mục `[UNREPLIED]` ở trạng thái `SYN_SENT` (TCP đang chờ phản hồi cho gói `SYN` vừa gửi) với cặp trả lời vẫn hướng về `dst=10.30.3.10` thay vì `203.0.113.1`:

```text
tcp      6 118 SYN_SENT src=10.30.3.10 dst=203.0.113.50 sport=45210 dport=80 [UNREPLIED] src=203.0.113.50 dst=10.30.3.10 sport=80 dport=45210 mark=0 use=1
```

3. Trên `router`, kiểm tra giao diện mạng và ruleset `nftables`:

```sh
ip -4 -br addr
nft list ruleset
```

So sánh giao diện nối ra `203.0.113.0/24` với điều kiện `oifname` trong chain `postrouting` của bảng `ip nat`.

## 3. Nhiệm vụ

Tìm và sửa đúng lỗi cấu hình NAT trên **`router`** để `client` truy cập được `http://203.0.113.50/who` với địa chỉ nguồn được dịch sang `203.0.113.1`.

*(Lưu ý: giữ nguyên chính sách lọc `policy drop` và các rule `ct state` trong `table inet filter`; không thêm route tĩnh trên `server`.)*

## 4. Cách tự kiểm tra

1. Trên `client`, gọi lại endpoint `/who`:

```sh
curl -s http://203.0.113.50/who
```

Kết quả mong đợi:

```text
203.0.113.1
```

2. Trên `router`, xác nhận `conntrack -L -p tcp --dport 80` có cặp trả lời `dst=203.0.113.1`, `nft list table ip nat` hiển thị đúng `oifname "eth1"`, và `nft list chain inet filter forward` vẫn còn `policy drop;`.

## Nguồn

- nftables wiki — Performing Network Address Translation (NAT): https://wiki.nftables.org/wiki-nftables/index.php/Performing_Network_Address_Translation_(NAT)
- nftables wiki — Simple ruleset for a home router: https://wiki.nftables.org/wiki-nftables/index.php/Simple_ruleset_for_a_home_router
- conntrack-tools manual (`conntrack(8)`, `--dport` là alias của `--orig-port-dst`): https://manpages.debian.org/bookworm/conntrack/conntrack.8.en.html
- `tcpdump(8)` man page: https://www.tcpdump.org/manpages/tcpdump.1.html
