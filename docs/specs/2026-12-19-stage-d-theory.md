# Spec: Giai đoạn D (lý thuyết networking: tab Theory trong lab và trang lý thuyết module)

Doc: NETDOJO-SPC-004    Version: v4    Updated: 2026-12-19 16:35 +0700
Status: approved    Type: spec    Owner: lead (Claude)    Approved by: người dùng, 2026-12-19 (duyệt v2, nhận mặc định OQ1–OQ4)

Căn cứ:
- Trao đổi với người dùng ngày 2026-12-19 (mục Decisions).
- Design `docs/specs/2026-12-15-net-dojo-design.md` §7.5 (lộ trình module 0–12).
- PRD `docs/PRD.md` v5: AC15 (văn bản từ giáo trình nguồn, đang chặn bởi Q1), AC31 (a11y), AC32 (brand).

PRD v5 chưa có yêu cầu nào về lý thuyết. Spec này bổ sung một khả năng mới; xem OQ2.

## Problem

Lý thuyết hiện chỉ nằm trong mục 1 của mỗi `lesson.md`, dài 190–570 từ, và chỉ đủ để làm nhiệm vụ của lab. 13 bài sự cố (`kind: incident`) không có phần lý thuyết. Người học gặp hai khoảng trống:
- làm xong lab mà không hiểu vì sao lab chạy được;
- không có bức tranh tổng thể của module trước khi vào terminal.

Nhiều chủ đề nền mà người làm DevOps hay gặp chưa được dạy ở đâu cả. Ví dụ: Ethernet/MAC, ICMP, DHCP, IPv6, cửa sổ TCP và congestion control, HTTP/2 và HTTP/3, CDN.

## Outcomes

- Mỗi module 0–12 có một trang lý thuyết. Trang này dạy đủ chủ đề của module (bảng T bên dưới), kể cả phần chưa có lab, và có câu tự kiểm tra kèm đáp án ẩn.
- Mỗi lab có tab `Theory` ở cột trái, đặt cạnh `Lesson`. Bài guided giải thích vì sao lab chạy được bằng cách đi theo gói tin qua từng bước. Bài sự cố nêu kiến thức cần có, không lộ lỗi.
- Lesson ngắn lại: phần khái niệm còn một đoạn tóm tắt kèm câu trỏ sang tab Theory. Nhiệm vụ và cách tự kiểm tra giữ nguyên.
- Mọi nội dung mới đúng theo nguồn chính thức và qua `lab-content-reviewer`.

## Non-goals

- Không chấm điểm câu tự kiểm tra và không lưu tiến độ đọc.
- Không thêm lab mới cho các chủ đề "đọc thêm".
- Không vẽ sơ đồ bằng ảnh hay mermaid, không thêm thư viện renderer.
- Không có tìm kiếm toàn văn, không dịch sang ngôn ngữ khác.
- Không sửa check, setup hay solution của lab hiện có, không sửa bộ đề thi thử.
- Không chép văn bản từ `sources/a-to-z-of-networking/` khi Q1 (giấy phép) chưa đóng.

## Constraints

- Làm trên nhánh `phase4-stage-d`, tách từ `phase4-stage-c` (Decisions 2026-12-19). Không gộp `phase4-stage-d` vào `main` trước `phase4-stage-c`.
- Ngôn ngữ: nội dung lý thuyết viết tiếng Việt, giữ thuật ngữ tiếng Anh khi đó là tên chuẩn; nhãn UI tiếng Anh (AGENTS.md).
- Nguồn: mỗi file lý thuyết có mục `## Nguồn` dẫn trang chính thức, gồm man page (man7.org), RFC (datatracker.ietf.org), nftables wiki, WireGuard docs, docs.docker.com, kubernetes.io, kind.sigs.k8s.io, gateway-api.sigs.k8s.io. Câu nói về hành vi Linux phải khớp man page của iproute2, nftables và kernel docs.
- Ví dụ địa chỉ dùng dải tài liệu (192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24, 2001:db8::/32) hoặc dải 10.x như lab (AGENTS.md, Traps).
- Không nhắc lại các lỗi đã ghi trong `context/source-a-to-z.md`: TCP gửi từng gói rồi chờ ACK, kube-proxy iptables "stateless", Weave là CNI đang dùng, ingress-nginx "phổ biến nhất", phân lớp A/B/C là kiến thức chính.
- Không thêm dependency. Dùng `react-markdown`, `remark-gfm`, `rehype-sanitize` và các component `Tabs`, `Collapsible` đã có.
- Sơ đồ là khối ` ```diagram ` vẽ bằng ký tự, mỗi dòng tối đa 72 cột.
- Đáp án tự kiểm tra là khối ` ```answer ` đặt ngay sau câu hỏi.

