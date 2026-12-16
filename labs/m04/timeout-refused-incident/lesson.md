# Sự cố kết nối timeout và connection refused tới dịch vụ

## 1. Bối cảnh sự cố

Từ `client` (`10.40.3.10`), người dùng báo cáo hai dịch vụ trên `server` (`10.40.3.20`) đều không truy cập được nhưng với hai biểu hiện khác nhau:

- Kết nối tới cổng **`9001`** bị treo rồi báo **timed out**.
- Kết nối tới cổng **`9002`** bị từ chối ngay lập tức với thông báo **Connection refused**.

### Phương pháp phân biệt timeout, connection refused và `TIME_WAIT`

- **Timeout (hết thời gian chờ)**: phía gửi phát gói `SYN` (socket ở trạng thái `SYN-SENT`), nhưng không nhận được cả `SYN-ACK` lẫn `RST`. Nguyên nhân thường do tường lửa âm thầm loại bỏ gói (`drop`), sai định tuyến, hoặc mất gói trên đường truyền.
- **Connection refused (từ chối kết nối)**: phía đích nhận được `SYN` và chủ động trả về gói **`RST`** (hoặc luật tường lửa dùng `reject`). Trường hợp phổ biến nhất là không có tiến trình nào đang `LISTEN` ở cổng đó.
- **`TIME_WAIT`**: khi một kết nối TCP đã thiết lập hoàn tất và một bên (thường là client) **chủ động đóng kết nối trước** sau khi đọc hết dữ liệu, socket ở phía đó giữ trạng thái `TIME-WAIT` cố định **60 giây** trên Linux (RFC 9293). Trạng thái này là bình thường, không phải lỗi; kiểm tra bằng `ss -tano state time-wait` ngay sau khi đóng kết nối.

## 2. Cách quan sát

1. Trên `client`, thử kết nối tới từng cổng và quan sát thời gian phản hồi:

```sh
nc -zv -w2 10.40.3.20 9001
nc -zv -w2 10.40.3.20 9002
```

2. Mở một phiên `tcpdump` trên `client` hoặc `server` để xem có gói `SYN-ACK` hay `RST` trả về hay không:

```sh
tcpdump -nn -i eth0 tcp port 9001 or tcp port 9002
```

3. Trên `server`, kiểm tra các cổng đang mở, các tệp cấu hình dịch vụ trong `/srv/lab/server/`, và tập luật tường lửa hiện hành:

```sh
ss -tln
ls -la /srv/lab/server/
nft list ruleset
```

## 3. Nhiệm vụ

Khoanh vùng nguyên nhân trên **`server`** và khôi phục hoạt động cho cả hai dịch vụ cổng **`9001`** và **`9002`** để `client` kết nối thành công tới cả hai cổng.

## 4. Cách tự kiểm tra

1. Trên `client`, kiểm tra cổng `9001` và `9002`:

```sh
nc -zv -w2 10.40.3.20 9001
curl -s http://10.40.3.20:9002/
```

Kết quả mong đợi ở cổng `9002`: `service-ok`.

2. Thử gửi một thông điệp tới cổng `9001`, đọc phản hồi rồi đóng kết nối, sau đó xem ngay trạng thái `TIME_WAIT`:

```sh
bash -c 'exec 3<>/dev/tcp/10.40.3.20/9001; echo ping >&3; read -t2 l <&3; echo "$l"; exec 3>&-'
ss -tano state time-wait
```

Bạn sẽ thấy dòng `TIME-WAIT` với đích `10.40.3.20:9001` và bộ đếm `timer:(timewait,59sec,0)`.

## Nguồn

- RFC 9293 — Transmission Control Protocol (TCP): https://datatracker.ietf.org/doc/html/rfc9293
- `ss(8)` — Linux manual page: https://man7.org/linux/man-pages/man8/ss.8.html
- `tcpdump(1)` — tcpdump manual page: https://www.tcpdump.org/manpages/tcpdump.1.html
- nftables wiki — Quick reference-nftables in 10 minutes: https://wiki.nftables.org/wiki-nftables/index.php/Quick_reference-nftables_in_10_minutes
