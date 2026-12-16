# Bộ lọc egress cho sandbox (chặn macvlan/ipvlan qua netns gốc)

Ngày: 2026-12-16 17:00 (cập nhật review vòng 1: 19:30)
Loại: Security
Tác giả: worker (Task H5)

## Tóm tắt
Đặt bộ lọc `nftables` trong netns gốc của container sandbox ngay sau `docker run` và trước khi dựng topology (AC19, D14). Bỏ `table ip sandbox_mark` (vì `macvlan` không xóa `skb->mark` khi qua netns); dùng `meta skuid 0` trực tiếp trong `netdev egress` trên `eth0` cho IPv4 và dùng mark ngẫu nhiên 32-bit mỗi lần Start cho `arp output` (`policy drop` chặn luôn IPv6).

## File
- `apps/api/src/env/egress-filter.ts`: lấy MAC/IPv4 từ `docker container inspect` (đã validate), sinh mark ARP ngẫu nhiên 32-bit, dựng ruleset nftables và nạp qua `/usr/sbin/nft -f -`.
- `apps/api/src/env/sandbox.ts`: gọi `installEgressFilter(containerName, networkName)` trong `startSandbox` sau khi chạy container và trước `buildTopology`.
- `apps/api/test/egress-filter.test.ts`: unit test cho validate JSON, dựng ruleset (không có `sandbox_mark`, có `skuid 0` và mark ARP ngẫu nhiên), và lỗi `installEgressFilter` làm hỏng `startSandbox`.
- `apps/api/test/env-sandbox.test.ts`: cập nhật fake docker runner cho lệnh `container inspect` mới của `installEgressFilter`.
- `tests/int/sandbox-egress.int.test.ts`: probe tích hợp chứng minh cả 5 đường (`macvlan bridge`, `macvlan passthru + self-mark`, `ipvlan l2` IP tự do, `ipvlan l2` giả IP, `ipvlan l3` giả IP) ping được gateway khi chưa có bộ lọc, bị chặn (100% packet loss) sau khi nạp bộ lọc, người học không thấy/xóa được bảng `nft` gốc, và `ttyd` vẫn truy cập được qua HTTP trước/sau probe.
- `docs/ARCHITECTURE.md`: cập nhật dòng bảng mối đe dọa và quyết định D14 (kèm danh sách rủi ro còn lại).

## Tác động
Mỗi lần dựng sandbox có thêm bước nạp bộ lọc egress trong netns gốc của container; nếu nạp thất bại thì `startSandbox` xóa container và báo lỗi. Không đổi danh sách cap D12 hay cấu trúc topology của lab.

## Kiểm chứng
- `npx vitest related --run apps/api/src/env/egress-filter.ts apps/api/src/env/sandbox.ts`
- `npm run typecheck && npm run lint`
- `flock /var/tmp/net-dojo-int.lock npm run test:int -- sandbox-egress terminal labs`
- `flock /var/tmp/net-dojo-int.lock ~/.agents/bin/verify-receipt run full -- bash scripts/verify.sh full`
