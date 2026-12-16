# Cấu hình reverse proxy và cân bằng tải L4/L7

## 1. Khái niệm và lý do

Khi triển khai dịch vụ web thực tế, client hiếm khi kết nối trực tiếp tới máy chủ ứng dụng. Thay vào đó, một **reverse proxy** (proxy ngược) đứng ở phía trước để tiếp nhận kết nối từ client, rồi chuyển tiếp yêu cầu tới một hoặc nhiều máy chủ **backend** (máy chủ xử lý phía sau) nằm trong mạng nội bộ.

Reverse proxy mang lại ba lợi ích chính:

- **Ẩn cấu trúc mạng nội bộ**: client chỉ cần biết địa chỉ công cộng của proxy (`192.0.2.2`), không cần (và không có) đường định tuyến trực tiếp tới các backend (`10.80.1.11`, `10.80.1.12`).
- **Cân bằng tải (load balancing)**: phân phối lưu lượng đều ra nhiều backend (chẳng hạn theo thuật toán **round-robin** — xoay vòng lần lượt từng máy chủ).
- **Xử lý tập trung**: chấm dứt TLS, kiểm tra sức khỏe backend, giới hạn tốc độ hoặc bổ sung header trước khi chuyển tiếp.

### Phân biệt cân bằng tải tầng 4 (L4) và tầng 7 (L7)

Dựa theo mô hình phân tầng đã học, reverse proxy hoạt động ở hai mức phổ biến:

- **Tầng 4 (L4 — Transport layer, `mode tcp` trong HAProxy)**:
  Proxy chỉ nhìn thấy địa chỉ IP và cổng TCP. Khi client mở kết nối TCP tới proxy, proxy mở một kết nối TCP tương ứng tới một backend rồi chuyển tiếp nguyên vẹn dòng byte qua lại. Proxy **không giải mã hay đọc nội dung HTTP** (phương thức `GET`, đường dẫn `/api`, hay các header), nên cũng không thể thêm hay sửa header HTTP. Ưu điểm của L4 là độ trễ thấp, tốn ít CPU và dùng được cho mọi giao thức chạy trên TCP (cơ sở dữ liệu, SSH, TLS passthrough).
- **Tầng 7 (L7 — Application layer, `mode http` trong HAProxy)**:
  Proxy chấm dứt kết nối TCP của client, phân tích trọn vẹn thông điệp HTTP (request line, header, body), sau đó mới quyết định chọn backend nào và mở (hoặc tái sử dụng) kết nối tới backend đó. Vì hiểu được HTTP, proxy L7 có thể định tuyến theo đường dẫn (`/api` sang nhóm máy chủ API), chèn hoặc sửa header (như `X-Proxy-Layer`, `X-Forwarded-For`), hoặc trả lỗi HTTP chuẩn (`502`, `503`, `504`) khi backend gặp sự cố.

Trong bài này ta dùng **HAProxy** — một phần mềm reverse proxy và load balancer mã nguồn mở hỗ trợ cả `mode tcp` (L4) lẫn `mode http` (L7). Cấu trúc file cấu hình `haproxy.cfg` gồm bốn phần chính:

- `global`: thông số toàn cục của tiến trình (như `pidfile`, `stats socket`).
- `defaults`: giá trị mặc định áp dụng cho các phần bên dưới (`timeout connect`, `timeout client`, `timeout server`).
- `frontend`: định nghĩa địa chỉ IP và cổng mà HAProxy lắng nghe (`bind`), chế độ (`mode`), và chuyển tới `default_backend`.
- `backend`: định nghĩa thuật toán cân bằng tải (`balance roundrobin`), các xử lý bổ sung (nếu ở `mode http`), và danh sách `server`.

## 2. Cách quan sát

1. Trên `client`, thử gọi trực tiếp một backend nội bộ (`10.80.1.11:8080`) và gọi tới `proxy` (`192.0.2.2:80`) với `-m 2` (giới hạn chờ tối đa 2 giây):

```sh
curl -m 2 http://10.80.1.11:8080/
curl -m 2 http://192.0.2.2/
```

Lệnh đầu báo `Network is unreachable` vì `client` không có route tới mạng nội bộ `10.80.1.0/24`; lệnh thứ hai báo `Connection refused` vì trên `proxy` chưa có dịch vụ nào lắng nghe cổng 80.

2. Trên `proxy`, xác nhận proxy có thể gọi tới cả hai backend và xem khung cấu hình có sẵn:

```sh
curl -s http://10.80.1.11:8080/
curl -s http://10.80.1.12:8080/
cat /srv/lab/proxy/haproxy.cfg
```

## 3. Nhiệm vụ

Trên node **`proxy`**, hãy hoàn thiện `/srv/lab/proxy/haproxy.cfg` và khởi chạy HAProxy để phục vụ đồng thời hai chế độ:

1. **Tuyến L7 (`mode http`)**:
   - `frontend` lắng nghe trên `192.0.2.2:80`.
   - `backend` dùng `mode http`, `balance roundrobin` tới `10.80.1.11:8080` và `10.80.1.12:8080`.
   - Chèn header `X-Proxy-Layer: L7` vào phản hồi bằng chỉ thị `http-response set-header X-Proxy-Layer L7` trong `backend`.
2. **Tuyến L4 (`mode tcp`)**:
   - `frontend` lắng nghe trên `192.0.2.2:8080`.
   - `backend` dùng `mode tcp`, `balance roundrobin` tới `10.80.1.11:8080` và `10.80.1.12:8080`.
3. Kiểm tra cú pháp (`-c`) và khởi chạy HAProxy ở chế độ nền (`-D`, daemon):

```sh
haproxy -c -f /srv/lab/proxy/haproxy.cfg
haproxy -D -f /srv/lab/proxy/haproxy.cfg
```

## 4. Cách tự kiểm tra

1. Trên `client`, gửi nhiều lần yêu cầu HTTP tới cổng 80 (L7) và xem cả header phản hồi (`-s` ẩn thanh tiến trình, `-S` vẫn hiện lỗi nếu thất bại, `-i` in kèm HTTP header):

```sh
curl -sSi http://192.0.2.2/
curl -sSi http://192.0.2.2/
```

Kết quả luân phiên giữa `backend=be1` và `backend=be2`, đồng thời có dòng `X-Proxy-Layer: L7` (hoặc `x-proxy-layer: L7`).

2. Trên `client`, gửi nhiều lần yêu cầu tới cổng 8080 (L4):

```sh
curl -sSi http://192.0.2.2:8080/
curl -sSi http://192.0.2.2:8080/
```

Kết quả vẫn cân bằng tải luân phiên giữa `be1` và `be2`, nhưng **không** có header `X-Proxy-Layer` vì `mode tcp` chỉ chuyển tiếp luồng TCP ở tầng 4.

## Nguồn

- HAProxy Configuration Manual — Proxies (`mode`, `bind`, `balance`, `http-response`): https://docs.haproxy.org/2.6/configuration.html#4
- HAProxy Configuration Manual — Global and Defaults: https://docs.haproxy.org/2.6/configuration.html#3
- `haproxy(1)` man page: https://manpages.debian.org/bookworm/haproxy/haproxy.1.en.html
- RFC 9110 — HTTP Semantics (Intermediaries): https://datatracker.ietf.org/doc/html/rfc9110#section-3.7
