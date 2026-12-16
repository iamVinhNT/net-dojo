# Sự cố từ chối kết nối tới dịch vụ API nội bộ

## 1. Bối cảnh sự cố

`i2-client` (`10.20.1.10/24`) không kết nối được tới dịch vụ API trên `i2-api` tại `http://10.20.1.20:8080/`. Khi thử kết nối, client nhận lỗi từ chối kết nối ngay lập tức.

Khi điều tra lỗi ở tầng vận chuyển, cần đối chiếu giữa gói tin trên dây, trạng thái socket và tệp cấu hình dịch vụ:

- **`nc -zv -w2`**: kiểm tra nhanh cổng TCP có chấp nhận bắt tay hay trả về `Connection refused`.
- **`ss -tln`**: xem tiến trình có đang ở trạng thái `LISTEN` hay không, và chú ý cột `Local Address:Port` xem dịch vụ đang gắn vào địa chỉ nào.
- **`tcpdump -ni eth0 tcp port 8080`**: quan sát gói `SYN` đi vào và gói phản hồi từ `i2-api`.

## 2. Cách quan sát

1. Trên `i2-client`, kiểm tra kết nối TCP tới cổng 8080:

```sh
nc -zv -w2 10.20.1.20 8080
```

2. Trên `i2-api`, liệt kê các socket đang lắng nghe và xem cấu hình tại `/srv/lab/i2-api/nginx.conf`:

```sh
ss -tln
cat /srv/lab/i2-api/nginx.conf
```

## 3. Nhiệm vụ

Tìm và sửa nguyên nhân trên **`i2-api`** để `i2-client` truy cập được `http://10.20.1.20:8080/` và nhận phản hồi `i2-api-ok`.

*(Lưu ý: khi dừng hoặc khởi động lại nginx, chỉ dùng pid file `/srv/lab/i2-api/nginx.pid` hoặc `nginx -s reload -c /srv/lab/i2-api/nginx.conf`, không dùng `pkill` hay `killall`.)*

## 4. Cách tự kiểm tra

1. Trên `i2-api`, chạy `ss -tln sport = :8080` để xác nhận socket lắng nghe trên địa chỉ mạng phù hợp.
2. Từ `i2-client`, chạy `curl -s http://10.20.1.20:8080/` và xác nhận nhận được `i2-api-ok`.

## Nguồn

- `ss(8)` man page: https://manpages.debian.org/bookworm/iproute2/ss.8.en.html
- `tcpdump(8)` man page: https://www.tcpdump.org/manpages/tcpdump.1.html
- nginx `listen` directive: https://nginx.org/en/docs/http/ngx_http_core_module.html#listen
