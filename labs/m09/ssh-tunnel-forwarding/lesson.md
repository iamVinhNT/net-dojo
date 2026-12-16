# Chuyển tiếp cổng an toàn qua SSH tunnel

## 1. Khái niệm và lý do

Khi các dịch vụ nội bộ nằm trong mạng riêng và chỉ có một máy chủ trung gian (**bastion** / jump host) đứng ở biên, bạn không cần mở cổng dịch vụ đó ra ngoài hay cấu hình định tuyến phức tạp. **SSH port forwarding** (SSH tunnel) đóng gói lưu lượng TCP vào trong kết nối SSH đã được mã hóa:

- **Local Port Forwarding (`-L [bind_address:]port:host:hostport`)**: mở một cổng lắng nghe ở **máy nguồn** (nơi chạy lệnh `ssh`). Khi có kết nối tới cổng cục bộ này, SSH chuyển tiếp lưu lượng qua đường hầm tới máy chủ SSH (`bastion`), rồi `bastion` mở kết nối tới `host:hostport` (ví dụ `10.90.1.50:8080`).
- **Remote Port Forwarding (`-R [bind_address:]port:host:hostport`)**: mở một cổng lắng nghe ở **máy đích** (`bastion`). Khi có kết nối tới cổng đó trên `bastion`, SSH chuyển tiếp ngược lại về máy nguồn (`client`) để kết nối tới `host:hostport` cục bộ (ví dụ `127.0.0.1:7000`).
- **ProxyJump (`-J` hoặc cấu hình `ProxyJump` trong `ssh_config`)**: thiết lập chuỗi kết nối SSH nhiều chặng — máy `client` mở kênh tới `bastion`, rồi từ đó chuyển tiếp luồng SSH tới `internal` mà không cần lưu khóa bí mật trên `bastion`.

Các tùy chọn thường dùng khi dựng tunnel chạy nền:
- `-f`: đưa tiến trình `ssh` xuống chạy nền ngay sau khi xác thực xong.
- `-N`: không thực thi lệnh shell từ xa, chỉ dùng để chuyển tiếp cổng.
- `-F <config>`: chỉ định file cấu hình `ssh_config` (rất quan trọng với `ProxyJump`, vì tùy chọn `-o` truyền trực tiếp trên dòng lệnh không tự áp dụng sang chặng nhảy trung gian).

## 2. Cách quan sát

Trên `client`, kiểm tra khả năng đi thẳng tới `internal` (`10.90.1.50`) bằng `curl -v` (cờ `-v` hiển thị chi tiết lỗi mạng thay vì chỉ báo `Couldn't connect to server`):

```sh
curl -v -m 2 http://10.90.1.50:8080/
```

Lệnh sẽ báo `Network is unreachable` vì `client` không có route tới mạng `10.90.1.0/24` (và `bastion` tắt chuyển tiếp IP). Tuy nhiên `client` kết nối được tới `bastion` (`198.51.100.1`), và trong `/srv/lab/client/ssh_config` đã cấu hình sẵn khóa `id_ed25519`, chế độ `StrictHostKeyChecking accept-new` (tự tin khóa mới ở lần đầu, từ chối nếu khóa đổi) cùng định nghĩa `Host bastion` và `Host internal` (`ProxyJump bastion`).

Khi kết nối SSH thành công lần đầu, khóa công khai của máy chủ đích được lưu vào file **`known_hosts`** (`/srv/lab/client/known_hosts`) để xác minh danh tính máy chủ ở các lần kết nối sau, tránh tấn công giả mạo (MITM).

Trên `client` hiện có một dịch vụ nhỏ lắng nghe tại `127.0.0.1:7000`:

```sh
curl -s http://127.0.0.1:7000/
```

## 3. Nhiệm vụ

Trên **`client`**, thực hiện đủ ba thao tác sau:

1. Dựng **Local Port Forwarding** chạy nền để cổng `127.0.0.1:18080` trên `client` chuyển tiếp tới `10.90.1.50:8080` qua `bastion`:

```sh
ssh -f -N -F /srv/lab/client/ssh_config -L 127.0.0.1:18080:10.90.1.50:8080 bastion
```

2. Dựng **Remote Port Forwarding** chạy nền để cổng `127.0.0.1:19000` trên `bastion` chuyển tiếp ngược về `127.0.0.1:7000` trên `client`:

```sh
ssh -f -N -F /srv/lab/client/ssh_config -R 127.0.0.1:19000:127.0.0.1:7000 bastion
```

3. Kiểm tra kết nối **ProxyJump** tới `internal` bằng file cấu hình `/srv/lab/client/ssh_config`:

```sh
ssh -F /srv/lab/client/ssh_config internal hostname
```

## 4. Cách tự kiểm tra

1. Trên `client`, kiểm tra cổng `18080` đang lắng nghe (`ss -tlnp`: `-t` TCP, `-l` trạng thái LISTEN, `-n` hiện số cổng, `-p` hiện tên tiến trình) và gọi thử API nội bộ:

```sh
ss -tlnp | grep 18080
curl -s http://127.0.0.1:18080/
```

Kết quả mong đợi: `internal-api-v1`.

2. Trên `bastion`, kiểm tra cổng `19000` đang lắng nghe và gọi thử dịch vụ của `client`:

```sh
ss -tlnp | grep 19000
curl -s http://127.0.0.1:19000/
```

Kết quả mong đợi: `client-metrics-ok`.

3. Trên `client`, kiểm tra `known_hosts` đã ghi nhận khóa máy chủ của `10.90.1.50` sau khi nhảy qua `ProxyJump` (`-F` tìm theo tên/IP trong file chỉ định bởi `-f`, `-l` in fingerprint):

```sh
ssh-keygen -l -F 10.90.1.50 -f /srv/lab/client/known_hosts
```

## Nguồn

- `ssh(1)` man page (tùy chọn `-L`, `-R`, `-J`, `-f`, `-N`, `-F`): https://man.openbsd.org/ssh.1
- `ssh_config(5)` man page (`ProxyJump`, `LocalForward`, `RemoteForward`): https://man.openbsd.org/ssh_config.5
- `sshd_config(5)` man page (`AllowTcpForwarding`): https://man.openbsd.org/sshd_config.5
