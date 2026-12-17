# Spec: Gia cố cuối giai đoạn B (vòng đời thi, điểm, UI, host-diff, nội dung lab)

Doc: NETDOJO-SPC-002    Version: v1    Updated: 2026-12-17 11:30 +0700
Status: approved    Type: spec    Owner: lead (Claude)    Approved by: người dùng, 2026-12-17

## Problem

Giai đoạn B đã xong trên nhánh `phase4-stage-b` (`b65ff86`). Các review sau đây để lại nhiều follow-up không chặn:
- review toàn giai đoạn B, vòng 1 và 2: `livrables/reviews/2026-12-17-stage-b-r{1,2}.md`;
- review nội dung từng module, vòng 2: `livrables/reviews/2026-12-16-labs-m0{5..10}-r2.md`;
- review bộ đề: `livrables/reviews/2026-12-17-mock-i14-r2.md`;
- review trang thi: `livrables/reviews/2026-12-17-web-exam-r2.md`.

Người dùng chọn làm hết các follow-up này trước khi gộp vào `main`, rồi chạy `verify full` một lần ở cuối (2026-12-17).

Các follow-up được chia thành năm nhóm:
1. Vòng đời thi và terminal:
   - Submit sau khi hết giờ, lúc khóa đang bận, nhận 200 nhưng phiên vẫn `active`.
   - Trong lúc chấm điểm vẫn mở được shell mới.
   - `switch` không kiểm hạn giờ.
   - Nếu mock bị xóa khi phiên đang chạy, cổng thi bị đóng vĩnh viễn.
   - Sandbox vẫn chạy sau Submit hoặc Abandon.
   - Terminal trả 404 khi xóa một phiên đã đóng.
2. Điểm hiển thị:
   - Điểm thật 69,9955% hiện thành "70%" nhưng kèm nhãn "Not passed".
   - Sự cố đã sửa nhưng làm hỏng check giữ nền vẫn mang nhãn "Not fixed".
   - Badge trong hàng đang hover có độ tương phản dưới 4,5:1.
   - Dòng ghi chú cách tính điểm quá dài.
3. UI:
   - Tên sự cố bị cắt.
   - Tên sự cố lặp lại ba lần.
   - Khi đang thi, trang lab vẫn ghi "Start the lab first".
   - Link "Review module N" chỉ dẫn về `/labs`.
   - Ở 375 px, nhãn "(est.)" xuống dòng.
   - Span của `ExamGatedControl` không có role.
4. Harness: host-diff báo lỗi giả khi trên máy có thay đổi không do app gây ra:
   - bridge Docker của dự án khác xuất hiện;
   - địa chỉ IPv6 tạm thời đổi.
   
   Ngoài ra, đối chứng ipvlan trong `sandbox-egress.int.test.ts` đôi khi fail ở lần chạy đầu.
5. Nội dung lab, theo module:
   - m05: phần tự luyện chưa được ghi rõ.
   - m06: check issuer quá chặt, hint lộ quá nhiều.
   - m07: dạng `ct state vmap` bị đánh trượt; hai lỗi trong lesson.
   - m08: id check mang tính dẫn dắt; có lối tắt bằng echo module.
   - m09: lesson dẫn quá sát; check SSH đánh trượt `LocalForward` khai trong file config.
   - m10: bốn lỗi trong lesson; lối tắt `snat` trên `igw`.
   - Bộ đề: mô tả của i3 chưa rõ; regex của i4 đòi thứ tự SAN; chưa kiểm tiêu đề link của F6.

## Outcomes

- Không còn đường nào làm phiên thi kẹt ở `active`, làm cổng thi đóng mãi, hay để người học sửa bài sau khi đã bắt đầu chấm.
- Nhãn và điểm trên trang Result luôn khớp với kết quả đạt hay không đạt.
- `verify full` không fail giả vì trạng thái mạng của dự án khác trên cùng máy.
- Mọi lời giải đúng ghi trong review đều qua check. Các lối tắt đã nêu bị đánh trượt.

## Non-goals

