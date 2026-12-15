Status: approved (findings accepted; fixes in docs/ARCHITECTURE.md v2)
Author: reviewer subagent (Claude), round 1, purpose: security/isolation
Basis: docs/ARCHITECTURE.md v1; docs/PRD.md AC4, AC5, AC6, AC7, AC16, AC17, AC19, AC27, AC33, AC35; AGENTS.md; livrables/reports/2026-12-15-spikes-s1-s3.md

# Review bảo mật kiến trúc, vòng 1

Verdict: BLOCK. Review chỉ trên tài liệu; reviewer không tạo container.

## Phát hiện chặn và cách xử lý

| Id | Phát hiện | Xử lý trong v2 |
|---|---|---|
| B1 | Workstation và kind dùng chung network Docker `kind` không có tiền tố: app tạo network ngoài `net-dojo-*` (AC5, AC4), và workstation thấy cluster của Kube Dojo | D7: network `net-dojo-kind` qua `KIND_EXPERIMENTAL_DOCKER_NETWORK` (có trong kind v0.33.0, đã kiểm bằng `strings`) |
| B2 | Node kind luôn privileged nên AC6 ("chỉ dind privileged") không thể đạt | D8: đề xuất sửa AC6, chờ người dùng |
| B3 | Rootfs sandbox ghi được: shell đã bỏ `SYS_ADMIN` ghi đè `/usr/local/bin/ip`, API chạy lại với đủ quyền, tức vô hiệu việc bỏ cap; còn làm được Check pass giả | D9: `--read-only`, tmpfs `noexec`, cấu hình lab ở `/srv/lab/`, API gọi binary bằng đường dẫn tuyệt đối |

## Follow-up và cách xử lý

| Id | Phát hiện | Xử lý |
|---|---|---|
| F1 | Seccomp dựng theo cap lúc tạo container; chưa thử `unshare -Urm` trong shell đã bỏ cap | Thêm test ở phase 4 (bảng threat) |
| F2 | Cân nhắc `--cap-drop ALL` + `no-new-privileges` | Phase 4 thử (bảng threat) |
| F3 | `kubectl debug node` cho root trên node kind | Ghi vào D8, chờ người dùng chấp nhận |
| F4 | AC7: cách cắt mạng chưa rõ; dind chưa có đường nạp image offline | `net-dojo-net --internal`; bước nạp image vào cache dind |
| F5 | Credential ttyd nằm trong argv; ttyd bind mọi interface | ttyd `-i <IP container>`, credential ngẫu nhiên 128 bit mỗi phiên; chấp nhận việc lộ argv với máy một người dùng |
| F6 | dind (Alpine) không có ttyd | `docker cp` bản ttyd tĩnh đã ghim sha256 |
| F7 | Reset dind dùng `prune` | Chỉ chạy qua `docker exec net-dojo-dind`; runner host cấm `prune` |
| F8 | AGENTS.md thiếu bất biến về `~/.kube/config` | Thêm vào AGENTS.md |
| F9 | Tên bridge có thể trùng `eth0`/`lo` ở namespace gốc | D10: bridge ở namespace ẩn `sw-<tên>`, cấm tên của namespace gốc |
| F10 | node-shell nên tự kiểm tên và đóng fd thừa | Thêm vào mô tả node-shell |
| F11 | Vite dev server chưa có chống DNS rebinding | `server.host`, `allowedHosts` (bảng threat) |
