# Sự cố endpoint /report qua reverse proxy

## 1. Bối cảnh sự cố

Người dùng báo rằng các yêu cầu nhanh tới `http://192.0.2.2/fast` vẫn hoạt động bình thường, nhưng khi truy cập `http://192.0.2.2/report` qua reverse proxy (`nginx`) thì luôn gặp lỗi **HTTP `504 Gateway Time-out`**.

### Phân biệt 502 và 504 ở tầng reverse proxy

- **`502 Bad Gateway`**: proxy nhận được phản hồi không hợp lệ từ backend, hoặc không thể chuyển tiếp yêu cầu do kết nối bị từ chối/đóng đột ngột.
- **`504 Gateway Timeout`** (RFC 9110 §15.6.5: proxy *"did not receive a timely response"* từ upstream): xảy ra khi proxy không nhận được phản hồi kịp thời, bao gồm cả hai trường hợp: **hết thời gian chờ thiết lập kết nối TCP** tới backend (`proxy_connect_timeout`) lẫn **đã kết nối được nhưng chờ đọc phản hồi từ backend quá lâu** (`proxy_read_timeout`).

Trong `nginx`, có ba ngưỡng timeout chính khi giao tiếp với `upstream` (máy chủ phía sau):

- `proxy_connect_timeout`: thời gian chờ thiết lập bắt tay TCP tới backend.
- `proxy_send_timeout`: thời gian chờ giữa hai lần ghi dữ liệu liên tiếp từ proxy sang backend.
- `proxy_read_timeout`: thời gian chờ giữa hai lần đọc dữ liệu liên tiếp từ backend trả về (mặc định là `60s` nếu không ghi đè).

### Kết nối bền vững (`keep-alive`)

Mở kết nối TCP mới (bắt tay 3 bước, và bắt tay TLS nếu có HTTPS) cho từng yêu cầu nhỏ sẽ làm tăng độ trễ và tiêu tốn cổng tạm thời (ephemeral port). HTTP/1.1 hỗ trợ **keep-alive** (tái sử dụng một kết nối TCP cho nhiều yêu cầu nối tiếp nhau).

Trên **nginx 1.22.1** trong sandbox (cũng như các phiên bản tới 1.29.6), kết nối giữ nguyên giữa client và proxy mặc định bật ở HTTP/1.1, nhưng kết nối từ proxy tới `upstream` mặc định dùng HTTP/1.0 với `Connection: close`. Để bật keep-alive tới `upstream` trên các phiên bản này, cấu hình chuẩn gồm ba dòng:

- `keepalive <số kết nối>;` trong khối `upstream` (giữ pool kết nối rỗi trên mỗi worker).
- `proxy_http_version 1.1;` trong khối `location`.
- `proxy_set_header Connection "";` để xóa header `Connection: close` mặc định.

*(Ghi chú: từ **nginx 1.29.7** trở đi, `proxy_http_version 1.1` và `keepalive 32 local` đã trở thành cấu hình mặc định cho kết nối tới upstream.)*

### Vai trò của CDN (Content Delivery Network)

Ở quy mô Internet thực tế, trước lớp reverse proxy của hệ thống thường đặt thêm **CDN** — mạng lưới máy chủ đặt tại nhiều vị trí địa lý gần người dùng (**edge server**):

- **Giảm độ trễ**: nội dung tĩnh (ảnh, CSS, JS, hoặc phản hồi có header `Cache-Control` cho phép cache) được phục vụ ngay từ edge gần client nhất mà không cần đi xuyên qua mạng về máy chủ gốc (**origin**).
- **Giảm tải cho origin**: CDN hấp thụ phần lớn lưu lượng đọc lặp lại và có thể gộp/lọc bớt yêu cầu bất thường trước khi tới origin.
- **Giữ kết nối ổn định**: CDN duy trì các kết nối `keep-alive` đường dài về origin, tuy nhiên nếu origin xử lý một API động quá lâu, chính edge của CDN cũng có ngưỡng **origin read timeout** và sẽ trả `504` (hoặc mã lỗi riêng tùy nhà cung cấp, chẳng hạn `524` trên Cloudflare) cho người dùng.

## 2. Cách quan sát

1. Trên `client`, kiểm tra cả hai endpoint và đo tổng thời gian phản hồi bằng `curl` (`-i` hiện kèm header, `-w` định dạng chuỗi thống kê in ra sau phản hồi):

```sh
curl -i -w '\ntime=%{time_total}s\n' http://192.0.2.2/fast
curl -i -w '\ntime=%{time_total}s\n' http://192.0.2.2/report
```

Quan sát mã trạng thái (`200` hay `504`) và thời điểm ngắt kết nối (`time=...s`).

2. Trên `proxy`, đọc log lỗi của `nginx` và thử gọi trực tiếp tới các dịch vụ trên `backend`:

```sh
cat /srv/lab/proxy/error.log
curl -i -w '\ntime=%{time_total}s\n' http://10.80.3.10:8081/report
```

Đối chiếu thời gian backend thực sự cần để xử lý `/report` với cấu hình trong `/srv/lab/proxy/nginx.conf`.

## 3. Nhiệm vụ

Tìm và khắc phục nguyên nhân gây lỗi `504` trên **`proxy`** để `http://192.0.2.2/report` trả về HTTP `200` (`report-ok`) ổn định, đồng thời giữ cho `http://192.0.2.2/fast` hoạt động bình thường.

*(Lưu ý: kiểm tra cú pháp bằng `nginx -t -c /srv/lab/proxy/nginx.conf` và nạp lại cấu hình không gián đoạn bằng `nginx -c /srv/lab/proxy/nginx.conf -s reload` sau khi sửa.)*

## 4. Cách tự kiểm tra

1. Trên `client`, gọi lại cả hai endpoint:

```sh
curl -i http://192.0.2.2/fast
curl -i http://192.0.2.2/report
```

Kết quả mong đợi: `/fast` trả `200 OK` với `fast-ok`, và `/report` trả `200 OK` với `report-ok` sau khoảng 3 giây.

## Nguồn

- nginx docs — `ngx_http_proxy_module` (`proxy_read_timeout`, `proxy_connect_timeout`, `proxy_http_version`): https://nginx.org/en/docs/http/ngx_http_proxy_module.html
- nginx docs — `ngx_http_upstream_module` (`keepalive`): https://nginx.org/en/docs/http/ngx_http_upstream_module.html#keepalive
- RFC 9110 — HTTP Semantics (`502 Bad Gateway`, `504 Gateway Timeout`): https://datatracker.ietf.org/doc/html/rfc9110#section-15.6.5
- RFC 9112 — HTTP/1.1 (`Connection Management` / Persistent Connections): https://datatracker.ietf.org/doc/html/rfc9112#section-9
- MDN Web Docs — Content Delivery Network (CDN): https://developer.mozilla.org/en-US/docs/Glossary/CDN
