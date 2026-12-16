# Sự cố xác thực TLS và mTLS trên dịch vụ HTTPS

## 1. Bối cảnh sự cố

Node `web` (`10.60.3.20`) đang chạy `nginx` phục vụ hai tên miền HTTPS trên cùng cổng `443`:

- `https://www.lab.test/`: trang công khai, xác thực TLS một chiều bình thường.
- `https://api.lab.test/`: API nội bộ yêu cầu **mTLS** (mutual TLS — xác thực hai chiều: client xác thực chứng chỉ của server, và server cũng kiểm tra chứng chỉ của client).

Hiện tại, truy cập `https://www.lab.test/` từ `client` hoạt động bình thường, nhưng mọi yêu cầu tới `https://api.lab.test/` (kể cả khi đã truyền `--cacert`, `--cert` và `--key`) đều gặp lỗi xác thực TLS hoặc bị từ chối.

### Phương pháp chẩn đoán SNI và mTLS

1. **Kiểm tra SNI (Server Name Indication)**: khi nhiều tên miền dùng chung một IP và cổng `443`, client gửi tên miền muốn kết nối ngay trong gói **`ClientHello`** (thông điệp mở đầu quá trình bắt tay TLS do client gửi trước khi nhận chứng chỉ) để server chọn đúng cặp `ssl_certificate` / `ssl_certificate_key`. Dùng `openssl s_client -servername <tên_miền>` để xem server thực sự trả về chứng chỉ nào.
2. **Kiểm tra xác thực hai chiều (mTLS)**: với `ssl_verify_client on`, `nginx` yêu cầu client gửi chứng chỉ và đối chiếu chữ ký với CA khai báo ở `ssl_client_certificate`. Nếu thiếu chứng chỉ client hoặc chứng chỉ client không thuộc CA tin cậy, `nginx` phát sinh mã nội bộ `496`/`495` và trả về HTTP **`400`** mặc định (khi không có `error_page` tuỳ chỉnh).
3. **Kiểm tra cấu hình và log trên máy chủ**: kiểm tra file `/srv/lab/web/nginx.conf`, đối chiếu thông tin từng chứng chỉ bằng `openssl x509` và xem nhật ký lỗi `/srv/lab/web/error.log`.

## 2. Cách quan sát

1. Trên **`client`**, kiểm tra hai tên miền bằng `curl`:

```sh
curl -sS --cacert /srv/lab/web/pki/ca.crt --resolve www.lab.test:443:10.60.3.20 https://www.lab.test/
curl -v --cacert /srv/lab/web/pki/ca.crt --cert /srv/lab/client/client.crt --key /srv/lab/client/client.key --resolve api.lab.test:443:10.60.3.20 https://api.lab.test/
```

2. Dùng `openssl s_client` để soi chứng chỉ mà server trả về khi gửi SNI `api.lab.test`, và kiểm tra tổ chức cấp chứng chỉ client:

```sh
echo | openssl s_client -connect 10.60.3.20:443 -servername api.lab.test -CAfile /srv/lab/web/pki/ca.crt 2>/dev/null | openssl x509 -noout -subject -issuer -ext subjectAltName
openssl x509 -in /srv/lab/client/client.crt -noout -subject -issuer
```

3. Trên **`web`**, kiểm tra nội dung `/srv/lab/web/nginx.conf`, thông tin `subject`/`issuer` của các chứng chỉ liên quan và `/srv/lab/web/error.log`.

## 3. Nhiệm vụ

Tìm và sửa cấu hình trên **`web`** để:

1. `https://www.lab.test/` tiếp tục hoạt động bình thường.
2. Khi kết nối tới `api.lab.test`, máy chủ trả về đúng chứng chỉ có SAN `DNS:api.lab.test`.
3. Client gửi chứng chỉ hợp lệ (`/srv/lab/client/client.crt`, `/srv/lab/client/client.key`) truy cập `https://api.lab.test/` thành công (`200`), còn client không gửi chứng chỉ bị từ chối (`400`).

*(Nhớ kiểm tra cú pháp bằng `nginx -t -c /srv/lab/web/nginx.conf` và nạp lại cấu hình bằng `nginx -s reload -c /srv/lab/web/nginx.conf`.)*

## 4. Cách tự kiểm tra

Trên **`client`**, chạy đủ ba kiểm tra sau:

```sh
curl -sS -o /dev/null -w '%{http_code} %{ssl_verify_result}\n' --cacert /srv/lab/web/pki/ca.crt --resolve www.lab.test:443:10.60.3.20 https://www.lab.test/
curl -sS -o /dev/null -w '%{http_code} %{ssl_verify_result}\n' --cacert /srv/lab/web/pki/ca.crt --cert /srv/lab/client/client.crt --key /srv/lab/client/client.key --resolve api.lab.test:443:10.60.3.20 https://api.lab.test/
curl -sS -o /dev/null -w '%{http_code}\n' --cacert /srv/lab/web/pki/ca.crt --resolve api.lab.test:443:10.60.3.20 https://api.lab.test/
```

Kết quả mong đợi lần lượt là: `200 0`, `200 0`, và `400`.

## Nguồn

- RFC 6066 — Transport Layer Security (TLS) Extensions (§3 Server Name Indication): https://datatracker.ietf.org/doc/html/rfc6066
- RFC 8446 — The Transport Layer Security (TLS) Protocol Version 1.3 (Client Authentication): https://datatracker.ietf.org/doc/html/rfc8446
- nginx `ngx_http_ssl_module` (`ssl_certificate`, `ssl_client_certificate`, `ssl_verify_client`): https://nginx.org/en/docs/http/ngx_http_ssl_module.html
- `openssl-s_client(1)` man page: https://docs.openssl.org/3.0/man1/openssl-s_client/
- `curl(1)` man page (`--cert`, `--key`, `--cacert`, `--resolve`): https://curl.se/docs/manpage.html
