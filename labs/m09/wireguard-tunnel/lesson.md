# Thiết lập đường hầm VPN peer-to-peer với WireGuard

## 1. Khái niệm và lý do

**WireGuard** là giao thức VPN tầng 3 chạy trực tiếp trong nhân Linux, đóng gói các gói tin IP bên trong gói **UDP** (thường dùng cổng `51820`). Khác với mô hình chứng chỉ phức tạp của các hệ thống VPN cũ, mỗi điểm đầu cuối (**peer**) trong WireGuard được định danh bằng một cặp khóa bất đối xứng Curve25519: **private key** (giữ bí mật) và **public key** (chia sẻ cho peer đối diện).

Khi cấu hình giao diện WireGuard (`wg0`) bằng `ip` và `wg`:

- **`ip link add wg0 type wireguard`**: tạo giao diện mạng ảo kiểu WireGuard. Lưu ý: lần đầu tiên tạo giao diện `wireguard` trong môi trường lab, kernel của máy chủ host sẽ tự động nạp module nhân `wireguard` nếu chưa có sẵn.
- **Handshake**: trước khi truyền gói dữ liệu, hai peer thực hiện quá trình **handshake** (bắt tay mật mã theo giao thức Noise) để xác thực lẫn nhau bằng khóa công khai và thiết lập khóa phiên đối xứng tạm thời.
- **`AllowedIPs`**: vừa đóng vai trò **bộ lọc truy cập** (chỉ chấp nhận gói tin từ peer có IP nguồn nằm trong danh sách này sau khi giải mã), vừa chỉ định các dải IP nào được phép gửi sang peer đó (định tuyến dựa trên khóa mật mã — *Cryptokey Routing*). Lưu ý: khác với `wg-quick` vốn tự động thêm route theo `AllowedIPs`, lệnh **`wg setconf` không tự tạo route**; tuyến đường tới `10.90.0.0/24` qua `wg0` có được là nhờ lệnh `ip addr add 10.90.0.1/24 dev wg0`.
- **`Endpoint`**: địa chỉ IP và cổng UDP ngoài mạng (underlay) nơi peer đối diện đang lắng nghe.
- **`PersistentKeepalive`**: gửi gói giữ kết nối định kỳ để duy trì trạng thái NAT hoặc khởi tạo handshake chủ động. Lab này chọn `5` giây để handshake diễn ra nhanh; trong thực tế `wg(8)` gợi ý giá trị `25` giây.

*(Lưu ý về môi trường: trên máy này, không dùng `wg-quick` vì công cụ này bị profile AppArmor của host chặn; đồng thời `wg setconf` không đọc được file cấu hình trực tiếp mà phải nhận qua `/dev/stdin` bằng pipe `cat wg0.conf | wg setconf wg0 /dev/stdin`.)*

## 2. Cách quan sát

Trước khi thiết lập đường hầm, `peer-a` (`198.51.100.10`) và `peer-b` (`203.0.113.20`) đã thông nhau ở lớp underlay qua `router`:

```sh
ping -c 1 203.0.113.20
```

Kiểm tra giao diện mạng và bảng định tuyến hiện tại trên `peer-a`:

```sh
ip -br addr
ip -j -4 route get 10.90.0.2
```

Hiện tại chưa có giao diện `wg0`, nên gói tin tới `10.90.0.2` sẽ đi theo `default` qua `eth0`.

## 3. Nhiệm vụ

Thiết lập đường hầm WireGuard peer-to-peer giữa **`peer-a`** (`10.90.0.1/24`) và **`peer-b`** (`10.90.0.2/24`):

1. Trên cả `peer-a` và `peer-b`, tạo cặp khóa trong `/srv/lab/<node>/` (`umask 077` đặt quyền chỉ chủ sở hữu đọc/ghi được file mới, dấu `|` chuyển đầu ra lệnh trước sang lệnh sau, `tee` vừa ghi ra file vừa chuyển tiếp qua `wg pubkey`, và `>` ghi đè kết quả ra file `pub`):

```sh
umask 077
wg genkey | tee /srv/lab/peer-a/priv | wg pubkey > /srv/lab/peer-a/pub
```

*(Làm tương tự trên `peer-b` với `/srv/lab/peer-b/priv` và `/srv/lab/peer-b/pub`.)*

2. Tạo file cấu hình `/srv/lab/peer-a/wg0.conf` (không ghi dòng `Address` vì `wg setconf` chỉ nhận `[Interface]` và `[Peer]`):

```ini
[Interface]
PrivateKey = <nội_dung_priv_của_peer-a>
ListenPort = 51820

[Peer]
PublicKey = <nội_dung_pub_của_peer-b>
AllowedIPs = 10.90.0.2/32
Endpoint = 203.0.113.20:51820
PersistentKeepalive = 5
```

Tạo `/srv/lab/peer-b/wg0.conf` tương ứng với `PrivateKey` của `peer-b`, `PublicKey` của `peer-a`, `AllowedIPs = 10.90.0.1/32`, `Endpoint = 198.51.100.10:51820`.

3. Trên cả hai node, tạo giao diện `wg0`, gán IP đường hầm, nạp cấu hình qua `/dev/stdin` và bật giao diện:

```sh
ip link add wg0 type wireguard
ip addr add 10.90.0.1/24 dev wg0
cat /srv/lab/peer-a/wg0.conf | wg setconf wg0 /dev/stdin
ip link set wg0 up
```

*(Trên `peer-b`, gán `10.90.0.2/24` và nạp `/srv/lab/peer-b/wg0.conf`.)*

## 4. Cách tự kiểm tra

1. Trên `peer-a`, kiểm tra tuyến đường tới `10.90.0.2` đã đi qua `wg0` (cờ `-j` của `ip(8)` in đầu ra dạng JSON, `-4` lọc IPv4):

```sh
ip -j -4 route get 10.90.0.2
```

2. Gửi gói ping qua đường hầm từ `peer-a` tới `10.90.0.2`:

```sh
ping -c 2 10.90.0.2
```

3. Kiểm tra phiên handshake và lưu lượng đã mã hóa trên `peer-a`:

```sh
wg show wg0
wg show wg0 latest-handshakes
```

Bạn có thể mở thêm `tcpdump -ni eth0 udp port 51820` trên `router` để quan sát các gói tin UDP đã được mã hóa đi qua mạng underlay.

## Nguồn

- WireGuard — Quick Start & Conceptual Overview: https://www.wireguard.com/quickstart/
- `wg(8)` man page (lệnh `setconf`, `show`, `genkey`, `pubkey`): https://manpages.debian.org/bookworm/wireguard-tools/wg.8.en.html
- `ip(8)` man page (tùy chọn `-j` JSON output): https://man7.org/linux/man-pages/man8/ip.8.html
- `ip-link(8)` man page: https://man7.org/linux/man-pages/man8/ip-link.8.html
- `ip-route(8)` man page: https://man7.org/linux/man-pages/man8/ip-route.8.html