Các mục sau chưa làm. Mỗi mục kèm lý do; chúng được ghi vào mục "Để sau" của plan.
- Tách PID namespace và `/srv/lab` cho từng sự cố trong bài thi. Việc này cần thiết kế lại `node-shell`: mỗi node phải giữ một PID namespace riêng và sống lâu. Hiện tại người học chỉ phá được bài của chính mình. Người dùng chọn để sau (Q-BH1).
- `version` và migrate cho `ExamFile`. Spec này chỉ thêm trường tùy chọn, nên file cũ vẫn đọc được (YAGNI).
- Ghi chú riêng cho kết quả thi chấm theo cách cũ (trước `9e3007a`). Hiện chỉ có một kết quả như vậy, nằm trong `.data/` trên máy của người dùng.
- Các lối lách mà reviewer gọi là gượng ép:
  - m07 mục 2 và 3;
  - i4: người học thay `ca.crt` bằng CA tự tạo.
- m03 `zone-orig=`: lab m03 không dùng ct zone.
- Luật lint cho spread và options truyền từ biến trong `exec.ts`.
- `DOCKER_HOST` mặc định cho kind: thuộc giai đoạn C.

## Constraints

- Mọi invariant trong `AGENTS.md` vẫn giữ.
- Test chỉ dùng tên `net-dojo-test-*`.
- Xóa sandbox sau khi thi chỉ được đi qua `deleteSandbox()`, hàm này chỉ xóa đúng tên `net-dojo-*`.
- Lesson viết bằng tiếng Việt và dẫn nguồn chính thức. Hint, `description` và `failMessage` không được nêu lỗi đã cấy sẵn.
- Không thêm dependency. Không đổi danh sách capability D12. Không đổi image sandbox, trừ khi một AC bắt buộc; nếu phải đổi thì hỏi trước.

## Touch points

- API:
  - `apps/api/src/exam/engine.ts`;
  - `apps/api/src/routes/{exam,terminal}.ts`;
  - `apps/api/src/terminal/session-manager.ts`.
- Shared: `packages/shared/src/` (`ExamIncidentResult`).
- Web:
  - `apps/web/src/pages/{Exam,Result,Labs}/`;
  - `apps/web/src/components/{terminal,topology,lab}/`.
- Test tích hợp:
  - `tests/int/helpers/host-snapshot.ts`;
  - `tests/int/sandbox-egress.int.test.ts`;
  - `tests/int/exam.int.test.ts`.
- Lab:
  - `labs/m05/resolv-dig/`;
  - `labs/m06/{tls-ca-chain,sni-mtls-incident}/`;
  - `labs/m07/{nftables-basics,firewall-traffic-incident,…}/`;
  - `labs/m08/`, `labs/m09/`, `labs/m10/`;
  - `labs/mock/net-mock-1/{i3,i4}-*/`.
- Tài liệu: `docs/ARCHITECTURE.md` (mục "Thi thử"), `DESIGN.md` (nhãn badge).

## Boundaries

- Always:
  - Mỗi lần sửa lỗi phải có test fail trước khi sửa và pass sau khi sửa.
  - Trong lúc làm, chỉ chạy `verify fast` và test hẹp (unit liên quan, harness của đúng lab vừa đổi khi cần chứng minh check).
  - `verify full` chạy một lần ở cuối, như người dùng đã chọn.
- Ask first: đổi PRD hoặc design, đổi image sandbox, thêm dependency, đổi trọng số hay ngưỡng của bộ đề.
- Never:
  - Gộp vào `main` hoặc push.
  - Đụng `net-dojo-sandbox` từ test.
  - Đụng `kube-dojo-*`.

## Acceptance criteria

