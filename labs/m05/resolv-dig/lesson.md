# Cấu hình resolv.conf và truy vấn bản ghi DNS bằng dig

## 1. Khái niệm và lý do

**DNS** (Domain Name System) ánh xạ tên miền dễ đọc (như `www.lab.test`) sang địa chỉ IP hoặc thông tin định tuyến dịch vụ (như máy chủ thư `MX`). Trên Linux, thư viện phân giải tên miền mặc định (glibc stub resolver) đọc danh sách máy chủ DNS từ tệp **`/etc/resolv.conf`**:

- `nameserver <IP>`: địa chỉ IP của máy chủ DNS mà hệ thống gửi truy vấn tới. Glibc chỉ đọc tối đa **3 dòng `nameserver`** (`MAXNS`); từ dòng thứ 4 trở đi sẽ bị bỏ qua.
- `search <domain...>`: danh sách hậu tố miền tự động nối thêm khi bạn tra cứu tên ngắn. Tham số `options ndots:<N>` (mặc định `ndots:1`) quyết định khi nào dùng `search`: nếu tên cần tra cứu có số dấu chấm **ít hơn** `ndots`, hệ thống thử ghép lần lượt các hậu tố trong `search` trước khi thử tên gốc. Lưu ý: lệnh **`dig` mặc định bỏ qua `search`** trừ khi bạn truyền thêm cờ `+search`.

*(Lưu ý trong sandbox Net Dojo: hệ thống tệp `/etc` là chỉ đọc nên các lệnh tạo tệp tạm như `sed -i /etc/resolv.conf` sẽ báo lỗi. Mỗi node có tệp `/srv/lab/<node>/resolv.conf` riêng được gắn tự động lên `/etc/resolv.conf`; bạn hãy sửa trực tiếp `/srv/lab/client/resolv.conf` hoặc ghi đè tại chỗ bằng chuyển hướng `>`.)*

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

- **HEADER**: `status: NOERROR` (thành công), `NXDOMAIN` (tên miền không tồn tại), `SERVFAIL` (lỗi máy chủ), `REFUSED` (từ chối). Mục `flags` cho biết tính chất câu trả lời:
  - `qr` (*Query/Response*): đây là gói trả lời.
  - `aa` (*Authoritative Answer*): trả lời trực tiếp từ máy chủ có thẩm quyền.
  - `rd` (*Recursion Desired*): client yêu cầu phân giải đệ quy (`dig` bật sẵn cờ này theo mặc định).
  - `ra` (*Recursion Available*): máy chủ có hỗ trợ đệ quy. Khi bạn hỏi trực tiếp một máy chủ chỉ làm authoritative (không bật đệ quy) mà không tắt `rd`, `dig` sẽ in dòng `;; WARNING: recursion requested but not available`; dùng `+norec` để tắt cờ `rd`.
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

1. Sửa tệp `/srv/lab/client/resolv.conf` để sử dụng máy chủ DNS `10.50.1.2` (dấu `>` chuyển hướng stdout ghi đè vào tệp):

```sh
printf 'nameserver 10.50.1.2\n' > /srv/lab/client/resolv.conf
```

2. Dùng `dig` kiểm tra các bản ghi `A` (`www.lab.test`), `AAAA` (`v6.lab.test`), `CNAME` (`app.lab.test`), `MX` (`lab.test`), `TXT` (`lab.test`) và tra cứu ngược `PTR` cho `10.50.1.20` (cờ `-x` tự động đảo IP thành `20.1.50.10.in-addr.arpa`) mà không cần truyền `@10.50.1.2`.

## 4. Cách tự kiểm tra

1. Xem lại nội dung `/etc/resolv.conf`:

```sh
cat /etc/resolv.conf
```

Kết quả mong đợi:

```text
nameserver 10.50.1.2
```

2. Thử truy vấn đầy đủ không cần `@` và dùng `+short` (chỉ in phần giá trị trả về, bỏ header và thống kê) để kiểm tra nhanh `MX` và `PTR`:

```sh
dig app.lab.test
dig +short lab.test MX
dig +short -x 10.50.1.20
```

Nút Check chỉ kiểm một việc: `client` phân giải được các bản ghi `A`, `AAAA`, `CNAME`, `MX` và `PTR` ở trên qua `/etc/resolv.conf`. Các phần sau là tự luyện, không có check:
- truy vấn `TXT`;
- truy vấn `NS` của vùng (`dig lab.test NS`): máy chủ có thẩm quyền của `lab.test` là `ns1.lab.test`;
- đọc HEADER (`status`, `flags`) và TTL trong kết quả `dig`.

Hãy tự đối chiếu kết quả của bạn với mục "Đọc kết quả lệnh `dig`" ở trên.

## Nguồn

- `resolv.conf(5)` man page: https://man7.org/linux/man-pages/man5/resolv.conf.5.html
- `dig(1)` man page (Debian bookworm, BIND 9.18): https://manpages.debian.org/bookworm/bind9-dnsutils/dig.1.en.html
- RFC 1035 — Domain Names - Implementation and Specification: https://datatracker.ietf.org/doc/html/rfc1035
- RFC 3596 — DNS Extensions to Support IP Version 6 (`AAAA`): https://datatracker.ietf.org/doc/html/rfc3596
