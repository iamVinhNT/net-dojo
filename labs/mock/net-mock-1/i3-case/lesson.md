# Sự cố không phân giải được tên miền nội bộ qua resolver

## 1. Bối cảnh sự cố

`i3-client` (`10.30.1.10/24`) không phân giải được tên miền `api.app.internal` khi truy vấn qua resolver cục bộ `i3-resolver` (`10.30.1.3`). Trong khi đó, máy chủ authoritative `i3-auth` (`10.30.2.2`) quản lý vùng `app.internal` vẫn đang hoạt động.

Khi gỡ lỗi DNS theo chuỗi chuyển tiếp, cần kiểm tra lần lượt từng chặng:

- **Từ client tới resolver**: kiểm tra xem resolver trả về lỗi gì (`SERVFAIL`, `REFUSED`, hay hết thời gian chờ `timed out`).
- **Từ resolver tới authoritative**: truy vấn trực tiếp máy chủ authoritative để tách biệt lỗi ở resolver hay lỗi ở nguồn dữ liệu.
- **Cấu hình và log của `dnsmasq`**: kiểm tra tệp `/srv/lab/i3-resolver/dnsmasq.conf` và nhật ký `/srv/lab/i3-resolver/dns.log`.

## 2. Cách quan sát

1. Trên `i3-client`, thử truy vấn qua resolver:

```sh
dig +time=2 +tries=1 @10.30.1.3 api.app.internal
```

2. Trên `i3-resolver`, kiểm tra truy vấn trực tiếp tới `i3-auth` và xem cấu hình, log:

```sh
dig +time=2 +tries=1 @10.30.2.2 api.app.internal
cat /srv/lab/i3-resolver/dnsmasq.conf
tail -n 20 /srv/lab/i3-resolver/dns.log
```

## 3. Nhiệm vụ

Tìm và sửa lỗi cấu hình trên **`i3-resolver`** để `i3-client` phân giải được toàn bộ vùng `app.internal` qua `10.30.1.3`.

*(Lưu ý: khi khởi động lại `dnsmasq`, chỉ dừng đúng tiến trình của node bằng `/srv/lab/i3-resolver/dnsmasq.pid`, không dùng `pkill` hay `killall`.)*

## 4. Cách tự kiểm tra

1. Trên `i3-client`, chạy:

```sh
dig +short @10.30.1.3 api.app.internal
dig +short @10.30.1.3 db.app.internal
```

Kết quả mong đợi lần lượt là `10.30.2.50` và `10.30.2.60`.

## Nguồn

- dnsmasq manual (`dnsmasq(8)`): https://thekelleys.org.uk/dnsmasq/docs/dnsmasq-man.html
- BIND 9 `dig(1)` manual: https://bind9.readthedocs.io/en/latest/manpages.html#dig-dns-lookup-utility