### Bố cục file

| File | Bắt buộc có các mục (heading `##`) | Độ dài tối thiểu (`wc -w` cả file) |
|---|---|---|
| `labs/mXX/theory.md` (module) | `Module này giải quyết gì`, `Khái niệm cốt lõi`, `Các lab trong module`, `Đọc thêm`, `Tự kiểm tra` (ít nhất 5 khối `answer`), `Nguồn` (ít nhất 3 link `https://`) | 1.500 |
| `labs/mXX/<lab>/theory.md` (guided, drill) | `Bức tranh`, `Đi theo gói tin` (ít nhất 1 khối `diagram`), `Hiểu lầm hay gặp`, `Nguồn` | 600 |
| `labs/mXX/<lab>/theory.md` (sự cố) | `Kiến thức cần có`, `Nguồn` | 200 |

Không có giới hạn trên: mỗi bài dài theo nhu cầu của chủ đề. Bài dài phải dài vì có thêm nội dung (bước gói tin, ví dụ, trường hợp biên), không vì lặp ý hay độn chữ; `lab-content-reviewer` kiểm điều này (AC13). Giới hạn kỹ thuật duy nhất là 256 KiB mỗi file (AC4).

Một lab là bài sự cố khi `lab.yaml` của nó có `kind: incident`; `guided` và `drill` dùng hàng guided. Thư mục module dùng tên `labs/m00` đến `labs/m12` như hiện có.

### Bảng T: chủ đề tối thiểu của trang module

| Module | Chủ đề phải có (in nghiêng: mục "Đọc thêm", chưa có lab) |
|---|---|
| 0 | Mô hình OSI và TCP/IP, đóng gói và tên PDU theo tầng, quy trình debug link → IP → route → port → DNS → TLS → app |
| 1 | IPv4, CIDR, subnet, gateway, ARP; *Ethernet/MAC và switch học MAC, broadcast domain, ICMP (echo, unreachable, TTL và traceroute), DHCP (DORA), IPv6 (link-local, NDP, SLAAC)* |
| 2 | Interface, bảng route và longest prefix match, netns, veth, bridge, `ip_forward`; *VLAN 802.1Q, policy routing (`ip rule`), route tĩnh và động (khái niệm OSPF, BGP)* |
| 3 | SNAT, MASQUERADE, DNAT, PAT, conntrack và trạng thái, hook netfilter; *hairpin NAT, CGNAT, NAT traversal* |
| 4 | Port, socket, header TCP, bắt tay, trạng thái, cửa sổ trượt và ACK tích lũy, retransmission, UDP; *congestion control (slow start, cwnd, CUBIC, BBR), MSS, Nagle và delayed ACK* |
| 5 | Phân cấp DNS, recursive và authoritative, loại bản ghi, TTL và cache, negative cache, `resolv.conf` (`search`, `ndots`); *systemd-resolved, DNSSEC, DoT và DoH* |
| 6 | Ngữ nghĩa HTTP (method, status, header), keep-alive, TLS 1.3 handshake, PKI và chuỗi chứng chỉ, SNI, mTLS; *HTTP/2 multiplexing, HTTP/3 và QUIC, ALPN, HSTS* |
| 7 | Netfilter, table, chain, hook và priority của nftables, lọc stateful, default policy, đối chiếu iptables; *vì sao không chặn ICMP bừa (PMTUD)* |
| 8 | Forward và reverse proxy, cân bằng tải L4 và L7, health check, `X-Forwarded-*` và `Forwarded`, timeout và keep-alive; *thuật toán cân bằng tải (round robin, least connections, hash), PROXY protocol, CDN và `Cache-Control`* |
| 9 | Khái niệm VPN, WireGuard và AllowedIPs, SSH tunnel L/R/D, MTU, phân mảnh, PMTUD; *IPsec, MSS clamping, overhead của overlay (VXLAN)* |
| 10 | VPC, subnet public và private, route table, internet gateway, NAT gateway, security group, bastion; *NACL stateless so với SG stateful, peering và transit, private endpoint* |
| 11 | Driver mạng Docker (bridge, host, none), `docker0`, veth, publish port và DNAT, DNS nội bộ `127.0.0.11`, network tự định nghĩa; *macvlan, ipvlan, overlay* |
| 12 | Mô hình mạng Kubernetes, CNI, Pod tới Pod, Service (ClusterIP, NodePort, LoadBalancer), EndpointSlice, kube-proxy (iptables, nftables), CoreDNS và `ndots`, NetworkPolicy, Gateway API; *Ingress, IPVS mode* |

