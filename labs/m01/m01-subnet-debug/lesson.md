# Sự cố: app không kết nối được tới db dù đã có default gateway

Máy `app` (`10.30.1.10`) cần kết nối tới `db` (`10.30.2.20/24`) nằm sau `router` (`10.30.1.1/24` và `10.30.2.1/24`). Tuy nhiên, mọi gói tin từ `app` tới `db` đều thất bại với lỗi `Destination Host Unreachable`, dù `app` vẫn ping được `router` (`10.30.1.1`).

## Vì sao sai subnet mask gây hỏng định tuyến?

Subnet mask quyết định phạm vi địa chỉ nào được coi là **on-link** (nối trực tiếp trên cùng mạng lớp 2) và phạm vi nào phải gửi qua **gateway**:

- Khi giao diện `eth0` của `app` mang prefix quá rộng (ví dụ `/16` thay vì `/24`), kernel tự tạo tuyến on-link `10.30.0.0/16 dev eth0`.
- Theo quy tắc **longest prefix match** (khớp tiền tố dài nhất), `10.30.0.0/16` cụ thể hơn `default` (`0.0.0.0/0`), nên khi `app` gửi gói tới `10.30.2.20`, kernel **bỏ qua default gateway** `10.30.1.1`.
- Thay vào đó, `app` phát gói `ARP Request` hỏi trực tiếp MAC của `10.30.2.20` trên `eth0`. Vì `db` nằm ở phía bên kia `router` (khác miền broadcast), không ai trả lời ARP và mục láng giềng rơi vào trạng thái `FAILED` / `INCOMPLETE`.

## Chẩn đoán sự cố

1. Trên `app`, thử ping `db` và xem đường đi mà kernel chọn:

```sh
ip route get 10.30.2.20
```

Nếu thấy kết quả **không có `via 10.30.1.1`**:

```text
10.30.2.20 dev eth0 src 10.30.1.10 uid 0
    cache
```

Điều này chứng tỏ `app` đang coi `10.30.2.20` là on-link trên `eth0`.

2. Kiểm tra bảng ARP trên `app` sau khi thử `ping -c 1 10.30.2.20`:

```sh
ip neigh show dev eth0
```

```text
10.30.2.20 FAILED
```

3. Kiểm tra địa chỉ và subnet mask trên `app` và so sánh với `router`:

```sh
ip -4 addr show dev eth0
```

Bạn sẽ thấy `app` đang dùng `/16` (`10.30.1.10/16`) trong khi `router:eth0` dùng `/24` (`10.30.1.1/24`).

## Nhiệm vụ

Sửa đúng subnet mask của `app:eth0` thành `/24` (`10.30.1.10/24`) và xóa địa chỉ `/16` sai.

> Lưu ý: thêm địa chỉ `/24` **trước** khi xóa `/16` giúp giao diện không bị mất IP tạm thời làm rớt `default route` (nếu lỡ xóa trước, chỉ cần chạy lại `ip route add default via 10.30.1.1 dev eth0`). Không dùng cách vá tạm như thêm host route `/32`.

```sh
ip addr add 10.30.1.10/24 dev eth0
ip addr del 10.30.1.10/16 dev eth0
```

## Kiểm tra kết quả

1. Xác nhận `eth0` trên `app` chỉ còn `10.30.1.10/24`:

```sh
ip -4 -o addr show dev eth0
```

2. Xác nhận đường đi tới `db` đã đi qua `router`:

```sh
ip route get 10.30.2.20
```

```text
10.30.2.20 via 10.30.1.1 dev eth0 src 10.30.1.10 uid 0
    cache
```

3. Ping tới `db`:

```sh
ping -c 2 10.30.2.20
```

Bấm **Check** để chấm bài.

## Nguồn

- `ip-address(8)` — Linux manual page: https://man7.org/linux/man-pages/man8/ip-address.8.html
- `ip-route(8)` — Linux manual page: https://man7.org/linux/man-pages/man8/ip-route.8.html
- `ip-neighbour(8)` — Linux manual page: https://man7.org/linux/man-pages/man8/ip-neighbour.8.html
- RFC 950 — Internet Standard Subnetting Procedure: https://datatracker.ietf.org/doc/html/rfc950
- RFC 4632 — Classless Inter-domain Routing (CIDR): https://datatracker.ietf.org/doc/html/rfc4632
