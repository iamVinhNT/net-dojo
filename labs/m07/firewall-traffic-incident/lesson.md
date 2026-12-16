# Sự cố mất kết nối dịch vụ qua tường lửa nftables

## 1. Bối cảnh sự cố

`client` (`10.70.3.10/24`) không thể truy cập dịch vụ HTTP trên `server` (`10.70.4.20:80`). Yêu cầu từ `client` hết thời gian chờ (timeout), mặc dù `server` đã chạy nginx ở cổng `80`, `router` đã bật `ip_forward=1`, và cấu hình tường lửa trên `router` có khai báo cho phép cổng `80`.

Khi gỡ lỗi tường lửa `nftables` trên router, bạn có thể phối hợp các công cụ sau:

- **`nft -a list ruleset`** (hoặc `nft -a list chain ...`): hiển thị toàn bộ rule kèm số **handle** của từng rule để đối chiếu và chỉnh sửa chính xác.
- **`tcpdump -ni <iface>`**: xác nhận gói tin có đi tới giao diện nhận và có thoát ra giao diện đích hay không.
- **`nft list counters`**: kiểm tra bộ đếm gói tin bị chặn có tăng lên hay không (lưu ý nếu nhiều rule dùng chung một counter, cần công cụ trace để biết chính xác rule nào khớp).
- **`nft monitor trace`**: gắn tạm `meta nftrace set 1` ở đầu chain để theo dõi từng bước đánh giá rule và xem chính xác rule nào đưa ra verdict `drop`.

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

Tìm và khắc phục nguyên nhân khiến lưu lượng HTTP (`tcp dport 80`) từ `client` tới `server` bị chặn.

*(Lưu ý: giữ nguyên chính sách mặc định `policy drop`, rule `ct state established,related accept`, và đảm bảo cổng `8080` trên `server` vẫn bị chặn đối với `client`.)*

## 4. Cách tự kiểm tra

1. Trên `client`, kiểm tra cổng `80` trả về mã `200` còn cổng `8080` vẫn bị timeout:

```sh
curl -s http://10.70.4.20/
nc -zv -w2 10.70.4.20 8080
```

2. Trên `router`, xác nhận `nft list chain inet fw forward` vẫn còn `policy drop;` và `ct state established,related accept` (tránh dùng cờ `-n` vì `nft -n` in `ct state` dưới dạng mã hex `0x2,0x4`).

## Nguồn

- nftables wiki — Simple ruleset for a home router: https://wiki.nftables.org/wiki-nftables/index.php/Simple_ruleset_for_a_home_router
- nftables wiki — Ruleset debug/tracing: https://wiki.nftables.org/wiki-nftables/index.php/Ruleset_debug/tracing
- nftables wiki — Counters: https://wiki.nftables.org/wiki-nftables/index.php/Counters
- `nft(8)` man page: https://manpages.debian.org/bookworm/nftables/nft.8.en.html
