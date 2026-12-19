# Trạng thái dự án

Cập nhật: 2026-12-19 19:25 +0700. Lộ trình theo skill `new-project`.

| Phase | Trạng thái | Bằng chứng |
|---|---|---|
| 0. Ý tưởng → design | Xong | `docs/specs/2026-12-15-net-dojo-design.md`, người dùng duyệt 2026-12-15; `spec-lint` OK |
| Khung context cho agent | Xong | AGENTS.md, MAP.md, `context/`, `.agents/`, `scripts/`; xem kết quả verify bên dưới |
| 1. Requirements → `docs/PRD.md` | Xong, người dùng duyệt 2026-12-15 | `docs/PRD.md` v3 (v3 sửa AC6 theo D8), 35 AC; `spec-lint --root .` OK |
| 2. Architecture → `docs/ARCHITECTURE.md` | Xong, người dùng duyệt v4 2026-12-15 (review bảo mật vòng 3 PASS) | Spike S1–S3 và S1b `livrables/reports/2026-12-15-spikes-s1-s3.md`; người dùng chọn sandbox phương án 1, chấp nhận D8 và D11; review `livrables/reviews/2026-12-15-architecture-security-r3.md` |
| UI context (impeccable init) | Xong 2026-12-15 | `PRODUCT.md`; DESIGN.md chờ phase 3 |
| 3. Skeleton (chép từ Kube Dojo) | Xong 2026-12-16, commit `b3f2984` | Plan `docs/plans/2026-12-15-phase3-skeleton.md` (duyệt 2026-12-15); `verify.sh full` xem mục Verify phase 3 |
| 4. Tính năng theo thứ tự MVP | Giai đoạn A và B xong (`origin/main` = `9f8d119`). Giai đoạn C (nhánh `phase4-stage-c`): T0–T16 đã xong và gộp; T17 và gia cố cuối (NETDOJO-SPC-005, H1–H4) đã gộp; `verify full` PASSED tree `e32f62e6e1a9`; chờ người dùng gộp vào `main`. Giai đoạn D (lý thuyết, nhánh `phase4-stage-d`): pilot m01 đã duyệt; lý thuyết m00–m02, m04–m10 đã gộp; m03, m11, m12 chờ giai đoạn C vào `main` | `docs/plans/2026-12-16-phase4-stage-b.md`, `docs/plans/2026-12-17-stage-b-hardening.md`, `docs/plans/2026-12-17-phase4-stage-c.md`, `change-log/2026-12-19-1140-phase4-stage-c-t17.md` |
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

- Gộp `phase4-stage-c` vào `main` và push. Lead đã có receipt `verify full` PASSED trên tree `e32f62e6e1a9` (2026-12-19 19:18).
- Q1: cho biết repo gốc của giáo trình nguồn (giấy phép, tác giả). Chặn AC15 của PRD.
- Xác nhận giả định: người dùng đã dùng terminal Linux cơ bản được; thước đo thành công là xong mọi module và thi thử đạt từ 70%.

## Bước tiếp theo

Giai đoạn A xong (2026-12-16), chưa push. Checkpoint cuối:
- AC34 chạy cùng Kube Dojo: qua, chỉ thêm tài nguyên `net-dojo-*`, không đụng `kube-dojo-*` hay network `kind`.
- Review toàn giai đoạn A vòng 1: correctness, security PASS; sandbox-isolation PASS kèm E1 (lab `learner.sysAdmin` ghi được sysctl của host); UI BLOCK (B1–B3), lead sửa; vòng 2 UI còn N1 (topology). Người dùng chọn gộp E1, N1 và follow-up vào spec gia cố.
- Gia cố (plan NETDOJO-PLN-003, worker Antigravity, mỗi task tối đa hai vòng review, đều ACCEPT):
  - H1 bỏ `learner.sysAdmin`, `netns-veth` dùng node do app tạo (D13 superseded).
  - H3 tiến độ không mất im lặng, topology xếp chồng đọc được, viền focus.
  - H2 test tích hợp dùng sandbox `net-dojo-test-*` riêng, harness kiểm từng check lúc Start, ảnh chụp host gồm sysctl, `argv[0]` tuyệt đối.
  - H4 route terminal GET kiểm Origin, danh sách phiên không có token, regex chỉ chạy trên 64 KiB đầu, credential ttyd không còn trong argv trên host (AC16 thu hẹp, người dùng chọn).
  - H5 bộ lọc egress `nft netdev` ở netns gốc của sandbox (D14) chặn thoát ra bridge host qua macvlan/ipvlan; vòng 1 bị vượt bằng mark tự đặt, vòng 2 dùng `skuid 0` và mark ARP ngẫu nhiên, probe thật PASS.
