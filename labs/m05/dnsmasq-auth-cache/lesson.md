# Cấu hình dnsmasq authoritative và resolver chuyển tiếp có cache

## 1. Khái niệm và lý do

Trong hệ thống DNS thực tế, các máy chủ đảm nhận hai vai trò tách biệt:

- **Authoritative name server** (máy chủ có thẩm quyền): nắm giữ dữ liệu gốc của một vùng miền (zone) như `corp.internal`, trả lời trực tiếp với cờ **`aa`** (*Authoritative Answer*) và không cần đi hỏi máy chủ khác.
- **Recursive / Caching resolver** (máy chủ phân giải có bộ nhớ đệm): tiếp nhận yêu cầu từ client (cờ **`rd`** — *Recursion Desired*), chịu trách nhiệm tìm ra câu trả lời cuối cùng rồi trả về kèm cờ **`ra`** (*Recursion Available*), đồng thời lưu kết quả vào cache theo **TTL**.

### Phân giải đệ quy đầy đủ vs. Forwarding resolver (`dnsmasq`)

Trên Internet, một **recursive resolver đầy đủ** (như Unbound hoặc BIND) bắt đầu từ danh sách **Root server** (`.`), nhận **referral** (bản ghi `NS` + glue record) trỏ sang máy chủ **TLD** (`.com`, `.org`, ...), rồi tiếp tục nhận referral tới **Authoritative NS** của tên miền đích. Bạn có thể quan sát chuỗi bước này trên Internet thật bằng lệnh `dig +trace example.com`.

**`dnsmasq`** là một dịch vụ nhẹ được thiết kế làm **forwarding + caching resolver** (chuyển tiếp truy vấn lên upstream DNS rồi cache kết quả) kiêm **authoritative server** cục bộ cho một zone (`auth-zone`). `dnsmasq` không tự duyệt từng bước từ root và không phát gói referral cho zone con, nên trong lab cục bộ này chúng ta thực hành đúng hai vai trò thật của `dnsmasq`:

1. `auth` (`10.50.12.2`): máy chủ **authoritative** cho `corp.internal`.
2. `cache` (`10.50.2.3`): **caching forwarder** nhận truy vấn từ `client` (`10.50.2.10`) và chuyển tiếp cho miền `corp.internal` tới `10.50.12.2`.

*(Lưu ý: `client` không có route sang mạng `10.50.12.0/24` và `cache` tắt `ip_forward=0`, nên `client` bắt buộc phải đi qua resolver `cache`.)*

### Các chỉ thị `dnsmasq` chính

- Chế độ authoritative:
  - `auth-server=<ns-name>,<ip>`: khai báo tên và IP của chính máy chủ NS.
  - `auth-zone=<zone>,<subnet>`: vùng miền máy chủ nắm thẩm quyền (tự sinh luôn PTR cho subnet nếu khai báo).
  - `auth-ttl=<seconds>`: TTL mặc định cho các bản ghi trong `auth-zone` (nếu bỏ qua, `dnsmasq` dùng mặc định 600 giây).
  - `host-record=<name>,<ip>`, `cname=<alias>,<target>`, `mx-host=<domain>,<target>,<pref>`.
- Chế độ chuyển tiếp có cache:
  - `server=/<domain>/<upstream-ip>`: chuyển tiếp mọi truy vấn thuộc `<domain>` tới `<upstream-ip>`.
  - `cache-size=<N>`: số mục tối đa lưu trong bộ nhớ đệm (mặc định là `150` khi bỏ trống; đặt `0` sẽ tắt cache).
  - `no-resolv`, `no-hosts`: không đọc `/etc/resolv.conf` hay `/etc/hosts` của hệ thống, tránh vòng lặp hoặc dữ liệu ngoài ý muốn.
- Kiểm soát TTL bộ nhớ đệm (chú ý từ man `dnsmasq(8)`):
  - `min-cache-ttl=<seconds>`: ép giữ bản ghi trong cache tối thiểu `<seconds>` giây kể cả khi upstream trả TTL thấp hơn (giới hạn tối đa `3600` giây). Cần dùng thận trọng vì có thể làm resolver giữ IP cũ lâu hơn dự định của máy chủ authoritative.
  - `max-cache-ttl=<seconds>`: giới hạn trần thời gian lưu cache cho bản ghi nhận từ upstream.
  - `local-ttl=<seconds>`: đặt TTL cho các bản ghi cục bộ từ `/etc/hosts` hoặc `host-record` ngoài `auth-zone` (mặc định là `0`).

