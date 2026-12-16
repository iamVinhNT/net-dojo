# Mô hình tầng thực hành và quy trình debug `link -> IP -> route -> port`

Khi một dịch vụ web không truy cập được, người mới thường nhảy thẳng vào `curl` hoặc khởi động lại ứng dụng. Làm vậy giống như kiểm tra bóng đèn trong khi chưa biết cầu dao đã bật hay chưa.

Bài học này giúp bạn dùng mô hình tầng như một **công cụ khoanh vùng lỗi thực tế**, đi từ dưới lên trên theo đúng thứ tự: **link -> IP -> route -> port**.

## 1. Mô hình tầng để debug (không học vẹt)

Trong Linux networking, đường đi của một yêu cầu HTTP từ `client` tới `server` dựa vào 4 lớp phụ thuộc lẫn nhau (số tầng bên dưới theo mô hình OSI 7 tầng, gộp 7 tầng OSI thành 4 bước, đối chiếu với 4 tầng của RFC 1122 gồm *link*, *internet*, *transport*, *application*):

1. **Link (tầng 1–2 OSI; tầng *link* trong RFC 1122):** Giao diện mạng (`eth0`, `eth1`, ...) có tồn tại và đang bật (`UP`) hay không? Cáp ảo (`veth`) có nối thông sang đầu bên kia không?
2. **IP (tầng 3 OSI; tầng *internet* trong RFC 1122):** Giao diện đã được gán đúng địa chỉ IPv4 và prefix length (ví dụ `10.10.1.2/24`) chưa?
3. **Route (tầng 3 OSI; tầng *internet* trong RFC 1122):** Hệ điều hành biết gửi gói tin đi đâu để tới đích chưa? Nếu đích nằm ở mạng khác, máy có route qua gateway (`router`) không, và `router` có bật chuyển tiếp gói tin (`ip_forward`) không?
4. **Port / Dịch vụ (tầng 4–7 OSI; tầng *transport* và *application* trong RFC 1122):** Trên máy đích, tiến trình dịch vụ (như `nginx`) có đang lắng nghe (`LISTEN`) đúng cổng và **đúng địa chỉ IP** hay chỉ lắng nghe trên `127.0.0.1`?

Nguyên tắc vàng: **tầng dưới hỏng thì các tầng trên đi qua cùng đường dẫn đó sẽ không thể hoạt động.** Kiểm tra từ dưới lên giúp bạn loại trừ dứt điểm từng tầng và không đoán mò.

## 2. Cách kiểm tra từng bước (đầu ra khỏe mạnh vs lỗi)

### Bước 1: Link (`ip link`)

Kiểm tra trạng thái các giao diện mạng trên máy:

```sh
ip link show
```

Đầu ra **khỏe mạnh**:

```text
2: eth0@if3: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu 1500 qdisc noqueue state UP mode DEFAULT group default qlen 1000
```

Chú ý hai dấu hiệu: cờ `UP` trong `<...>` và `state UP`.

Đầu ra **bị lỗi** khi giao diện bị tắt hành chính trên chính máy này:

```text
4: eth2@if6: <BROADCAST,MULTICAST> mtu 1500 qdisc noop state DOWN mode DEFAULT group default qlen 1000
```

Khi thấy `state DOWN`, gói tin không thể ra vào cổng đó. Bạn bật lại bằng:

```sh
ip link set eth2 up
```

Đầu ra **bị lỗi** khi đầu bên kia của cáp (`veth`) bị tắt:

```text
2: eth0@if5: <NO-CARRIER,BROADCAST,MULTICAST,UP> mtu 1500 qdisc noqueue state LOWERLAYERDOWN mode DEFAULT group default qlen 1000
```

Ở đây chính cổng này đã bật (`UP`), nhưng vì đầu dây bên kia mất kết nối nên xuất hiện `NO-CARRIER` và `state LOWERLAYERDOWN`. Khi thấy trạng thái này, đừng vội nghi ngờ cấu hình trên máy hiện tại mà hãy kiểm tra giao diện nối với nó ở node kế bên.

### Bước 2: IP (`ip addr`)

Sau khi link đã `UP`, kiểm tra địa chỉ IP được gán cho từng giao diện:

```sh
ip -4 addr show
```

Đầu ra **khỏe mạnh** (ví dụ trên `client`):

```text
2: eth0@if3: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu 1500 qdisc noqueue state UP group default qlen 1000
    inet 10.10.1.2/24 scope global eth0
```

Đầu ra **bị lỗi**: thiếu dòng `inet ...`, sai địa chỉ hoặc sai subnet prefix (ví dụ `/32` thay vì `/24` khiến máy không nhận ra các máy cùng LAN). Khi tầng link và IP đã đúng, hai máy nối trực tiếp cùng subnet phải `ping` được nhau (`ping` dùng gói **ICMP** Echo Request/Reply để kiểm tra kết nối hai chiều ở tầng IP):

```sh
ping -c 1 -W 2 10.10.1.1
```

### Bước 3: Route (`ip route` và `ip route get`)

Khi `client` (`10.10.1.2/24`) muốn nói chuyện với `server` (`10.10.2.2/24`) ở một subnet khác, gói tin phải đi qua `router`. Kiểm tra bảng định tuyến:

```sh
ip route
```

Đầu ra **khỏe mạnh** trên `client`:

