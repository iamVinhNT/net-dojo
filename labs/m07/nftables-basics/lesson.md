# Tạo table, chain và hook cơ bản trong nftables

## 1. Khái niệm và lý do

**`nftables`** là hệ thống lọc gói tin và NAT mặc định trong nhân Linux hiện đại, thay thế cho `iptables`/`ip6tables`/`arptables`/`ebtables`. Khác với `iptables` có sẵn các bảng và chuỗi cố định (`filter`, `nat`, `INPUT`, `FORWARD`, `OUTPUT`), `nftables` khởi đầu hoàn toàn trống và cho phép bạn tự định nghĩa cấu trúc theo ba cấp:

1. **Table (bảng)**: chứa các chain, gắn với một họ địa chỉ (address family):
   - `ip`: chỉ áp dụng cho IPv4.
   - `ip6`: chỉ áp dụng cho IPv6.
   - `inet`: áp dụng cho **cả IPv4 và IPv6** (thường dùng nhất cho tường lửa lọc gói).
2. **Chain (chuỗi)**: chứa danh sách các rule được duyệt tuần tự từ trên xuống dưới:
   - *Base chain*: được gắn trực tiếp vào một **hook** của Netfilter trong nhân, nên gói tin đi qua nhân sẽ tự động đi vào chain này.
   - *Regular chain*: không gắn hook, chỉ dùng để gom nhóm rule và được gọi từ chain khác bằng `jump`.
3. **Rule (luật)**: gồm biểu thức khớp (ví dụ `tcp dport 80`, `iif "lo"`) và hành động/verdict (`accept`, `drop`, `reject`).

### Hook, priority và policy

Khi tạo một base chain, bạn khai báo ba thuộc tính:

- **`hook`**: vị trí trên đường đi của gói tin trong nhân. Với lưu lượng gửi tới chính máy cục bộ (host firewall), dùng `input` (gói đi vào máy) và `output` (gói đi ra từ máy); với router chuyển tiếp gói giữa các mạng, dùng `forward`.
- **`priority`**: số nguyên quyết định thứ tự thực thi nếu có nhiều chain gắn cùng một hook (số nhỏ chạy trước; `filter` tương ứng `0`).
- **`policy`**: hành động mặc định (`accept` hoặc `drop`) khi gói tin đi hết chain mà không khớp rule kết thúc nào.

### Đối chiếu nftables và iptables (`iptables-nft`)

Trên các bản phân phối Linux hiện đại (như Debian 12), lệnh `iptables` thực chất là **`iptables-nft`** (`iptables v1.8.9 (nf_tables)`): nó dịch cú pháp `iptables` quen thuộc xuống cùng hệ thống `nf_tables` và **conntrack** trong nhân (tức là vẫn có trạng thái kết nối — không phải "stateless"). Lưu ý rằng `iptables` chỉ xử lý IPv4 (tương ứng bảng `ip` trong `nftables`), trong khi họ `inet` của `nftables` áp dụng cho cả IPv4 lẫn IPv6. Bạn có thể dùng `iptables-translate` để xem bản dịch trực tiếp từ `iptables` sang `nft`:

| Mục đích | Cú pháp `iptables` | Kết quả từ `iptables-translate` / `nft` |
|---|---|---|
| Chặn mặc định đầu vào | `iptables -P INPUT DROP` | `iptables-translate` (iptables-nft 1.8.9) in `Translation not implemented` ra stderr và trả mã thoát 1 (trên terminal bạn có thể thấy dòng `nft Translation not implemented`, vì chữ `nft ` được in ra stdout trước); trong `nft`, đặt `policy drop;` khi khai báo chain `input` |
| Cho phép loopback | `iptables -A INPUT -i lo -j ACCEPT` | `nft 'add rule ip filter INPUT iifname "lo" counter accept'` |
| Mở cổng TCP 80 | `iptables -A INPUT -p tcp --dport 80 -j ACCEPT` | `nft 'add rule ip filter INPUT tcp dport 80 counter accept'` |
| Chặn cổng TCP 8080 | `iptables -A INPUT -p tcp --dport 8080 -j DROP` | `nft 'add rule ip filter INPUT tcp dport 8080 counter drop'` |

Thử chạy `iptables-translate -A INPUT -p tcp --dport 80 -j ACCEPT` ngay trong terminal để quan sát kết quả dịch trực tiếp.

## 2. Cách quan sát

Trước khi bật tường lửa, trên `server` đang có hai dịch vụ lắng nghe ở cổng `80` (nginx) và `8080` (socat). Từ `client`, cả hai đều truy cập được:

```sh
curl -s http://10.70.1.20/
nc -zv -w2 10.70.1.20 8080
```

Trên `server`, kiểm tra tập luật `nftables` hiện tại (ban đầu trống):

```sh
nft list ruleset
```

## 3. Nhiệm vụ

Trên node **`server`**, hãy cấu hình tường lửa cơ bản bằng `nftables`:

1. Tạo bảng `inet fw`.
2. Tạo base chain `input` trong bảng `inet fw` với cấu hình `{ type filter hook input priority 0; policy drop; }`.
3. Thêm rule cho phép lưu lượng trên giao diện loopback (`iif "lo" accept`).
4. Thêm rule cho phép kết nối TCP tới cổng `80` (`tcp dport 80 accept`).

*(Lưu ý: không mở cổng `8080` — với `policy drop`, cổng `8080` sẽ tự động bị chặn.)*

## 4. Cách tự kiểm tra

1. Trên `server`, xem lại chain `input` (`nft` in số cổng mặc định; nếu muốn in tên dịch vụ dùng `-S`, còn `-n` in mọi giá trị ở dạng số như `priority 0`):

```sh
nft list chain inet fw input
```

2. Trên `client`, kiểm tra cổng `80` vẫn trả về mã `200` còn cổng `8080` bị `timed out`:

```sh
curl -s http://10.70.1.20/
nc -zv -w2 10.70.1.20 8080
```

## Nguồn

- nftables wiki — Quick reference-nftables in 10 minutes: https://wiki.nftables.org/wiki-nftables/index.php/Quick_reference-nftables_in_10_minutes
- nftables wiki — Netfilter hooks: https://wiki.nftables.org/wiki-nftables/index.php/Netfilter_hooks
- nftables wiki — Moving from iptables to nftables: https://wiki.nftables.org/wiki-nftables/index.php/Moving_from_iptables_to_nftables
- `nft(8)` man page: https://manpages.debian.org/bookworm/nftables/nft.8.en.html
- `iptables-translate(8)` man page: https://manpages.debian.org/bookworm/iptables/iptables-translate.8.en.html
