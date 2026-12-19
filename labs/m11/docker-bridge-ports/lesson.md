# Mạng bridge mặc định và cơ chế publish port

## 1. Kiến thức nền tảng

Khi bạn chạy một container mà không chỉ định `--network`, Docker Engine gắn container đó vào mạng **`bridge` mặc định** (tương ứng giao diện bridge `docker0` trên host Linux). Mỗi container nhận một địa chỉ IP riêng trong dải subnet của `docker0` (thường là `172.17.0.0/16`) và nối vào `docker0` qua một cặp `veth`.

Hai điểm quan trọng về mạng `bridge` mặc định:

- **Giao tiếp nội bộ**: các container cùng nằm trên `bridge` có thể kết nối trực tiếp tới nhau bằng **IP container** (ví dụ `172.17.0.2:80`), nhưng **không** tự phân giải tên container qua DNS.
- **Truy cập từ bên ngoài (publish port)**: mặc định không ai từ bên ngoài host (hoặc từ mạng khác) truy cập được vào cổng bên trong container. Khi thêm cờ `-p <host_port>:<container_port>` (ví dụ `-p 8080:80`), Docker chèn rule **DNAT** vào bảng `nat` (chain `DOCKER`) của `iptables`/`nftables` để đổi đích gói tin từ cổng `8080` của host sang `<container_ip>:80`. Rule DNAT mặc định có điều kiện `! -i docker0` nên lưu lượng xuất phát từ giao diện `docker0` không đi qua rule này.

## 2. Cách quan sát

Sau khi khởi chạy container `web` với `-p 8080:80`, bạn có thể quan sát luồng mạng bằng các lệnh sau trong terminal `dind`:

1. Xem bảng ánh xạ cổng của container:

```sh
docker port web
```

2. Lấy địa chỉ IP của `web` trên mạng `bridge` mặc định:

```sh
docker inspect -f '{{.NetworkSettings.Networks.bridge.IPAddress}}' web
```

3. Xem rule DNAT mà Docker vừa thêm vào chain `DOCKER` trong bảng `nat`:

```sh
iptables -t nat -S DOCKER
```

*(Trong `iptables(8)`, `-t` chọn bảng — ở đây là `nat` — còn `-S` / `--list-rules` in các rule trong chain theo dạng lệnh cấu hình.)*

Bạn sẽ thấy một dòng dạng:

```text
-A DOCKER ! -i docker0 -p tcp -m tcp --dport 8080 -j DNAT --to-destination 172.17.0.2:80
```

4. Thử gọi từ chính host `dind` qua cổng đã publish, rồi từ một container `busybox:1.37` khác qua IP nội bộ của `web`:

```sh
wget -qO- -T 3 http://127.0.0.1:8080/
docker run --rm busybox:1.37 wget -qO- -T 3 http://<IP_cua_web>:80/
```

## 3. Nhiệm vụ

Trong môi trường `dind`:

1. Khởi chạy một container từ image `nginx:1.30.9-alpine` với tên **`web`**, gắn vào mạng `bridge` mặc định và publish cổng **`8080`** của host vào cổng **`80`** của container (`-p 8080:80`).
2. Kiểm tra lại bằng `docker port web`, `docker inspect` và `iptables -t nat -S DOCKER`.
3. Xác nhận truy cập được trang chào mừng của Nginx qua `http://127.0.0.1:8080/` và qua IP nội bộ từ một container `busybox:1.37`.

## 4. Cách tự kiểm tra

```sh
docker ps
docker port web 80/tcp
wget -qO- -T 3 http://127.0.0.1:8080/
```

Kết quả mong đợi của `docker port web 80/tcp` có dòng `0.0.0.0:8080` và `wget` trả về HTML chứa `Welcome to nginx!`.

## Nguồn

- Docker Docs — Networking overview: https://docs.docker.com/engine/network/
- Docker Docs — Bridge network driver: https://docs.docker.com/engine/network/drivers/bridge/
- Docker Docs — Publishing ports: https://docs.docker.com/engine/network/port-publishing/
- Docker Docs — Docker with iptables: https://docs.docker.com/engine/network/firewall-iptables/
- Linux man-pages — `iptables(8)`: https://man7.org/linux/man-pages/man8/iptables.8.html
