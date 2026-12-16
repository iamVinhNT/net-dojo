# Thiết lập health check và truyền header X-Forwarded-For

## 1. Khái niệm và lý do

### Health check (kiểm tra sức khỏe backend)

Khi một backend gặp lỗi (quá tải, mất kết nối cơ sở dữ liệu, hoặc trả về lỗi HTTP `503`), nhưng cổng TCP vẫn mở, cân bằng tải mặc định sẽ tiếp tục gửi yêu cầu người dùng tới máy chủ lỗi đó. **Active health check** giúp reverse proxy chủ động thăm dò định kỳ từng backend để tự động loại máy chủ lỗi khỏi vòng quay và chỉ đưa lại vào khi phục hồi:

- **TCP check**: chỉ kiểm tra xem bắt tay TCP 3 bước tới IP:port có thành công hay không. Cách này không phát hiện được ứng dụng đã treo hoặc đang trả lỗi HTTP `500`/`503`.
- **HTTP health check (`option httpchk GET /health`)**: proxy định kỳ gửi một yêu cầu `GET /health` tới từng `server` có gắn từ khóa `check`. Mặc định trong HAProxy, mã phản hồi `2xx` hoặc `3xx` được coi là khỏe mạnh (`UP`), còn mã `4xx`/`5xx` hoặc timeout bị coi là lỗi. Sau `fall` lần thất bại liên tiếp (ví dụ `fall 2` với chu kỳ `inter 1s`), server chuyển sang trạng thái `DOWN` và không nhận traffic nữa; sau `rise` lần thành công liên tiếp, server quay lại `UP`.

### Header `X-Forwarded-For` và lưu ý bảo mật

Vì reverse proxy L7 tự mở kết nối TCP mới tới backend, biến `$remote_addr` mà backend nhìn thấy luôn là IP nội bộ của proxy (`10.80.2.1`), không phải IP của client (`192.0.2.10`). Điều này khiến log truy cập, giới hạn tần suất (rate limit) hoặc kiểm tra IP trên backend mất tác dụng.

Giải pháp chuẩn là dùng **`option forwardfor`** trong HAProxy (hoặc `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for` trong nginx): proxy ghi thêm địa chỉ IP của client kết nối tới nó vào header **`X-Forwarded-For`**.

**Lưu ý bảo mật quan trọng**: client có thể tự gửi sẵn header `X-Forwarded-For: 1.2.3.4` trong request để giả mạo IP. Khi proxy nối thêm IP thật vào cuối chuỗi (`1.2.3.4, 192.0.2.10`), backend **chỉ nên tin phần tử do proxy tin cậy cuối cùng ghi thêm**, không bao giờ tin mù quáng phần tử đầu tiên do client gửi lên. Ngoài ra, chuẩn mới hơn **RFC 7239** định nghĩa header `Forwarded` thay thế cho `X-Forwarded-For` / `X-Forwarded-Proto` / `X-Forwarded-Host`, nhưng `X-Forwarded-For` vẫn là quy ước phổ biến nhất trên thực tế.

## 2. Cách quan sát

1. Trên `client`, dùng vòng lặp shell `for ...; do ...; done` gửi 4 yêu cầu liên tiếp tới `http://192.0.2.2/`:

```sh
for i in 1 2 3 4; do curl -s http://192.0.2.2/; done
```

Bạn sẽ thấy kết quả chia đều cho cả `be1` và `be2`, và cả hai đều ghi `xff=[] remote=[10.80.2.1]` (chưa có `X-Forwarded-For`, đồng thời `be2` vẫn nhận traffic).

2. Trên `proxy`, kiểm tra trực tiếp endpoint `/health` của hai backend và xem trạng thái hiện tại qua stats socket của HAProxy (`socat - UNIX-CONNECT:...` nối stdin vào UNIX domain socket, `cut -d, -f1,2,18` lấy 3 cột tên proxy, tên server và trạng thái phân tách bởi dấu phẩy):

```sh
curl -i http://10.80.2.11:8080/health
curl -i http://10.80.2.12:8080/health
echo "show stat" | socat - UNIX-CONNECT:/srv/lab/proxy/admin.sock | cut -d, -f1,2,18
```

`be2` trả `503 unhealthy` tại `/health`, nhưng trong `show stat` của HAProxy cả hai backend đều đang ghi `no check` vì chưa bật health check.

## 3. Nhiệm vụ

Trên node **`proxy`**, hãy chỉnh sửa `/srv/lab/proxy/haproxy.cfg` trong khối `backend app`:

1. Bật truyền header `X-Forwarded-For` bằng `option forwardfor`.
2. Bật HTTP health check tới `/health` bằng `option httpchk GET /health`.
3. Gắn từ khóa `check` (ví dụ `check inter 1s fall 2 rise 2`) cho cả `be1` (`10.80.2.11:8080`) và `be2` (`10.80.2.12:8080`).
4. Kiểm tra cú pháp (`-c`) và nạp lại cấu hình HAProxy không làm rớt kết nối đang chạy (`-sf $(cat ...)` truyền danh sách PID cũ cần thay thế):

```sh
haproxy -c -f /srv/lab/proxy/haproxy.cfg
haproxy -D -f /srv/lab/proxy/haproxy.cfg -sf $(cat /srv/lab/proxy/haproxy.pid)
```

## 4. Cách tự kiểm tra

1. Trên `proxy`, chờ 1–2 giây để health check chạy đủ số lần `fall`, rồi xem lại bảng trạng thái:

```sh
echo "show stat" | socat - UNIX-CONNECT:/srv/lab/proxy/admin.sock | cut -d, -f1,2,18
```

Kết quả mong đợi có `app,be1,UP` và `app,be2,DOWN`.

2. Trên `client`, gửi 4 yêu cầu liên tiếp tới `http://192.0.2.2/`:

```sh
for i in 1 2 3 4; do curl -s http://192.0.2.2/; done
```

Cả 4 lần đều trả về từ `be1` với `xff=[192.0.2.10]`.

## Nguồn

- HAProxy Configuration Manual — `option forwardfor`: https://docs.haproxy.org/2.6/configuration.html#4.2-option%20forwardfor
- HAProxy Configuration Manual — `option httpchk` và `check`: https://docs.haproxy.org/2.6/configuration.html#4.2-option%20httpchk
- HAProxy Runtime API — `show stat`: https://docs.haproxy.org/2.6/management.html#9.3-show%20stat
- MDN Web Docs — `X-Forwarded-For`: https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/X-Forwarded-For
- RFC 7239 — Forwarded HTTP Extension: https://datatracker.ietf.org/doc/html/rfc7239
