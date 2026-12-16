# Sự cố mất kết nối dịch vụ qua tường lửa nftables

## 1. Bối cảnh sự cố

`client` (`10.70.3.10/24`) không thể truy cập dịch vụ HTTP trên `server` (`10.70.4.20:80`). Yêu cầu từ `client` hết thời gian chờ (timeout), mặc dù `server` đã chạy nginx ở cổng `80`, `router` đã bật `ip_forward=1`, và cấu hình tường lửa trên `router` có khai báo cho phép cổng `80`.

Khi gỡ lỗi tường lửa `nftables` trên router, bạn có thể phối hợp các công cụ sau:

- **`nft -a list ruleset`** (hoặc `nft -a list chain ...`): hiển thị toàn bộ rule kèm số **handle** của từng rule để đối chiếu và chỉnh sửa chính xác.
- **`nft list counters`**: kiểm tra bộ đếm gói tin bị chặn có tăng lên mỗi khi `client` gửi yêu cầu hay không.
- **`conntrack -L`** và **`tcpdump -ni <iface>`**: xác nhận gói tin có tới `router` và có đi qua được sang giao diện phía `server` hay không.
- **`nft monitor trace`**: nếu cần theo dõi từng bước đánh giá rule cho một gói tin cụ thể, có thể tạm gắn `meta nftrace set 1` ở đầu chain.

## 2. Cách quan sát

1. Trên `client`, thử gọi dịch vụ HTTP trên `server`:

```sh
curl -m 2 http://10.70.4.20/
```

Lệnh bị timeout.

2. Trên `router`, kiểm tra bảng định tuyến, bộ đếm và danh sách rule trong chain `forward`:

```sh
nft list counters
nft -a list chain inet fw forward
conntrack -L
```

Quan sát kỹ từng rule trong `forward` và đối chiếu với luồng gói tin từ `10.70.3.10` đi tới `10.70.4.20:80`.

## 3. Nhiệm vụ

Tìm và khắc phục nguyên nhân khiến lưu lượng HTTP (`tcp dport 80`) từ `client` tới `server` bị chặn tại **`router`**.

*(Lưu ý: giữ nguyên chính sách mặc định `policy drop`, rule `ct state established,related accept`, và đảm bảo cổng `8080` trên `server` vẫn bị chặn đối với `client`.)*

## 4. Cách tự kiểm tra

1. Trên `client`, kiểm tra cổng `80` trả về mã `200` còn cổng `8080` vẫn bị timeout:

```sh
curl -s http://10.70.4.20/
nc -zv -w2 10.70.4.20 8080
```

2. Trên `router`, xác nhận `nft -n list chain inet fw forward` vẫn còn `policy drop;` và `ct state established,related accept`.

## Nguồn

- nftables wiki — Simple ruleset for a router: https://wiki.nftables.org/wiki-nftables/index.php/Simple_ruleset_for_a_router
- nftables wiki — Ruleset debug/tracing: https://wiki.nftables.org/wiki-nftables/index.php/Ruleset_debug/tracing
- nftables wiki — Counters: https://wiki.nftables.org/wiki-nftables/index.php/Counters
- `nft(8)` man page: https://manpages.debian.org/bookworm/nftables/nft.8.en.html
