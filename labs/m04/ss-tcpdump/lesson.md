# Quan sát socket bằng ss và bắt gói tin bằng tcpdump

## 1. Khái niệm và lý do

Khi gỡ lỗi mạng, ta thường kết hợp hai góc nhìn:

- **Góc nhìn của kernel (`ss`)**: cho biết tiến trình nào đang lắng nghe cổng nào, trạng thái socket hiện tại (`LISTEN`, `ESTAB`, `SYN-SENT`, `TIME-WAIT`), và hàng đợi nhận/gửi (`Recv-Q`, `Send-Q`).
- **Góc nhìn trên dây mạng (`tcpdump`)**: bắt trực tiếp các gói tin đi qua giao diện mạng để xem gói có thực sự rời máy hay không, cờ TCP là gì, và phía bên kia có trả lời hay không.

### Các cờ TCP thường gặp trong `tcpdump`

Khi in gói TCP, `tcpdump` hiển thị phần cờ trong cặp ngoặc vuông `Flags [...]`:

- **`[S]`** (`SYN`): gói khởi tạo kết nối.
- **`[S.]`** (`SYN-ACK`): dấu chấm `.` đại diện cho `ACK`; đây là gói server đồng ý mở kết nối.
- **`[.]`** (`ACK`): gói xác nhận (hoàn tất bắt tay 3 bước hoặc xác nhận dữ liệu).
- **`[P.]`** (`PSH-ACK`): gói mang dữ liệu ứng dụng cần đẩy lên tiến trình ngay.
- **`[F.]`** (`FIN-ACK`): yêu cầu đóng kết nối một chiều.
- **`[R]`** hoặc **`[R.]`** (`RST`): ngắt kết nối đột ngột (thường gặp khi cổng đóng hoặc kết nối bị từ chối).

### Bộ lọc BPF và ghi tệp `.pcap`

`tcpdump` hỗ trợ biểu thức lọc (BPF — Berkeley Packet Filter) đặt ở cuối lệnh để chỉ bắt đúng lưu lượng cần xem, ví dụ `tcp port 9000` hoặc `host 10.40.2.20 and tcp port 9000`.

Các tùy chọn quan trọng khi dùng `tcpdump`:

- `-n`: không phân giải địa chỉ IP lẫn số cổng thành tên (theo `tcpdump(1)` từ bản 4.9.2; `-nn` là cách viết cũ cho cùng tác dụng), giúp lệnh nhanh và chính xác.
- `-i eth0`: chọn giao diện mạng cần bắt.
- `-c 10`: dừng sau khi bắt đủ 10 gói (tránh chạy vô hạn).
- `-U`: ghi gói ra đĩa ngay lập tức (packet-buffered) thay vì đợi đầy bộ đệm.
- `-w <tệp>` và `-r <tệp>`: ghi gói thô ra tệp và đọc lại để phân tích sau.

*(Lưu ý môi trường: profile bảo mật AppArmor trên máy chủ giới hạn `tcpdump` theo **đuôi tệp** — chỉ cho phép ghi và đọc tệp có đuôi **`.pcap`** hoặc **`.cap`**. Quy ước của lab là lưu tệp trong `/srv/lab/<node>/`, ví dụ `/srv/lab/client/handshake.pcap`.)*

## 2. Cách quan sát

Trên `server`, kiểm tra dịch vụ đang lắng nghe ở cổng `9000`:

```sh
ss -tln sport = :9000
```

Trên `client`, có một vòng lặp đang định kỳ tạo kết nối tới `10.40.2.20:9000`. Bạn có thể xem nhanh bằng `tcpdump` ra màn hình:

```sh
tcpdump -n -i eth0 -c 3 tcp port 9000
```

## 3. Nhiệm vụ

Trên **`client`**, hãy dùng `tcpdump` bắt lưu lượng bắt tay TCP với `10.40.2.20` cổng `9000` trên giao diện `eth0` và ghi vào tệp **`/srv/lab/client/handshake.pcap`** (bắt đủ gói để thu được cả `SYN` và `SYN-ACK`, ví dụ `-c 10`).

*(Quan trọng: trước khi bấm Check, hãy đảm bảo `tcpdump` đã dừng hẳn bằng `-c` hoặc `Ctrl-C`, hoặc dùng `-U` để tránh tệp pcap bị ghi dở bộ đệm.)*

## 4. Cách tự kiểm tra

Đọc lại tệp vừa bắt bằng `tcpdump -nr`:

```sh
tcpdump -nr /srv/lab/client/handshake.pcap
```

Kết quả mẫu sẽ hiển thị rõ các bước bắt tay:

```text
12:00:01.000100 IP 10.40.2.10.48122 > 10.40.2.20.9000: Flags [S], seq ..., length 0
12:00:01.000130 IP 10.40.2.20.9000 > 10.40.2.10.48122: Flags [S.], seq ..., ack ..., length 0
12:00:01.000150 IP 10.40.2.10.48122 > 10.40.2.20.9000: Flags [.], ack ..., length 0
```

## Nguồn

- `tcpdump(1)` — tcpdump manual page: https://www.tcpdump.org/manpages/tcpdump.1.html
- `pcap-filter(7)` — packet filter syntax: https://www.tcpdump.org/manpages/pcap-filter.7.html
- `ss(8)` — Linux manual page: https://man7.org/linux/man-pages/man8/ss.8.html
