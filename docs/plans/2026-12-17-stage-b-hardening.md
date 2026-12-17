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
Status: done; review sandbox vòng 1 PASS (egress 5/5).
- AC13: `buildHostSnapshot` thuần, bỏ qua bridge của network Docker không mang tên `net-dojo-*` (lấy từ `docker network ls/inspect`) và địa chỉ IPv6 `temporary`; unit 8/8.
- AC14: nguyên nhân gốc là slave ipvlan l3 gửi qua `eth0` nhưng ARP reply tới IP của slave đi vào slave (NOARP), nên netns gốc của container không học được MAC gateway. Probe chỉ qua khi entry đó có sẵn từ trước. Chạy riêng ca l3 trên container mới: fail 3/3; làm nóng bằng ping từ netns gốc: qua 3/3. Sửa: làm nóng trước probe l3, và assert bước làm nóng, để ca "bị chặn" không qua sai. Chạy cả file 5/5.

### Task 5: Nội dung lab và bộ đề
Covers: AC15–AC21
Verify: `npm run labs:validate`; `lab-regex-budget.test.ts`; harness của lab có check đổi (chạy trong `verify full`)
Status: done. Review lab-content vòng 2 PASS.
- AC18 lệch chữ so với spec: thay vì token sinh lúc setup (người học đọc được file rồi chép lại), check gửi nonce ngẫu nhiên mỗi lần Check và đòi backend đã ghi nonce đó. Thử trong container: lời giải qua, `echo_sleep` (đã nạp module) trượt.
- Vòng 1 lab-content BLOCK hai chỗ, đã sửa kèm unit test: regex issuer m06 nhận `CN=Lab Root CA` ở mọi vị trí RDN; regex i3 bỏ TTL 30 để mô tả "trả lời từ bộ nhớ đệm" đúng. Thêm follow-up nhỏ: m05 tự luyện `NS`, m07 ghi chú stderr và dạng `vmap`.
- Giới hạn đã biết (Q-BH1, `/srv/lab` dùng chung): nginx trên proxy có thể ghi nonce vào `/srv/lab/backend/nonces.log` qua `access_log`, hoặc chuyển yêu cầu tới backend bằng `mirror`. Cả hai là lách cố ý; để sau cùng việc tách `/srv/lab`.

### Task 6: Review và verify cuối
Covers: AC22
Mô tả: review bằng subagent:
- `reviewer` correctness và UI;
- `sandbox-isolation-reviewer` cho AC2, AC4, AC5, AC6;
- `lab-content-reviewer` cho AC15–AC21.

Mỗi lượt tối đa hai vòng. Sau đó chạy `verify full` một lần. Cuối cùng cập nhật `docs/STATUS.md`, change-log và `CHANGELOG.md`.

Status: done. Review vòng 1 (2026-12-17):
- correctness: PASS. Sửa follow-up 2 (dọn phiên mồ côi lấy khóa trước khi đóng terminal), commit `77b7677`.
- UI: PASS. Thêm e2e cho AC9 và panel Topology của AC10, commit `4d4aab2`.
- sandbox-isolation: PASS. Sửa follow-up 1 (host-diff chỉ bỏ bridge ngoài xuất hiện hoặc biến mất giữa hai ảnh, bridge có ở cả hai vẫn so), 3 (shell mở xong sau hạn thì bị kill), 4 (test nhánh khóa bận của AC4).
- lab-content: BLOCK m06 và i3, đã sửa (xem Task 5).

Review vòng 2 (cuối): sandbox-isolation PASS (sửa thêm hai follow-up: host-diff chỉ bỏ port `veth*` của bridge ngoài; port của ttyd không kill được thì giữ lại, không cấp lại); lab-content PASS (m06 7 kiểu tên CA, i3 có cache qua 3/3, tắt cache trượt 3/3).

Verify full:
- Lần 1 FAIL: test "keeps only the newest 100 results" quá 5 s khi chạy song song (6,5 s; riêng lẻ 1,1 s). Sửa bằng cách ghi sẵn 100 kết quả, commit `87a9c1b`; test vẫn fail khi giới hạn lệch một.
- Lần 2 FAIL: host-diff của `reverse-proxy-l4-l7` và `timeout-keepalive-incident` vì Wi-Fi của máy đổi mạng (`172.20.10.x` sang `192.168.1.x`) và metric default route đổi giữa chừng, không do app. Chạy lại riêng module 8: 6/6 qua.
- Lần 3 bị dừng khi session kết thúc; đã xóa container và network `net-dojo-test-*-870948` nó để lại.
- Lần 4 PASS: `verify-receipt run full -- bash scripts/verify.sh full`, tree `8d7edfa6eedf`, 2412 s. Unit 557/557, e2e 40/40, integration 117 qua, 1 skip (đọc ruleset host cần root).
- Còn mở, để sau: test host-diff chưa báo khi app tạo network không mang tiền tố như `kind` (D7, giai đoạn C); `ExamGatedControl` chưa có tên truy cập; tên sự cố dài trên trang Result chưa có `title`.

## Để sau

- Tách PID namespace và `/srv/lab` cho từng sự cố trong bài thi (Q-BH1).
- Các mục khác: xem Non-goals của spec.
