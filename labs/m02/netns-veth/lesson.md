# Network namespace và cặp `veth`

Trong bài này bạn nối ba **network namespace** đã được môi trường tạo sẵn (`host`, `ns-a` và `ns-b`) bằng các cặp **veth**, gán địa chỉ IP bên trong từng node và kiểm tra kết nối giữa chúng. Đây là nền tảng bên dưới của container mạng (Docker, Kubernetes Pod) và của chính các node trong Net Dojo.

## Khái niệm và lý do

### Network namespace là gì?

Một **network namespace** là một bản sao cô lập hoàn toàn của ngăn xếp mạng Linux trong kernel:
- Bảng interface (`ip link`), địa chỉ IP (`ip addr`)
- Bảng định tuyến (`ip route`), bảng ARP/neighbor (`ip neigh`)
- Socket, cổng đang lắng nghe (`ss`), quy tắc tường lửa (`nftables`/`iptables`)

Mỗi node bạn thấy trong thanh chọn node của Net Dojo (`host`, `ns-a`, `ns-b`) chính là một network namespace bên trong container sandbox.

### Vì sao app tạo sẵn namespace và `ip netns add` bị chặn?

Trong Linux, thay vì trao toàn quyền `root` tuyệt đối, kernel chia đặc quyền thành các quyền nhỏ độc lập gọi là **capability** (xem `capabilities(7)`). Mỗi tiến trình hoặc shell có thể chỉ được giữ một số capability cần thiết thay vì toàn bộ.

- Lệnh `ip netns add` cần thực hiện `unshare(2)` và `mount(2)` để gắn bind-mount namespace vào `/run/netns/`, đồng thời `ip -n <name>` cần `setns(2)` — tất cả đều đòi hỏi quyền `CAP_SYS_ADMIN` (xem `ip-netns(8)` và `capabilities(7)`).
- Giữ `CAP_SYS_ADMIN` trong shell người học sẽ cho phép remount `/proc/sys` hoặc thoát khỏi ranh giới cô lập của sandbox, nên mọi shell người học trong Net Dojo đều drop `CAP_SYS_ADMIN`.
- Thay vào đó, ứng dụng tạo sẵn ba namespace `host`, `ns-a` và `ns-b` khi khởi động lab. Shell của bạn vẫn giữ `CAP_NET_ADMIN` — như quan sát thực tế trong sandbox này, quyền đó đủ để tạo cặp `veth` (`ip link add`) và chuyển một đầu sang namespace khác (`ip link set <dev> netns <ns>`).
- **Lưu ý về `CAP_NET_ADMIN`:** chỉ chuyển đúng đầu `veth` mà bài yêu cầu sang đúng node đích. Không chuyển interface nào vào namespace gốc của container: trong `ip link set <dev> netns 1`, số `1` nghĩa là namespace của tiến trình có PID 1, không phải một node của lab. Muốn gõ lệnh trên node khác, hãy chọn node đó trên thanh chọn node, không chuyển interface.

### Cặp `veth` (Virtual Ethernet)

Một cặp `veth` luôn gồm hai interface ảo nối thông trực tiếp với nhau như một sợi dây mạng: gói tin đi vào đầu này sẽ lập tức xuất hiện ở đầu kia. Khi bạn chuyển một đầu sang namespace khác (`ip link set <if> netns <name>`), hai namespace có thể trao đổi gói tin ở tầng 2/tầng 3 mà vẫn cô lập phần còn lại.

### Quy tắc `lo`

Mỗi namespace mới sinh ra đều có interface `lo` ở trạng thái `DOWN` — cần đảm bảo `lo` được bật lên (`ip link set lo up`) để lưu lượng loopback (`127.0.0.1/8`) hoạt động bình thường. Trong bài này, ứng dụng đã chủ động đặt `lo` về `DOWN` trên `ns-a` và `ns-b` để bạn tự bật lại. Trên `host`, `lo` vẫn để bật và bài không chấm phần này.

## Cách quan sát

Trên mỗi terminal của `host`, `ns-a` hoặc `ns-b`, xem các interface và địa chỉ IP hiện có:

```sh
ip -br addr
```

Kết quả mẫu trên `ns-a` khi cấu hình đúng:

```text
lo               UNKNOWN        127.0.0.1/8 ::1/128
veth-ah@if5      UP             10.20.1.2/24
veth-ab@if7      UP             10.20.2.1/24
```

## Nhiệm vụ

1. Trên terminal của node **`host`**: tạo cặp veth nối `host` với `ns-a` (`veth-ha` <-> `veth-ah`), chuyển `veth-ah` sang `ns-a`, gán IP và bật `UP` đầu `veth-ha`:

```sh
ip link add veth-ha type veth peer name veth-ah
ip link set veth-ah netns ns-a

ip addr add 10.20.1.1/24 dev veth-ha
ip link set veth-ha up
```

2. Chuyển sang terminal của node **`ns-a`**: gán IP và bật `UP` cho `veth-ah` và `lo`, sau đó tạo cặp veth nối `ns-a` với `ns-b` (`veth-ab` <-> `veth-ba`), chuyển `veth-ba` sang `ns-b`, rồi cấu hình `veth-ab`:

```sh
ip addr add 10.20.1.2/24 dev veth-ah
ip link set veth-ah up
ip link set lo up

ip link add veth-ab type veth peer name veth-ba
ip link set veth-ba netns ns-b

ip addr add 10.20.2.1/24 dev veth-ab
ip link set veth-ab up
```

3. Chuyển sang terminal của node **`ns-b`**: gán IP `10.20.2.2/24` cho `veth-ba`, bật `UP` cho `veth-ba` và `lo`:

```sh
ip addr add 10.20.2.2/24 dev veth-ba
ip link set veth-ba up
ip link set lo up
```

## Cách kiểm chứng

1. Trên từng terminal (`host`, `ns-a`, `ns-b`), kiểm tra interface và địa chỉ IP:

```sh
ip -br addr
```

2. Kiểm tra kết nối:
- Trên terminal `host`, ping `ns-a`:
  ```sh
  ping -c 2 10.20.1.2
  ```
- Trên terminal `ns-a`, ping `ns-b`:
  ```sh
  ping -c 2 10.20.2.2
  ```

Sau khi cả hai lệnh ping thành công, bấm **Check** để chấm bài.

## Nguồn

- `ip-netns(8)`: https://man7.org/linux/man-pages/man8/ip-netns.8.html
- `ip-link(8)`: https://man7.org/linux/man-pages/man8/ip-link.8.html
- `ip-address(8)`: https://man7.org/linux/man-pages/man8/ip-address.8.html
- `capabilities(7)`: https://man7.org/linux/man-pages/man7/capabilities.7.html
- `network_namespaces(7)`: https://man7.org/linux/man-pages/man7/network_namespaces.7.html
- `namespaces(7)`: https://man7.org/linux/man-pages/man7/namespaces.7.html
