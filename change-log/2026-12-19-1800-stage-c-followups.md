# Gia cố giai đoạn C: follow-up API, web, test tích hợp, nội dung lab và Reset Corefile

Ngày: 2026-12-19 18:00
Loại: Fixed
Tác giả: Claude (lead), worker Gemini `sh-api`, `sh-web`, `sh-int`, `sh-content`

## Tóm tắt
Sửa toàn bộ follow-up còn mở của giai đoạn C theo spec NETDOJO-SPC-005 (AC1–AC18): vòng đời cluster và dind an toàn hơn trên Docker 29, UI trạng thái k8s và job rõ ràng, test tích hợp chặt hơn, check và lesson m01, m03, m11, m12 không lộ đáp án và không nhận lối tắt. Reset của `coredns-ndots-incident` trả Corefile của CoreDNS về bản mặc định (C-D2a).

## File
- `apps/api/src/env/*`, `apps/api/src/docker/index.ts`, `apps/api/src/labs/runtime/*`: rollback chỉ xóa cluster do chính job tạo; chặn Start lab k8s khi job cluster đang chạy; timeout bước setup bọc `/usr/bin/timeout` theo nhu cầu lệnh chờ; `isDockerNotFound` theo loại và tên tài nguyên (thông báo của Docker 29); trường `env` trong response lab.
- `apps/web/src/**`: tiêu đề và log của job panel, trạng thái k8s trên trang lab, hộp xác nhận, focus; sửa test chập chờn `shell.test.tsx`.
- `tests/int/*`: credential ttyd trên mọi argv docker; cô lập network kind; harness dind chụp host; cache-hit dind có đối chứng; harness in lỗi check; test Corefile mặc định chạy trước mọi lab.
- `labs/m01`, `labs/m03`, `labs/m11`, `labs/m12`: check chặt hơn, hint và tên bài sự cố không lộ lỗi, lesson sửa; timeout check kubectl 15–25 s; setup `coredns-ndots-incident` khôi phục ConfigMap `kube-system/coredns`.
- `docs/ARCHITECTURE.md` v6.5 (C-D2a), `context/open-decisions.md`.

## Tác động
- Hợp đồng API: response lab có `env` bắt buộc (`sandbox`, `dind`, `k8s`).
- Ngoại lệ C-D2a: một lab được ghi đúng ConfigMap `kube-system/coredns` và restart deployment `coredns`, chỉ để khôi phục bản mặc định.
- Id lab và competency không đổi (tiến độ đã lưu giữ nguyên); chỉ đổi tên hiển thị, hint, lesson.

## Kiểm chứng
- Mỗi nhánh qua review Claude khác provider: correctness cho cả bốn; sandbox-isolation cho `sh-api`, `sh-int`, AC18; UI cho `sh-web`; `lab-content-reviewer` cho `sh-content`. Vòng cuối đều PASS.
- Worker: `verify changed` PASSED trên từng nhánh; harness m01, m03, m11, m12 pass trên Docker thật (m12 7/7 sau AC18); test drift Corefile fail khi sửa một ký tự heredoc và pass khi trả lại.
- Lead: `tests/int/k8s-env.int.test.ts` 1/1; `verify full` trên `phase4-stage-c` ghi ở `docs/plans/2026-12-19-stage-c-followups.md`.
