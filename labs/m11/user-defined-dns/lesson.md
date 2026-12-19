# Mạng tự định nghĩa và DNS nội bộ trong Docker

## 1. Kiến thức nền tảng

Trên mạng **`bridge` mặc định**, các container chỉ thấy nhau qua địa chỉ IP và không thể dùng tên container để gọi nhau (`/etc/resolv.conf` bên trong container chỉ sao chép cấu hình DNS của host; quan sát trong môi trường `dind` của bài lab này, container trên `bridge` mặc định thấy `nameserver 8.8.8.8` vì `/etc/resolv.conf` của chính container `dind` chỉ có địa chỉ loopback `127.0.0.11`). Cờ `--link` cũ đã lỗi thời và không nên dùng.

Ngược lại, khi bạn tạo một **mạng bridge tự định nghĩa (user-defined bridge network)** bằng `docker network create`:

- Docker tự động cấp một **embedded DNS server** lắng nghe tại địa chỉ loopback **`127.0.0.11`** bên trong mọi container gắn vào mạng đó.
- `/etc/resolv.conf` trong container được Docker cấu hình trỏ tới `nameserver 127.0.0.11`.
- Các container trong cùng mạng tự định nghĩa có thể phân giải **tên container** (và `--network-alias` nếu có) sang IP nội bộ của nhau mà **không cần publish port (`-p`)** ra host.
- Nếu tên miền không thuộc mạng nội bộ, DNS `127.0.0.11` chuyển tiếp truy vấn ra DNS bên ngoài của host.

## 2. Cách quan sát

Bạn có thể thử so sánh nhanh bằng `busybox:1.37`:

1. Xem `/etc/resolv.conf` của một container trên mạng tự định nghĩa `app-net`:

```sh
docker exec client cat /etc/resolv.conf
```

Kết quả sẽ có dòng `nameserver 127.0.0.11`.

2. Thử phân giải tên `api.` từ `client`:

```sh
docker exec client nslookup api.
```

`nslookup` trả lời từ `127.0.0.11:53` với địa chỉ IP của `api` trong dải subnet của `app-net`. Dấu chấm cuối (`api.`) đảm bảo `nslookup` của BusyBox không tự ghép hậu tố từ dòng `search` trong `/etc/resolv.conf` (Docker sao chép từ host qua `dind`).

3. Thử gọi dịch vụ HTTP của `api` bằng chính tên container:

```sh
docker exec client wget -qO- -T 3 http://api/
```

## 3. Nhiệm vụ

Trong môi trường `dind`:

1. Tạo một mạng bridge tự định nghĩa tên **`app-net`** (nên chỉ định `--subnet 10.11.0.0/24`).
2. Khởi chạy container **`api`** từ image `nginx:1.30.9-alpine` gắn vào mạng `app-net`.
3. Khởi chạy container **`client`** từ image `busybox:1.37` gắn vào mạng `app-net` (ví dụ giữ chạy nền bằng `sleep 3600`).
4. Kiểm chứng từ `client` rằng `nslookup api.` đi qua `127.0.0.11` và `wget -qO- -T 3 http://api/` trả về trang chào mừng của Nginx.

## 4. Cách tự kiểm tra

```sh
docker network ls
docker exec client nslookup api.
docker exec client wget -qO- -T 3 http://api/
```

Kết quả mong đợi: `Server: 127.0.0.11`, `Name: api` có địa chỉ IP trên `app-net`, và `wget` in HTML chứa `Welcome to nginx!`.

## Nguồn

- Docker Docs — Bridge network driver: https://docs.docker.com/engine/network/drivers/bridge/
- Docker Docs — Networking overview: https://docs.docker.com/engine/network/
