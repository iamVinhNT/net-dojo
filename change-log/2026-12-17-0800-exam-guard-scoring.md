# Điểm thi bỏ check giữ nền, và các sửa sau review toàn giai đoạn B

Ngày: 2026-12-17 08:00
Loại: Changed
Tác giả: lead (Claude). Người dùng chọn cách tính điểm ngày 2026-12-17.

## Tóm tắt
- **Cách tính điểm sự cố.**
  - Chỉ check cần sửa mới có điểm. Check `atStart: pass` (canh lối tắt) không có điểm.
  - Nếu một check `atStart: pass` fail thì điểm sự cố đó về 0%.
  - Kết quả: bài thi để nguyên được 0%. Trước đây con số này là 34,38%, và chỉ cần sửa 4/8 sự cố là đạt 77%.
- **Ngưỡng đạt.** Điểm được so với ngưỡng trước khi làm tròn, nên 69,996% không còn được tính là đạt 70%.
- **Lịch sử thi.** `.data/exam-session.json` chỉ giữ 100 lần thi mới nhất. Nếu không, file sẽ vượt giới hạn đọc 5 MiB và cổng thi bị khóa vĩnh viễn.
- **Trang Result.**
  - Có thêm một dòng giải thích cách tính điểm.
  - Badge của sự cố có ba trạng thái: Passed, Partial, Not fixed.
- **Loader.** Bước trong `solution.yaml` phải dùng `argv[0]` tuyệt đối. Đã sửa 5 lab m01 và m02 cùng fixture `fixture-gateway`.
- **Bộ đề.**
  - Test ngân sách regex kiểm cả sự cố của bộ đề. Ba regex chậm được neo lại: i1 `filter-forward-preserved`, i4, i6 `lb-roundrobin`.
  - Check của i4 đổi id thành `client-trusts-cert`. Câu mô tả mới không còn nêu SAN và CA cần có.

## File
- `apps/api/src/exam/engine.ts`, `apps/api/test/exam-engine.test.ts`
- `apps/api/src/labs/loader/index.ts`, `apps/api/test/labs-loader.test.ts`, `apps/api/test/lab-regex-budget.test.ts`
- `apps/web/src/pages/Result/ResultPage.tsx`, `apps/web/src/pages/Result/helpers.ts`, `apps/web/test/exam.test.tsx`
- `labs/mock/net-mock-1/i1-case`, `i4-case`, `i6-case`; `solution.yaml` của `labs/m01/*`, `labs/m02/bridge-forward`, `labs/m02/linux-net-debug`
- `docs/specs/2026-12-15-net-dojo-design.md` 1.2, `docs/ARCHITECTURE.md` v5.1, `DESIGN.md`, `packages/shared/src/exam-api.ts` (chỉ sửa comment)

## Tác động
- Kết quả thi đã lưu giữ nguyên điểm cũ. Chỉ các lần thi mới tính theo cách mới.
- Từ nay, nếu check giữ nền viết quá chặt, người học mất trọn điểm sự cố thay vì mất một phần. Khi viết bộ đề sau, check giữ nền phải chấp nhận mọi cách giữ nguyên hành vi.
- Sau 100 lần thi, số thứ tự lần thi bị dời vì các lần cũ nhất bị bỏ.

## Kiểm chứng
- Mỗi lỗi có test fail trước khi sửa và pass sau khi sửa:
  - check giữ nền không có điểm;
  - check giữ nền fail thì sự cố bằng 0;
  - 69,9955% không đạt;
  - lịch sử giữ 100 lần;
  - loader bắt `argv[0]` tương đối trong `solution.yaml`;
  - ngân sách regex của bộ đề (trước khi sửa: 199 ms và 348 ms).
- `verify.sh changed` PASSED.
- Review: `livrables/reviews/2026-12-17-stage-b-r1.md`.
