# Sự cố truyền dữ liệu kích thước lớn bị treo giữa hai mạng

## 1. Bối cảnh sự cố

`client` (`10.90.2.10/24`) có thể `ping` bình thường tới `server` (`10.90.3.20/24`) qua `router`, và mở được kết nối TCP tới cổng `7101`. Tuy nhiên, khi gửi khối dữ liệu lớn (ví dụ `20000` byte) qua kết nối TCP đó, phiên truyền bị treo và không thể hoàn tất.

Để chẩn đoán các sự cố liên quan tới kích thước gói tin và cơ chế khám phá MTU đường đi (**Path MTU Discovery — PMTUD**, RFC 1191):

- **Cơ chế PMTUD và MSS**: thông thường TCP đặt cờ **DF** (*Don't Fragment* — không cho phân mảnh dọc đường). Khi một gói tin vượt quá **MTU** (*Maximum Transmission Unit* — kích thước gói tối đa) của chặng kế tiếp, router sẽ loại bỏ gói đó và gửi ngược về cho máy gửi thông báo **ICMP Type 3 Code 4 (*Fragmentation Needed*)** kèm giá trị MTU của chặng hẹp. Máy gửi lưu giá trị PMTU này và tự động hạ kích thước gói gửi xuống. Ngoài ra, **MSS** (*Maximum Segment Size* — kích thước phần dữ liệu tối đa của một segment TCP, thường bằng `MTU - 40` byte đối với IPv4 không có option) quyết định kích thước segment ngay từ lúc bắt tay TCP.
- **`ping -M do -s <size> <dst>`**: gửi gói ICMP với cờ **DF**. Lưu ý kích thước phần tải `-s 1472` cộng với `20` byte header IPv4 và `8` byte header ICMP sẽ thành gói IP `1500` byte.
- **`tracepath -n <dst>`**: dò kích thước gói lớn nhất đi lọt qua từng chặng tới đích.
- **`ip link show`**: kiểm tra giá trị **MTU** đang cấu hình trên từng giao diện mạng.
- **`ip route get <dst>`** và **`ip route flush cache`**: kiểm tra xem nhân Linux có đang lưu ngoại lệ PMTU trong bộ nhớ đệm định tuyến hay không (bộ nhớ đệm PMTU tồn tại khoảng 600 giây, nên cần xóa cache bằng `ip route flush cache` trước khi đo lại).

## 2. Cách quan sát

1. Trên `client`, kiểm tra gói nhỏ hoạt động bình thường:

```sh
ping -c 2 10.90.3.20
```

2. Thử gửi dữ liệu lớn (`20000` byte) tới `server` cổng `7101` (`head -c 20000 /dev/zero` tạo đúng 20000 byte rỗng, `nc -w4` tự thoát sau 4 giây rảnh nếu không truyền tiếp được, `timeout 6` là giới hạn an toàn để ngắt lệnh nếu quá 6 giây):

```sh
head -c 20000 /dev/zero | timeout 6 nc -w4 10.90.3.20 7101
```

Lệnh bị treo tới khi `timeout` ngắt, và trên `server` không nhận đủ dữ liệu.

3. Trên `client`, thăm dò đường truyền với cờ DF (`-M do`):

```sh
ip route flush cache
ping -c 2 -M do -s 1472 10.90.3.20
tracepath -n 10.90.3.20
```

Quan sát kết quả trả về: gói `1500` byte dừng ở chặng nào, có phản hồi gì quay về hay không, và giá trị MTU trên các giao diện dọc đường đi ra sao?

## 3. Nhiệm vụ

Tìm và khắc phục nguyên nhân khiến kết nối truyền dữ liệu lớn từ `client` tới `10.90.3.20:7101` bị treo, sao cho phép thử gửi `20000` byte hoàn tất nhanh chóng và `server` ghi nhận đủ `20000` trong `/srv/lab/server/up.count`.

*(Lưu ý: không thay đổi giá trị MTU trên các giao diện của `router` — đây là giới hạn liên kết do nhà cung cấp quản lý.)*

## 4. Cách tự kiểm tra

1. Trên `client`, xóa cache định tuyến và gửi lại `20000` byte tới `10.90.3.20:7101`:

```sh
ip route flush cache
head -c 20000 /dev/zero | timeout 6 nc -w4 10.90.3.20 7101
```

2. Trên `server`, kiểm tra số byte đã nhận:

```sh
cat /srv/lab/server/up.count
```

Kết quả mong đợi: `20000`.

3. Trên `client`, kiểm tra `ip route get 10.90.3.20` hoặc `tracepath -n 10.90.3.20` để thấy thông tin PMTU đã được cập nhật bình thường.

## Nguồn

- RFC 1191 — Path MTU Discovery: https://datatracker.ietf.org/doc/html/rfc1191
- RFC 2923 — TCP Problems with Path MTU Discovery: https://datatracker.ietf.org/doc/html/rfc2923
- RFC 4821 — Packetization Layer Path MTU Discovery: https://datatracker.ietf.org/doc/html/rfc4821
- `ping(8)` man page (tùy chọn `-M do`, `-s`): https://man7.org/linux/man-pages/man8/ping.8.html
- `tracepath(8)` man page: https://man7.org/linux/man-pages/man8/tracepath.8.html