## Commands

Theo AGENTS.md: `npm test`, `npx vitest related --run <files>`, `npm run test:e2e`, `npm run labs:validate`, `npm run curriculum:coverage`, `bash scripts/check-context.sh`, `~/.agents/bin/verify-receipt run <tier> -- bash scripts/verify.sh <tier>`.

## Touch points

- Shared: `packages/shared/src/labs-api.ts` (schema response lý thuyết), `packages/shared/src/ids.ts` (allow-list module id).
- API: `apps/api/src/labs/loader/index.ts` (đọc `theory.md` của lab và module), `apps/api/src/routes/labs.ts` cùng registry route (2 route mới).
- Web: `apps/web/src/pages/LabDetail/LabDetailPage.tsx` (tab), `apps/web/src/components/lab/LabMarkdown.tsx` (khối `answer`, `diagram`), `apps/web/src/pages/Path/` (link Theory), trang mới cho lý thuyết module, `apps/web/src/routes.tsx`, `apps/web/src/lib/api.ts`, `query-keys.ts`.
- Test: `tests/unit/theory-content.test.ts` (mới), unit test của loader và route, `tests/e2e/` cùng fake API.
- Nội dung: `labs/mXX/theory.md` (13 file), `labs/mXX/<lab>/theory.md` (38 file), `labs/mXX/<lab>/lesson.md` (38 file, chỉ phần khái niệm).

## Testing strategy

- Unit cho loader, route, schema và renderer.
- Unit `theory-content.test.ts` kiểm bố cục và độ dài tối thiểu của mọi file lý thuyết. Đây là cơ chế giữ chuẩn cho worker; khi test fail, nó in tên file và luật bị vi phạm.
- e2e cho tab, trang module, khối đáp án và sơ đồ, khóa trong lúc thi, a11y ở 375 px và 1280 px.
- Đúng sai của nội dung do `lab-content-reviewer` kiểm, mỗi module một báo cáo.
- Harness lab (`test:int`) chạy trong `verify full` để chứng minh lab không đổi hành vi.

## Boundaries

- Always: dẫn nguồn chính thức; chạy `theory-content.test.ts` trước khi nộp; giữ nguyên lệnh và check trong lesson.
- Ask first: thêm dependency; đổi `lab.yaml`, `solution.yaml` hoặc `labs/mock/`; đổi độ dài tối thiểu hay bố cục ở bảng "Bố cục file" (chỉ được đổi qua mục Decisions, sau khi người dùng duyệt pilot); dùng văn bản của giáo trình nguồn.
- Never: render HTML thô trong markdown; nêu nguyên nhân lỗi hay lệnh sửa của bài sự cố trong tab Theory; khẳng định một hành vi kernel mà không có nguồn.

## Acceptance criteria

API và dữ liệu:
- AC1: `GET /api/modules/:id/theory` với `id` từ 0 đến 12 trả `{ id, title, theory, labs: [{ id, title }] }`. `title` lấy từ `curriculum/net-devops.yaml`, `labs` theo thứ tự trên trang Path. — verify: unit test route.
- AC2: `GET /api/labs/:id/theory` trả `{ id, theory }` cho mọi lab có `theory.md`. Response của `GET /api/labs/:id` giữ nguyên các trường hiện có (không thêm `theory`). — verify: unit test route; test contract hiện có vẫn pass.
- AC3: Input sai bị từ chối:
  - module `id` không khớp `^(?:[0-9]|1[0-2])$` trả 400;
  - module hợp lệ nhưng thiếu `theory.md` trả 404 `THEORY_NOT_FOUND`;
  - lab id sai mẫu trả 400, lab không tồn tại trả 404 như các route lab hiện có.
  
  — verify: unit test route, một ca cho mỗi trường hợp.
- AC4: Loader đọc `theory.md` của lab và module theo cùng luật với `lesson.md`: tối đa 256 KiB, không là symlink, không rỗng hay chỉ có khoảng trắng. Vi phạm thì thành lỗi catalog, nêu tên file. Thiếu file thì không lỗi catalog (AC13 mới bắt). — verify: unit test loader, một ca cho mỗi luật.
- AC5: Khi đang thi, hai route lý thuyết trả 409 `EXAM_IN_PROGRESS` giống route hint. Web hiện tab Theory và trang module ở trạng thái khóa, kèm lý do. — verify: unit test route; e2e trên fake API.

