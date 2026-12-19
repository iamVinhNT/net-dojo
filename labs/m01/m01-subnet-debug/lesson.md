# Sự cố: app không kết nối được tới db dù đã có default gateway

Máy `app` (`10.30.1.10`) cần kết nối tới `db` (`10.30.2.20/24`) nằm sau `router`. Tuy nhiên, mọi gói tin từ `app` tới `db` đều thất bại với lỗi `Destination Host Unreachable`, dù `app` vẫn ping được `router` (`10.30.1.1`).

## Vì sao máy gửi bỏ qua gateway?

Theo quy tắc **longest prefix match** (khớp tiền tố dài nhất), nếu có bất kỳ tuyến **on-link** (nối trực tiếp trên cùng mạng lớp 2) nào bao trùm địa chỉ đích, tuyến đó ưu tiên hơn `default` (`0.0.0.0/0`). Máy gửi sẽ **bỏ qua gateway** và phát `ARP Request` hỏi trực tiếp MAC của đích — dẫn tới trạng thái `FAILED` / `INCOMPLETE` nếu đích nằm khác miền broadcast.

Triệu chứng này có thể xuất phát từ nhiều nguyên nhân khác nhau:

- Cấu hình địa chỉ trên giao diện máy gửi có phạm vi mạng quá rộng, khiến kernel tự sinh tuyến on-link trùm sang mạng khác.
- Tồn tại một tuyến on-link tĩnh dư thừa (ví dụ `10.30.0.0/16 dev eth0`) trỏ thẳng ra giao diện mà không qua gateway.
- Tồn tại một host route (`/32`) hoặc tuyến tĩnh bị cấu hình sai hướng.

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

3. So sánh địa chỉ và bảng định tuyến giữa các máy (`app`, `router`, `db`) để tìm điểm không khớp:

```sh
ip -4 addr show
ip route show
```

## Nhiệm vụ

Chẩn đoán bằng các lệnh trên để tìm cấu hình khiến `app` gửi thẳng tới `db` thay vì qua `router` và sửa tận gốc.

> Lưu ý: không dùng cách vá tạm như thêm host route `/32`. Nếu thao tác làm rớt `default route`, nhớ khôi phục `default via 10.30.1.1 dev eth0`.

## Kiểm tra kết quả

1. Xác nhận `ip route get 10.30.2.20` trên `app` đi qua `router` (`via 10.30.1.1`):

```sh
ip route get 10.30.2.20
```

2. Ping tới `db`:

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
