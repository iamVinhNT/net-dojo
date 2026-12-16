# Network namespace và cặp `veth`

Trong bài này bạn tự tay tạo hai **network namespace** mới trên node `host`, nối chúng lại bằng các cặp **veth**, gán địa chỉ IP và kiểm tra kết nối giữa chúng. Đây là nền tảng bên dưới của container mạng (Docker, Kubernetes Pod) và của chính các node trong Net Dojo.

## Khái niệm và lý do

### Network namespace là gì?

Một **network namespace** là một bản sao cô lập hoàn toàn của ngăn xếp mạng Linux trong kernel:
- Bảng interface (`ip link`), địa chỉ IP (`ip addr`)
- Bảng định tuyến (`ip route`), bảng ARP/neighbor (`ip neigh`)
- Socket, cổng đang lắng nghe (`ss`), quy tắc tường lửa (`nftables`/`iptables`)

Mỗi node bạn thấy trong thanh chọn node của Net Dojo thực chất là một network namespace bên trong container sandbox.

> **Lưu ý về quyền trong bài này:** Tạo network namespace (`ip netns add`) và đi vào một namespace (`ip -n`, `nsenter`) đòi hỏi quyền `CAP_SYS_ADMIN`; chuyển một interface sang namespace khác (`ip link set ... netns ...`) chỉ cần `CAP_NET_ADMIN`. Riêng bài lab này (`learner.sysAdmin: true`) cấp `CAP_SYS_ADMIN` cho shell của bạn để bạn thực hành các lệnh đó. Các lab còn lại trong khóa học đều bỏ `CAP_SYS_ADMIN` để giữ mô hình tách biệt an toàn.

### Cặp `veth` (Virtual Ethernet)

Một cặp `veth` luôn gồm hai interface ảo nối thông trực tiếp với nhau như một sợi dây mạng: gói tin đi vào đầu này sẽ lập tức xuất hiện ở đầu kia. Khi bạn chuyển một đầu sang namespace khác (`ip link set <if> netns <name>`), hai namespace có thể trao đổi gói tin ở tầng 2/tầng 3 mà vẫn cô lập phần còn lại.

### Quy tắc `lo` và thực thi lệnh trong namespace

Mỗi namespace mới sinh ra đều có interface `lo` ở trạng thái `DOWN` — cần bật `lo` lên (`ip -n <name> link set lo up`) để lưu lượng loopback (`127.0.0.1/8`) hoạt động bình thường.

Để chạy lệnh nhắm vào một namespace:
- Lệnh `ip -n <name> ...` thao tác trực tiếp trên namespace `<name>`.
- Để chạy công cụ khác như `ping`, dùng `nsenter --net=/run/netns/<name> <lệnh>` (tránh dùng `ip netns exec`).

## Cách quan sát

Liệt kê các network namespace hiện có:

```sh
ip netns list
```

Ví dụ đầu ra sau khi tạo `ns-a` và `ns-b`:

```text
ns-b
ns-a
host (id: 0)
```

Xem interface và địa chỉ IP bên trong `ns-a`:

```sh
ip -n ns-a -br addr
```

Kết quả mẫu khi cấu hình đúng:

```text
lo               UNKNOWN        127.0.0.1/8 ::1/128
veth-ah@if5      UP             10.20.1.2/24
veth-ab@if7      UP             10.20.2.1/24
```

## Nhiệm vụ

Trên node `host`:

1. Tạo hai network namespace mới tên `ns-a` và `ns-b`:

```sh
ip netns add ns-a
ip netns add ns-b
```

2. Tạo cặp veth nối `host` với `ns-a` (`veth-ha` <-> `veth-ah`), đưa `veth-ah` vào `ns-a`, gán IP và bật `UP`:

```sh
ip link add veth-ha type veth peer name veth-ah
ip link set veth-ah netns ns-a

ip addr add 10.20.1.1/24 dev veth-ha
ip link set veth-ha up

ip -n ns-a addr add 10.20.1.2/24 dev veth-ah
ip -n ns-a link set veth-ah up
ip -n ns-a link set lo up
```

3. Tạo cặp veth nối `ns-a` với `ns-b` (`veth-ab` <-> `veth-ba`), đưa mỗi đầu vào đúng namespace, gán IP `10.20.2.1/24` (cho `veth-ab` trong `ns-a`) và `10.20.2.2/24` (cho `veth-ba` trong `ns-b`), rồi bật `UP` cả hai đầu và `lo` trong `ns-b`:

```sh
ip link add veth-ab type veth peer name veth-ba
ip link set veth-ab netns ns-a
ip link set veth-ba netns ns-b

ip -n ns-a addr add 10.20.2.1/24 dev veth-ab
ip -n ns-a link set veth-ab up

ip -n ns-b addr add 10.20.2.2/24 dev veth-ba
ip -n ns-b link set veth-ba up
ip -n ns-b link set lo up
```

## Cách kiểm chứng

1. Kiểm tra danh sách namespace và địa chỉ từng namespace:

```sh
ip netns list
ip -n ns-a -br addr
ip -n ns-b -br addr
```

2. Kiểm tra kết nối từ `host` tới `ns-a`, và từ `ns-a` tới `ns-b`:

```sh
ping -c 2 10.20.1.2
nsenter --net=/run/netns/ns-a ping -c 2 10.20.2.2
```

Sau khi cả hai lệnh ping thành công, bấm **Check** để chấm bài.

## Nguồn

- `ip-netns(8)`: https://man7.org/linux/man-pages/man8/ip-netns.8.html
- `ip-link(8)`: https://man7.org/linux/man-pages/man8/ip-link.8.html
- `ip-address(8)`: https://man7.org/linux/man-pages/man8/ip-address.8.html
- `network_namespaces(7)`: https://man7.org/linux/man-pages/man7/network_namespaces.7.html
- `namespaces(7)`: https://man7.org/linux/man-pages/man7/namespaces.7.html