Giao diện:
- AC6: Cột trái trang lab có hai tab `Lesson | Theory`, mặc định là `Lesson`, đổi tab được bằng phím mũi tên. Đầu tab Theory có link tới trang module. Đổi tab không đóng terminal và không reload cột phải. — verify: e2e.
- AC7: Mỗi hàng module trên trang Path có link `Theory` tới `/path/:moduleId`. Trang đó hiện lý thuyết module, mục lục các heading `##` có link tới từng mục, và danh sách lab, mỗi lab có link tới trang lab. — verify: e2e.
- AC8: Hai loại khối đặc biệt hiển thị đúng:
  - Khối `answer` ẩn sau nút `Show answer`. Nút có `aria-expanded` và mở được bằng Enter hoặc Space.
  - Khối `diagram` không xuống dòng, nằm trong vùng cuộn ngang riêng, vùng này nhận focus và có `aria-label`.
  - Ở 375 px, chính trang (không tính vùng sơ đồ) không cuộn ngang.
  
  — verify: unit test `LabMarkdown`; e2e ở 375 px.
- AC9: Lọc nội dung không đổi: HTML thô trong `theory.md` không được render, link `javascript:` và ảnh ngoài bị bỏ, như với `lesson.md`. — verify: unit test `LabMarkdown` với nội dung lý thuyết độc hại.
- AC10: Phần UI mới đạt PRD AC31 (WCAG 2.2 AA, 375 px và 1280 px) và AC32 (brand). — verify: e2e có kiểm a11y; `brand_check.py scan`; review `ui-ux-checklist`.

Nội dung:
- AC11: Đủ file: 13 file `labs/mXX/theory.md` và 38 file `labs/mXX/<lab>/theory.md`, mỗi file đúng bố cục và đạt độ dài tối thiểu ở bảng "Bố cục file". Mọi dòng trong khối `diagram` tối đa 72 cột. Không file nào link vào `sources/`. — verify: `npx vitest run tests/unit/theory-content.test.ts`.
- AC12: Trang module phủ mọi chủ đề ở hàng của nó trong bảng T. Chủ đề in nghiêng nằm trong mục `Đọc thêm`. — verify: báo cáo `lab-content-reviewer` của module có checklist bảng T, đánh dấu từng chủ đề.
- AC13: Mỗi module (trang module, các tab Theory và lesson đã rút gọn) qua `lab-content-reviewer` với kết quả PASS, tối đa hai vòng. Báo cáo lưu ở `livrables/reviews/2026-MM-DD-theory-mXX-rN.md`. Reviewer kiểm:
  - đúng theo nguồn chính thức;
  - tiếng Việt người mới đọc hiểu được;
  - độ dài vừa với chủ đề: không lặp ý, không độn chữ, không bỏ bước cần để hiểu;
  - không có lỗi đã liệt kê trong `context/source-a-to-z.md`;
  - không có đoạn chép từ `sources/`.
  
  — verify: báo cáo PASS cho đủ 13 module; `grep -rniE "stateless|weave|phổ biến nhất" labs/*/theory.md labs/*/*/theory.md`, mỗi kết quả grep được reviewer xác nhận là dùng đúng nghĩa.
- AC14: Tab Theory của bài sự cố không nêu nguyên nhân lỗi và không chứa lệnh sửa có trong `solution.yaml` của lab đó. — verify: reviewer đối chiếu từng bài sự cố, ghi vào báo cáo của AC13.
- AC15: Lesson rút gọn: phần khái niệm còn tối đa 150 từ và có một câu trỏ sang tab Theory. Các mục nhiệm vụ, quan sát và tự kiểm tra giữ nguyên lệnh và kết quả mẫu. — verify: reviewer đối chiếu `git diff main -- 'labs/**/lesson.md'`, ghi vào báo cáo AC13.

Không đổi và quy trình:
- AC16: Lab và bộ đề không đổi hành vi: `git diff --stat main...HEAD -- 'labs/**/lab.yaml' 'labs/**/solution.yaml' labs/mock` rỗng; harness lab mọi module pass. — verify: lệnh `git diff`; `test:int` trong `verify full`.
- AC17: Pilot là cổng duyệt. Worker làm xong phần UI, API và toàn bộ nội dung m01, lead review (trang module, 3 tab Theory, 3 lesson rút gọn), và m01 qua AC13. Người dùng đọc rồi duyệt trước khi worker nào bắt đầu module khác. Nếu người dùng chỉnh độ dài hay bố cục, lead ghi vào Decisions và cập nhật AC11 trước khi chia worker. — verify: ngày duyệt và các chỉnh sửa ghi trong plan.
- AC18: `verify full` PASSED có receipt trên nhánh tích hợp; review correctness PASS; review UI PASS; review security PASS cho hai route mới (input không tin cậy). — verify: `verify-receipt check full --root .`; báo cáo review trong `livrables/reviews/`.

