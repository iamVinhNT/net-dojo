# Sự cố không truy cập được máy chủ private qua bastion host

## 1. Bối cảnh sự cố

Trong kiến trúc VPC bảo mật, máy chủ ở subnet private (`privhost`, `10.102.2.10`) không nhận kết nối SSH trực tiếp từ bên ngoài. Người vận hành (`admin`, `198.51.100.20`) phải đi qua một **bastion host** (`bastion`, `10.102.1.10`, ánh xạ 1:1 trên `igw` qua IP công cộng `198.51.100.11`) đặt trong subnet public (sử dụng `ProxyJump` của OpenSSH).

Mô hình bảo mật nhiều lớp trong VPC:

- **Security Group (SG)**: gắn trực tiếp vào từng máy/giao diện mạng (`table inet sg` trên mỗi host), hoạt động **stateful** (nhờ `ct state established,related accept` tự cho phép gói trả về của kết nối đã mở), khai báo các luật cho phép (`accept`) trên nền `policy drop` (trong lab này có thêm rule vệ sinh `ct state invalid drop` ở đầu chain để loại gói tin lỗi), và mặc định cho phép lưu lượng đi ra (outbound).
- **Lọc ở biên subnet (`vpcr`) và Network ACL (NACL)**: gắn ở tầng subnet/router (ở đây là chain `forward` của `table inet filter` trên `vpcr`), kiểm soát lưu lượng đi qua giữa các subnet. Lưu ý: chain `forward` trên `vpcr` trong lab vẫn là **stateful** (`ct state established,related accept`), khác với Network ACL (NACL) trong thực tế cloud vốn hoạt động **stateless** (phải khai báo tường minh cả chiều vào lẫn chiều ra, bao gồm các cổng tạm thời ephemeral port).

Hiện tại, khi đứng trên `admin` chạy:

```sh
ssh -F /srv/lab/admin/ssh_config privhost 'ip -4 -br addr show eth0'
```

Lệnh bị treo (timeout) và không đăng nhập được vào `privhost`.

Khi điều tra sự cố kết nối nhiều chặng (multi-hop), hãy tách kiểm tra từng chặng theo thứ tự:

1. **Chặng 1 (`admin` → `igw` → `bastion`)**: kiểm tra xem `admin` có SSH được vào `bastion` hay không.
2. **Chặng 2 (`bastion` → `vpcr` → `privhost`)**: từ `bastion`, kiểm tra định tuyến (`ip route get 10.102.2.10`), cổng TCP 22 (`nc -zv -w2 10.102.2.10 22`), tiến trình `sshd` trên `privhost` (`ss -tlnp`), và các luật tường lửa trên cả `vpcr` lẫn `privhost` (`nft list ruleset`).

## 2. Cách quan sát

1. Trên `admin`, thử kết nối riêng tới `bastion` trước, rồi thử `privhost` (`-F` chỉ định file cấu hình SSH riêng, `-4 -br addr show eth0` in gọn địa chỉ IPv4 của `eth0`):

```sh
ssh -F /srv/lab/admin/ssh_config bastion 'ip -4 -br addr show eth0'
ssh -F /srv/lab/admin/ssh_config privhost 'ip -4 -br addr show eth0'
```

2. Trên `bastion`, kiểm tra khả năng kết nối TCP tới cổng 22 của `privhost` (`-z` chỉ quét cổng không gửi dữ liệu, `-v` in chi tiết, `-w2` đặt timeout 2 giây):

```sh
nc -zv -w2 10.102.2.10 22
```

3. Trên `vpcr` và `privhost`, kiểm tra `ss -tlnp` (`-t` TCP, `-l` đang lắng nghe, `-n` hiện số cổng, `-p` hiện tên tiến trình) và `nft list ruleset`.

## 3. Nhiệm vụ

Khoanh vùng và sửa đúng cấu hình bị sai để `admin` có thể SSH qua `bastion` vào `privhost` bằng cấu hình `/srv/lab/admin/ssh_config`.

*(Lưu ý: giữ nguyên mô hình `policy drop` và `ct state established,related accept` của security group trên `privhost`; không mở cổng SSH của `privhost` cho các máy khác như `dbhost`.)*

## 4. Cách tự kiểm tra

1. Trên `admin`, chạy lại lệnh `ProxyJump` tới `privhost`:

```sh
ssh -F /srv/lab/admin/ssh_config privhost 'ip -4 -br addr show eth0'
```

Kết quả mong đợi hiển thị địa chỉ `10.102.2.10/24`.

2. Kiểm tra trên `privhost` vẫn giữ `policy drop` và `dbhost` vẫn bị chặn khi kết nối tới `10.102.2.10:22`:

```sh
nft list chain inet sg input
```

## Nguồn

- `ssh(1)` man page (OpenSSH): https://man.openbsd.org/ssh.1
- `ssh_config(5)` man page (OpenSSH, mục `ProxyJump`): https://man.openbsd.org/ssh_config#ProxyJump
- nftables wiki — Simple ruleset for a workstation: https://wiki.nftables.org/wiki-nftables/index.php/Simple_ruleset_for_a_workstation
- `nc(1)` man page (OpenBSD netcat): https://manpages.debian.org/bookworm/netcat-openbsd/nc.1.en.html
- `ss(8)` man page (iproute2): https://man7.org/linux/man-pages/man8/ss.8.html