## 2. Cách quan sát

Trước khi cấu hình, mọi truy vấn từ `client` tới `10.50.2.3` đều bị từ chối hoặc hết giờ vì chưa có `dnsmasq` nào chạy:

```sh
dig @10.50.2.3 api.corp.internal
```

Sau khi dựng xong, bạn có thể so sánh cờ trả lời giữa hai máy chủ:

- Hỏi trực tiếp `auth`: `dig +norec @10.50.12.2 api.corp.internal` → `flags: qr aa;` (chỉ có `aa`, không có `ra`).
- Hỏi qua `cache` lần đầu (cache miss, chuyển tiếp từ `auth`): `dig @10.50.2.3 api.corp.internal` → `flags: qr aa rd ra;` với TTL `45`.
- Hỏi qua `cache` từ lần thứ hai trở đi (cache hit, trả từ bộ nhớ đệm): `dig @10.50.2.3 api.corp.internal` → `flags: qr rd ra;` (không còn `aa`) với TTL giảm dần (`44`, `43`, ...).

## 3. Nhiệm vụ

1. Trên node **`auth`**, tạo tệp cấu hình `/srv/lab/auth/dnsmasq.conf` lắng nghe trên `10.50.12.2` với vai trò authoritative cho `corp.internal` (`auth-ttl=45`) và các bản ghi:
   - `ns1.corp.internal` → `10.50.12.2` (`A`)
   - `api.corp.internal` → `10.50.12.50` (`A`)
   - `mail.corp.internal` → `10.50.12.25` (`A`)
   - `portal.corp.internal` → `api.corp.internal` (`CNAME`)
   - `corp.internal` → `10 mail.corp.internal` (`MX`)
   Sau đó khởi động dịch vụ bằng `dnsmasq -C /srv/lab/auth/dnsmasq.conf` (nhớ đặt `user=root`, `pid-file=/srv/lab/auth/dnsmasq.pid`, `bind-interfaces`, `no-resolv`, `no-hosts`).

2. Trên node **`cache`**, tạo tệp cấu hình `/srv/lab/cache/dnsmasq.conf` lắng nghe trên `10.50.2.3`, chuyển tiếp miền `corp.internal` sang `10.50.12.2` (`server=/corp.internal/10.50.12.2`) và bật cache (`cache-size=200`), rồi khởi động `dnsmasq -C /srv/lab/cache/dnsmasq.conf`.

## 4. Cách tự kiểm tra

1. Trên `auth`, xác nhận cờ `aa` (`+norec` tắt yêu cầu đệ quy RD để hỏi trực tiếp thẩm quyền, `+noall +comments` chỉ in phần header chứa `flags`):

```sh
dig +norec +noall +comments @10.50.12.2 api.corp.internal
```

2. Trên `client`, truy vấn `A`, `CNAME`, `MX` qua `10.50.2.3` và kiểm tra TTL đếm ngược sau 1 giây (`+noall +answer` chỉ in phần `ANSWER SECTION`, `sleep 1` tạm dừng 1 giây giữa hai lần hỏi):

```sh
dig +noall +answer @10.50.2.3 api.corp.internal
sleep 1
dig +noall +answer @10.50.2.3 api.corp.internal
```

Bạn sẽ thấy TTL lần đầu là `45`, lần sau giảm xuống `44` (hoặc nhỏ hơn), chứng tỏ `cache` đang phục vụ từ bộ nhớ đệm.

## Nguồn

- `dnsmasq(8)` man page (các tùy chọn `auth-zone`, `auth-server`, `auth-ttl`, `server`, `cache-size`): https://thekelleys.org.uk/dnsmasq/docs/dnsmasq-man.html
- `dig(1)` man page (Debian bookworm, BIND 9.18): https://manpages.debian.org/bookworm/bind9-dnsutils/dig.1.en.html
- RFC 1034 — Domain Names - Concepts and Facilities (Authoritative vs. Caching Resolver): https://datatracker.ietf.org/doc/html/rfc1034