- Follow-up đã ghi trong plan gia cố, mục "Để sau" của từng task. Đáng làm sớm: 3 regex m03 còn bậc hai (46–110 ms trên 64 KiB); đối chứng ipvlan l3 trong `sandbox-egress.int.test.ts` đôi khi fail lần đầu.

## Giai đoạn B (2026-12-17)

- 21 lab module 4–10, bộ đề `net-mock-1` (8 sự cố module 3–10), trang Exam và Result, engine thi. Mỗi module và bộ đề qua `lab-content-reviewer` tối đa hai vòng; m09 và m10 lead kiểm phần sửa cuối.
- Người dùng chọn (2026-12-17): check giữ nền (`atStart: pass`) không có điểm, fail thì sự cố về 0%. Design 1.2, ARCHITECTURE v5.1.
- Gia cố cuối giai đoạn B (spec `docs/specs/2026-12-17-stage-b-hardening.md`, plan cùng tên): đã làm các follow-up của review giai đoạn B, trừ PID namespace và `/srv/lab` riêng cho từng sự cố (Q-BH1, để sau). Trạng thái review và verify ghi trong Task 6 của plan.

Kết quả: người dùng đã gộp giai đoạn B vào `main` và push. Follow-up còn mở chuyển sang giai đoạn C (mục dưới).

## Giai đoạn C (từ 2026-12-17)

- Giai đoạn B đã gộp vào `main` và push lên `origin` (`9f8d119`, có thêm commit bỏ theo dõi `sources/` vì Q1).
- Giai đoạn C (spec `docs/specs/2026-12-17-phase4-stage-c.md` NETDOJO-SPC-003 v1 approved, plan `docs/plans/2026-12-17-phase4-stage-c.md` approved 2026-12-17):
  - T0 (spike D5, chọn Envoy Gateway v1.10.0) và T1 (hợp đồng, ARCHITECTURE v6) xong.
  - Wave 1–4 (T2–T16, gồm T8b, T12b) đã gộp `--no-ff` vào `phase4-stage-c` và dọn sạch worktree/nhánh `sc-*`.
  - T17 (2026-12-19, `in review`): `curriculum:coverage` 13/13 module (38 lab) OK; tạo/xóa dind, sandbox, cluster `net-dojo-k8s` và làm end-to-end 1 lab m11 (`docker-bridge-ports`) + 1 lab m12 (`service-kube-proxy`) qua trình duyệt Playwright; AC23 đạt (tên container `kube-dojo-*` và `kind get clusters` giống hệt trước/sau, không đụng network `kind`, không trùng cổng 4000/5173); `verify full` (tree `19fd7c1ea4ff`) unit 815/815, e2e 47/47, int 135/137 (1 skipped, 1 flaky `ttyd-credential.int.test.ts:163`, chạy riêng PASS 312 ms).
- Follow-up đã xong: đối chứng ipvlan l3, 3 regex m03 (AC25), `ExamGatedControl` / `title` Result (AC24), luật lint `spawn` (AC26).
- Vẫn để sau: Q-BH1 (PID namespace và `/srv/lab` riêng cho từng sự cố).

- T17 review (2026-12-19): vòng 1 correctness BLOCK (bằng chứng AC9, AC21, AC23), UI BLOCK (hộp xác nhận dind/k8s), sandbox-isolation PASS; worker sửa F1–F7 (test `ttyd-credential` hết chập chờn, decoy `--rm`, không ghi đè cluster đang có, m12 `imagePullPolicy: Never`); vòng 2 cả ba PASS. AC21 vòng 1 BLOCK (rule nft kube-proxy, `nslookup api` trượt khi có search domain), vòng 2 PASS. Người dùng đồng ý giữ thay đổi vim và xóa 8 decoy cũ (đã xóa).

- Gia cố cuối (2026-12-19, spec `docs/specs/2026-12-19-stage-c-followups.md` NETDOJO-SPC-005, plan NETDOJO-PLN-008): H1 API, H2 test int, H3 UI, H4 nội dung lab và Reset khôi phục Corefile (AC18, C-D2a) đều review PASS và đã gộp. `verify full` PASSED, tree `e32f62e6e1a9`.

Tiếp theo: người dùng gộp `phase4-stage-c` vào `main` và push; sau đó lead gộp vào `phase4-stage-d` và làm lý thuyết m03, m11, m12.
