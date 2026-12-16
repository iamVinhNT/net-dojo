# Phân giải ARP và định tuyến qua default gateway

`client` (`10.20.1.10/24`) cần truy cập `server` (`198.51.100.10/24`) nằm ở một mạng khác phía sau `router`. Hiện tại `router` đã bật chuyển tiếp gói tin và `server` đã có đường về, nhưng `client` chưa biết đường ra khỏi subnet của mình.

## Khái niệm cốt lõi

### On-link và Default Gateway

Ở lớp 2 (Ethernet), dữ liệu được đóng gói thành **Ethernet frame** (khung dữ liệu truyền trên mạng cục bộ) và gửi dựa trên **địa chỉ MAC** (địa chỉ vật lý 48-bit gắn với mỗi giao diện mạng) của máy nhận tiếp theo (next hop). Khi `client` gửi gói tin tới một địa chỉ IP đích, kernel tra bảng định tuyến (`ip route`):

- **On-link (cùng subnet)**: Nếu đích nằm trong `10.20.1.0/24`, `client` biết máy đích nối trực tiếp trên `eth0` và gửi Ethernet frame thẳng tới máy đó.
- **Via gateway (khác subnet)**: Nếu đích nằm ngoài `10.20.1.0/24` (như `198.51.100.10`), kernel cần một tuyến khớp — thường là **default route** (`default via 10.20.1.1 dev eth0`). Khi đó gói IP vẫn giữ nguyên IP đích `198.51.100.10`, nhưng Ethernet frame được gửi tới địa chỉ MAC của **gateway** (`10.20.1.1`) để `router` chuyển tiếp đi tiếp.

### ARP (Address Resolution Protocol)

Giao thức **ARP** (RFC 826) ánh xạ địa chỉ IPv4 sang địa chỉ MAC trong cùng miền broadcast:

1. `client` gửi gói `ARP Request` (broadcast): *"Ai có IP `10.20.1.1`, hãy trả lời cho `10.20.1.10`"* .
2. `router` trả lời `ARP Reply` (unicast) kèm địa chỉ MAC của `router:eth0`.
3. `client` lưu kết quả vào bảng láng giềng (**neighbour cache**, xem bằng `ip neigh`) với trường `lladdr <mac>` và trạng thái như `REACHABLE`, `STALE`, hoặc `DELAY`.

Lưu ý: `client` chỉ phân giải ARP cho **gateway `10.20.1.1`** (next hop cùng subnet), **không bao giờ** ARP trực tiếp cho `198.51.100.10` vì `server` không nằm trên link lớp 2 của `client`.

## Quan sát cấu hình hiện tại

Trên `client`, kiểm tra bảng định tuyến và bảng láng giềng:

```sh
ip route
```

```text
10.20.1.0/24 dev eth0 proto kernel scope link src 10.20.1.10
```

Thử tra đường đi tới `server`:

```sh
ip route get 198.51.100.10
```

```text
RTNETLINK answers: Network is unreachable
```

Kiểm tra bảng ARP khi chưa liên lạc với gateway:

```sh
ip neigh show dev eth0
```

Kết quả rỗng (chưa có mục nào cho `10.20.1.1`).

## Nhiệm vụ

Trên terminal của `client`, thêm default route trỏ qua `router` (`10.20.1.1`):

```sh
ip route add default via 10.20.1.1 dev eth0
```

## Kiểm tra kết quả

1. Kiểm tra đường đi tới `server`:

```sh
ip route get 198.51.100.10
```

Kết quả mong đợi có `via 10.20.1.1 dev eth0`:

```text
198.51.100.10 via 10.20.1.1 dev eth0 src 10.20.1.10 uid 0
    cache
```

2. Ping tới `server`:

```sh
ping -c 2 198.51.100.10
```

3. Xem lại bảng ARP trên `client` để thấy MAC của gateway `10.20.1.1` (địa chỉ MAC thực tế trên máy của bạn sẽ khác ví dụ minh họa):

```sh
ip neigh show 10.20.1.1 dev eth0
```

```text
10.20.1.1 lladdr aa:bb:cc:dd:ee:ff REACHABLE
```

Bấm **Check** để chấm bài.

## Nguồn

- `ip-route(8)` — Linux manual page: https://man7.org/linux/man-pages/man8/ip-route.8.html
- `ip-neighbour(8)` — Linux manual page: https://man7.org/linux/man-pages/man8/ip-neighbour.8.html
- RFC 826 — An Ethernet Address Resolution Protocol (ARP): https://datatracker.ietf.org/doc/html/rfc826
- RFC 5737 — IPv4 Address Blocks Reserved for Documentation: https://datatracker.ietf.org/doc/html/rfc5737