```text
default via 10.10.1.1 dev eth0
10.10.1.0/24 dev eth0 proto kernel scope link src 10.10.1.2
```

Bạn cũng có thể hỏi trực tiếp kernel xem nó sẽ gửi gói tới `10.10.2.2` theo đường nào:

```sh
ip route get 10.10.2.2
```

Đầu ra **khỏe mạnh**:

```text
10.10.2.2 via 10.10.1.1 dev eth0 src 10.10.1.2 uid 0
```

Đầu ra **bị lỗi** (thiếu `default` route hoặc route tới `10.10.2.0/24`):

```text
RTNETLINK answers: Network is unreachable
```

Nếu `client` thiếu đường đi qua gateway `10.10.1.1`, bạn thêm lại route:

```sh
ip route add default via 10.10.1.1 dev eth0
```

Sau khi link, IP và route thông suốt cả hai chiều (lưu ý `router` cũng phải có link `UP` ở cả hai phía và `sysctl net.ipv4.ip_forward` bằng `1`), `ping -c 1 10.10.2.2` từ `client` sẽ thành công. Nếu bạn sửa route trên `client` trước khi đầu bên kia của `router` hoạt động, `ping` có thể trả về `From 10.10.1.1 icmp_seq=1 Destination Net Unreachable` — dấu hiệu cho thấy gói đã tới được `router` nhưng `router` chưa gửi tiếp được tới đích.

### Bước 4: Port và dịch vụ (`ss -ltn`, `nc`, `curl`)

`ping` thành công mới chỉ chứng minh gói ICMP đi tới được `server` và quay về được. Để kiểm tra dịch vụ TCP ở cổng đích (ví dụ cổng `9000` trên máy `10.20.0.5`), hãy đứng trên máy chủ và xem socket đang lắng nghe:

```sh
ss -ltn
```

Đầu ra **bị lỗi** (dịch vụ chỉ bind vào loopback `127.0.0.1`):

```text
State   Recv-Q  Send-Q   Local Address:Port    Peer Address:Port
LISTEN  0       511          127.0.0.1:9000         0.0.0.0:*
```

Khi `Local Address` là `127.0.0.1:9000`, chỉ chính máy đó mới kết nối được; máy khác gọi tới `10.20.0.5:9000` sẽ bị từ chối ngay (`Connection refused`).

Đầu ra **khỏe mạnh** (lắng nghe trên IP của giao diện mạng hoặc mọi giao diện `0.0.0.0`):

```text
State   Recv-Q  Send-Q   Local Address:Port    Peer Address:Port
LISTEN  0       511          10.20.0.5:9000         0.0.0.0:*
```

Từ `client`, bạn kiểm tra kết nối TCP và nội dung HTTP:

```sh
nc -z -v -w 2 10.10.2.2 8080
curl -sS -i http://10.10.2.2:8080/
```

## 3. Nhiệm vụ sự cố

Mô hình mạng gồm 3 node:

- `client`: `eth0` (`10.10.1.2/24`)
- `router`: `eth0` (`10.10.1.1/24`) nối `client`, `eth1` (`10.10.2.1/24`) nối `server`
- `server`: `eth0` (`10.10.2.2/24`), chạy `nginx` phục vụ HTTP tại cổng `8080` (cấu hình tại `/srv/lab/server/nginx.conf`)

Hiện tại từ `client` không thể truy cập `http://10.10.2.2:8080/`. Có **nhiều lỗi nằm ở các tầng khác nhau** dọc theo chuỗi `link -> IP -> route -> port`.

Hãy:

1. Đi lần lượt từng tầng từ `link` -> `IP` -> `route` -> `port` trên `client`, `router` và `server` để tìm toàn bộ nguyên nhân.
2. Sửa từng lỗi theo đúng cách vận hành (nếu cần chỉnh cấu hình `nginx` tại `/srv/lab/server/nginx.conf`, hãy nạp lại cấu hình bằng `nginx -c /srv/lab/server/nginx.conf -s reload`).

## 4. Tự kiểm chứng trước khi bấm Check

Trên `client`, chạy lần lượt:

```sh
ip route get 10.10.2.2
ping -c 1 -W 2 10.10.2.2
curl -sS -i http://10.10.2.2:8080/
```

Kết quả mong đợi:

- `ip route get 10.10.2.2` đi qua `10.10.1.1 dev eth0`.
- `ping` nhận được `1 received, 0% packet loss`.
- `curl` trả về `HTTP/1.1 200 OK` với thân phản hồi `net-dojo-ok`.

## Nguồn

- `ip-link(8)` — Linux manual page: https://man7.org/linux/man-pages/man8/ip-link.8.html
- `ip-address(8)` — Linux manual page: https://man7.org/linux/man-pages/man8/ip-address.8.html
- `ip-route(8)` — Linux manual page: https://man7.org/linux/man-pages/man8/ip-route.8.html
- `ss(8)` — Linux manual page: https://man7.org/linux/man-pages/man8/ss.8.html
- `ping(8)` — Linux manual page: https://man7.org/linux/man-pages/man8/ping.8.html
- `curl(1)` — curl documentation: https://curl.se/docs/manpage.html
- `nginx` `listen` directive documentation: https://nginx.org/en/docs/http/ngx_http_core_module.html#listen
- RFC 1122 — *Requirements for Internet Hosts - Communication Layers*: https://datatracker.ietf.org/doc/html/rfc1122
