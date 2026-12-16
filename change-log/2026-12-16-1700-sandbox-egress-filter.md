# Bộ lọc egress cho sandbox (chặn macvlan/ipvlan qua netns gốc)

Ngày: 2026-12-16 17:00
Loại: Security
Tác giả: worker (Task H5)

## Tóm tắt
Đặt bộ lọc `nftables` trong netns gốc của container sandbox ngay sau `docker run` và trước khi dựng topology (AC19, D14). Kết hợp `meta skuid 0 meta mark set 0x1` ở `ip output`, đánh dấu ở `arp output`, và `netdev egress` trên `eth0` (`policy drop`, kiểm `meta mark == 0x1`, MAC và IPv4 của chính container) để chặn người học dùng `macvlan` hoặc `ipvlan` (`l2`/`l3`/`l3s`) qua `link-netnsid 0` ra bridge của host, trong khi `ttyd` ở netns gốc vẫn hoạt động bình thường.

## File
- `apps/api/src/env/egress-filter.ts`: lấy MAC/IPv4 từ `docker inspect` (đã validate), dựng ruleset nftables và nạp qua `/usr/sbin/nft -f -`.
- `apps/api/src/env/sandbox.ts`: gọi `installEgressFilter(containerName, networkName)` trong `startSandbox` sau khi chạy container và trước `buildTopology`.
- `apps/api/test/egress-filter.test.ts`: unit test cho validate JSON, dựng ruleset, và lỗi `installEgressFilter` làm hỏng `startSandbox` kèm dọn container.
- `apps/api/test/env-sandbox.test.ts`: cập nhật fake docker runner cho lệnh `inspect` mới của `installEgressFilter`.
- `tests/int/sandbox-egress.int.test.ts`: probe tích hợp chứng minh `macvlan` và `ipvlan l2` ping được gateway khi chưa có bộ lọc, bị chặn sau khi nạp bộ lọc (kể cả `ipvlan l2`/`l3` giả mạo IP container), người học không đọc/xóa được bảng `nft` gốc, và `ttyd` vẫn truy cập được qua HTTP.
- `docs/ARCHITECTURE.md`: thêm dòng bảng mối đe dọa và quyết định D14 (v4.7).

## Tác động
Mỗi lần dựng sandbox có thêm bước nạp bộ lọc egress trong netns gốc của container; nếu nạp thất bại thì `startSandbox` xóa container và báo lỗi. Không đổi danh sách cap D12 hay cấu trúc topology của lab.

## Kiểm chứng
- `npx vitest related --run apps/api/src/env/egress-filter.ts apps/api/src/env/sandbox.ts`
- `npm run typecheck && npm run lint`
- `flock /var/tmp/net-dojo-int.lock npm run test:int -- sandbox-egress terminal labs`
- `flock /var/tmp/net-dojo-int.lock ~/.agents/bin/verify-receipt run full -- bash scripts/verify.sh full`
