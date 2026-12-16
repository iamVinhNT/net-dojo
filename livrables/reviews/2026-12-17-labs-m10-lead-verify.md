# Lead kiểm bản sửa B5 của module 10

Ngày: 2026-12-17 00:55 (+07)
Người kiểm: lead (Claude)
Cơ sở: sau khi review vòng 2 (`livrables/reviews/2026-12-16-labs-m10-r2.md`) BLOCK vì B5, người dùng chọn cách: worker sửa, lead kiểm, không mở vòng 3.
Đối tượng: commit `a2be044` trên `iamVinhNT/sb-m10` (diff `022a469..a2be044`). Diff chạm 4 file, chỉ trong `labs/m10/`.

## Kết quả: đạt

- **B5:** `vpc-subnets/lab.yaml:101` đã đổi đúng một dòng, từ `contains: "dev eth2"` thành `contains: "dev eth2 table 100"`. Không còn check nào khác dùng `dev eth...` mà có thể qua bằng cách tra bảng main.
  - Hành vi của cả hai trường hợp đã được reviewer vòng 2 đo trên iproute2 6.1:
    - Lời giải in `... dev eth2 table 100`, nên check qua.
    - Tra bảng main sau `ip rule del` in ra dòng không có chữ `table`, nên check trượt.
- **Bài học:** sửa đúng thông báo lỗi (`Destination Host Unreachable`, `RTNETLINK answers: No route to host`), mô tả đúng từng đường (timeout, unreachable, refused), bỏ nguồn `conntrack(8)` không còn dùng. Bài cũng nói rõ chain `forward` của `vpcr` là stateful.
- **Worker báo:** `labs:validate`, ngân sách regex 6/6, harness m10 5/5 (Start 0,7–1,7 s), coverage và `verify changed` đều qua.
