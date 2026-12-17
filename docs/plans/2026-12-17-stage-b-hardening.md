# Plan: gia cố cuối giai đoạn B

Doc: NETDOJO-PLN-005
Version: v1.0
Updated: 2026-12-17 11:45 +0700
Status: approved    Type: plan
Approved by: người dùng, 2026-12-17 (lead tự làm, thứ tự API → UI → harness → nội dung, `verify full` một lần ở cuối)
Spec: `docs/specs/2026-12-17-stage-b-hardening.md` (v1, approved). Nhánh: `phase4-stage-b`.
Review: chưa có vòng nào.

## Tasks

### Task 1: Vòng đời thi và terminal
Covers: AC1–AC6
Verify: `npx vitest related --run apps/api/src/exam/engine.ts apps/api/src/routes/terminal.ts`; `verify fast`
Status: done, chờ review. Unit thi 67/67, terminal 30/30; mỗi AC có test fail trước khi sửa.

### Task 2: Điểm và nhãn trên trang Result
Covers: AC7, AC8
Verify: unit API và web liên quan; `verify fast`
Status: done, chờ review. Điểm lưu làm tròn xuống (`floorScore`); badge Result nền `bg-card` đặc, tương phản ≥ 4,83:1 (test `result-badge-contrast`).

### Task 3: UI trang thi và trang lab
Covers: AC9–AC12
Verify: unit web; e2e chạy trong `verify full`
Status: done, chờ review. Unit web 68/68; e2e mới (AC8, AC11, AC12) qua trên bản build mới, AC12 fail trên bản build cũ (cao 46 px).

### Task 4: Harness
Covers: AC13, AC14
Verify: `apps/api/test/host-snapshot.test.ts`; `sandbox-egress.int.test.ts` 5 lần
Status: done, chờ review.
- AC13: `buildHostSnapshot` thuần, bỏ qua bridge của network Docker không mang tên `net-dojo-*` (lấy từ `docker network ls/inspect`) và địa chỉ IPv6 `temporary`; unit 8/8.
- AC14: nguyên nhân gốc là slave ipvlan l3 gửi qua `eth0` nhưng ARP reply tới IP của slave đi vào slave (NOARP), nên netns gốc của container không học được MAC gateway. Probe chỉ qua khi entry đó có sẵn từ trước. Chạy riêng ca l3 trên container mới: fail 3/3; làm nóng bằng ping từ netns gốc: qua 3/3. Sửa: làm nóng trước probe l3, và assert bước làm nóng, để ca "bị chặn" không qua sai. Chạy cả file 5/5.

### Task 5: Nội dung lab và bộ đề
Covers: AC15–AC21
Verify: `npm run labs:validate`; `lab-regex-budget.test.ts`; harness của lab có check đổi (chạy trong `verify full`)
Status: todo

### Task 6: Review và verify cuối
Covers: AC22
Mô tả: review bằng subagent:
- `reviewer` correctness và UI;
- `sandbox-isolation-reviewer` cho AC2, AC4, AC5, AC6;
- `lab-content-reviewer` cho AC15–AC21.

Mỗi lượt tối đa hai vòng. Sau đó chạy `verify full` một lần. Cuối cùng cập nhật `docs/STATUS.md`, change-log và `CHANGELOG.md`.

Status: todo

## Để sau

- Tách PID namespace và `/srv/lab` cho từng sự cố trong bài thi (Q-BH1).
- Các mục khác: xem Non-goals của spec.