Vòng đời thi và terminal:
- AC1: Khi đã quá hạn, nếu Submit gặp lúc khóa sandbox đang bận (một Check đang chạy), API trả 409 `EXAM_BUSY`, không trả 200 kèm phiên `active`. Timer vẫn thử chấm lại cho tới khi khóa được phiên. — verify: unit test trong `apps/api/test/exam-engine-races.test.ts`, fail trước khi sửa.
- AC2: Từ lúc bắt đầu chấm (Submit hoặc hết giờ) tới khi chấm xong, `owner()` trả `null`, nên API không mở shell mới. Khi hết giờ đúng lúc khóa đang bận, API đóng terminal ngay mà không chờ Check xong. — verify: unit test cho hai trường hợp: mở shell trong lúc chấm thì bị từ chối; hết giờ khi khóa bận thì `closeTerminals` được gọi trước khi chấm.
- AC3: Gọi `switch` sau khi quá hạn thì phiên được chấm theo lý do `time`, và API trả 409 `EXAM_NOT_ACTIVE`, giống `check`. — verify: unit test.
- AC4: Nếu phiên `active` trỏ tới một mock không còn trong `labs/mock/`, API kết thúc phiên giống Abandon: `session: null`, đóng terminal, xóa sandbox, ghi log, không lưu kết quả. Sau đó `GET /api/exam/session` trả 200 và cổng thi mở lại. Timer hết giờ không ném lỗi lặp lại. — verify: unit test có mock biến mất giữa chừng; `gateClosed()` trả `false` sau lần đọc đầu tiên.
- AC5: Sau khi phiên bị khóa (Submit hoặc hết giờ) và sau Abandon, API xóa sandbox bằng `deleteSandbox()`, vẫn trong khóa. Nếu xóa lỗi thì chỉ ghi log; kết quả thi vẫn được lưu. — verify: unit test bắt `deleteSandbox` được gọi đúng một lần; test tích hợp `exam.int.test.ts` kiểm container sandbox test không còn sau Submit.
- AC6: `DELETE /api/terminal/sessions/:id` với id đúng định dạng nhưng không tồn tại trả 200 `{ "ok": true }`. Id sai định dạng vẫn trả 400. — verify: unit test trong `terminal-routes.test.ts`.

Điểm hiển thị:
- AC7: Điểm bài thi và điểm từng sự cố được lưu bằng cách bỏ nhiễu dấu phẩy động rồi làm tròn xuống 2 chữ số. Ví dụ: 69,9955 thành 69,99, kèm "Not passed"; một tổng lẽ ra đúng 70 thành 70, kèm "Passed". Điểm hiển thị không bao giờ đạt ngưỡng khi `pass: false`. — verify: unit test engine với hai con số trên.
- AC8: `ExamIncidentResult` có thêm trường tùy chọn `guardBroken`. Trang Result hiển thị:
  - sự cố có check giữ nền bị hỏng: nhãn riêng "Broke a working part", khác "Not fixed", kèm một câu giải thích;
  - kết quả cũ không có trường này: đọc được, hiển thị như trước.
  
  Mọi badge đạt tương phản ≥ 4,5:1 ở trạng thái thường và hover, cả theme sáng và tối. Dòng ghi chú cách tính điểm vừa một dòng ở 1280 px. — verify: unit test schema (kết quả cũ parse được); unit test web cho nhãn; e2e kiểm nhãn; script tương phản hoặc `reviewer` UI tính lại.

UI trang thi:
- AC9: Trong danh sách sự cố, tên hiển thị tối đa 2 dòng (`line-clamp-2`) và có thuộc tính `title` chứa tên đầy đủ. Trong vùng nội dung của sự cố đang chọn, tên chỉ xuất hiện một lần, ở heading. — verify: unit test web; e2e ở 1280 px và 375 px.
- AC10: Khi đang có bài thi, panel Terminal và Topology ở trang lab hiện "An exam is running" kèm link tới `/exam`, thay cho "Start the lab first". — verify: unit test web; e2e trên fake API.
- AC11: Link "Review module N" trên trang Result dẫn tới `/labs#module-N`, và trang Labs cuộn tới heading của module đó. — verify: e2e.
- AC12:
  - Ở 375 px, thanh đếm giờ khi mất kết nối nằm trên một dòng.
  - Span bọc nút bị khóa của `ExamGatedControl` có role và trạng thái để screen reader đọc được: nút bị khóa và lý do khóa.
  
  — verify: e2e ở 375 px; unit test web kiểm `role` và `aria-disabled`.

Harness:
- AC13: host-diff bỏ qua các thay đổi không do app gây ra:
  - bridge, veth gắn vào bridge đó, và route của network Docker không mang tên `net-dojo-*`. Tên network lấy từ Docker, không đoán theo tên interface.
  - địa chỉ IPv6 có cờ `temporary`.
  
  Các thay đổi sau vẫn bị báo: bridge, route hoặc interface khác của `net-dojo-*`, và mọi thay đổi khác. — verify: unit test `apps/api/test/host-snapshot.test.ts` với dữ liệu `ip -j` mẫu (bridge của dự án khác, IPv6 tạm thời đổi, bridge `net-dojo-*` lạ vẫn bị báo).
