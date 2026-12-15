# Dùng lại gì từ Kube Dojo

Net Dojo chép một ảnh chụp của Kube Dojo (`~/DEV/kube-dojo`) rồi phát triển riêng, không có package dùng chung (design mục 5, 7.1).

## Mốc chép

- Phải là một commit sạch. Ghi hash vào `docs/ARCHITECTURE.md` khi chép.
- Đã chốt 2026-12-15: `ce7085b` (người dùng commit lúc 20:56; chỉ còn một dòng `.gitignore` chưa commit, không ảnh hưởng mã).

## Chép và giữ (đường dẫn trong Kube Dojo)

| Phần | Kube Dojo | Ghi chú cho Net Dojo |
|---|---|---|
| Gọi tiến trình | `apps/api/src/tools/exec.ts` | Giữ nguyên quy tắc `execFile` + argv |
| Tải công cụ ghim, kiểm sha256 | `apps/api/src/tools/` (`installer.ts`, `resolver.ts`), `versions/tools.lock.json` | Thêm kind, kubectl cho module 12 |
| Docker runner | `apps/api/src/docker/` | Đổi tiền tố tên sang `net-dojo-` |
| Terminal (ttyd, token, Origin) | `apps/api/src/terminal/`, `apps/web/src/components/terminal/` | Thêm chọn node; đích là sandbox, dind, workstation, node kind |
| Image terminal | `workstation/`, `apps/api/src/workstation/` | Chỉ dùng cho module 12; sandbox mạng có image riêng |
| Job nền và SSE | `apps/api/src/jobs/` | Dùng cho tạo sandbox, dind, kind |
| Server, guard Host/Origin, validation | `apps/api/src/server/` | Đổi cổng (không dùng 4000/5173) |
| Route registry (`mutating`) | `apps/api/src/routes/registry.ts` | Bỏ phần `roles` của hosted |
| Lab loader và evaluator | `apps/api/src/labs/loader`, `labs/evaluator` | Thay `setup.manifests` bằng `topology`; thêm loại check mạng |
| Tiến độ | `apps/api/src/progress/` | Bản file của chế độ local |
| Thi thử | `apps/api/src/exam/` | Thay mô hình namespace bằng tiền tố node `i1-`...`i8-` |
| Schema dùng chung | `packages/shared/src/` (`lab.ts`, `ids.ts`, `api.ts`, `exam-api.ts`, `progress-api.ts`, `terminal-api.ts`) | Thêm schema `topology` |
| Web khung, trang Labs, LabDetail, Path, Exam, Result, Terminal | `apps/web/src/` | Thêm trang Sandbox và Topology |
| Brand | `DESIGN.md`, `.impeccable/design.json`, `apps/web/src/index.css` | Bạch Kim Hoàng Thổ |
| Verify | `scripts/verify.sh`, `scripts/check-context.sh` | Đã có bản rút gọn trong Net Dojo |

## Bỏ

- Catalog nhiều phiên bản Kubernetes, CKAD curriculum, coverage: `versions/catalog.yaml`, `apps/api/src/versions`, `apps/api/src/curriculum`, `curriculum/ckad-1.37.yaml`.
- Explorer Kubernetes: `apps/api/src/explorer`, `apps/web/src/pages/Explorer`.
- Chế độ hosted: `apps/api/src/{tenant,auth,db,users,capacity,admin}`, `deploy/`, các file `tests/int/hosted-*`.
- Các check chỉ dành cho K8s (`helm-release`, `dockerfile`, `can-i`), trừ khi module 12 cần.

## Bài học từ Kube Dojo nên giữ

- Mỗi lab có test tích hợp: chưa làm thì fail, áp lời giải thì pass, Reset khôi phục. Kube Dojo còn Check lại sau 30 giây ở trạng thái chưa làm, để bắt check pass nhầm.
- Tên tài nguyên test có tiền tố riêng cùng khóa `flock`, để hai lượt test không giẫm lên nhau.
- kindnet (kind 0.24 trở lên) thực thi NetworkPolicy. Không cần Calico cho module 12.

Sources: `~/DEV/kube-dojo` (AGENTS.md, MAP.md, `apps/api/src`, `packages/shared/src`). Checked: 2026-12-15.
