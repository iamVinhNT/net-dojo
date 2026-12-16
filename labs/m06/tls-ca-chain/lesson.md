# Tạo CA bằng openssl và xác thực chuỗi chứng chỉ TLS

## 1. Khái niệm và lý do

**TLS (Transport Layer Security)** mã hoá kết nối và xác thực danh tính máy chủ thông qua chứng chỉ **X.509** (chuẩn định dạng chứng chỉ khoá công khai gắn danh tính thực thể với khoá công khai và chữ ký số của bên cấp). Client không tin cậy chứng chỉ một cách mù quáng mà kiểm tra theo **chuỗi tin cậy (certificate chain)**:

1. **Root CA (Certificate Authority)**: tổ chức phát hành gốc giữ khoá bí mật (`ca.key`) và chứng chỉ tự ký (`ca.crt`). Trình duyệt hoặc hệ điều hành tin cậy sẵn một danh sách Root CA công cộng, hoặc trong mạng nội bộ ta tự dựng Private CA và phân phối `ca.crt` cho client.
2. **Chứng chỉ máy chủ (leaf certificate)**: máy chủ tạo khoá riêng (`www.key`) và yêu cầu ký **CSR (Certificate Signing Request)** (`www.csr` — gói thông tin định danh và khoá công khai gửi lên CA), rồi nhờ CA ký thành `www.crt`.
3. **Subject Alternative Name (SAN)**: **RFC 9525** (thay thế RFC 6125 đã lỗi thời) cấm client dùng `CN` (Common Name) để đối chiếu tên máy chủ và các trình duyệt hiện đại đã bỏ hẳn `CN`; tuy nhiên `curl` dùng OpenSSL vẫn lùi về kiểm tra `CN` khi chứng chỉ hoàn toàn không có trường mở rộng `subjectAltName`. Vì vậy chứng chỉ thực tế luôn phải khai báo **`subjectAltName`** (`DNS:www.lab.test`), và bài lab này cũng kiểm tra riêng trường SAN đó.

Các cờ `openssl` quan trọng khi thao tác:
- `-nodes`: không mã hoá khoá bí mật bằng passphrase (để `nginx` tự khởi động không cần nhập mật khẩu).
- `-CAcreateserial`: tự tạo file số sê-ri (`.srl`) cho CA trong lần ký đầu tiên.
- `-extfile <file>`: đọc các phần mở rộng X.509 (như `subjectAltName=DNS:www.lab.test`) khi ký chứng chỉ bằng `openssl x509 -req`:

```sh
openssl x509 -req -in www.csr -CA ca.crt -CAkey ca.key -CAcreateserial -out www.crt -days 365 -extfile www.ext
```

Khi client kết nối HTTPS:
- Nếu không truyền `--cacert ca.crt`, `curl` kiểm tra với kho CA mặc định của hệ thống và từ chối với mã lỗi `60` (`SSL certificate problem: unable to get local issuer certificate`).
- Nếu truyền `--cacert /srv/lab/web/pki/ca.crt` và `--resolve www.lab.test:443:10.60.2.20` (ánh xạ tên miền về IP cục bộ không cần DNS), `curl` xác minh chữ ký của CA, kiểm tra SAN và thời hạn chứng chỉ, rồi thiết lập kênh TLS.

## 2. Cách quan sát

Trên `web`, `/srv/lab/web/nginx.conf` đã được chuẩn bị sẵn để lắng nghe trên cổng `443 ssl` cho `www.lab.test` và đọc chứng chỉ tại `/srv/lab/web/pki/www.crt` và `/srv/lab/web/pki/www.key`. Vì hai file này chưa tồn tại nên `nginx` chưa thể khởi động.

Sau khi tạo chứng chỉ, bạn có thể kiểm tra trước khi chạy `nginx`:

```sh
openssl verify -CAfile /srv/lab/web/pki/ca.crt /srv/lab/web/pki/www.crt
openssl x509 -in /srv/lab/web/pki/www.crt -noout -subject -issuer -dates -ext subjectAltName
```

## 3. Nhiệm vụ

Trên node **`web`**, tạo bộ chứng chỉ trong `/srv/lab/web/pki/` và khởi động `nginx`:

1. Tạo Root CA tự ký: `/srv/lab/web/pki/ca.key` và `/srv/lab/web/pki/ca.crt` (`CN=Lab Root CA`).
2. Tạo khoá riêng `/srv/lab/web/pki/www.key` và CSR `/srv/lab/web/pki/www.csr` cho `www.lab.test`.
3. Ký chứng chỉ `/srv/lab/web/pki/www.crt` bằng `ca.crt` và `ca.key`, gắn `subjectAltName=DNS:www.lab.test` (qua file `-extfile`).
4. Khởi động `nginx -c /srv/lab/web/nginx.conf`.

## 4. Cách tự kiểm tra

1. Trên **`web`**, xác minh chuỗi chứng chỉ và SAN:

```sh
openssl verify -CAfile /srv/lab/web/pki/ca.crt /srv/lab/web/pki/www.crt
openssl x509 -in /srv/lab/web/pki/www.crt -noout -ext subjectAltName
```

2. Trên **`client`**, kiểm tra cả trường hợp có và không có `--cacert`:

```sh
curl -sS --resolve www.lab.test:443:10.60.2.20 https://www.lab.test/
curl -sS --cacert /srv/lab/web/pki/ca.crt --resolve www.lab.test:443:10.60.2.20 https://www.lab.test/
```

Lệnh đầu phải thất bại với mã lỗi `60`; lệnh thứ hai trả về `tls-ok`.

## Nguồn

- `openssl-req(1)` man page: https://docs.openssl.org/3.0/man1/openssl-req/
- `openssl-x509(1)` man page: https://docs.openssl.org/3.0/man1/openssl-x509/
- `openssl-verify(1)` man page: https://docs.openssl.org/3.0/man1/openssl-verify/
- `curl(1)` man page (`--cacert`, `--resolve`): https://curl.se/docs/manpage.html
- nginx `ngx_http_ssl_module`: https://nginx.org/en/docs/http/ngx_http_ssl_module.html
- RFC 9525 — Service Identity in TLS: https://datatracker.ietf.org/doc/html/rfc9525
