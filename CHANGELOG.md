# Changelog

Định dạng theo [Keep a Changelog](https://keepachangelog.com/). Chi tiết từng thay đổi ở `change-log/`.

## [Unreleased]

### Security
- Bỏ `learner.sysAdmin` và cờ `node-shell --sysadmin`: không shell, setup hay check nào của người học giữ `SYS_ADMIN`; lab `netns-veth` dùng node `host`, `ns-a`, `ns-b` do app tạo; D13 superseded ([chi tiết](change-log/2026-12-16-1520-remove-learner-sysadmin.md)).
- Bộ lọc egress nftables trong netns gốc của sandbox (`netdev egress` trên `eth0`): người học không còn ra được bridge của host qua macvlan/ipvlan tạo trên `eth0`; IPv4 chỉ qua khi đúng IP và `skuid 0`, ARP dùng mark ngẫu nhiên mỗi lần Start; D14 ([chi tiết](change-log/2026-12-16-1700-sandbox-egress-filter.md)).
- Route `/api/terminal/*`, kể cả GET, kiểm Origin và Sec-Fetch-Site; danh sách phiên không còn trả token; regex `exec-output` chỉ chạy trên 64 KiB đầu và regex lab có lookahead được neo; credential ttyd không còn trong argv của tiến trình API chạy trên host ([chi tiết](change-log/2026-12-16-1701-stage-a-hardening-h4.md)).

### Fixed
- Gia cố cuối giai đoạn C: rollback cluster chỉ xóa cluster do job tạo, phát hiện tài nguyên vắng mặt theo thông báo Docker 29, UI trạng thái k8s và job, test tích hợp chặt hơn, check và hint m01/m03/m11/m12 không lộ đáp án, Reset `coredns-ndots-incident` khôi phục Corefile mặc định (C-D2a) ([chi tiết](change-log/2026-12-19-1800-stage-c-followups.md)).
- Gia cố cuối giai đoạn B: vòng đời thi không kẹt (Submit sau hạn, phiên mất bộ đề, xóa sandbox khi thi xong, không mở shell lúc chấm), điểm lưu làm tròn xuống và nhãn "Broke a working part", UI trang thi, host-diff bỏ qua network Docker ngoài và IPv6 tạm thời, đối chứng ipvlan l3 ổn định, lối tắt và check sai của lab m05–m10 và bộ đề ([chi tiết](change-log/2026-12-17-1130-stage-b-hardening.md)).
- Regex conntrack và nft của module 3 chạy tuyến tính, chấp nhận dòng có accounting; test ngân sách thời gian cho mọi regex lab ([chi tiết](change-log/2026-12-16-2126-m03-regex-budget.md)).
- Tiến độ lab không mất mà không báo (`progressSaved: false`, hồi phục sau file hỏng, Check lỗi hạ tầng không tính lượt, Start lỗi giữ lab đang chạy); badge Passed lấy từ tiến độ đã lưu; topology xếp chồng không còn cạnh chạy sau box và nhãn đè nhau; viền focus cho hint, solution, Check results ([chi tiết](change-log/2026-12-16-1525-stage-a-hardening-h3.md)).

### Changed
- Terminal của node có `vim` đầy đủ thay cho `vim-tiny` ([chi tiết](change-log/2026-12-19-1000-sandbox-vim.md)).
- Điểm thi chỉ tính check cần sửa: check `atStart: pass` không có điểm, fail thì sự cố về 0%; so ngưỡng trước khi làm tròn; giữ 100 lần thi; Result có badge Partial; `solution.yaml` phải dùng `argv[0]` tuyệt đối ([chi tiết](change-log/2026-12-17-0800-exam-guard-scoring.md)).
- Test tích hợp dùng sandbox `net-dojo-test-*` riêng và không xóa sandbox thật; harness lab kiểm từng check lúc Start (`atStart: pass` cho check giữ nền), so ảnh chụp host gồm sysctl trước Start và sau Reset; host-diff chỉ bỏ qua veth có master là bridge đã biết; loader bắt `argv[0]` tuyệt đối ([chi tiết](change-log/2026-12-16-1705-stage-a-h2-harness.md)).
- Kiến trúc v3 và PRD v3: node kind được chạy privileged (D8), node-shell dùng `nsenter` thay `ip netns exec` (D11) ([chi tiết](change-log/2026-12-15-2331-sandbox-n1-fix.md)).

### Added
- Giai đoạn C tích hợp và bằng chứng T17: `net-dojo-dind`, cluster kind `net-dojo-k8s` kèm Envoy Gateway v1.10.0, workstation, job nền/SSE, bảng xem node kind, check `resource`, 7 lab module 11–12 (tổng 38 lab, 13/13 module đạt `curriculum:coverage`), trang Environment cho 3 env; AC23, UI end-to-end và vòng sửa review 1 (F1–F7) ([chi tiết](change-log/2026-12-19-1140-phase4-stage-c-t17.md)).
- 21 lab module 4–10 (TCP/UDP, DNS, HTTP/TLS, firewall, proxy, VPN, cloud mô phỏng) và bộ đề thi thử `net-mock-1`: 8 sự cố module 3–10, 60 phút, đạt 70%, có test chạy cả bài ([chi tiết](change-log/2026-12-17-0700-labs-m04-m10-mock-v1.md)).
- Trang Exam và Result: đồng hồ của server, 8 sự cố với Terminal và Topology, Submit, xem điểm từng check; sidebar đếm giờ; trang lab và Environment khóa thao tác khi đang thi; kết quả check mang câu mô tả ([chi tiết](change-log/2026-12-17-0130-exam-result-pages.md)).
- Gate thi thử AC22 (hint, lời giải, Start/Reset lab, xóa sandbox trả 409 khi đang thi); phiên thi là chủ sandbox cho Terminal và Topology, khôi phục khi API khởi động lại ([chi tiết](change-log/2026-12-16-2230-exam-gate-owner.md)).
- Bộ đề thi thử nạp từ `labs/mock/` và route `GET /api/mocks`; engine thi và 7 route `/api/exam/*` (Start nền, đồng hồ ở server, Check từng sự cố, khóa và chấm khi Submit hoặc hết giờ) ([chi tiết](change-log/2026-12-16-2155-exam-engine-mocks.md)).
- Hợp đồng thi thử (`exam-api.ts`): bộ đề 8 sự cố `i1-`…`i8-`, module 1–10, dải địa chỉ riêng, API thi; ARCHITECTURE v5.0 mục "Thi thử" ([chi tiết](change-log/2026-12-16-2126-exam-contract.md)).
- Phase 4 wave 4: 3 lab module 2 (namespace và veth với `learner.sysAdmin`, bridge và `ip_forward`, sự cố Linux networking) ([chi tiết](change-log/2026-12-16-1130-labs-m02.md)).
- Phase 4 wave 4: 3 lab module 3 (SNAT/MASQUERADE, DNAT, sự cố NAT) bằng nftables ([chi tiết](change-log/2026-12-16-1059-labs-m03.md)).
- Phase 4 wave 4: 3 lab module 1 (địa chỉ và subnet, ARP và gateway, sự cố sai mask) ([chi tiết](change-log/2026-12-16-1102-labs-m01.md)).
- Phase 4 wave 4: lab `learner.sysAdmin` chạy setup, solution và check với `node-shell --sysadmin`; namespace người học tạo còn sau khi shell đóng (D13) ([chi tiết](change-log/2026-12-16-1105-sysadmin-labs.md)).
- Phase 4 wave 4: lab module 0 `debug-flow-layers` (sự cố, quy trình debug link → IP → route → port) ([chi tiết](change-log/2026-12-16-1059-labs-m00.md)).
- Phase 4 wave 4: `curriculum/net-devops.yaml` (13 module), lệnh `npm run curriculum:coverage`, harness lab lọc theo module và kiểm Start < 10 s ([chi tiết](change-log/2026-12-16-1047-curriculum-coverage.md)).
- Phase 4 wave 3: trang Labs và LabDetail (Start, Check từng check, gợi ý, lời giải, Reset có xác nhận), panel Terminal chọn node, tab Topology ([chi tiết](change-log/2026-12-16-0950-web-labs-terminal-topology.md)).
- Phase 4 wave 3: khung web, trang Environment và Path, bộ e2e Playwright chạy trong `verify full` ([chi tiết](change-log/2026-12-16-0914-web-shell-env-path.md)).
- Phase 4 wave 3: terminal theo node qua ttyd và proxy WebSocket, phiên đóng khi Start, Reset, Delete; prompt `[node]` ([chi tiết](change-log/2026-12-16-0913-terminal-backend.md)).
- Phase 4 wave 3: `GET /api/labs/:id/topology` đọc địa chỉ và route thật của từng node ([chi tiết](change-log/2026-12-16-0910-topology-api.md)).
- Phase 4 wave 2: runtime lab với khóa sandbox, tiến độ lưu atomic, `POST /api/labs/:id/*`, `GET /api/progress`, harness lab ([chi tiết](change-log/2026-12-16-0905-phase4-wave2-runtime.md)).
- Phase 4 wave 2: vòng đời sandbox và dựng topology, loader lab và `labs:validate`, evaluator 5 loại check, `GET /api/env`, `GET /api/labs` ([chi tiết](change-log/2026-12-16-0830-phase4-wave2-engine.md)).
- Phase 4 wave 1: image sandbox với `node-shell`, schema lab và 5 loại check, gọi tiến trình và Docker chỉ qua tên `net-dojo-*`, `GET /api/preflight`, `DESIGN.md` v2 ([chi tiết](change-log/2026-12-16-0039-phase4-wave1.md)).
- Khung mã phase 3: workspace, API có guard và `/api/health`, web có brand, lint cấm shell, hook gitleaks, verify ba tầng ([chi tiết](change-log/2026-12-15-2357-phase3-skeleton.md)).
- `PRODUCT.md` cho công việc UI (impeccable init): người dùng, mục đích, bối cảnh laptop một màn hình, ngôn ngữ đề thi tiếng Việt.
- Dựng khung context cho agent, design đã duyệt, chép giáo trình nguồn ([chi tiết](change-log/2026-12-15-2058-agent-context-setup.md)).
