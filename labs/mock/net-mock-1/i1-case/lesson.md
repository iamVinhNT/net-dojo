# Sự cố không truy cập được dịch vụ web qua cổng ngoài

## 1. Bối cảnh sự cố

`i1-client` (`198.51.100.2/27`) không truy cập được dịch vụ web qua địa chỉ ngoài `http://198.51.100.1/` trên `i1-gw`, dù `i1-gw` đã bật `net.ipv4.ip_forward=1` và dịch vụ web nội bộ đặt tại `i1-app` (`10.10.1.10/24`).

Khi gỡ lỗi sự cố chuyển tiếp cổng, cần kiểm tra đồng thời hai phía:

- **Trên máy chủ ứng dụng (`i1-app`)**: kiểm tra cổng TCP đang lắng nghe bằng `ss -tln` và cấu hình dịch vụ tại `/srv/lab/i1-app/nginx.conf`.
- **Trên gateway (`i1-gw`)**: kiểm tra toàn bộ quy tắc NAT và tường lửa bằng `nft list ruleset`, đồng thời đối chiếu bản ghi theo dõi kết nối bằng `conntrack -L`.

## 2. Cách quan sát

1. Từ `i1-client`, thử gửi yêu cầu HTTP:

```sh
curl -v -m 2 http://198.51.100.1/
```

2. Trên `i1-app`, kiểm tra socket đang lắng nghe:

```sh
ss -tln
```

3. Trên `i1-gw`, kiểm tra ruleset `nftables` và bảng `conntrack`:

```sh
nft list ruleset
conntrack -L -p tcp --dport 80
```

## 3. Nhiệm vụ

Tìm và sửa đúng cấu hình trên **`i1-gw`** để `i1-client` truy cập được `http://198.51.100.1/` và nhận phản hồi `i1-app-ok`.

*(Lưu ý: giữ nguyên cổng lắng nghe của dịch vụ trên `i1-app` và giữ nguyên chính sách `policy drop` cùng các luật `ct state` trong `table inet filter` trên `i1-gw`.)*

## 4. Cách tự kiểm tra

1. Từ `i1-client`, gọi lại `curl -s http://198.51.100.1/` và xác nhận nhận được `i1-app-ok`.
2. Trên `i1-gw`, chạy `conntrack -L -p tcp --dport 80` để xác nhận cặp địa chỉ trả lời xuất phát từ đúng IP và cổng của `i1-app`.

## Nguồn

- nftables wiki — Performing Network Address Translation (NAT): https://wiki.nftables.org/wiki-nftables/index.php/Performing_Network_Address_Translation_(NAT)
- conntrack-tools manual (`conntrack(8)`): https://manpages.debian.org/bookworm/conntrack/conntrack.8.en.html
- `ss(8)` man page: https://manpages.debian.org/bookworm/iproute2/ss.8.en.html
