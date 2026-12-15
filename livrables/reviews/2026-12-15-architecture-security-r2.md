Status: awaiting user decision
Author: reviewer subagent (Claude), round 2 (final), purpose: security/isolation
Basis: docs/ARCHITECTURE.md v2; AGENTS.md; docs/PRD.md AC4-AC7, AC16, AC17, AC19, AC27, AC33, AC35; livrables/reviews/2026-12-15-architecture-security-r1.md

# Review bảo mật kiến trúc, vòng 2

Verdict: BLOCK. Đây là vòng cuối, nên chuyển cho người dùng quyết, không mở vòng sửa thứ ba. Review chỉ trên tài liệu, không chạy container.

## Phát hiện chặn ở vòng 1

- B1: đã xử lý (D7, network `net-dojo-kind`).
- B2: đã xử lý ở phía tài liệu, chờ người dùng quyết D8 (sửa AC6 cho node kind privileged).
- B3: chưa kín, xem N1.

## Phát hiện mới chặn

N1, mức cao, `docs/ARCHITECTURE.md` mục "Sandbox mạng".

- **Vấn đề:** `/etc/netns` là tmpfs người học ghi được. Bước 1 của node-shell, `ip netns exec <node>`, chạy với đủ quyền. iproute2 bind mọi file trong `/etc/netns/<node>/` đè lên `/etc/<cùng tên>`. Vì vậy các chương trình chạy sau đó (bind `/proc/sys/net`, rồi `capsh`) khởi động với `SYS_ADMIN` và một `/etc` do người học kiểm soát. Cách bỏ cap của B3 bị vô hiệu.
- **Kịch bản:**
  1. Người học tạo libc giả trong memfd, nên tmpfs `noexec` không chặn được.
  2. Ghi `/etc/netns/<node>/ld.so.cache` trỏ `libc.so.6` vào memfd đó.
  3. Mở terminal hoặc bấm Check. Binary kế tiếp nạp libc giả trước khi bỏ cap, và người học có shell với `SYS_ADMIN`.
- **Đề xuất sửa:**
  - Bỏ `/etc/netns` khỏi danh sách tmpfs.
  - Thay `ip netns exec` bằng `nsenter --net=/run/netns/<node>` ở node-shell và mọi lệnh của API.
  - Lab cần `resolv.conf` riêng thì node-shell chỉ bind đúng `/srv/lab/<node>/resolv.conf` lên `/etc/resolv.conf`.
  - Thêm test ở phase 4: một file thả vào `/etc/netns/<node>/` không ảnh hưởng phiên sau.

## Không chặn

- Rootfs chỉ đọc và tmpfs chưa chạy thử trong container. Đây là nghĩa vụ test của phase 4. Test phải gồm N1, và phải chứng minh bind rw `/proc/sys/net` vẫn chạy khi rootfs là chỉ đọc.
- F-a: sửa dòng bất biến về privileged trong AGENTS.md cùng lúc với AC6, sau khi người dùng quyết D8.
- F-b: thêm `--read-only` và danh sách tmpfs vào chữ của AC6.
- F-c: nói rõ ai khởi động dịch vụ dùng cấu hình ở `/srv/lab/<node>/`. Nếu API khởi động với đủ quyền thì cấu hình do người học viết có thể chạy lệnh (`wg-quick` `PostUp`, `haproxy` `external-check`). Cần khởi động qua node-shell đã bỏ cap.
- F-d: workstation mount `.data/kubeconfig` read-only. Cần ghi ngoại lệ này trong AC6 hoặc giới hạn AC6 chỉ cho sandbox.
- F-e: giữ test `unshare -Urm` và `--cap-drop ALL` cùng `no-new-privileges` ở phase 4.
