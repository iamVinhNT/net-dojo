# Changelog

Định dạng theo [Keep a Changelog](https://keepachangelog.com/). Chi tiết từng thay đổi ở `change-log/`.

## [Unreleased]

### Changed
- Kiến trúc v3 và PRD v3: node kind được chạy privileged (D8), node-shell dùng `nsenter` thay `ip netns exec` (D11) ([chi tiết](change-log/2026-12-15-2331-sandbox-n1-fix.md)).

### Added
- Khung mã phase 3: workspace, API có guard và `/api/health`, web có brand, lint cấm shell, hook gitleaks, verify ba tầng ([chi tiết](change-log/2026-12-15-2357-phase3-skeleton.md)).
- `PRODUCT.md` cho công việc UI (impeccable init): người dùng, mục đích, bối cảnh laptop một màn hình, ngôn ngữ đề thi tiếng Việt.
- Dựng khung context cho agent, design đã duyệt, chép giáo trình nguồn ([chi tiết](change-log/2026-12-15-2058-agent-context-setup.md)).
