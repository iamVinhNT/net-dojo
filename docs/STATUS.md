# Trạng thái dự án

Cập nhật: 2026-12-15 23:59 +0700. Lộ trình theo skill `new-project`.

| Phase | Trạng thái | Bằng chứng |
|---|---|---|
| 0. Ý tưởng → design | Xong | `docs/specs/2026-12-15-net-dojo-design.md`, người dùng duyệt 2026-12-15; `spec-lint` OK |
| Khung context cho agent | Xong | AGENTS.md, MAP.md, `context/`, `.agents/`, `scripts/`; xem kết quả verify bên dưới |
| 1. Requirements → `docs/PRD.md` | Xong, người dùng duyệt 2026-12-15 | `docs/PRD.md` v3 (v3 sửa AC6 theo D8), 35 AC; `spec-lint --root .` OK |
| 2. Architecture → `docs/ARCHITECTURE.md` | Xong, người dùng duyệt v4 2026-12-15 (review bảo mật vòng 3 PASS) | Spike S1–S3 và S1b `livrables/reports/2026-12-15-spikes-s1-s3.md`; người dùng chọn sandbox phương án 1, chấp nhận D8 và D11; review `livrables/reviews/2026-12-15-architecture-security-r3.md` |
| UI context (impeccable init) | Xong 2026-12-15 | `PRODUCT.md`; DESIGN.md chờ phase 3 |
| 3. Skeleton (chép từ Kube Dojo) | Đang làm | Plan `docs/plans/2026-12-15-phase3-skeleton.md` người dùng duyệt 2026-12-15; mốc chép Kube Dojo `ce7085b` (D6) |
| 4. Tính năng theo thứ tự MVP | Chưa | — |
| 5. Phát hành | Không áp dụng như sản phẩm công khai: app chỉ chạy cục bộ | — |

## Verify khung context (2026-12-15)

- `bash scripts/check-context.sh`: OK.
- `~/.agents/bin/verify-receipt run fast -- bash scripts/verify.sh fast`: PASSED (context check, spec-lint 1 spec OK).
- `verify.sh changed`: exit 1 đúng thiết kế, "NOT IMPLEMENTED YET: unit tests", vì chưa có mã.

## Chờ người dùng

- Cho biết repo gốc của giáo trình nguồn (giấy phép, tác giả).

## Bước tiếp theo

Phase 3: làm task 1–10 của plan skeleton, cổng là `verify.sh full`.
