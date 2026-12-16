# Tường lửa stateful với default drop và counter

## 1. Khái niệm và lý do

Nếu một tường lửa chỉ kiểm tra từng gói tin độc lập (stateless) với `policy drop` ở chiều `input`, máy `server` sẽ gặp vấn đề ngay khi chính nó mở kết nối ra ngoài (ví dụ gọi API tới `client:9090`): gói `SYN` đi ra qua hook `output` được phép, nhưng gói `SYN-ACK` trả về từ `client:9090` đi vào hook `input` với cổng đích ngẫu nhiên (ephemeral port) sẽ bị chặn!

**Tường lửa stateful** giải quyết việc này bằng **conntrack** (connection tracking):

- **`ct state new`**: gói tin khởi tạo một luồng kết nối mới.
- **`ct state established`**: gói tin thuộc về một kết nối đã có lưu lượng hai chiều hợp lệ trước đó (bao gồm gói trả lời cho kết nối do chính máy chủ mở ra).
- **`ct state related`**: gói tin mở một kết nối phụ liên quan đến kết nối đã có (ví dụ bản tin ICMP thông báo lỗi cho luồng đang chạy).
- **`ct state invalid`**: gói tin lỗi hoặc không khớp với bất kỳ trạng thái kết nối hợp lệ nào (nên `drop` sớm).

Một cấu hình `input` chuẩn luôn đặt `ct state invalid drop` và `ct state established,related accept` ở đầu chain để cho phép gói trả lời quay về nhanh chóng mà không cần mở hàng loạt cổng ephemeral.

*(Đối chiếu với `iptables`: rule tương đương là `iptables -A INPUT -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT`.)*

### Ghi nhận và quan sát gói tin bị chặn (log và counter)

Trong thực tế sản xuất, quản trị viên thường thêm rule `log prefix "DROP_IN: "` trước khi drop để ghi nhận gói tin bị chặn vào nhật ký nhân (`dmesg` / syslog), hoặc gửi qua `nflog` (`log group 5`) để thu bằng `tcpdump -i nflog:5`.

Tuy nhiên, trong môi trường sandbox dùng network namespace con trên Linux (`nf_log_all_netns=0`), **log nhân từ `nft log` trong namespace con không hiển thị ra ngoài (`dmesg` bị chặn)**, nên **không dùng `nft log` trong sandbox này**. Thay vào đó, trong bài thực hành này bạn dùng hai công cụ chuẩn xác và nhẹ hơn:

1. **Named counter (`counter`)**: khai báo bộ đếm có tên (ví dụ `dropped_in`) trong bảng để thống kê số gói và số byte chạm tới rule, kiểm tra nhanh bằng `nft list counters`.
2. **`nft monitor trace`**: gắn `meta nftrace set 1` vào rule nghi ngờ rồi chạy `nft monitor trace` để theo dõi từng bước gói tin đi qua các chain.

## 2. Cách quan sát

Trên `client` đang chạy một dịch vụ ở cổng `9090`. Trước khi bật tường lửa, `server` có thể mở kết nối TCP tới `10.70.2.10:9090`:

```sh
timeout 3 bash -c 'exec 3<>/dev/tcp/10.70.2.10/9090; echo ok >&3; exec 3>&-' && echo connected
```

Nếu bạn bật `policy drop` trên `server` mà **quên** rule `ct state established,related accept`, lệnh trên sẽ treo và hết thời gian chờ vì gói `SYN-ACK` trả về từ `client` bị `server` tự chặn ở hook `input`.

## 3. Nhiệm vụ

Trên node **`server`**, hãy thiết lập tường lửa stateful với bộ đếm gói bị chặn:

1. Tạo bảng `inet fw` và counter có tên `dropped_in` (`nft add counter inet fw dropped_in`).
2. Tạo base chain `input` gắn hook `input` với `policy drop`.
3. Thêm các rule theo thứ tự:
   - `iif "lo" accept`
   - `ct state invalid drop`
   - `ct state established,related accept`
   - `tcp dport 80 accept`
   - `counter name "dropped_in" drop`

## 4. Cách tự kiểm tra

1. Trên `client`, kiểm tra cổng `80` hoạt động và cổng `8080` bị chặn (lệnh này cũng làm tăng bộ đếm `dropped_in`):

```sh
curl -s http://10.70.2.20/
nc -zv -w2 10.70.2.20 8080
```

2. Trên `server`, kiểm tra bộ đếm `dropped_in` đã tăng lên lớn hơn `0` và `server` vẫn kết nối ra `10.70.2.10:9090` thành công:

```sh
nft list counter inet fw dropped_in
timeout 3 bash -c 'exec 3<>/dev/tcp/10.70.2.10/9090; echo ok >&3; exec 3>&-' && echo connected
```

## Nguồn

- nftables wiki — Matching connection tracking stateful metainformation: https://wiki.nftables.org/wiki-nftables/index.php/Matching_connection_tracking_stateful_metainformation
- nftables wiki — Counters: https://wiki.nftables.org/wiki-nftables/index.php/Counters
- nftables wiki — Ruleset debug/tracing: https://wiki.nftables.org/wiki-nftables/index.php/Ruleset_debug/tracing
- Linux Kernel Netfilter sysctl (`nf_log_all_netns`): https://docs.kernel.org/networking/netfilter-sysctl.html
- `nft(8)` man page: https://manpages.debian.org/bookworm/nftables/nft.8.en.html
- `iptables-extensions(8)` man page (mục `conntrack`): https://man7.org/linux/man-pages/man8/iptables-extensions.8.html
