# PRD: Net Dojo
Doc: NETDOJO-PRD-001    Version: v5    Updated: 2026-12-16 08:26 +0700
Status: approved    Type: spec    Owner: Claude (Lead), người dùng duyệt    Approved by: người dùng, 2026-12-15 (v1 không sửa; v2 chỉ đổi header; v3 sửa AC6 theo D8, người dùng đồng ý 2026-12-15; v4 sửa AC6 theo D12, người dùng chọn 2026-12-16; v5 ghi khoảng trống nft trong verify của AC4, người dùng chọn 2026-12-16)

Căn cứ: design đã duyệt `docs/specs/2026-12-15-net-dojo-design.md` (NETDOJO-DES-001 v1.0). Các giả định 1–7 và phạm vi MVP (a) được người dùng chấp nhận ngày 2026-12-15.

## Problem

Người dùng chưa biết gì về mạng và muốn đi sâu vào DevOps. Tài liệu sẵn có (giáo trình a-to-z) chỉ có văn bản: không có lab, không chấm điểm, thiếu Linux networking, công cụ quan sát gói tin và mạng cloud, và có chỗ sai hoặc lỗi thời (`context/source-a-to-z.md`). Kube Dojo đã chứng minh cách học hiệu quả với người dùng này: làm trên hệ thống thật, có Check/Reset và lời giải, có bài thi có giờ. Nhưng Kube Dojo chỉ dạy Kubernetes, còn phần mạng bên dưới thì không.

## Users

Một người duy nhất: chủ dự án, học một mình trên máy Linux của mình, có Docker. Đã dùng terminal Linux cơ bản được (giả định 2), chưa biết gì về mạng, chưa dùng cloud. Có một vai trò, không đăng nhập, không phân quyền.

## Outcomes

1. Người học đi hết lộ trình 13 module (0–12) chỉ bằng app: đọc bài, làm lab trong terminal, bấm Check, dùng gợi ý khi bí, Reset để làm lại.
2. Mỗi module có ít nhất 2 lab dựng để hiểu và 1 lab sự cố (module 0 chỉ cần 1 lab sự cố). Tổng cộng ít nhất 37 lab.
3. Cuối khóa có bài thi thử sự cố: 60 phút, 8 sự cố. Thước đo xong khóa: hoàn thành mọi module và đạt từ 70%.
4. Mọi thao tác chỉ diễn ra trong sandbox. Máy host và tài nguyên không do app tạo (kể cả Kube Dojo) không bị đụng tới.
5. Start một lab trong sandbox mạng xong dưới 10 giây (không tính lần tải image đầu). Chạy được trên máy 8 GB RAM.

## Scope

- MVP (người dùng chọn phương án a), giao theo 3 giai đoạn, coi là xong khi đủ cả ba:
  - A: khung app chép từ Kube Dojo; sandbox mạng; trang Sandbox, Labs, LabDetail, Terminal, Topology, Path; module 0–3.
  - B: module 4–10; bài thi thử sự cố (Exam, Result).
  - C: môi trường Docker-in-Docker và kind; module 11–12.
- Later: module "shell cơ bản" (chỉ làm nếu giả định 2 sai); lab CDN và proxy forward (hiện chỉ có bài khái niệm); bài thi có sự cố Docker hoặc K8s.
- Not doing: track Software Engineer; chế độ hosted, nhiều người dùng, đăng nhập; cloud thật; thiết bị mạng của hãng và chứng chỉ mạng; three.js (lý do ở design mục 3).

## Acceptance criteria

Sandbox và an toàn

- AC1: Start một lab tạo container `net-dojo-sandbox` mới từ image ghim theo digest và dựng đúng topology khai báo: mỗi node là một network namespace có interface, địa chỉ và route như trong `lab.yaml`. — verify: test tích hợp so `ip -j addr` và `ip -j route` của từng node với topology của 3 lab mẫu.
- AC2: Start lab trong sandbox mạng xong dưới 10 giây khi image đã có sẵn. — verify: test tích hợp đo thời gian Start cho mọi lab module 0–10, ngưỡng 10 s.
- AC3: Reset xóa và tạo lại sandbox, đưa lab về trạng thái đầu. Sau Reset, Check trả đúng kết quả như lúc vừa Start. — verify: harness lab: áp lời giải, Reset, Check phải fail đúng như trước khi làm.
- AC4: Sau khi Start, làm, Check, Reset và Delete một lab, route, rule nftables/iptables, `resolv.conf` và danh sách interface của host không đổi, trừ bridge và rule Docker dành cho container của app. — verify: test tích hợp chụp `ip -j route`, `ip -j link`, `nft -j list ruleset` của host trước và sau, so sánh sau khi lọc phần của Docker cho `net-dojo-*`. Phần nftables không có test tự động vì đọc ruleset của host cần root; nó được bảo đảm bằng thiết kế (app không gọi `nft` hay `iptables` trên host, chỉ Docker tạo rule) — người dùng chọn 2026-12-16.
- AC5: App chỉ tạo và xóa container, volume, network và cluster tên `net-dojo-*`. Một container mồi `kube-dojo-decoy` và một container không tên tiền tố vẫn còn sau toàn bộ test. — verify: test tích hợp có container mồi.
- AC6: Container sandbox chạy `--read-only` với đúng danh sách tmpfs trong `docs/ARCHITECTURE.md`, không chạy `--network host`, không mount Docker socket, không mount thư mục host nào, và chỉ có tập capability của D12 (`CapDrop` là `ALL`, `CapAdd` đúng danh sách trong `docs/ARCHITECTURE.md`, `no-new-privileges`). Chỉ `net-dojo-dind` và các node `net-dojo-k8s-*` do kind tạo được chạy privileged (D8). Workstation chỉ mount `.data/kubeconfig`, ở chế độ chỉ đọc. — verify: test đọc `docker inspect` của từng container app tạo (`ReadonlyRootfs`, `Tmpfs`, `CapDrop`, `CapAdd`, `SecurityOpt`, `Privileged`, `Mounts`, `NetworkMode`).
- AC7: Lab chạy được khi máy không có Internet, sau lần tải image đầu. — verify: test tích hợp chạy harness mọi lab với sandbox không có route ra ngoài.
- AC8: Khi Docker không chạy, user không có quyền Docker, hoặc host dùng cgroup v1, trang Sandbox báo rõ lỗi gì và cách khắc phục. Không có thao tác nào khác được thực hiện. — verify: test API với runner Docker giả cho từng lỗi.

