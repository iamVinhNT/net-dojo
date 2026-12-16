# Cấu hình resolv.conf và truy vấn bản ghi DNS bằng dig

## 1. Khái niệm và lý do

**DNS** (Domain Name System) ánh xạ tên miền dễ đọc (như `www.lab.test`) sang địa chỉ IP hoặc thông tin định tuyến dịch vụ (như máy chủ thư `MX`). Trên Linux, thư viện phân giải tên miền mặc định (glibc stub resolver) đọc danh sách máy chủ DNS từ tệp **`/etc/resolv.conf`**:

- `nameserver <IP>`: địa chỉ IP của máy chủ DNS mà hệ thống gửi truy vấn tới (có thể khai báo nhiều dòng theo thứ tự ưu tiên).
- `search <domain>`: danh sách hậu tố miền tự động nối thêm khi bạn tra cứu tên ngắn chưa có dấu chấm.

*(Lưu ý trong sandbox Net Dojo: hệ thống tệp gốc là chỉ đọc, nên mỗi node có tệp `/srv/lab/<node>/resolv.conf` riêng được gắn tự động lên `/etc/resolv.conf` khi mở shell.)*

### Các loại bản ghi DNS phổ biến

| Bản ghi | Ý nghĩa | Ví dụ |
|---|---|---|
| `A` | Ánh xạ tên miền sang địa chỉ IPv4 | `www.lab.test -> 10.50.1.20` |
| `AAAA` | Ánh xạ tên miền sang địa chỉ IPv6 | `v6.lab.test -> 2001:db8:50::20` |
| `CNAME` | Tên bí danh (alias) trỏ tới một tên miền chính thức khác | `app.lab.test -> www.lab.test` |
| `MX` | Máy chủ nhận email của miền kèm độ ưu tiên (số nhỏ ưu tiên cao) | `10 mail.lab.test` |
| `TXT` | Chuỗi văn bản tự do (thường dùng cho SPF, DKIM, xác minh miền) | `"v=spf1 -all"` |
| `NS` | Máy chủ DNS có thẩm quyền (authoritative) cho vùng miền | `ns1.lab.test` |
| `PTR` | Tra cứu ngược từ địa chỉ IP sang tên miền (vùng `in-addr.arpa`) | `20.1.50.10.in-addr.arpa -> www.lab.test` |

### Đọc kết quả lệnh `dig`

Công cụ `dig` (Domain Information Groper) gửi truy vấn trực tiếp tới DNS và in đầy đủ cấu trúc gói tin trả lời:

- **HEADER**: `status: NOERROR` (thành công), `NXDOMAIN` (tên miền không tồn tại), `SERVFAIL` (lỗi máy chủ), `REFUSED` (từ chối). Mục `flags` cho biết tính chất câu trả lời (`qr`: gói trả lời, `aa`: máy chủ authoritative, `rd`: yêu cầu đệ quy, `ra`: máy chủ hỗ trợ đệ quy).
- **ANSWER SECTION**: danh sách bản ghi trả về gồm `<tên> <TTL> IN <loại> <giá trị>`. **TTL** (Time To Live, tính bằng giây) là thời gian tối đa resolver được phép lưu kết quả trong bộ nhớ đệm.
- **Query time & SERVER**: thời gian phản hồi và địa chỉ IP máy chủ thực sự đã trả lời.

## 2. Cách quan sát

Trên `client`, kiểm tra cấu hình `resolv.conf` hiện tại và thử truy vấn `www.lab.test`:

```sh
cat /etc/resolv.conf
dig www.lab.test
```

Khi `/etc/resolv.conf` đang trỏ nhầm về `127.0.0.1` (nơi không có dịch vụ DNS nào lắng nghe), `dig` sẽ không kết nối được và báo `communications error to 127.0.0.1#53: connection refused`.

Bạn luôn có thể chỉ định máy chủ DNS cụ thể bằng `@<IP>` để kiểm tra trực tiếp mà không phụ thuộc `/etc/resolv.conf`:

```sh
dig @10.50.1.2 www.lab.test A
dig @10.50.1.2 v6.lab.test AAAA
dig @10.50.1.2 lab.test TXT
```

## 3. Nhiệm vụ

Trên node **`client`**:

1. Sửa `/etc/resolv.conf` để sử dụng máy chủ DNS `10.50.1.2` (`nameserver 10.50.1.2`).
2. Dùng `dig` kiểm tra các bản ghi `A` (`www.lab.test`), `AAAA` (`v6.lab.test`), `CNAME` (`app.lab.test`), `NS` và `TXT` (`lab.test`) mà không cần truyền `@10.50.1.2`.
3. Truy vấn bản ghi `MX` của `lab.test` và lưu phần trả lời ngắn gọn vào `/srv/lab/client/mx.txt` (cờ `+short` chỉ in phần dữ liệu trả về, bỏ phần header/thống kê; dấu `>` chuyển hướng stdout ghi vào tệp):

```sh
dig +short lab.test MX > /srv/lab/client/mx.txt
```

4. Truy vấn ngược `PTR` cho địa chỉ `10.50.1.20` bằng cờ `-x` (tự động đảo IP thành dạng `20.1.50.10.in-addr.arpa`) và lưu vào `/srv/lab/client/ptr.txt`:

```sh
dig +short -x 10.50.1.20 > /srv/lab/client/ptr.txt
```

## 4. Cách tự kiểm tra

1. Xem lại nội dung `/etc/resolv.conf` và hai tệp kết quả vừa tạo:

```sh
cat /etc/resolv.conf
cat /srv/lab/client/mx.txt
cat /srv/lab/client/ptr.txt
```

Kết quả mong đợi:

```text
nameserver 10.50.1.2
10 mail.lab.test.
www.lab.test.
```

2. Thử truy vấn đầy đủ không cần `@` để quan sát `flags`, `TTL` và `SERVER: 10.50.1.2#53`:

```sh
dig app.lab.test
```

## Nguồn

- `resolv.conf(5)` man page: https://man7.org/linux/man-pages/man5/resolv.conf.5.html
- `dig(1)` man page (BIND 9): https://bind9.readthedocs.io/en/latest/manpages.html#dig-dns-lookup-utility
- RFC 1035 — Domain Names - Implementation and Specification: https://datatracker.ietf.org/doc/html/rfc1035
- RFC 3596 — DNS Extensions to Support IP Version 6 (`AAAA`): https://datatracker.ietf.org/doc/html/rfc3596
