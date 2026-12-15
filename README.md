# Net Dojo

Ứng dụng web chạy cục bộ để một người học mạng từ con số 0 đến mức DevOps. Người học làm lab trên sandbox thật: network namespace trong một container Docker, Docker-in-Docker và cluster kind. Mỗi lab có Check/Reset và lời giải; cuối khóa có bài thi thử dạng sự cố, có bấm giờ. Giao diện theo brand cá nhân Bạch Kim Hoàng Thổ.

## Trạng thái

Đã có khung mã (phase 3): API Fastify và web React chạy được, chưa có lab. Đã duyệt thiết kế (`docs/specs/2026-12-15-net-dojo-design.md`), PRD (`docs/PRD.md`) và kiến trúc (`docs/ARCHITECTURE.md`). Tiến độ ở `docs/STATUS.md`.

## Lộ trình học (dự kiến)

Cách debug → IP và subnet → Linux networking → NAT → TCP/UDP và công cụ quan sát → DNS → HTTP và TLS → firewall (nftables) → proxy và load balancer → VPN → mạng cloud (mô phỏng) → Docker networking → Kubernetes networking → thi thử sự cố.

## Nguồn

Một phần bài giảng dựa trên giáo trình "A to Z of Networking for DevOps" (ghi MIT trong README của nguồn), bản chép ở `sources/a-to-z-of-networking/`. Phần còn lại viết mới theo tài liệu chính thức.

## Chạy

Cần Node.js 24 và gitleaks (hook pre-commit dùng nó).

```sh
npm ci            # cài, đồng thời bật hook .githooks
npm run dev       # API http://127.0.0.1:4100, web http://127.0.0.1:5273
```

## Kiểm tra

```sh
bash scripts/verify.sh fast      # tài liệu, spec, typecheck, lint
bash scripts/verify.sh full      # thêm unit test, build, test tích hợp
```