Lab và chấm điểm

- AC9: Lab khai báo bằng `lab.yaml` gồm topology, các bước setup (argv cố định theo node), mục tiêu, check, ba mức gợi ý và lời giải tham chiếu. File sai schema bị từ chối khi nạp, kèm tên file và trường lỗi. — verify: `labs:validate` trên bộ lab thật và trên fixture sai.
- AC10: Check hỗ trợ đúng các loại `exec-output`, `reachable`, `dns-answer`, `http`, `route-via`, và `resource` cho module 12. Loại khác bị từ chối khi nạp. — verify: unit test evaluator cho từng loại, kèm một loại lạ bị từ chối.
- AC11: Check trả kết quả theo từng check (đạt hay không, thông báo lỗi), không gộp thành một điểm chung. Mỗi check có thời gian chờ và cửa sổ thử lại khai báo được. — verify: unit test evaluator; observation trên LabDetail.
- AC12: Mọi lab có test tích hợp chứng minh: chưa làm thì Check fail, áp lời giải thì pass, Reset khôi phục. Lab sự cố chứng minh thêm là lỗi tái hiện được ngay lúc Start. — verify: harness lab chạy toàn bộ lab, exit 0.
- AC13: Đủ số lab theo Outcome 2 cho mọi module 0–12, và mỗi competency trong `curriculum/net-devops.yaml` có ít nhất một lab. — verify: lệnh coverage curriculum exit 0.
- AC14: Mỗi bài giảng bằng tiếng Việt, dẫn các trang nguồn chính thức đã dùng, và qua một lượt review `lab-content-reviewer` có kết quả PASS. Không bài nào chứa các lỗi đã liệt kê trong `context/source-a-to-z.md`. — verify: báo cáo review trong `livrables/reviews/`; grep các câu sai đã biết.
- AC15: Văn bản lấy từ giáo trình nguồn có ghi nguồn và thông báo giấy phép. — verify: observation trên bài giảng; trước đó phải đóng câu hỏi mở Q1.

Terminal và Topology

- AC16: Terminal mở shell trong môi trường của lab đang mở. Thanh chọn node liệt kê đúng các node của topology; chọn một node thì có shell trong namespace của node đó. — verify: test e2e với API giả; test tích hợp chạy `ip netns identify` trong shell.
- AC17: Terminal chỉ mở được qua API trên loopback, có token theo phiên và kiểm Origin. Origin lạ hoặc token sai thì bị từ chối. — verify: test tích hợp WebSocket với Origin lạ và token sai.
- AC18: Trang Topology vẽ sơ đồ 2D gồm node, link, địa chỉ IP và route của lab đang chạy, lấy từ trạng thái thật. Khi người học đổi IP hoặc route trong terminal, bấm làm mới thì sơ đồ đổi theo. — verify: test e2e với dữ liệu giả; observation trên lab module 2.
- AC19: Trang Topology chỉ đọc: không có thao tác nào làm đổi sandbox. — verify: test registry liệt kê route ghi; route của Topology là `GET`.

Thi thử

- AC20: Bài thi dựng cùng lúc 8 sự cố trong một sandbox, mỗi sự cố có tiền tố node `i1-` đến `i8-` và dải địa chỉ riêng. Chuyển qua lại giữa các sự cố không mất phần đã làm. — verify: test tích hợp engine thi: sửa sự cố 1, chuyển sang 2 rồi về 1, Check vẫn đạt.
- AC21: Bài thi dài 60 phút. Bộ đếm giờ và việc khóa bài nằm ở server. Hết giờ thì khóa bài và chấm tự động. Tải lại trang không làm mất giờ hay bài. — verify: test engine với đồng hồ giả.
- AC22: Trong lúc thi, gợi ý và lời giải của mọi lab trả 409, và không xóa được sandbox. — verify: test API.
- AC23: Trang Result hiện điểm theo từng check của từng sự cố, tổng phần trăm và ngưỡng đạt 70%. — verify: test e2e.
- AC24: Bài thi v1 chỉ lấy sự cố từ module 1–10. — verify: test nạp bộ đề.