## Open questions

- OQ1: Có khóa lý thuyết trong lúc thi thử không? Chủ: người dùng. Mặc định: khóa (AC5), giống hint và solution, để bài thi đo khả năng tự chẩn đoán. Chặn: AC5.
- OQ2: Có bổ sung PRD không? Chủ: người dùng. Mặc định: khi đóng giai đoạn D, nâng PRD lên v6, thêm một AC trỏ tới spec này. Chặn: không chặn.
- OQ3: Độ dài tối thiểu ở bảng "Bố cục file" đã hợp chưa? Chủ: người dùng. Mặc định: dùng như bảng; chốt lại sau pilot m01 (AC17). Chặn: AC11 cho các module sau m01.
- OQ4: Worker viết nội dung dùng agent và model nào? Chủ: người dùng. Mặc định: `antigravity`, model `gemini-helium`, effort `medium`; review bằng subagent Claude. Chặn: plan.

## Decisions

- 2026-12-19 — Làm cả tab Theory trong từng lab và trang lý thuyết cho từng module — người dùng chọn: vừa cần hiểu vì sao lab chạy được, vừa cần bức tranh tổng thể.
- 2026-12-19 — Trang module dạy đủ chủ đề, kể cả phần chưa có lab (mục "Đọc thêm") — người dùng chọn.
- 2026-12-19 — Tab Theory đặt ở cột trái cạnh `Lesson`; cột phải giữ `Terminal | Topology` — người dùng đồng ý, để đọc mà vẫn thấy terminal.
- 2026-12-19 — Làm thử m01 do lead viết, người dùng duyệt, rồi mới chia các module còn lại cho worker — người dùng chọn cách 1.
- 2026-12-19 — Viết mới từ nguồn chính thức, không chép giáo trình nguồn — vì Q1 chưa đóng (PRD AC15).
- 2026-12-19 — Bỏ giới hạn trên của độ dài; chỉ giữ độ dài tối thiểu, mỗi bài dài theo nhu cầu của chủ đề — người dùng yêu cầu (v2). Lead thêm mục lục cho trang module vì trang có thể dài.
- 2026-12-19 — Người dùng duyệt spec v2 với mặc định OQ1–OQ4: khóa lý thuyết khi thi, nâng PRD v6 khi đóng giai đoạn, độ dài tối thiểu như bảng (chốt sau pilot), worker `antigravity`/`gemini-helium`/`medium`.
- 2026-12-19 — Pilot do worker `gemini-helium` làm thay lead, review bằng subagent Claude — người dùng yêu cầu spawn worker (v3). Code của giai đoạn D tách nhánh `phase4-stage-d` từ `phase4-stage-c` khi giai đoạn C chưa gộp; khi `phase4-stage-c` vào `main`, lead gộp `main` vào `phase4-stage-d`.
- 2026-12-19 16:30 — Người dùng duyệt pilot m01 (AC17) với trang module rộng `max-w-6xl` và chỉ mục dính bên trái (hai yêu cầu của người dùng khi đọc pilot). OQ3 đóng: giữ độ dài tối thiểu như bảng "Bố cục file", AC11 không đổi. Không áp hai đề xuất tùy chọn của lead (giới hạn cột chữ khoảng 72 ký tự, bỏ tiêu đề `#` lặp) vì người dùng không chọn.
- 2026-12-19 16:30 — Luật viết rút từ review pilot m01 (`livrables/reviews/2026-12-19-theory-m01-r1.md`), bắt buộc cho mọi module sau, reviewer kiểm trong AC13: R1 định nghĩa thuật ngữ trước lần dùng đầu tiên trong cùng file; R2 chỉ viết "Theo X" khi chính trang X nói điều đó; R3 con số và giá trị mặc định của kernel dẫn ip-sysctl hoặc man page; R4 câu tự kiểm tra không lặp ví dụ đã giải; R5 Theory của bài sự cố không mở đầu bằng triệu chứng của lab; R6 số lượng khớp nguyên văn nguồn; R7 đọc lại từng câu so với topology thật trong `lab.yaml`.
- 2026-12-19 16:30 — Thứ tự các module còn lại: đợt 1 m00, m02, m04, m05; đợt 2 m06, m07, m08, m09; đợt 3 m10, m03, m11, m12. m03, m11, m12 chờ phần gia cố giai đoạn C (NETDOJO-SPC-005, sửa lesson của các module này) gộp vào `phase4-stage-d`, để không viết lý thuyết trên lesson sắp đổi.
