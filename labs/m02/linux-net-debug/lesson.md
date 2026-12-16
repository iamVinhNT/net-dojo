# Chẩn đoán sự cố liên thông giữa các network namespace

`client` (`10.20.10.10/24`) không truy cập được dịch vụ HTTP trên `server` (`10.20.20.10/24`) đi qua hai router `r1` và `r2`. Nhiệm vụ của bạn là tìm đủ các lỗi trên đường đi và đường về để khôi phục kết nối.

## Khái niệm và lý do

Khi gói tin đi qua nhiều network namespace nối nhau bằng cặp `veth`, kết nối chỉ thông suốt khi cả **chiều đi** lẫn **chiều về** đều thỏa bốn điều kiện:

1. **Link (`ip link`)**: Mọi interface trên đường đi phải ở trạng thái `UP` (khi một đầu `veth` bị `DOWN`, đầu kia cũng báo `NO-CARRIER`/`LOWERLAYERDOWN`).
2. **Địa chỉ IP (`ip addr`)**: Hai đầu cùng một đoạn mạng phải cùng subnet và đúng địa chỉ.
3. **Định tuyến (`ip route`)**: Mỗi node phải có route tới đích — kể cả router trên đường về tới IP nguồn (`client`). Một đường truyền có thể đi tới đích nhưng vẫn mất gói nếu router cuối không có route quay lại.
4. **Chuyển tiếp (`net.ipv4.ip_forward`)**: Mọi router trung gian phải bật `ip_forward=1`.

Lưu ý: mỗi node trong thanh chọn node là một network namespace cô lập. Trong lab 2 và 3, shell của bạn không có `CAP_SYS_ADMIN` nên không tạo thêm namespace; lý do shell người học không tạo được namespace và cách nối các namespace có sẵn bằng `veth` đã thực hành ở lab 1.

## Cách quan sát

Kiểm tra nhanh theo thứ tự trên từng node:

```sh
ip -br link
ip -br addr
ip route
ip route get 10.20.20.10
sysctl net.ipv4.ip_forward
```

Ví dụ đầu ra khi một interface bị tắt quản trị (`DOWN`):

```text
lo               UNKNOWN        00:00:00:00:00:00 <LOOPBACK,UP,LOWER_UP>
eth0@if12        UP             02:42:ac:11:00:02 <BROADCAST,MULTICAST,UP,LOWER_UP>
eth1@if14        DOWN           02:42:ac:11:00:03 <BROADCAST,MULTICAST>
```

Ví dụ khi router thiếu route về `10.20.10.10`:

```text
$ ip route get 10.20.10.10
RTNETLINK answers: Network is unreachable
```

Kiểm tra kết nối từ `client`:

```sh
ping -c 2 10.20.10.1
ping -c 2 10.20.20.10
curl -i http://10.20.20.10/
```

## Nhiệm vụ

1. Bắt đầu từ `client`, thử `ping` tới gateway `10.20.10.1` rồi tới các hop xa hơn (`10.20.99.2`, `10.20.20.10`) để khoanh vùng điểm đứt.
2. Trên từng router (`r1`, `r2`), kiểm tra lần lượt bốn tầng: trạng thái link (`ip -br link`), địa chỉ IP (`ip -br addr`), bảng định tuyến (`ip route`, `ip route get <đích>`) và chuyển tiếp (`sysctl net.ipv4.ip_forward`). Lưu ý: với IPv4, khi một interface bị `DOWN`, kernel tự xóa các static route đi qua interface đó nên cần kiểm tra lại `ip route` sau khi bật `UP`; đồng thời bài yêu cầu bật knob toàn cục `net.ipv4.ip_forward=1` trên router cần chuyển tiếp.
3. Khắc phục các lỗi tìm thấy trên chiều đi lẫn chiều về để `client` truy cập được dịch vụ HTTP trên `server`.

## Cách kiểm chứng

Từ `client`:

```sh
ping -c 2 10.20.20.10
curl -sS -i http://10.20.20.10/
```

`curl` phải trả về `HTTP/1.1 200 OK` cùng nội dung `net-dojo-m02-ok`. Bấm **Check** để hệ thống xác nhận toàn bộ các tiêu chí.

## Nguồn

- `ip-link(8)`: https://man7.org/linux/man-pages/man8/ip-link.8.html
- `ip-address(8)`: https://man7.org/linux/man-pages/man8/ip-address.8.html
- `ip-route(8)`: https://man7.org/linux/man-pages/man8/ip-route.8.html
- `ip-netns(8)`: https://man7.org/linux/man-pages/man8/ip-netns.8.html
- Linux Kernel `ip-sysctl.rst` (`ip_forward`): https://docs.kernel.org/networking/ip-sysctl.html