- AC14: Đối chứng ipvlan l3 trong `sandbox-egress.int.test.ts` qua ổn định. Trước khi sửa phải tìm và ghi lại nguyên nhân (skill `systematic-debugging`). — verify: chạy test đó 5 lần liền, 5/5 qua.

Nội dung lab (mỗi module qua `lab-content-reviewer`):
- AC15 (m05): lesson của `resolv-dig` ghi rõ: truy vấn nhiều loại bản ghi và đọc HEADER là phần tự luyện, không có check. — verify: đọc diff; `lab-content-reviewer` PASS.
- AC16 (m06):
  - Check issuer của `tls-ca-chain` nhận một CA hợp lệ có thêm thành phần trong tên, ví dụ `O=Lab`.
  - Hint 1 của `sni-mtls-incident` chỉ gợi một hướng, không chỉ ra cả hai chỗ lỗi.
  
  — verify: harness m06; lệnh check chạy trên một CA có `O=Lab` thì qua.
- AC17 (m07):
  - Regex nhận dạng `ct state vmap { established : accept, related : accept, … }`.
  - `nftables-basics/lesson.md` ghi đúng output `Translation not implemented` của iptables-nft 1.8.9.
  - `firewall-traffic-incident/lesson.md` bỏ câu khoanh vùng hộ người học.
  - Test ngân sách regex vẫn qua.
  
  — verify: unit test regex với dòng `vmap` thật; `lab-regex-budget.test.ts`; harness m07.
- AC18 (m08):
  - Id check `backend-still-slow` đổi thành `backend-direct-ok`.
  - Các check đo thời gian chỉ qua khi response mang một token. Token được sinh lúc setup và chỉ backend thật trả về, nên `echo_sleep` của nginx không qua được.
  
  — verify: harness m08; thử lối tắt `echo_sleep` thì check fail.
- AC19 (m09):
  - `mtu-pmtud-incident/lesson.md:39` đổi thành câu hỏi mở.
  - `local-forward-ssh` qua khi cổng 18080 được nghe bởi tiến trình `ssh`, dù `LocalForward` khai trên dòng lệnh hay trong file config.
  - Lối lách bằng proxy vẫn fail.
  
  — verify: harness m09; thử hai cách khai `LocalForward` và lối lách proxy.
- AC20 (m10):
  - Sửa bốn lỗi lesson trong review m10 r2:
    - câu "lúc đầu tất cả đều timeout";
    - thông báo lỗi trong `vpc-subnets`;
    - tham chiếu `conntrack(8)` thừa;
    - câu về chain `forward` stateful so với NACL.
  - Lối tắt `snat 10.101.2.0/24 to 198.51.100.12` trên `igw` bị check đánh trượt.
  
  — verify: harness m10; thử lối tắt thì fail.
- AC21 (bộ đề):
  - `description` của check i3 nói rõ câu trả lời phải lấy từ cache.
  - Regex SAN của i4 nhận `DNS:app.example` ở bất kỳ vị trí nào trong danh sách SAN.
  - Tiêu đề link nftables wiki trong F6 được kiểm và sửa nếu sai.
  
  — verify: harness bộ đề; unit test regex i4 với SAN đứng thứ hai.

Không đổi:
- AC22:
  - Các route, invariant và lab ngoài phạm vi trên giữ nguyên.
  - `verify full` qua một lần trên cây cuối cùng, gồm unit, build, tích hợp (harness mọi lab, bộ đề, host-diff) và e2e.
  - Review cuối không có lỗi chặn: correctness, sandbox-isolation (cho AC2, AC4, AC5, AC6), UI, lab-content.
  
  — verify: `flock -w 3600 /var/tmp/net-dojo-int.lock ~/.agents/bin/verify-receipt run full -- bash scripts/verify.sh full`; `verify-receipt check full --root .`.

## Open questions

None. Q-BH1 và Q-BH2 đã được quyết, xem Decisions.

## Decisions

- 2026-12-17 — Làm hết follow-up còn mở của giai đoạn B trước khi gộp, chạy `verify full` một lần ở cuối. Người dùng quyết.
- 2026-12-17 — Q-BH1: chưa tách PID namespace và `/srv/lab` cho từng sự cố; để sau. Người dùng quyết.
- 2026-12-17 — Q-BH2: lead tự làm trong một phiên, review bằng subagent; không dùng worker Orca. Thứ tự: API → UI → harness → nội dung lab, rồi review và `verify full`. Người dùng quyết.
