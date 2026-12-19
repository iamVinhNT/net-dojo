# Sự cố mất kết nối tới cổng đã publish trên Docker

## 1. Bối cảnh sự cố

Hệ thống hiện có hai mạng Docker tách biệt:

- `web-net` (`10.11.2.0/24`) chứa container **`web`** (Nginx) đã publish cổng **`8080:80`**.
- `client-net` (`10.11.3.0/24`) chứa container **`client`** (`busybox:1.37`).

Container `client` cần gọi dịch vụ `web` thông qua cổng publish `8080` trên gateway của `client-net` (`10.11.3.1:8080`), nhưng mọi yêu cầu đều bị **timeout**.

Khi gỡ lỗi đường đi gói tin của Docker trên Linux (`iptables-nft`), cần nhớ thứ tự xử lý:

1. Gói tin từ `client` tới `10.11.3.1:8080` đi qua hook `PREROUTING` trong bảng `nat` -> vào chain `DOCKER` và được **DNAT** sang IP của `web` ở cổng `80`.
2. Sau khi định tuyến sang bridge của `web-net`, gói tin đi qua hook `FORWARD` trong bảng `filter`.
3. Trong chain `FORWARD`, lưu lượng đi qua các chain lọc do Docker quản lý và bất kỳ rule lọc tuỳ chỉnh nào của quản trị viên trước khi tới container đích.

## 2. Cách quan sát

1. Thử gọi dịch vụ từ `client`:

```sh
docker exec client wget -qO- -T 3 http://10.11.3.1:8080/
```

Lệnh bị `wget: download timed out`.

2. Kiểm tra container và ánh xạ cổng:

```sh
docker ps
docker port web
docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}}: {{$v.IPAddress}} {{end}}' web client
```

3. Kiểm tra các rule NAT và rule lọc gói trong `dind`:

```sh
iptables -t nat -S DOCKER
iptables -S FORWARD
iptables -nvL FORWARD --line-numbers
```

Quan sát số lượng packet/byte tăng lên ở từng rule sau khi chạy lại `wget` (và kiểm tra tiếp các chain được nhảy tới từ `FORWARD`) để xác định chính xác rule nào đang chặn gói tin.

*(Theo `iptables(8)`: `-S` in rule theo dạng lệnh; `-L` liệt kê rule trong chain, `-n` giữ IP/cổng dạng số, `-v` hiển thị thêm packet/byte và giao diện, `--line-numbers` đánh số thứ tự từng rule để có thể xoá bằng `-D <chain> <số_thứ_tự>`; `-j` / `--jump` chỉ định hành động hoặc chain đích khi gói tin khớp rule.)*

## 3. Nhiệm vụ

Tìm nguyên nhân và khắc phục sự cố trong `dind` để `client` truy cập được `http://10.11.3.1:8080/`.

*(Lưu ý: giữ nguyên các container `web`, `client`, giữ `client` chỉ nằm trên `client-net` và giữ nguyên ánh xạ cổng `-p 8080:80` của `web`.)*

## 4. Cách tự kiểm tra

```sh
docker exec client wget -qO- -T 3 http://10.11.3.1:8080/
```

Kết quả mong đợi: trả về HTML chứa `Welcome to nginx!`.

## Nguồn

- Docker Docs — Packet filtering and firewalls: https://docs.docker.com/engine/network/packet-filtering-firewalls/
- Docker Docs — Docker with iptables: https://docs.docker.com/engine/network/firewall-iptables/
- Docker Docs — Publishing ports: https://docs.docker.com/engine/network/port-publishing/
- Docker Docs — Bridge network driver: https://docs.docker.com/engine/network/drivers/bridge/
- Linux man-pages — `iptables(8)`: https://man7.org/linux/man-pages/man8/iptables.8.html
