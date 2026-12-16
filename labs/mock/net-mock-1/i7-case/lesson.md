# Sự cố không truy cập được mạng nội bộ qua đường hầm WireGuard

## 1. Bối cảnh sự cố

`i7-a` (`198.51.100.194`) và `i7-b` (`198.51.100.210`) đã thiết lập đường hầm WireGuard `wg0` (`10.70.9.1/24` ↔ `10.70.9.2/24`). Tuy nhiên, khi `i7-a` truy cập dịch vụ HTTP trên máy chủ nội bộ `i7-lan` (`10.70.3.10:80`) nằm phía sau `i7-b`, kết nối thất bại ngay trên `i7-a`.

*(Lưu ý: bài tập này sử dụng giao diện WireGuard trong sandbox và sẽ làm nhân Linux nạp module `wireguard` nếu chưa nạp.)*

## 2. Cách quan sát

1. Trên `i7-a`, kiểm tra kết nối tới đầu kia đường hầm (`10.70.9.2`) và tới `i7-lan` (`10.70.3.10`):

```sh
ping -c 2 10.70.9.2
ping -c 2 10.70.3.10
curl -m 2 http://10.70.3.10/
```

2. Kiểm tra bảng định tuyến và trạng thái WireGuard trên `i7-a`:

```sh
ip route get 10.70.3.10
wg show wg0
```

## 3. Nhiệm vụ

Tìm và khắc phục nguyên nhân để `i7-a` truy cập được `http://10.70.3.10/` và `ping` được `10.70.3.10`, đồng thời giữ lưu lượng đi qua giao diện `wg0`.

*(Lưu ý: nếu dùng `wg setconf`, cần truyền cấu hình qua `/dev/stdin` như `cat /srv/lab/i7-a/wg0.conf | wg setconf wg0 /dev/stdin`, hoặc cập nhật trực tiếp bằng `wg set`.)*

## 4. Cách tự kiểm tra

1. Trên `i7-a`, xác nhận tuyến đường đi qua `wg0`, `ping` thành công và `curl` trả `lan-ok`:

```sh
ip -j -4 route get 10.70.3.10
ping -c 2 10.70.3.10
curl -s http://10.70.3.10/
```

## Nguồn

- WireGuard — Quick Start: https://www.wireguard.com/quickstart/
- WireGuard — Cryptokey Routing: https://www.wireguard.com/#cryptokey-routing
- `wg(8)` man page (`set`, `setconf`, `show`): https://manpages.debian.org/bookworm/wireguard-tools/wg.8.en.html
- `ip-route(8)` man page: https://man7.org/linux/man-pages/man8/ip-route.8.html
