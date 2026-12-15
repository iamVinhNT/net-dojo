Status: done, verdict PASS
Author: reviewer subagent (Claude), round 3 (vòng bổ sung người dùng duyệt 2026-12-15), purpose: security/isolation
Basis: docs/ARCHITECTURE.md v3; docs/PRD.md v3 AC6; AGENTS.md; livrables/reviews/2026-12-15-architecture-security-r2.md; S1b trong livrables/reports/2026-12-15-spikes-s1-s3.md

# Review bảo mật kiến trúc, vòng 3

Verdict: PASS. Review chỉ trên tài liệu, không chạy container. Các nhận định về hành vi kernel là suy luận, chưa kiểm chứng.

## Kết quả

- N1: đóng. Rootfs chỉ đọc, không có `/etc/netns`, không dùng `ip netns exec`, chỉ bind `resolv.conf` theo node; S1b xác nhận.
- `ip -n` khi không có `/etc/netns`: `bind_etc()` trả về im lặng, không bind gì.
- Mã chạy đủ cap trước bước bỏ cap chỉ chạy binary trên rootfs chỉ đọc bằng đường dẫn tuyệt đối; nguồn duy nhất người học ghi được là đường dẫn `resolv.conf`, và mount không đọc nội dung file.
- PRD AC6 v3 và `AGENTS.md` khớp D8, D11. F-a, F-b, F-c, F-d đã xử lý. F-e để phase 4.
- Các hướng đã thử phá mà không thấy lỗ: biến môi trường, đua `-f`/`-L` ở `resolv.conf`, ptrace và `/proc/<pid>` của ttyd, thay `/run/netns/<node>`, `unshare -Urm` rồi remount `/proc/sys`.

## Follow-up và cách xử lý (Lead, ARCHITECTURE v4)

1. Setup `sysctl` của API sẽ lỗi EROFS vì `/proc/sys` chỉ đọc → bước sysctl chạy qua `node-shell`. Đã sửa.
2. Thêm probe cho phase 4: `unshare -Urmpf` rồi `mount -t proc`; `/proc/<pid>/environ` và `/proc/<pid>/mem` của ttyd; đua symlink `resolv.conf`; symlink đặt sẵn khi API ghi `/srv/lab`; shell node A mở `/run/netns/<B>` → đã thêm vào bảng AC coverage; file lab ghi qua node-shell. Đã sửa.
3. `nsenter` không mount lại `/sys` → ghi chú trong ARCHITECTURE, bài giảng và check dùng `ip`. Đã sửa.
4. Tên node bắt đầu bằng `sw-` → loader cấm. Đã sửa.
5. Tài liệu lệch: `docs/STATUS.md` (đã sửa); `.agents/agents/sandbox-isolation-reviewer.md` (đã sửa theo D8); `docs/specs/2026-12-15-net-dojo-design.md` dòng 119 còn `ip netns exec` → design đã duyệt, chờ người dùng quyết có thêm ghi chú đính chính.
6. Chữ trong bảng mối đe dọa về S1b dễ hiểu nhầm → đã sửa.
