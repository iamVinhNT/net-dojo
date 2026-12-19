# Quyết định mở và điều chưa xác minh

Khi một mục được chốt: cập nhật file này và tài liệu liên quan trong cùng lượt.

| Mục | Trạng thái | Vì sao quan trọng | Ai quyết | Nêu ngày |
|---|---|---|---|---|
| Giấy phép và tác giả của giáo trình nguồn: README ghi MIT, không có file LICENSE, không có URL gốc | Chưa xác minh | Dùng lại văn bản cần thông báo giấy phép và tên tác giả | Người dùng (cho biết repo gốc) | 2026-12-15 |
| Người dùng đã dùng terminal Linux cơ bản được (design mục 9) | Giả định, chờ xác nhận | Nếu chưa thì thêm module shell trước module 0 | Người dùng | 2026-12-15 |
| Thước đo thành công: xong mọi module, thi thử sự cố đạt từ 70% (60 phút, 8 sự cố) | Đề xuất, chờ xác nhận | Quyết định số lab sự cố và engine thi | Người dùng | 2026-12-15 |
| Mốc commit Kube Dojo để chép | Đã chốt: `ce7085b` (`docs/ARCHITECTURE.md` D6) | Chép từ cây làm việc bẩn sẽ không truy được nguồn | Người dùng commit bên Kube Dojo | 2026-12-15 |
| Cổng API và web của Net Dojo | Đã chốt trong architecture (D4): 4100 và 5273 | Không trùng Kube Dojo (4000/5173) khi chạy cùng lúc | Phase 2 (architecture) | 2026-12-15 |
| Tập quyền của sandbox | Đã chốt 2026-12-15: người dùng chọn phương án 1 (`docs/ARCHITECTURE.md` D1); node-shell theo D11, node kind privileged theo D8 | Quyết định bất biến về quyền và lab tạo namespace ở module 2 | Người dùng | 2026-12-15 |
| Docker-in-Docker trên Docker 29, cgroup v2 | Đã xác minh 2026-12-15 (S2 đạt) | Module 11 | — | 2026-12-15 |
| kube-proxy `nftables` trên kind v0.33.0, node v1.37.0 | Đã xác minh 2026-12-15 (S3 đạt) | Bài module 12 | — | 2026-12-15 |
| Nạp image offline cho kind (vì `kind load docker-image` lỗi trên Docker 29) | Đề xuất D5 (`ctr images import`), chưa kiểm | AC7 offline cho module 12 | Phase 2 | 2026-12-15 |
| Antigravity có đọc `GEMINI.md` hay `AGENTS.md` của project không | Chưa xác minh | Nếu không đọc thì Antigravity làm việc mà không có quy tắc của repo | Kiểm khi giao việc đầu tiên cho Antigravity | 2026-12-15 |
| Image `envoyproxy/ratelimit` của Envoy Gateway chưa ghim digest | Chấp nhận 2026-12-19 (`docs/ARCHITECTURE.md`, ghi nhận 2026-12-19): app không bật rate limit | Bật rate limit mà không ghim thì lab k8s kéo image từ Internet, phá AC offline | Lead, khi có lab cần rate limit | 2026-12-19 |
| Đẩy repo lên remote (GitHub hay nơi khác) | Chưa quyết | Hành động ra ngoài | Người dùng | 2026-12-15 |
