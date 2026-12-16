# Linux bridge và chuyển tiếp gói tin (`ip_forward`)

Trong bài này bạn cấu hình một Linux bridge ở tầng 2 (Data Link) để nối các máy trong cùng mạng LAN, rồi bật chuyển tiếp IPv4 ở tầng 3 (Network) trên router để hai phân đoạn mạng giao tiếp với nhau.

## Khái niệm và lý do

### Network namespace và cặp `veth`

Mỗi node trong topology (`host1`, `host2`, `brnode`, `router`, `server`) là một **network namespace** riêng biệt bên trong sandbox: mỗi node có bảng giao diện (`ip link`), địa chỉ IP (`ip addr`) và bảng định tuyến (`ip route`) độc lập. Trong các lab 2 và 3, shell của bạn không có quyền `CAP_SYS_ADMIN` nên không tự tạo thêm namespace mới; phần giải thích vì sao shell người học không tạo được namespace và cách nối các namespace có sẵn bằng `veth` đã học ở lab 1.

Các node nối với nhau qua cặp **veth** (virtual Ethernet): một đầu nằm ở namespace này, đầu kia nằm ở namespace khác, hoạt động như một sợi cáp mạng ảo.

### Linux bridge (switch tầng 2)

Một **Linux bridge** hoạt động như một switch Ethernet ảo trong kernel, thực hiện ba việc chính:
1. **Học MAC nguồn**: ghi nhận địa chỉ MAC nguồn của frame đi vào kèm cổng nhận vào bảng **FDB** (Forwarding Database); các mục học động sẽ tự hết hạn sau khoảng thời gian ageing (mặc định `300` giây) nếu không còn lưu lượng.
2. **Chuyển tiếp theo MAC đích**: nếu MAC đích đã có trong FDB, bridge chỉ gửi frame ra đúng cổng tương ứng.
3. **Flood**: với frame broadcast/multicast hoặc MAC đích chưa có trong FDB, bridge nhân bản và gửi ra tất cả các cổng thành viên khác (trừ cổng nhận vào).

Các cổng thành viên (`eth0`, `eth1`, `eth2` trên `brnode`) được gắn vào bridge (`master br0`) và **không cần gán địa chỉ IP** cho từng cổng đó.

### Chuyển tiếp gói tin trên router (`ip_forward`)

Trên Linux thông thường, chuyển tiếp gói tin IPv4 mặc định tắt (`net.ipv4.ip_forward=0`). Tuy nhiên trong sandbox này, một network namespace mới tạo thường thừa hưởng giá trị `1` từ namespace gốc, nên khi dựng bài lab đã chủ động đặt `net.ipv4.ip_forward=0` trên `router`. Trên node đóng vai trò router (`router` nối giữa `10.20.1.0/24` và `10.20.2.0/24`), bạn phải đặt `net.ipv4.ip_forward=1` thì gói tin từ `host1` mới đi qua `router` sang `server` và quay về được.

## Cách quan sát

Trên `brnode`, kiểm tra trạng thái các interface trước khi cấu hình:

```sh
ip -br link
```

Kết quả mẫu khi các cổng đã `UP`:

```text
lo               UNKNOWN        00:00:00:00:00:00 <LOOPBACK,UP,LOWER_UP>
eth0@if12        UP             02:42:ac:11:00:02 <BROADCAST,MULTICAST,UP,LOWER_UP>
eth1@if14        UP             02:42:ac:11:00:03 <BROADCAST,MULTICAST,UP,LOWER_UP>
eth2@if16        UP             02:42:ac:11:00:04 <BROADCAST,MULTICAST,UP,LOWER_UP>
```

Sau khi tạo bridge và có lưu lượng đi qua, bạn xem các cổng thuộc bridge và bảng học MAC:

```sh
ip -br link show master br0
bridge link
bridge fdb show br br0
```

Ví dụ đầu ra của `bridge link`:

```text
2: eth0@if12: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu 1500 master br0 state forwarding priority 32 cost 2
3: eth1@if14: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu 1500 master br0 state forwarding priority 32 cost 2
4: eth2@if16: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu 1500 master br0 state forwarding priority 32 cost 2
```

Ví dụ đầu ra của `bridge fdb show br br0`:

```text
02:42:ac:11:00:02 dev eth0 master br0 permanent
02:42:ac:11:00:03 dev eth1 master br0 permanent
02:42:ac:11:00:04 dev eth2 master br0 permanent
02:42:ac:11:00:10 dev eth0 master br0
02:42:ac:11:00:20 dev eth1 master br0
33:33:00:00:00:01 dev br0 self permanent
```

Trong đó các dòng `permanent` / `self` là MAC cục bộ của chính cổng hoặc của `br0`, còn các dòng không có `permanent` là MAC của các node (`host1`, `host2`, `router`) vừa được bridge học qua lưu lượng thực tế.

Trên `host1`, kiểm tra địa chỉ IP và đường đi tới `server`:

```sh
ip -br addr
ip route get 10.20.2.10
```

Trên `router`, kiểm tra giá trị `ip_forward`:

```sh
sysctl net.ipv4.ip_forward
```

## Nhiệm vụ

1. Chọn node `brnode` trên thanh chọn node. Tạo bridge tên `br0`, gắn `eth0`, `eth1`, `eth2` vào `br0`, và bật `br0` lên trạng thái `UP`:

```sh
ip link add br0 type bridge
ip link set eth0 master br0
ip link set eth1 master br0
ip link set eth2 master br0
ip link set br0 up
```

2. Quan sát các cổng thành viên bằng `ip -br link show master br0` và `bridge link`.
3. Chuyển sang node `host1`, kiểm tra ping tới `host2` (`10.20.1.20`), sau đó quay lại `brnode` chạy `bridge fdb show br br0` để thấy các địa chỉ MAC vừa được học.
4. Chuyển sang node `router`, bật chuyển tiếp IPv4:

```sh
sysctl -w net.ipv4.ip_forward=1
```

## Cách kiểm chứng

Từ `host1`:

```sh
ping -c 2 10.20.1.20
ping -c 2 10.20.2.10
```

Cả hai lệnh ping đều phải nhận được phản hồi (`0% packet loss`). Cuối cùng bấm nút **Check** để hệ thống chấm từng tiêu chí.

## Nguồn

- `ip-link(8)`: https://man7.org/linux/man-pages/man8/ip-link.8.html
- `ip-address(8)`: https://man7.org/linux/man-pages/man8/ip-address.8.html
- `ip-route(8)`: https://man7.org/linux/man-pages/man8/ip-route.8.html
- `ip-netns(8)`: https://man7.org/linux/man-pages/man8/ip-netns.8.html
- `bridge(8)`: https://man7.org/linux/man-pages/man8/bridge.8.html
- Linux Kernel `ip-sysctl.rst` (`ip_forward`): https://docs.kernel.org/networking/ip-sysctl.html
- RFC 1918 (Address Allocation for Private Internets): https://datatracker.ietf.org/doc/html/rfc1918
