# Sự cố xác thực TLS khi truy cập dịch vụ HTTPS

## 1. Bối cảnh sự cố

`i4-client` (`10.40.1.10/24`) không kết nối được tới dịch vụ HTTPS `https://app.example/` trên `i4-web` (`10.40.1.20:443`) dù đã truyền đúng chứng chỉ CA gốc `/srv/lab/i4-web/pki/ca.crt`.

Khi gỡ lỗi kết nối TLS, cần kiểm tra từ góc nhìn cả client lẫn chứng chỉ đang nạp trên máy chủ:

- **`curl -v --cacert ...`**: xem chi tiết quá trình bắt tay TLS và mã lỗi xác thực chứng chỉ.
- **`openssl s_client -connect ... -servername ... -CAfile ...`**: xem chuỗi chứng chỉ máy chủ thực tế trả về và kết quả xác thực (`Verify return code`).
- **`openssl x509 -in ... -noout -issuer -subject -dates -ext subjectAltName`**: kiểm tra người cấp, thời hạn hiệu lực và danh sách SAN của tệp chứng chỉ.

## 2. Cách quan sát

1. Trên `i4-client`, thử kết nối HTTPS tới `app.example`:

```sh
curl -v --cacert /srv/lab/i4-web/pki/ca.crt --resolve app.example:443:10.40.1.20 https://app.example/
```

2. Trên `i4-web`, kiểm tra chứng chỉ và cấu hình nginx:

```sh
openssl x509 -in /srv/lab/i4-web/pki/app.crt -noout -issuer -subject -dates -ext subjectAltName
cat /srv/lab/i4-web/nginx.conf
```

## 3. Nhiệm vụ

Tìm và khắc phục sự cố TLS trên **`i4-web`** để `i4-client` kết nối được tới `https://app.example/` bằng `/srv/lab/i4-web/pki/ca.crt`, đảm bảo chứng chỉ máy chủ được ký bởi `Lab Root CA` và có SAN `DNS:app.example`.

*(Lưu ý: khi nạp lại nginx, luôn truyền `-c /srv/lab/i4-web/nginx.conf`.)*

## 4. Cách tự kiểm tra

1. Trên `i4-client`, chạy:

```sh
curl -sS -o /dev/null -w '%{http_code} %{ssl_verify_result}\n' --cacert /srv/lab/i4-web/pki/ca.crt --resolve app.example:443:10.40.1.20 https://app.example/
```

Kết quả mong đợi là `200 0`.

## Nguồn

- OpenSSL `openssl-x509(1)`: https://docs.openssl.org/3.0/man1/openssl-x509/
- OpenSSL `openssl-s_client(1)`: https://docs.openssl.org/3.0/man1/openssl-s_client/
- curl man page (`--cacert`, `--resolve`): https://curl.se/docs/manpage.html
- RFC 9525 (Service Identity in TLS): https://datatracker.ietf.org/doc/html/rfc9525
