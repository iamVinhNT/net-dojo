# Dựng khung context cho agent

Ngày: 2026-12-15 20:58
Loại: Added
Tác giả: Claude (Opus 5.5)

## Tóm tắt
Tạo repo Net Dojo với design đã duyệt và khung context cho agent (skill `agent-context-setup`, phase 0 của `new-project`), để mọi agent làm tiếp được từ file thay vì từ chat.

## File
- `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `MAP.md`, `README.md`, `WORKTREE.md`, `.gitignore`: quy tắc, bản đồ, giới thiệu.
- `docs/specs/2026-12-15-net-dojo-design.md`: design 1.0, đã duyệt. `docs/STATUS.md`: tiến độ.
- `context/`: đánh giá giáo trình nguồn, kế hoạch dùng lại Kube Dojo, quyết định mở.
- `sources/a-to-z-of-networking/`: bản chép giáo trình nguồn, chỉ đọc.
- `.agents/`: hai reviewer (`sandbox-isolation-reviewer`, `lab-content-reviewer`), workflow, agent-memory; `.claude/` symlink.
- `scripts/check-context.sh`, `scripts/verify.sh`.

## Tác động
Chưa có mã. Bất biến trong `AGENTS.md` ràng buộc mọi mã viết sau này.

## Kiểm chứng
- `bash scripts/check-context.sh`: OK.
- `verify-receipt run fast -- bash scripts/verify.sh fast`: PASSED.
- `verify.sh changed` và `full`: exit 1 có chủ đích, chưa có mã.
