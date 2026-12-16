# Phase 4 giai đoạn A, wave 2: vòng đời sandbox, loader lab, evaluator

Ngày: 2026-12-16 08:30
Loại: Added
Tác giả: worker Antigravity (`gemini-4-hydrogen`, qua Orca) viết; Claude (lead) giao việc, merge, sửa nhỏ khi merge; review bởi `reviewer` và `sandbox-isolation-reviewer`

## Tóm tắt
Task 4, 5, 6 của plan `docs/plans/2026-12-16-phase4-stage-a.md`: dựng và xóa sandbox mạng cùng topology của lab, nạp và kiểm lab từ `labs/mNN/<id>/`, chấm 5 loại check qua `node-shell`.

## File
- `apps/api/src/env/sandbox.ts`, `apps/api/src/routes/env.ts`: tạo `net-dojo-net --internal` (tạo lại nếu không internal), chạy sandbox đúng cờ D12 với `--pull never`, dựng netns, veth, bridge (`sw-<tên>`, peer `p_<n>`), địa chỉ và route bằng `ip -batch` có từ khóa `name`/`dev`, `ip_forward=0`, bước setup qua `node-shell`; Start lỗi thì xóa container; `GET /api/env`, `DELETE /api/env/:env`.
- `apps/api/src/tools/exec.ts`: `run` nhận `input` (stdin).
- `apps/api/src/labs/loader/`, `apps/api/src/cli/labs-validate.ts`, `apps/api/src/routes/labs.ts`: YAML nghiêm ngặt (cấm anchor, alias, tag, merge key, khóa trùng, `__proto__`), tối đa 256 KiB mỗi file, không theo symlink, kiểm chéo node, `dev`, prerequisite; nạp một lần khi API khởi động; `npm run labs:validate`; `GET /api/labs`, `GET /api/labs/:id`.
- `apps/api/src/labs/evaluator/index.ts`: `exec-output`, `reachable`, `dns-answer`, `http`, `route-via` thành argv cố định chạy `timeout -s KILL` + `node-shell` trong sandbox; cửa sổ thử lại; lỗi hạ tầng là `error: true`.
- `packages/shared`: `EnvState`, `EnvStatusResponse`, `DeleteEnvResponse`, mã lỗi `LAB_CATALOG_INVALID`.
- Test: `apps/api/test/{env-sandbox,labs-loader,labs-routes,evaluator}.test.ts`, `tests/int/{sandbox-env,host-diff,evaluator}.int.test.ts`, `tests/int/global-setup.ts` (container mồi `kube-dojo-decoy-*` và một container không tiền tố phải còn nguyên sau cả lượt test); test tích hợp chạy tuần tự từng file.
- `docs/ARCHITECTURE.md` v4.4, `docs/PRD.md` v5.

## Tác động
- Lab viết dưới `labs/mNN/<id>/`; lỗi lab làm route lab trả 503 `LAB_CATALOG_INVALID`.
- Profile AppArmor của host vẫn áp lên binary cùng đường dẫn trong sandbox (`wg-quick` chạy trực tiếp bị chặn); lab gọi `bash /usr/bin/wg-quick`. D12 giữ nguyên.
- AC4: phần nftables không có test tự động (cần root), bảo đảm bằng thiết kế — người dùng chọn.

## Kiểm chứng
- Review: Task 5 vòng 1 PASS (correctness, security); Task 6 vòng 1 BLOCK (lệnh quá hạn còn chạy trong container; ICMP `timeout` đạt sai), vòng 2 PASS; Task 4 vòng 1 BLOCK (container dựng dở còn chạy; test nft rỗng), vòng 2 isolation PASS, correctness BLOCK vì host-diff chập chờn, người dùng duyệt sửa nhỏ.
- Lead chạy lặp: 20/20 `host-diff`, 20/20 `sandbox-env host-diff`.
- `verify-receipt run full -- bash scripts/verify.sh full`: PASSED (279 unit, 68 tích hợp, 1 skip nft).
