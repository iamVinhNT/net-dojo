# Sự cố dịch vụ ứng dụng không gọi được máy chủ dữ liệu

## 1. Bối cảnh sự cố

`i5-client` (`10.50.1.10/24`) truy cập bình thường tới dịch vụ HTTP trên `i5-app` (`10.50.1.1:80`). Tuy nhiên, khi `i5-app` (`10.50.2.1/24`) gọi sang các cổng dịch vụ trên `i5-db` (`10.50.2.20:8080` và `8081`), yêu cầu luôn bị hết thời gian chờ (timeout).

## 2. Cách quan sát

1. Từ `i5-client`, xác nhận dịch vụ trên `i5-app` vẫn phản hồi:

```sh
curl -m 2 http://10.50.1.1/
```

2. Từ `i5-app`, thử gọi sang `i5-db`:

```sh
curl -m 2 http://10.50.2.20:8080/
```

3. Bắt gói tin trên giao diện `eth1` của `i5-app` hoặc `eth0` của `i5-db` bằng `tcpdump -ni eth1`, đồng thời kiểm tra cấu hình tường lửa và bảng theo dõi kết nối trên `i5-app`:

```sh
nft -a list ruleset
conntrack -L
```

## 3. Nhiệm vụ

Tìm và khắc phục nguyên nhân khiến `i5-app` không thể kết nối tới các cổng dịch vụ trên `i5-db`.

*(Lưu ý: giữ nguyên chính sách mặc định `policy drop` trên `i5-app` và đảm bảo cổng `9000` trên `i5-app` vẫn bị chặn đối với `i5-client`.)*

## 4. Cách tự kiểm tra

1. Trên `i5-app`, kiểm tra cả hai cổng của `i5-db` đều trả về HTTP `200`:

```sh
curl -s http://10.50.2.20:8080/
curl -s http://10.50.2.20:8081/
```

2. Trên `i5-client`, xác nhận cổng `80` vẫn trả `app-ok` và cổng `9000` vẫn bị timeout:

```sh
curl -s http://10.50.1.1/
nc -zv -w2 10.50.1.1 9000
```

## Nguồn

- nftables wiki — Simple ruleset for a workstation: https://wiki.nftables.org/wiki-nftables/index.php/Simple_ruleset_for_a_workstation
- nftables wiki — Matching connection tracking stateful information: https://wiki.nftables.org/wiki-nftables/index.php/Matching_connection_tracking_stateful_information
- `nft(8)` man page: https://manpages.debian.org/bookworm/nftables/nft.8.en.html
