# Sự cố: app không kết nối được tới db dù đã có default gateway

Máy `app` (`10.30.1.10`) cần kết nối tới `db` (`10.30.2.20/24`) nằm sau `router`. Tuy nhiên, mọi gói tin từ `app` tới `db` đều thất bại với lỗi `Destination Host Unreachable`, dù `app` vẫn ping được `router` (`10.30.1.1`).

## Vì sao sai subnet mask gây hỏng định tuyến?

Subnet mask quyết định phạm vi địa chỉ nào được coi là **on-link** (nối trực tiếp trên cùng mạng lớp 2) và phạm vi nào phải gửi qua **gateway**:

- **Mask quá rộng**: khiến kernel tạo tuyến on-link bao trùm cả các địa chỉ thực ra nằm bên kia router. Theo quy tắc **longest prefix match** (khớp tiền tố dài nhất), tuyến on-link này ưu tiên hơn `default` (`0.0.0.0/0`), nên máy gửi **bỏ qua gateway** và phát `ARP Request` hỏi trực tiếp MAC của đích — dẫn tới trạng thái `FAILED` / `INCOMPLETE` vì đích nằm khác miền broadcast.
- **Mask quá hẹp**: khiến một máy thực ra cùng mạng bị coi là nằm ngoài subnet, đẩy lưu lượng vòng qua gateway một cách không cần thiết (hoặc mất kết nối nếu không có router).

## Chẩn đoán sự cố

1. Trên `app`, kiểm tra đường đi mà kernel chọn tới `db`:

```sh
ip route get 10.30.2.20
```

Nếu gói tin đi đúng qua `router`, đầu ra sẽ có `via 10.30.1.1 dev eth0`. Nếu không có `via ...`, kernel đang coi đích là on-link trên `eth0`.

2. Kiểm tra bảng ARP trên `app` sau khi thử `ping -c 1 10.30.2.20`:

```sh
ip neigh show dev eth0
```

3. Kiểm tra địa chỉ và prefix length trên từng máy (`app`, `router`, `db`) để tìm sự không khớp:

```sh
ip -4 addr show
```

## Nhiệm vụ

Chẩn đoán bằng các lệnh trên để tìm giao diện cấu hình sai subnet mask và sửa lại cho đúng prefix length của mạng đó.

> Lưu ý: không dùng cách vá tạm như thêm host route `/32`. Nếu thao tác xóa địa chỉ cũ làm rớt `default route`, nhớ khôi phục `default via 10.30.1.1 dev eth0` (hoặc thêm địa chỉ mới trước khi xóa địa chỉ cũ).

## Kiểm tra kết quả

1. Xác nhận giao diện có đúng địa chỉ và prefix length:

```sh
ip -4 -o addr show dev eth0
```

2. Xác nhận đường đi tới `db` đã đi qua `router`:

```sh
ip route get 10.30.2.20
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
