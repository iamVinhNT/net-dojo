# Trạng thái dự án

Cập nhật: 2026-12-15 21:50 +0700. Lộ trình theo skill `new-project`.

| Phase | Trạng thái | Bằng chứng |
|---|---|---|
| 0. Ý tưởng → design | Xong | `docs/specs/2026-12-15-net-dojo-design.md`, người dùng duyệt 2026-12-15; `spec-lint` OK |
| Khung context cho agent | Xong | AGENTS.md, MAP.md, `context/`, `.agents/`, `scripts/`; xem kết quả verify bên dưới |
| 1. Requirements → `docs/PRD.md` | Xong, người dùng duyệt 2026-12-15 | `docs/PRD.md` v1, 35 AC; `spec-lint --root .` OK |
| 2. Architecture → `docs/ARCHITECTURE.md` | v2, chờ người dùng quyết D8 và N1 (review vòng 2 BLOCK) | Spike S1–S3 `livrables/reports/2026-12-15-spikes-s1-s3.md`; người dùng chọn sandbox phương án 1; `docs/ARCHITECTURE.md` v1 |
| 3. Skeleton (chép từ Kube Dojo) | Chưa | git đã init, chưa commit |
| 4. Tính năng theo thứ tự MVP | Chưa | — |
| 5. Phát hành | Không áp dụng như sản phẩm công khai: app chỉ chạy cục bộ | — |

## Verify khung context (2026-12-15)

- `bash scripts/check-context.sh`: OK.
- `~/.agents/bin/verify-receipt run fast -- bash scripts/verify.sh fast`: PASSED (context check, spec-lint 1 spec OK).
- `verify.sh changed`: exit 1 đúng thiết kế, "NOT IMPLEMENTED YET: unit tests", vì chưa có mã.

## Chờ người dùng

- Quyết D8 (node kind privileged, sửa AC6) và N1 (`livrables/reviews/2026-12-15-architecture-security-r2.md`), rồi duyệt `docs/ARCHITECTURE.md`.
- Cho biết repo gốc của giáo trình nguồn (giấy phép, tác giả).

## Bước tiếp theo

Người dùng duyệt `docs/ARCHITECTURE.md`. Sau đó phase 3: skeleton chép từ Kube Dojo (cần mốc commit sạch, D6).
