# Cấu hình nginx và kiểm tra HTTP với curl

## 1. Khái niệm và lý do

**HTTP (Hypertext Transfer Protocol)** là giao thức tầng ứng dụng hoạt động theo mô hình yêu cầu – phản hồi (request – response) giữa client và server. Trong **HTTP/1.1** (RFC 9112), mỗi phản hồi dạng văn bản gồm ba phần (HTTP/2 truyền khung nhị phân và không có dòng status line dạng văn bản):

1. **Status line** (dòng trạng thái): chứa phiên bản giao thức, mã trạng thái (**status code**) và mô tả ngắn. Các nhóm mã thường gặp (RFC 9110):
   - `2xx` (thành công): `200 OK` (yêu cầu xử lý thành công).
   - `3xx` (chuyển hướng): `301 Moved Permanently` (tài nguyên đã chuyển vĩnh viễn sang URL mới ghi trong header `Location`).
   - `4xx` (lỗi phía client): `400 Bad Request`, `404 Not Found`.
   - `5xx` (lỗi phía server): `502 Bad Gateway`, `504 Gateway Timeout`.
2. **Headers** (tiêu đề): các cặp `Tên: Giá trị` mô tả siêu dữ liệu như `Content-Type`, `Location`, `Cache-Control`, hoặc header tuỳ biến (ví dụ `X-Service`).
3. **Body** (thân thông điệp): dữ liệu trả về (HTML, JSON, văn bản thuần).

### nginx và curl trong thực hành

- **`nginx`** là máy chủ HTTP hiệu năng cao. Trong block `server`, các block `location` khớp đường dẫn URI (`location = /path` khớp chính xác) để quyết định trả về mã trạng thái (`return 200 "..."`), chuyển hướng (`return 301 /new`), hoặc gắn thêm header (`add_header Tên "giá trị" always;`). Mặc định `add_header` chỉ áp dụng cho các mã `200`, `201`, `204`, `206`, `301`, `302`, `303`, `304`, `307`, `308`; thêm `always` giúp header được gửi kèm cả các mã lỗi như `4xx` hay `5xx`.
- **`curl`** là công cụ dòng lệnh để gửi yêu cầu HTTP và đọc phản hồi:
  - `curl -I <url>`: gửi phương thức `HEAD` (máy chủ trả về đúng các header như `GET` nhưng không gửi phần body), chỉ in status line và headers.
  - `curl -i <url>`: gửi `GET`, in cả headers lẫn body.
  - `curl -v <url>`: in chi tiết quá trình kết nối TCP, request gửi đi và response nhận về.
  - `curl -L <url>`: tự động đi theo chuyển hướng `301`/`302` dựa vào header `Location`.
  - `curl -sS -o /dev/null -w '%{http_code} %{redirect_url}\n' <url>`: ẩn thanh tiến trình (`-sS`), bỏ body (`-o /dev/null`) và định dạng đầu ra (`-w`) để lấy đúng mã trạng thái và URL đích khi tự động hoá kiểm tra.

Lưu ý trong sandbox này: hệ thống tập tin gốc chỉ đọc, nên mọi file tạm của `nginx` (`pid`, `error_log`, `*_temp_path`) phải đặt trong `/srv/lab/web/`.

## 2. Cách quan sát

Trên node `client`, thử gửi yêu cầu tới `web` (`10.60.1.20`) trước khi cấu hình:

```sh
curl -v --max-time 2 http://10.60.1.20/health
```

Khi `nginx` chưa chạy, `curl` báo `Connection refused`. Sau khi cấu hình xong, bạn có thể dùng `curl -i` để xem cả header và body, hoặc `curl -L` để thấy `curl` tự động theo chuyển hướng từ `/old` sang `/api/info`.

## 3. Nhiệm vụ

Trên node **`web`**, hãy chỉnh sửa `/srv/lab/web/nginx.conf` (giữ nguyên các dòng `pid`, `error_log` và `*_temp_path` trỏ vào `/srv/lab/web/`) và khởi động `nginx`:

1. `location = /health`: trả về HTTP `200` với nội dung `"ok\n"`.
2. `location = /api/info`: gắn header `X-Service: net-dojo` (dùng `add_header X-Service "net-dojo" always;`) và trả về HTTP `200` với nội dung `"ready\n"`.
3. `location = /old`: trả về chuyển hướng `301` tới `/api/info` (`return 301 /api/info;`).
4. Kiểm tra cấu hình bằng `nginx -t -c /srv/lab/web/nginx.conf` và khởi động bằng `nginx -c /srv/lab/web/nginx.conf`.

## 4. Cách tự kiểm tra

Trên node **`client`**, kiểm tra từng endpoint:

```sh
curl -i http://10.60.1.20/health
curl -i http://10.60.1.20/api/info
curl -sS -o /dev/null -w '%{http_code} %{redirect_url}\n' http://10.60.1.20/old
curl -sSL http://10.60.1.20/old
```

Kết quả mong đợi: `/health` trả `200` và `ok`, `/api/info` trả `200`, header `X-Service: net-dojo` và `ready`, `/old` trả `301 http://10.60.1.20/api/info` (và đi theo `-L` sẽ nhận `ready`).

## Nguồn

- RFC 9110 — HTTP Semantics (Status Codes, Header Fields): https://datatracker.ietf.org/doc/html/rfc9110
- RFC 9112 — HTTP/1.1 (Message Format, Status Line): https://datatracker.ietf.org/doc/html/rfc9112
- `curl(1)` man page: https://curl.se/docs/manpage.html
- nginx `ngx_http_core_module` (`location`, `server`): https://nginx.org/en/docs/http/ngx_http_core_module.html
- nginx `ngx_http_headers_module` (`add_header`): https://nginx.org/en/docs/http/ngx_http_headers_module.html
- nginx `ngx_http_rewrite_module` (`return`): https://nginx.org/en/docs/http/ngx_http_rewrite_module.html