Docker và Kubernetes (giai đoạn C)

- AC25: Module 11 chạy trong `net-dojo-dind`. Lệnh `docker` trong terminal chỉ thấy Docker bên trong dind, không thấy container của host. Reset xóa container và network trong dind nhưng giữ cache image. — verify: test tích hợp so `docker ps` trong dind và trên host.
- AC26: Module 12 dùng cluster kind tên `net-dojo-k8s` (1 control-plane, 2 worker), kubeconfig riêng ở `.data/`. App không đọc hay ghi `~/.kube/config`. Cluster được tạo khi người dùng bấm, có tiến trình và log. — verify: test tích hợp; test kiểm `~/.kube/config` không đổi.
- AC27: Lab module 12 xem được rule kube-proxy trên node kind (`nft list ruleset` hoặc `iptables-save`) qua thanh chọn node. — verify: test tích hợp một lab module 12.

Giao diện, tiến độ và chạy song song

- AC28: Trang Path hiện 13 module, số lab đã đạt trên tổng số lab mỗi module, và lab tiếp theo nên làm. Tiến độ còn nguyên sau khi khởi động lại app. — verify: test e2e; test store tiến độ.
- AC29: Mỗi trang có trạng thái rỗng, đang tải và lỗi. Mỗi lỗi nói đã xảy ra gì và làm gì tiếp. — verify: test e2e với API giả trả lỗi.
- AC30: Thao tác phá hủy (Reset, Delete sandbox, Delete cluster) nêu đúng tài nguyên sẽ bị xóa và hỏi xác nhận trước. — verify: test e2e.
- AC31: Giao diện đạt WCAG 2.2 AA: focus nhìn thấy được, control có nhãn, tương phản AA, tôn trọng `prefers-reduced-motion`, terminal dùng được hoàn toàn bằng bàn phím và có cách thoát ra. Dùng được ở 1280 px và 375 px. — verify: test e2e có kiểm a11y; review `ui-ux-checklist`.
- AC32: Giao diện theo brand Bạch Kim Hoàng Thổ. Nhãn UI tiếng Anh, bài giảng tiếng Việt. — verify: `brand_check.py scan` trên CSS của web exit 0; review UI.
- AC33: API và web chỉ bind `127.0.0.1`, cổng khác Kube Dojo (4000/5173). Request có Host hoặc Origin lạ bị 403. Id lab hay tên node sai mẫu bị 400. — verify: test API.
- AC34: Net Dojo và Kube Dojo chạy cùng lúc trên một máy không đụng nhau: không trùng cổng, tên container hay cluster. — verify: observation, chạy cả hai rồi tạo sandbox và cluster mỗi bên.
- AC35: Host process chỉ chạy bằng `execFile` với mảng tham số. Lệnh từ file lab chỉ chạy trong sandbox, dind hoặc kind. — verify: lint hoặc test cấm `exec`/`spawn` với `shell: true` trong `apps/api`; review `sandbox-isolation-reviewer`.

## Constraints

- Dữ liệu lưu: tiến độ học và kết quả thi, dạng file JSON trong `.data/` trên máy người dùng. Không có dữ liệu cá nhân nhạy cảm, không gửi đi đâu, nên không áp dụng mục luật dữ liệu cá nhân.
- Quy mô: một người dùng, một sandbox mạng tại một thời điểm, cộng thêm dind (module 11) hoặc kind (module 12).
- Nền tảng: Linux (Ubuntu 22.04+ hoặc Debian 12+), Docker Engine, cgroup v2, Node.js 24+, máy 8 GB RAM, 20 GB đĩa trống.
- Ngân sách và deadline: không có. Không dùng dịch vụ trả phí.
- Stack, quy tắc an toàn, nguồn nội dung, ngôn ngữ: theo design mục 4 và 7, cùng Invariants trong `AGENTS.md`.

## Open questions

- Q1 — Repo gốc, tác giả và thông báo giấy phép của giáo trình nguồn. Chủ: người dùng. Mặc định: chưa có thì viết mới, không chép văn bản nguồn. Chặn: AC15 (không chặn MVP).
- Q2 — Đã chốt 2026-12-15: `NET_ADMIN` + `SYS_ADMIN` + AppArmor unconfined, shell người học bỏ `SYS_ADMIN` (ARCHITECTURE D1, D11).
- Q3 — dind trên Docker 29 (S2) và kube-proxy nftables trên kind (S3). Chủ: Lead. Mặc định: nếu S3 không đạt thì dạy iptables mode và ghi nftables là kiến thức đọc thêm. Chặn: giai đoạn C.
- Q4 — Đã chốt 2026-12-15: commit `ce7085b` (ARCHITECTURE D6).
- Q5 — Cổng cụ thể. Chủ: Lead ở phase 2. Mặc định: API 4100, web 5273. Chặn: không chặn.
