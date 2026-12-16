# Trạng thái dự án

Cập nhật: 2026-12-15 23:59 +0700. Lộ trình theo skill `new-project`.

| Phase | Trạng thái | Bằng chứng |
|---|---|---|
| 0. Ý tưởng → design | Xong | `docs/specs/2026-12-15-net-dojo-design.md`, người dùng duyệt 2026-12-15; `spec-lint` OK |
| Khung context cho agent | Xong | AGENTS.md, MAP.md, `context/`, `.agents/`, `scripts/`; xem kết quả verify bên dưới |
| 1. Requirements → `docs/PRD.md` | Xong, người dùng duyệt 2026-12-15 | `docs/PRD.md` v3 (v3 sửa AC6 theo D8), 35 AC; `spec-lint --root .` OK |
| 2. Architecture → `docs/ARCHITECTURE.md` | Xong, người dùng duyệt v4 2026-12-15 (review bảo mật vòng 3 PASS) | Spike S1–S3 và S1b `livrables/reports/2026-12-15-spikes-s1-s3.md`; người dùng chọn sandbox phương án 1, chấp nhận D8 và D11; review `livrables/reviews/2026-12-15-architecture-security-r3.md` |
| UI context (impeccable init) | Xong 2026-12-15 | `PRODUCT.md`; DESIGN.md chờ phase 3 |
| 3. Skeleton (chép từ Kube Dojo) | Xong 2026-12-16, commit `b3f2984` | Plan `docs/plans/2026-12-15-phase3-skeleton.md` (duyệt 2026-12-15); `verify.sh full` xem mục Verify phase 3 |
| 4. Tính năng theo thứ tự MVP | Giai đoạn A: wave 1, 2, 3 xong (checkpoint wave 3 qua); wave 4 xong (Task 12, 12b, 13–16 ACCEPT); tiếp theo checkpoint cuối giai đoạn A | `docs/plans/2026-12-16-phase4-stage-a.md` (duyệt 2026-12-16) |
| 5. Phát hành | Không áp dụng như sản phẩm công khai: app chỉ chạy cục bộ | — |

## Verify khung context (2026-12-15)

- `bash scripts/check-context.sh`: OK.
- `~/.agents/bin/verify-receipt run fast -- bash scripts/verify.sh fast`: PASSED (context check, spec-lint 1 spec OK).
- `verify.sh changed`: exit 1 đúng thiết kế, "NOT IMPLEMENTED YET: unit tests", vì chưa có mã.

## Verify phase 3 (2026-12-15)

- `npm ci` rồi `npm run build` từ cây sạch: exit 0; `npm audit`: 0 lỗ hổng.
- `verify-receipt run fast|changed|full -- bash scripts/verify.sh <tier>`: cả ba PASSED (74 unit test, 4 test tích hợp).
- Review vòng 1 (2026-12-16): correctness và security đều BLOCK (5 lỗi nhỏ), đã sửa (chi tiết trong `change-log/2026-12-15-2357-phase3-skeleton.md`); `npm run dev` thử trên cây chưa build: health qua proxy 200, Host lạ 403. Vòng 2 (2026-12-16): PASS, không còn lỗi chặn.

## Chờ người dùng

- Cho biết repo gốc của giáo trình nguồn (giấy phép, tác giả).

## Bước tiếp theo

Wave 1 của giai đoạn A xong (commit `782d90f`). Wave 2: Task 4, 5, 6 do worker Antigravity viết, ACCEPT sau review và đã merge vào `main` (`ffe5efc`, `70fe759`, `62e0bb6`, 2026-12-16; chưa push). Task 7 (runtime, tiến độ, POST routes, harness) ACCEPT sau 2 vòng review, merge 2026-12-16; checkpoint wave 2 bằng curl qua. Wave 3 (2026-12-16, worker Antigravity, lead review): Task 9 topology ACCEPT vòng 1, Task 8 terminal ACCEPT vòng 2 (vòng 1 security BLOCK: upgrade WebSocket giả làm sập API, lỗi có sẵn trong Kube Dojo `ce7085b`), Task 11a khung web ACCEPT vòng 1; đã merge (`cfa066c`, `1368f78`, `76f160c`; chưa push). Task 11b (Labs, LabDetail, Terminal, Topology) ACCEPT sau 2 vòng review và sửa nhỏ do lead tự kiểm theo quyết định của người dùng; merge `697ab43`. Checkpoint wave 3 bằng app thật qua (2026-12-16). Wave 4 (2026-12-16, worker Antigravity, lead review): Task 12 curriculum và coverage ACCEPT vòng 1 (`6dede5c`); Task 12b lab sysAdmin ACCEPT vòng 1, correctness và sandbox-isolation PASS, rủi ro người học đè namespace node trong lab sysAdmin được người dùng chấp nhận (D13) (`0b72055`); 10 lab module 0–3 ACCEPT sau review correctness và `lab-content-reviewer` (module 0 `f4352cb` 2 vòng, module 1 `3bc1800`, module 2 `23cb7da`, module 3 `98114a1` 2 vòng; báo cáo trong `livrables/reviews/`). Chưa push. Tiếp theo: checkpoint cuối giai đoạn A (`verify full`, AC34 chạy cùng Kube Dojo, review correctness, security, sandbox-isolation, UI) và các follow-up "Để sau" trong plan. Q1 giấy phép nguồn vẫn mở. Người dùng chọn 2026-12-16: phần nft của AC4 là khoảng trống bảo đảm bằng thiết kế (PRD v5). Follow-up đã biết: luật lint chưa thấy spread và options từ biến (`exec.ts` phải review tay); `DOCKER_HOST` mặc định cho kind (giai đoạn C).
