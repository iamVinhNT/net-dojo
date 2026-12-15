# Net Dojo

Ứng dụng web chạy cục bộ để một người học mạng từ con số 0 đến mức DevOps. Người học làm lab trên sandbox thật: network namespace trong một container Docker, Docker-in-Docker và cluster kind. Mỗi lab có Check/Reset và lời giải; cuối khóa có bài thi thử dạng sự cố, có bấm giờ. Giao diện theo brand cá nhân Bạch Kim Hoàng Thổ.

## Trạng thái

Chưa có mã. Đã duyệt thiết kế (`docs/specs/2026-12-15-net-dojo-design.md`) và PRD (`docs/PRD.md`). Kiến trúc (`docs/ARCHITECTURE.md`) đang chờ duyệt. Tiến độ ở `docs/STATUS.md`.

## Lộ trình học (dự kiến)

Cách debug → IP và subnet → Linux networking → NAT → TCP/UDP và công cụ quan sát → DNS → HTTP và TLS → firewall (nftables) → proxy và load balancer → VPN → mạng cloud (mô phỏng) → Docker networking → Kubernetes networking → thi thử sự cố.

## Nguồn

Một phần bài giảng dựa trên giáo trình "A to Z of Networking for DevOps" (ghi MIT trong README của nguồn), bản chép ở `sources/a-to-z-of-networking/`. Phần còn lại viết mới theo tài liệu chính thức.

## Kiểm tra tài liệu

```sh
bash scripts/check-context.sh
bash scripts/verify.sh fast
```
