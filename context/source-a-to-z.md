# Giáo trình nguồn "A to Z of Networking for DevOps"

Bản chép ở `sources/a-to-z-of-networking/`: 11 module, mỗi module một `README.md`, tổng khoảng 7.700 dòng. Không có bài tập, quiz hay lab. Chỉ có lệnh mẫu và mục Troubleshooting.

## Giấy phép

README ghi "MIT License". Thư mục tải về không có file LICENSE, không có URL gốc, không có tên tác giả. Trước khi đưa văn bản dùng lại vào bài giảng phải tìm repo gốc, lấy thông báo giấy phép và tên tác giả (xem `open-decisions.md`).

## Lỗi đã thấy (không chép nguyên văn)

- `02-tcp-ip/README.md`, khoảng dòng 35: mô tả TCP chỉ gửi gói tiếp theo sau khi nhận ACK. Đó là stop-and-wait. TCP dùng cửa sổ trượt và ACK tích lũy.
- `11-kubernetes-networking/README.md`, khoảng dòng 337: kube-proxy iptables mode "Random distribution (stateless)". Sai: conntrack giữ một kết nối ở một endpoint. Ba xác suất 33% trong ví dụ cũng không phải cách iptables viết rule (thực tế là 1/3, 1/2, rồi phần còn lại).

## Nội dung lỗi thời (theo hiểu biết của Claude, kiểm lại nguồn chính khi viết bài)

- Weave Net được giới thiệu như một CNI đang dùng. Weaveworks đã đóng cửa năm 2024.
- ingress-nginx được gọi là "most popular". Dự án đã thông báo ngừng phát triển; Kube Dojo ghi nhận từ 3/2026 (blog kubernetes.io 2025-11-11, 2026-01-29).
- IPVS được trình bày là lựa chọn tốt hơn. Hướng hiện tại là kube-proxy `nftables`.
- Phân lớp IPv4 A/B/C được dạy như kiến thức chính. Chỉ nên giữ làm lịch sử.

## Độ phủ theo lộ trình Net Dojo

Đánh giá bằng mục lục và đếm từ khóa (2026-12-15). Chưa đọc hết từng dòng.

| Module nguồn | Dùng lại | Ghi chú |
|---|---|---|
| 01 IP | Nhiều | Thiếu ARP, DHCP, default gateway, IPv6 thực hành |
| 02 TCP/IP | Một nửa | Sửa đoạn ACK; thiếu `ss`, `tcpdump`, conntrack (0 lần) |
| 03 DNS | Nhiều | Thiếu `resolv.conf`, systemd-resolved, CoreDNS, `ndots` |
| 04 HTTP/HTTPS | Nhiều | Thiếu chuỗi chứng chỉ, tự dựng CA, mTLS |
| 05 LB, 08 Proxy | Một nửa | Lặp nhau (502, cache, header); thiếu timeout, keep-alive, PROXY protocol |
| 06 Firewall | Một nửa | Không có nftables; bỏ phần AWS CLI |
| 07 VPN | Ít | Dài, lặp split tunneling, nhiều phần cloud; giữ WireGuard, SSH tunnel, MTU |
| 09 CDN | Ít | Chủ yếu là cấu hình nhà cung cấp và chi phí; chỉ giữ khái niệm |
| 10 Docker | Nhiều | Có veth; thiếu xem rule NAT do Docker tạo |
| 11 Kubernetes | Ít | Thiếu Gateway API, kube-proxy nftables, CoreDNS |

Hoàn toàn không có: Linux networking (`ip netns`, `ip route`, bridge, NAT), phương pháp debug theo tầng, mạng cloud ở mức khái niệm. Phần này viết mới.

Ước lượng: khoảng 40–50% nội dung nguồn dùng lại được sau khi sửa. Tính trên toàn bộ bài giảng của Net Dojo, phần này chiếm khoảng 25–30%.

Sources: `sources/a-to-z-of-networking/`; trao đổi với người dùng 2026-12-15. Checked: 2026-12-15.
