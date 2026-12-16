# Lead kiểm bản sửa B3 của module 9

Ngày: 2026-12-17 01:20 (+07)
Người kiểm: lead (Claude)
Cơ sở: review vòng 2 (`livrables/reviews/2026-12-16-labs-m09-r2.md`) BLOCK vì B3. Người dùng chọn cách: worker sửa, lead kiểm, không mở vòng 3.
Đối tượng: commit `7546a12` trên `iamVinhNT/sb-m09`, diff `d990220..7546a12` (2 file trong `labs/m09/`).

## Kết quả: đạt

- **B3:** đã sửa đúng như cách reviewer đề xuất. Check `local-forward-ssh` đổi sang `ss -Htln 'sport = :18080' | grep -q ':18080' && pgrep -a -x ssh | grep -- '18080'`.
- **Kiểm tái hiện:** chạy trong image `net-dojo-sandbox:cfefd9927a09863b` (`--network none --rm`, tên `net-dojo-review-m09-lead`), bọc lệnh bằng `/usr/bin/timeout -s KILL 2 /bin/bash -c` giống evaluator. Script: `/tmp/claude-1000/s/360073754203/scratchpad/m09r2/lead.sh`.
  - Không có listener: rc=1, check trượt.
  - Có socat nghe ở `127.0.0.1:18080` nhưng không có tiến trình ssh: rc=1, check trượt. Đây đúng là cách lách của B3, giờ đã bị chặn.
  - Có listener và một tiến trình tên `ssh` mang `-L 127.0.0.1:18080:...`: rc=0, output chứa `18080`, check qua.
- **Bài học:** `mtu-pmtud-incident/lesson.md:39` đã đổi thành câu hỏi mở.
- **Worker báo:**
  - Đạt: `labs:validate`, ngân sách regex 6/6, harness m09 5/5, coverage.
  - `verify changed`: 417/418. Test đối chứng regex bậc hai hết thời gian 5000 ms khi CPU bị tranh chấp, nhưng chạy riêng thì qua trong 470 ms. Lead chạy lại `verify changed` trên nhánh gộp.
