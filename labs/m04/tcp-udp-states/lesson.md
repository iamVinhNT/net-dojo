# Phân biệt bắt tay TCP, UDP và các trạng thái kết nối

## 1. Khái niệm và lý do

Ở tầng giao vận (Transport Layer, tầng 4), hai giao thức phổ biến nhất là **TCP** (Transmission Control Protocol) và **UDP** (User Datagram Protocol). Sự khác biệt cốt lõi nằm ở việc TCP **hướng kết nối và đảm bảo tin cậy**, còn UDP **phi kết nối**.

### Bắt tay 3 bước TCP (3-way handshake)

Trước khi truyền dữ liệu ứng dụng, hai đầu TCP phải đồng bộ số thứ tự ban đầu (**ISN** — Initial Sequence Number) thông qua 3 bước (RFC 9293) (còn kích thước cửa sổ nhận được mang theo trong mọi segment TCP):

1. **Client → Server (`SYN`)**: client gửi gói có cờ `SYN` (Synchronize) kèm số thứ tự ban đầu `seq=x`. Socket của client chuyển sang trạng thái **`SYN-SENT`**.
2. **Server → Client (`SYN-ACK`)**: server đang ở trạng thái **`LISTEN`** nhận `SYN`, phân bổ tài nguyên và trả về gói có cờ `SYN` + `ACK` (`seq=y`, `ack=x+1`). Socket của server chuyển sang trạng thái **`SYN-RECEIVED`** (trong `ss` hiển thị ngắn gọn là `SYN-RECV`).
3. **Client → Server (`ACK`)**: client nhận `SYN-ACK`, chuyển sang trạng thái **`ESTABLISHED`** và gửi lại gói `ACK` (`ack=y+1`); khi server nhận `ACK` này, server cũng chuyển sang **`ESTABLISHED`**.

Trong quá trình truyền dữ liệu, TCP **không** đợi nhận `ACK` của từng gói rồi mới gửi gói tiếp theo: TCP dùng **cửa sổ trượt (sliding window)** để gửi nhiều segment liên tiếp đang nằm trong vùng cho phép, và dùng **ACK tích lũy (cumulative ACK)** để xác nhận toàn bộ byte liên tục đã nhận tới thời điểm đó.

### Các trạng thái TCP thường gặp khi debug

- **`LISTEN`**: ứng dụng trên server đang mở cổng và chờ kết nối đến.
- **`SYN-SENT`**: client vừa gửi `SYN` và đang đợi `SYN-ACK` (nếu treo lâu ở đây, thường là gói bị firewall drop hoặc mất đường về).
- **`ESTABLISHED`**: kết nối đã thiết lập xong, dữ liệu hai chiều đang hoặc sẵn sàng truyền.
- **`TIME-WAIT`**: phía chủ động đóng kết nối giữ socket trong một khoảng thời gian sau khi gửi `ACK` cuối cùng, nhằm còn gửi lại được `ACK` cuối nếu gói đó bị thất lạc và tránh gói trễ từ kết nối cũ làm nhiễu kết nối mới.

### UDP: phi kết nối và trạng thái `UNCONN`

UDP (RFC 768) không có bắt tay 3 bước, không theo dõi trạng thái phiên hay truyền lại gói mất. Mỗi datagram được gửi đi độc lập. Khi một tiến trình mở socket UDP để lắng nghe, `ss -uan` hiển thị trạng thái **`UNCONN`** (Unconnected) thay vì `LISTEN`.

*(Lưu ý thực tế: một socket UDP gọi `connect()` — chẳng hạn OpenBSD `nc -lu` tự động `connect()` tới bên gửi datagram đầu tiên — sẽ hiện trạng thái `ESTAB` trong `ss -uan`, dù bản chất UDP không có bắt tay hay phiên kết nối ở tầng giao vận.)*

## 2. Cách quan sát

Công cụ chuẩn trên Linux hiện đại để xem socket là **`ss`** (socket statistics, thuộc bộ `iproute2`):

```sh
ss -tln        # Xem các socket TCP đang LISTEN, hiện số cổng/IP (không phân giải tên)
ss -tan        # Xem tất cả socket TCP (kể cả ESTAB, SYN-SENT, TIME-WAIT)
ss -uan        # Xem tất cả socket UDP
```

Trên `server`, kiểm tra dịch vụ TCP đang chạy sẵn ở cổng `9000`:

```sh
ss -tln sport = :9000
```

Kết quả mẫu:

```text
State   Recv-Q  Send-Q   Local Address:Port   Peer Address:Port
LISTEN  0       5              0.0.0.0:9000          0.0.0.0:*
```

## 3. Nhiệm vụ

1. Trên **`client`**, thiết lập và giữ một kết nối TCP ở trạng thái `ESTABLISHED` tới `10.40.1.20` cổng `9000`. Để chạy lệnh ở nền mà không khóa terminal:
   - `&` đẩy tiến trình xuống chạy nền;
   - `nohup` giúp tiến trình không bị tắt khi đóng/thoát shell;
   - `</dev/null >/dev/null 2>&1` đóng chuẩn vào/ra/lỗi để phiên terminal không bị treo chờ xuất dữ liệu.

```sh
nohup bash -c 'sleep 600 | nc 10.40.1.20 9000' </dev/null >/dev/null 2>&1 &
```

2. Trên **`server`**, mở một socket UDP chưa kết nối (trạng thái **`UNCONN`**) lắng nghe ở cổng `9001` bằng `socat` (công cụ chuyển tiếp hai chiều giữa các luồng/socket; tránh `nc -lu` nếu có lưu lượng gửi tới vì `nc -lu` sẽ chuyển sang `ESTAB`):

```sh
nohup socat UDP-LISTEN:9001,fork EXEC:/bin/cat </dev/null >/dev/null 2>&1 &
```

## 4. Cách tự kiểm tra

1. Kiểm tra kết nối `ESTAB` từ cả hai phía (không dùng bộ lọc `state` để `ss` vẫn in cột `State`):

```sh
# Trên client
ss -tan dport = :9000

# Trên server
ss -tan sport = :9000
```

Bạn sẽ thấy dòng `ESTAB` với cặp địa chỉ `10.40.1.10:<cổng_nguồn>` ↔ `10.40.1.20:9000`.

2. Kiểm tra socket UDP trên `server`:

```sh
ss -uan
```

Bạn sẽ thấy dòng `UNCONN` lắng nghe tại `0.0.0.0:9001` (khác với `LISTEN` của TCP).

## Nguồn

- RFC 9293 — Transmission Control Protocol (TCP): https://datatracker.ietf.org/doc/html/rfc9293
- RFC 768 — User Datagram Protocol (UDP): https://datatracker.ietf.org/doc/html/rfc768
- `ss(8)` — Linux manual page: https://man7.org/linux/man-pages/man8/ss.8.html
