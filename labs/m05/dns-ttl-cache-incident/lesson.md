# Sự cố phân giải sai IP cũ sau khi cập nhật bản ghi DNS

## 1. Bối cảnh sự cố

Dịch vụ `web.svc.internal` vừa được chuyển sang máy chủ mới có địa chỉ `10.50.13.22` và máy chủ DNS gốc (`auth`, `10.50.13.2`) đã được cập nhật với `auth-ttl=30` (30 giây). Tuy nhiên, sau hơn vài phút, `client` (`10.50.3.10`) khi hỏi qua `resolver` (`10.50.3.3`) vẫn liên tục nhận về địa chỉ cũ `10.50.13.21`.

Khi xử lý sự cố liên quan đến TTL và bộ nhớ đệm DNS, quy trình kiểm tra gồm ba bước:

1. **Đối chiếu trực tiếp với máy chủ authoritative**: đứng từ `resolver` (nơi kết nối được tới `10.50.13.2`), dùng `dig @10.50.13.2 web.svc.internal` để xác nhận máy chủ gốc đang trả về IP nào và TTL gốc là bao nhiêu.
2. **Quan sát TTL và log trên resolver**: so sánh TTL mà `client` nhận được từ `resolver` với TTL của `auth`; xem log truy vấn (`/srv/lab/resolver/dns.log`) để biết `resolver` có thực sự chuyển tiếp truy vấn lên `auth` hay đang trả từ cache (`cached ...`).
3. **Kiểm tra cấu hình và cơ chế nạp lại của `dnsmasq`**: đọc kỹ tệp cấu hình `/srv/lab/resolver/dnsmasq.conf`. Lưu ý rằng tín hiệu `kill -HUP` (`SIGHUP`) chỉ **xả bộ nhớ đệm** của `dnsmasq` chứ **không đọc lại tệp cấu hình** — nếu cần thay đổi tùy chọn trong `.conf`, bạn phải khởi động lại tiến trình `dnsmasq`.

## 2. Cách quan sát

1. Trên `client`, truy vấn `web.svc.internal` qua `resolver`:

```sh
dig +noall +answer @10.50.3.3 web.svc.internal
```

Quan sát địa chỉ IP trả về và cột **TTL** đứng ngay trước `IN A`.

2. Trên `resolver`, đối chiếu câu trả lời trực tiếp từ máy chủ authoritative `10.50.13.2`, xem log truy vấn (`tail -n 20` in 20 dòng cuối của tệp) và tệp cấu hình:

```sh
dig +noall +answer @10.50.13.2 web.svc.internal
tail -n 20 /srv/lab/resolver/dns.log
cat /srv/lab/resolver/dnsmasq.conf
```

## 3. Nhiệm vụ

Tìm và khắc phục nguyên nhân trên **`resolver`** sao cho:

1. `client` phân giải `web.svc.internal` qua `10.50.3.3` nhận được đúng địa chỉ mới `10.50.13.22`.
2. `resolver` tôn trọng đúng TTL `30` giây từ máy chủ authoritative (không ghi đè TTL quá dài).
3. Cơ chế cache trên `resolver` vẫn được giữ bật (`cache-size > 0`, không đặt `cache-size=0`).

*(Lưu ý: không sửa cấu hình trên `auth`.)*

## 4. Cách tự kiểm tra

Trên `client`, chạy hai lần truy vấn cách nhau 1 giây:

```sh
dig +noall +answer @10.50.3.3 web.svc.internal
sleep 1
dig +noall +answer @10.50.3.3 web.svc.internal
```

Kết quả mong đợi: bản ghi trả về là `10.50.13.22` với TTL lần đầu `30` và lần sau giảm xuống `29` (hoặc nhỏ hơn).

## Nguồn

- `dnsmasq(8)` man page (các tùy chọn `cache-size`, `min-cache-ttl` và xử lý tín hiệu `SIGHUP`): https://thekelleys.org.uk/dnsmasq/docs/dnsmasq-man.html
- `dig(1)` man page: https://bind9.readthedocs.io/en/latest/manpages.html#dig-dns-lookup-utility
- RFC 2181 — Clarifications to the DNS Specification (mục TTL và caching): https://datatracker.ietf.org/doc/html/rfc2181
