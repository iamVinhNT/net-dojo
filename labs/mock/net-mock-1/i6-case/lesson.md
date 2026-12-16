# Sự cố reverse proxy trả về lỗi 503 khi cân bằng tải

## 1. Bối cảnh sự cố

Khi `i6-client` (`10.60.1.10/24`) gọi tới reverse proxy `i6-proxy` (`http://10.60.1.1/`), HAProxy trả về mã lỗi **HTTP `503 Service Unavailable`** (`No server is available to handle this request`), dù hai máy chủ backend `i6-be1` (`10.60.2.11:8080`) và `i6-be2` (`10.60.2.12:8080`) đều đang chạy bình thường.

## 2. Cách quan sát

1. Trên `i6-client`, kiểm tra phản hồi từ proxy:

```sh
curl -i http://10.60.1.1/
```

2. Trên `i6-proxy`, kiểm tra trực tiếp hai backend và đọc trạng thái chi tiết từ socket quản trị của HAProxy (`/srv/lab/i6-proxy/admin.sock`):

```sh
curl -i http://10.60.2.11:8080/
curl -i http://10.60.2.12:8080/
echo 'show stat' | socat - UNIX-CONNECT:/srv/lab/i6-proxy/admin.sock
```

Đối chiếu kết quả trạng thái với file cấu hình `/srv/lab/i6-proxy/haproxy.cfg`.

## 3. Nhiệm vụ

Tìm và khắc phục nguyên nhân trên **`i6-proxy`** để `http://10.60.1.1/` cân bằng tải luân phiên giữa `i6-be1` và `i6-be2` với HTTP `200`.

*(Lưu ý: giữ nguyên cơ chế kiểm tra tình trạng backend chủ động trên HAProxy và không sửa cấu hình trên `i6-be1`, `i6-be2`. Khi nạp lại HAProxy, dùng `haproxy -D -f /srv/lab/i6-proxy/haproxy.cfg -sf $(cat /srv/lab/i6-proxy/haproxy.pid)` để chỉ thay đúng tiến trình của node này.)*

## 4. Cách tự kiểm tra

1. Trên `i6-proxy`, xác nhận cả `s1` và `s2` đều ở trạng thái `UP`:

```sh
echo 'show stat' | socat - UNIX-CONNECT:/srv/lab/i6-proxy/admin.sock
```

2. Trên `i6-client`, gửi 2 yêu cầu liên tiếp tới `http://10.60.1.1/` để thấy phản hồi lần lượt từ `be1` và `be2` kèm `xff=[10.60.1.10]`:

```sh
curl -s http://10.60.1.1/
curl -s http://10.60.1.1/
```

## Nguồn

- HAProxy Configuration Manual — `option httpchk` và `check`: https://docs.haproxy.org/2.6/configuration.html#4.2-option%20httpchk
- HAProxy Runtime API — `show stat`: https://docs.haproxy.org/2.6/management.html#9.3-show%20stat
- HAProxy Management Guide — Hot Reconfiguration (`-sf`): https://docs.haproxy.org/2.6/management.html#4
