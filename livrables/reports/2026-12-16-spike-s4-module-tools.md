Doc: NETDOJO-RPT-S4
Version: v1
Updated: 2026-12-16 20:50 +0700
Status: awaiting review
Author: Claude (Sonnet 5.5)
Basis: `docs/plans/2026-12-16-phase4-stage-b.md` Task 2 và bảng Risks; `docs/ARCHITECTURE.md` "Sandbox mạng", D11, D12, D14

# Báo cáo spike S4: công cụ của module 4–10 dưới D12 và D14

## 0. Phạm vi và cách chạy

Chạy ngày 2026-12-16 trên máy người dùng: kernel 7.0.0-48-generic, image `net-dojo-sandbox:cfefd9927a09863b` (tag hiện hành, đã kiểm bằng `npm run sandbox:build`: "already built"). Debian bookworm: iproute2 6.1.0, nftables, iptables 1.8.9 (nf_tables), OpenSSL 3.0.22, nginx 1.22.1 (`nginx-light`), dnsmasq-base, haproxy, wireguard-tools, OpenSSH.

Cách chạy: container `net-dojo-test-s4-sb` trong mạng `--internal` `net-dojo-test-s4-net`, tạo bằng đúng `buildSandboxRunArgs` (D12) và `installEgressFilter` (D14, đã cài và còn hiệu lực suốt các thử nghiệm). Mọi lệnh học viên chạy qua `/usr/local/bin/node-shell <node> ...` (cap `SYS_ADMIN` v.v. đã bị bỏ). Namespace dựng bằng `ip netns add` và `ip link add ... netns` như `sandbox.ts`; không dùng `ip netns exec`, không tạo `/etc/netns`. Mục 11 chạy qua chính `startSandbox`/`deleteSandbox` với container `net-dojo-test-s4-m10`. Tất cả bọc trong `flock /var/tmp/net-dojo-int.lock` khi tạo container. Đã xóa đúng các tên đã tạo (xem mục 6).

Tác động lên host cần người dùng biết (mục 5, R1): kernel host đã tự nạp thêm các module `sch_netem`, `wireguard`, `nft_log`, `nfnetlink_log`, `nf_log_syslog`. Trước thử nghiệm `/proc/modules` không có chúng (chỉ có `nf_tables` và họ `nft_ct`, `nft_nat`, ...). Container không có `SYS_MODULE`; chính kernel nạp khi netlink yêu cầu.

## 1. Bảng tóm tắt theo mục

| # | Mục | Kết quả | Ghi chú quyết định |
|---|---|---|---|
| 1 | tcpdump ghi/đọc pcap trong `/srv/lab/<node>/` | Chạy, có ràng buộc | Profile AppArmor của host gắn vào `/usr/bin/tcpdump` (`tcpdump (enforce)`); chỉ cho ghi và đọc tên `*.pcap` và `*.cap` (không phân biệt hoa thường); tên khác bị `Permission denied` |
| 2 | `ss`: SYN-SENT, ESTABLISHED, TIME_WAIT | Chạy | TIME_WAIT đúng 60 s (`timer:(timewait,59sec,0)` rồi hết sau 60 s); đọc được ngay sau khi đóng; đóng khi còn dữ liệu chưa đọc thì gửi RST, không có TIME_WAIT |
| 3 | `tc netem` | Chạy, cần module host | `sch_netem` chưa nạp trước đó; kernel tự nạp lần đầu `tc qdisc add ... netem`; `delay 100ms` đo được, `loss 100%` cho timeout. Thay thế: `nft ... drop` cho timeout |
| 4 | DNS dnsmasq | Auth và forward-cache chạy; đệ quy thật không dạy được bằng dnsmasq | `auth-zone` có cờ `aa`; cache đếm ngược TTL (30 -> 26 -> 22); dnsmasq không trả referral nên `dig +trace` không đi được từ root cục bộ. Cần `unbound` + máy chủ auth có delegation mới dạy được (không thêm) |
| 5 | TLS: CA, SNI, mTLS, curl | Chạy | openssl 3.0 tạo CA, cert SAN; nginx 2 `server_name` theo SNI; `ssl_verify_client on`; curl `--cacert/--cert/--key/--resolve/--connect-to` đều chạy |
| 6 | nftables stateful, `log`, trace, iptables-nft | Chạy; `log` mặc định vô hình | netns con không có `nf_log_all_netns` và `dmesg` bị chặn; dùng `log group N` + `tcpdump -i nflog:N`, hoặc `counter`, hoặc `nft monitor trace`. `iptables-save` hiện luật nft |
| 7 | haproxy L4/L7, XFF, nginx proxy, backend chậm | Chạy | round-robin, health check, `option forwardfor`, `504` khi `timeout server`; nginx `$proxy_add_x_forwarded_for`. `nginx-light` không có module `stream` (L4 dùng haproxy) |
| 8 | WireGuard `wg setconf` + `ip link add type wireguard` | Chạy, có workaround | Profile host `wg (enforce)` chặn mọi `fopen` của `wg`; dùng stdin pipe: `cat conf \| wg setconf wg0 /dev/stdin`. Module `wireguard` host bị nạp |
| 9 | sshd, `-L`, `-R`, `ProxyJump` | Chạy | Phiên SSH có `CapBnd` đã bỏ `SYS_ADMIN`; `ProxyJump` cần `-F` file cấu hình (cờ `-o` không truyền sang chặng nhảy) |
| 10 | MTU/PMTUD, blackhole, MSS clamp | Chạy | "Frag needed and DF set (mtu = 1400)"; blackhole tái hiện bằng nft drop ICMP unreachable ở router; `tcp option maxseg size set rt mtu` sửa được |
| 11 | Start topology 8 node (module 10) | Đạt | `startSandbox` 1870, 2158, 2077 ms; lệnh đầu tiên vào node 66–73 ms |

## 2. Chi tiết từng mục

### 2.1 tcpdump (item 1)

```
NB b 'tcpdump -U -i eth0 -w /srv/lab/b/c2.pcap -c 2 icmp' ; a: ping -c1 10.0.0.2
tcpdump -nr /srv/lab/b/c2.pcap
13:32:29.823663 IP 10.0.0.1 > 10.0.0.2: ICMP echo request, id 159, seq 1, length 64
13:32:29.823682 IP 10.0.0.2 > 10.0.0.1: ICMP echo reply, id 159, seq 1, length 64
```

Profile AppArmor: trong khi `tcpdump` chạy, `/proc/<pid>/attr/current` = `tcpdump (enforce)` (uid 100 `tcpdump`, `CapEff` rỗng sau khi hạ quyền), dù container `apparmor=unconfined`. Đây là profile của host gắn theo đường dẫn binary, giống phát hiện cũ về `wg-quick`. Quy tắc đo được:

| Tên file đích | Kết quả |
|---|---|
| `/srv/lab/b/cap2.pcap`, `cap2.cap`, `CAP.PCAP`, `/tmp/q.pcap`, `/var/q.pcap` | tạo được |
| `cap2.dump`, `cap2` (không đuôi), `out.txt` | `tcpdump: ...: Permission denied` |
| đọc `-r /srv/lab/b/cap.bin` (bản sao đổi tên) | `Permission denied`; đọc lại `.pcap` thì được |
| `-Z root -w /tmp/x.pcap` | được (`-rw-r--r-- root`) |

Chi tiết khác: file do `tcpdump` ghi thuộc user `tcpdump` (uid 100), vẫn đọc được vì mode 644; không có `-U` thì pcap chưa được ghi ra đĩa khi lệnh còn chạy (ls thấy 252 byte, chỉ 2 gói), nên bài phải dặn `-U` hoặc `-c N`/`timeout`. `tcpdump -D` thấy `nflog`, `nfqueue`, `any`. Bắt gói trực tiếp, không cần pcap, cũng chạy (cap `NET_RAW`).

Kết luận: chạy. Quy ước bắt buộc cho bài: file pcap luôn tên `*.pcap` trong `/srv/lab/<node>/`. Quy ước này cũng chạy được trên host không có profile.

### 2.2 ss và TIME_WAIT (item 2)

```
a: ss -tan state established      0 0 10.0.0.1:45692 10.0.0.2:9000     (b thấy đối xứng)
a: ss -tan state syn-sent         0 1 10.0.0.1:37986 10.0.0.2:9001     (b có nft drop tcp dport 9001)
a: nc -zv -w2 10.0.0.2 9002       nc: connect to 10.0.0.2 port 9002 (tcp) failed: Connection refused
```

TIME_WAIT (client đóng trước, đọc phản hồi rồi mới đóng fd):

```
13:38:20 ss -tano state time-wait   -> timer:(timewait,59sec,0)
13:38:50                            -> timer:(timewait,29sec,0)
13:39:22 ss -tano state time-wait | wc -l -> 1   (chỉ còn dòng tiêu đề)
```

`conntrack -L` bên router/server cũng thấy `TIME_WAIT` (nhịp 120 s mặc định của conntrack, khác socket). Hai bẫy: (a) đóng fd khi còn dữ liệu chưa đọc gửi RST nên không có TIME_WAIT (thử lần đầu không ra); (b) `nc -zu` báo `rc=0` cho cổng UDP đóng (không dùng để chấm).

Hệ quả cho chấm điểm: không chấm trạng thái "TIME_WAIT còn tồn tại" từ hành động học viên, vì cửa sổ chỉ 60 s. Dùng check tự sinh sự kiện (mục 3, module 4).

### 2.3 tc netem (item 3)

Trước: `grep -c "^sch_netem" /proc/modules` = 0.

```
tc qdisc add dev eth0 root netem delay 100ms     (chạy qua node-shell, không SYS_ADMIN)
qdisc netem 8001: root ... delay 100ms
rtt min/avg/max/mdev = 100.125/133.496/200.214/47.176 ms
tc qdisc change dev eth0 root netem loss 100%   -> 2 packets transmitted, 0 received, 100% packet loss
```

Sau: `sch_netem 28672 1` trong `/proc/modules`: kernel host tự nạp. Quyết định (tôi đã chạy để biết chắc, và nay module đã nạp trên máy này): netem dùng được. Nếu host khác thiếu module `sch_netem` hoặc không cho tự nạp, lab phải báo rõ; phương án thay thế tạo timeout không cần netem:

```
b: nft add rule inet f in tcp dport 9001 drop
a: nc -zv -w2 10.0.0.2 9001  -> timed out: Operation now in progress   (reachable ... expect: timeout)
b: ... icmp type echo-request drop -> 100% packet loss
```

Khuyến nghị: lab độ trễ/mất gói là lab "quan sát" (guided), chấm bằng `ping` RTT qua `exec-output`; lab bắt buộc chấm không phụ thuộc netem, dùng nft drop.

### 2.4 DNS (item 4)

Authoritative (`auth-server` + `auth-zone`), nút b `10.0.1.2`:

```
auth-server=ns1.lab.test,10.0.1.2
auth-zone=lab.test,10.0.1.0/24
host-record=www.lab.test,10.0.1.20,30      cname=app.lab.test,www.lab.test
mx-host=lab.test,mail.lab.test,10          txt-record=lab.test,"v=spf1 -all"
dig +norec @10.0.1.2 ...   ;; flags: qr aa rd   www A 10.0.1.20 | NS ns1.lab.test | SOA | MX 10 mail.lab.test | TXT | PTR 20.1.0.10.in-addr.arpa -> www.lab.test | nope.lab.test -> NXDOMAIN (aa)
```

Lưu ý: TTL bản ghi là 600 mặc định, tham số TTL của `host-record` không áp dụng trong auth-zone; phải thêm `auth-ttl=30` (sau đó `www.lab.test. 30 IN A`). Ngoài ra `log-facility=/srv/lab/b/dns.log` và `user=root` + `pid-file` ghi trong `/srv/lab` chạy được (dnsmasq khởi động bằng `dnsmasq -C <file>` qua node-shell).

Forward + cache, nút c `10.0.2.3` với `server=/lab.test/10.0.1.2`, `cache-size=150`, `no-resolv`:

```
a: dig @10.0.2.3 www.lab.test -> 30 ... (4 s) ... 26 ... (4 s) ... 22      cờ: qr rd ra (không aa)
c log: query[A] ... forwarded www.lab.test to 10.0.1.2 / reply ... is 10.0.1.20 / cached ... is 10.0.1.20 (x3)
```

Cache lỗi thời và cách xả: gốc đổi bản ghi (10.0.1.21 -> 10.0.1.22, restart dnsmasq gốc) nhưng `dig @10.0.2.3` vẫn trả `10.0.1.21` ("stale"); sau `kill -HUP $(cat /srv/lab/c/dns.pid)` trả `10.0.1.22`. Chú ý: `SIGHUP` xả cache nhưng không đọc lại file cấu hình; đổi `.conf` cần restart.

Đệ quy thật: thử root cục bộ bằng `auth-zone=.` (chạy ở `10.0.1.52`): trả `. NS a.root.test.` nhưng không có glue, và hỏi `www.lab.test` nhận `status: REFUSED` thay vì referral; `dig +trace @10.0.1.52 www.lab.test` dừng ở `couldn't get address for 'a.root.test'`. Kết luận (đã đo cho nửa dnsmasq): dnsmasq không phát referral/delegation nên không dạy được đệ quy từng bước bằng `dig +trace` từ root cục bộ. Suy luận chưa kiểm: cần `unbound` làm resolver đệ quy và một máy chủ có delegation (unbound `auth-zone` hoặc nsd) cho root/tld/zone; sẽ thêm hai gói và bề mặt dịch vụ. Đề xuất: không thêm; module 5 dạy "resolver chuyển tiếp có cache + máy chủ authoritative" bằng dnsmasq (đúng vai trò thật của nó, như Risks đã chấp nhận) và nói rõ trong bài rằng đệ quy đầy đủ (root -> TLD -> zone) là khái niệm đọc, quan sát bằng `dig +trace` trên Internet thật ngoài lab.

### 2.5 TLS (item 5)

CA và cert (trong `/srv/lab/b/pki/`): `openssl req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out ca.crt -subj "/CN=Lab Root CA" -days 30`, cert server ký bằng `openssl x509 -req ... -extfile` với `subjectAltName=DNS:www.lab.test`, cert client `extendedKeyUsage=clientAuth`. `openssl verify -CAfile ca.crt www.crt` -> `www.crt: OK`.

nginx (`nginx -c /srv/lab/b/nginx.conf`, `error_log`, `pid` và các `*_temp_path` đều trong `/srv/lab/b`, vì `/var` là tmpfs rỗng) hai `server_name` trên cùng `443` và `ssl_verify_client on` cho `api.lab.test`. Kết quả, đúng dạng argv mà check sẽ dùng:

```
curl -sS --max-time 5 --cacert .../ca.crt --resolve www.lab.test:443:10.0.0.2 https://www.lab.test/   -> www says hello
curl ... (không --cacert)                         -> curl: (60) SSL certificate problem: unable to get local issuer certificate
curl ... --resolve api...                          -> 400 No required SSL certificate was sent
curl -sS -o /dev/null -w '%{http_code} %{ssl_verify_result} %{remote_ip}\n' --cacert ... --cert client.crt --key client.key --resolve api.lab.test:443:10.0.0.2 https://api.lab.test/
                                                   -> 200 0 10.0.0.2
curl --connect-to api.lab.test:443:10.0.0.2:443 --cert ... -> api hello CN=alice verify=SUCCESS
curl http://10.0.0.2/ -w '%{http_code} %{redirect_url}'     -> 301 https://www.lab.test/
openssl s_client -connect 10.0.0.2:443 -servername api.lab.test -CAfile ca.crt -> Verification: OK
```

SNI: cùng IP, `--resolve www...` tới cert của `www`, tên khác tới cert của `api` (s_client `subject=CN = api.lab.test`, `issuer=CN = Lab Root CA`). Cert hết hạn tạo được bằng `openssl x509 -req ... -days -1` (`notAfter` trước `notBefore`; `-checkend 0` báo "Certificate will expire", rc 1) cho incident "cert hết hạn".

Ràng buộc của schema: check `http` chỉ dùng `curl` không có `--cacert`, `--resolve` nên không kiểm được HTTPS tự ký; dùng `exec-output` với argv `/usr/bin/curl` như trên. `exec-output` chỉ so khớp stdout và đòi exit code 0: do đó phải dùng `-o /dev/null -w '%{http_code}'` và, khi cần kiểm "phải thất bại", bọc `["/bin/bash","-c","curl ...; echo rc=$?"]`.

### 2.6 nftables, log, trace, iptables-nft (item 6)

Bảng stateful default drop trong node b chạy (`ct state established,related accept`, `ct state invalid drop`, `tcp dport 22 accept`, `policy drop`): a -> b cổng 9000 `timed out`; b khởi tạo kết nối ra a thì gói trả về qua nhờ ct (`conntrack -L`: `... TIME_WAIT src=10.0.0.2 dst=10.0.0.1 ... [ASSURED]`). `counter` có tên và `nft list counters` hoạt động (`dropped packets 3 bytes 204`).

`log`: `dmesg` -> `Operation not permitted`; `/proc/sys/net/netfilter/nf_log_all_netns` không tồn tại trong netns con (chỉ ở init_net), nên `log` kiểu kernel log không bao giờ hiện cho học viên. Thay thế đã chạy:

```
nft insert rule inet fw input tcp dport 8081 log prefix "NFLOG8081:" group 5 drop
b: tcpdump -U -nn -i nflog:5 -w /srv/lab/b/nflog.pcap
tcpdump -nnr nflog.pcap -> link-type NFLOG ... 10.0.0.1.52892 > 10.0.0.2.8081: Flags [S], ...
```

Và `nft monitor trace` (cần `meta nftrace set 1` trong rule):

```
trace id c138d45e inet fw input rule meta nftrace set 1 tcp dport 8082 drop (verdict drop)
```

iptables-nft:

```
iptables -V -> iptables v1.8.9 (nf_tables)
iptables -A INPUT -p tcp --dport 8090 -j DROP ; iptables-save -> -A INPUT -p tcp -m tcp --dport 8090 -j DROP
nft list table ip filter -> tcp dport 8090 counter packets 0 bytes 0 drop
iptables-translate -A INPUT -p tcp --dport 8090 -j DROP -> nft 'add rule ip filter INPUT tcp dport 8090 counter drop'
```

Kết luận: bài 7 dạy `log` bằng nflog group hoặc counter; không hứa log hiện trong terminal.

### 2.7 haproxy và nginx proxy (item 7)

haproxy trong node c (`/srv/lab/c/haproxy.cfg`, `pidfile` và `stats socket` trong `/srv/lab/c`, `haproxy -D -f ...`), backend nginx trên b cổng 8001/8002 (`return 200 "beN xff=[$http_x_forwarded_for]"`, `/health`):

```
frontend 10.0.2.3:80 (mode http, option forwardfor, option httpchk GET /health, check inter 1s fall 2 rise 2)
curl x4 -> be1 xff=[10.0.2.1] / be2 xff=[10.0.2.1] / be1 ... / be2 ...
frontend 10.0.2.3:81 (mode tcp)   -> be1 xff=[] / be2 xff=[]       (L4 không thêm header)
echo "show stat" | socat - UNIX-CONNECT:/srv/lab/c/admin.sock -> app,s1,UP / app,s2,UP / app,BACKEND,UP
```

Khi chưa gỡ nft default drop trên b (cổng backend bị chặn): health check xuống, `503 No server is available to handle this request.` (đây là incident tự nhiên cho module 8). Backend chậm bằng `socat TCP-LISTEN:8004,fork SYSTEM:'sleep 5; printf ...'`, `timeout server 3s`: `504 3.001787`.

nginx proxy trong c: `upstream` 2 server, `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for`, `proxy_read_timeout 2s`:

```
curl -H "X-Forwarded-For: 1.2.3.4" -> be1 xff=[1.2.3.4, 10.0.2.1]     (header nối thêm)
curl /slow -> 504 2.002735
```

`nginx -V`: có `--with-http_ssl_module`, không có `stream`, không `http_v2`. Không có `python3`, `jq`; có `awk`, `socat`.

### 2.8 WireGuard (item 8)

Trước: `grep -c "^wireguard" /proc/modules` = 0; sau lần `ip link add wg0 type wireguard` đầu tiên: 1 (module host bị nạp; đã biết từ S1, vẫn ghi rõ).

Khóa: `wg genkey | tee priv | wg pubkey > pub` trong `/srv/lab/<node>` (umask 077). `wg setconf` đọc file lỗi:

```
wg setconf wg0 /srv/lab/a/wg0.conf     -> fopen: Permission denied   (cả /tmp, /run, /root, /var, /home, /dev/shm, và `< file` vào /dev/stdin)
wg setconf wg0 /srv/lab/a/priv         -> fopen: Permission denied
/proc/<pid wg>/attr/current            -> wg (enforce)
wg set wg0 private-key /srv/lab/a/priv -> rc=1
```

Nguyên nhân: profile AppArmor của host gắn vào `/usr/bin/wg` (như `wg-quick`), chặn mở file thường. Workaround đã chạy:

```
cat /srv/lab/a/wg0.conf | wg setconf wg0 /dev/stdin               (rc=0)
wg set wg0 private-key <(cat /srv/lab/b/priv)                       (set-with-procsubst-ok)
```

Kết quả hai node (`a` 10.9.0.1, `b` 10.9.0.2, UDP 51820 qua `eth0` 10.0.0.0/24, `PersistentKeepalive = 5` ở a):

```
ping -c2 10.9.0.2 -> 2 received
wg show wg0 -> latest handshake: 10 seconds ago ; transfer: 476 B received, 744 B sent
wg show wg0 latest-handshakes -> <pubkey>\t1797428624
ip -j -4 route get 10.9.0.2 -> [{"dst":"10.9.0.2","dev":"wg0","prefsrc":"10.9.0.1",...}]
ip -j route get 192.168.77.5 (sau ip route add 192.168.77.0/24 dev wg0) -> "dev":"wg0"
tcpdump -i eth0 (b) -> 10.0.0.2.51820 > 10.0.0.1.51820: UDP, length 92
```

Lưu ý: nếu lệnh đầu của a chạy trước khi b cấu hình xong thì handshake chậm tới nhịp keepalive (ping đầu mất, ping sau được): check cần `retryMs` >= 10 s. `wg-quick` bị profile host chặn (D12 đã ghi), không dùng; `ip -4 rule` bình thường. Check đúng loại sẵn có: `route-via` `from: a, to: 10.9.0.2, dev: wg0` chạy được (`InterfaceName` hợp lệ cho `wg0`), cộng `reachable icmp` tới `10.9.0.2` và `exec-output` `wg show wg0 latest-handshakes` regex `\t[1-9][0-9]+$`. Không cần đổi schema.

### 2.9 sshd và tunnel (item 9)

Chuẩn bị trong b: `ssh-keygen -q -t ed25519 -N "" -f /srv/lab/b/ssh/hostkey`, `authorized_keys` mode 600, `sshd_config` với `HostKey`, `PidFile`, `AuthorizedKeysFile` trỏ `/srv/lab/b/ssh`, `UsePAM no`, `PasswordAuthentication no`, `PermitRootLogin prohibit-password`, `StrictModes no`, `ListenAddress` theo IP node; `mkdir -p /run/sshd`; `/usr/sbin/sshd -f /srv/lab/b/ssh/sshd_config -E /srv/lab/b/ssh/sshd.log`.

```
ssh -o StrictHostKeyChecking=no -o UserKnownHostsFile=/srv/lab/a/known_hosts -i /srv/lab/a/id_a -o BatchMode=yes root@10.0.0.2 '...'
-> hello uid=0 unconfined        sshd.log: Accepted publickey for root from 10.0.0.1 ... ssh2
CapBnd (phiên SSH) = 0x435eb = cap_chown,cap_dac_override,cap_fowner,cap_kill,cap_setgid,cap_setuid,cap_setpcap,cap_net_bind_service,cap_net_admin,cap_net_raw,cap_sys_chroot
`mount -t tmpfs x /mnt` trong phiên SSH -> thất bại (không `SYS_ADMIN`)
```

Tức phiên đăng nhập qua `sshd` do node-shell khởi động không giữ `SYS_ADMIN`; bất biến "No learner shell keeps SYS_ADMIN" vẫn đúng.

Tunnel:

```
ssh -f -N ... -L 127.0.0.1:18001:10.0.1.2:8001 root@10.0.0.2 ; curl http://127.0.0.1:18001/ -> be1 xff=[] host=127.0.0.1
ssh -f -N ... -R 127.0.0.1:19000:127.0.0.1:7000 root@10.0.0.2 ; (trên b) ss -tlnp | grep 19000 -> sshd ; kết nối 127.0.0.1:19000 -> got=viaR
```

`ProxyJump` (a không có route tới 10.0.1.0/24 nên `ssh root@10.0.1.3` -> `Network is unreachable`): chỉ chạy khi dùng file `-F`; truyền `-o StrictHostKeyChecking=no -o UserKnownHostsFile=...` trên dòng lệnh cùng `-J` thất bại `Host key verification failed` ở chặng nhảy.

```
cat /srv/lab/a/ssh_config:  Host * (User root, IdentityFile, UserKnownHostsFile, StrictHostKeyChecking no, BatchMode yes) ; Host bastion HostName 10.0.0.2 ; Host target HostName 10.0.1.3 ProxyJump bastion
ssh -F /srv/lab/a/ssh_config target 'echo reached ...' -> reached eth0@if3 UP 10.0.1.3/24 via-jump
b sshd.log: Accepted publickey ... (chặng nhảy)
```

`ssh-keygen -l -f known_hosts` đọc được host key đã nhận (để chấm "đã tin host key").

### 2.10 MTU và PMTUD (item 10)

Topology: `a` -- `b` (router, `ip_forward=1`) -- `c`; `b:eth1` MTU 1400, `a` route `10.0.1.0/24 via 10.0.0.2`, `c` route ngược. Lưu ý veth không chặn khung lớn khi nhận, nên điểm nghẽn chỉ tồn tại theo chiều đi qua `b:eth1` (a -> c); thử tải xuống c -> a vẫn trọn vẹn.

```
a: ping -c2 -M do -s 1472 10.0.1.3
From 10.0.0.2 icmp_seq=1 Frag needed and DF set (mtu = 1400)
ping: local error: message too long, mtu=1400            (lần hai, nhờ exception PMTU đã cache)
ping -M do -s 1372 10.0.1.3 -> 1 received
ip route get 10.0.1.3 -> ... cache expires 597sec mtu 1400
ip -j route get 10.0.1.3 -> "expires":596,"metrics":[{"mtu":1400}]
tracepath -n 10.0.1.3 -> pmtu 1400 ... Resume: pmtu 1400 hops 2 back 2
```

Blackhole: ở b `table inet bh { chain out { type filter hook output priority 0; policy accept; icmp type destination-unreachable counter drop } }`:

```
a: ip route flush cache; ping -c2 -M do -s 1472 10.0.1.3   -> không có dòng "Frag needed": im lặng
a -> c tải lên 20000 B bằng nc:  /srv/lab/c/up.count không được tạo ; nstat TcpRetransSegs 11
b: counter drop icmp unreachable packets 10
```

MSS clamp ở b (`table inet mssclamp { chain pre { type filter hook forward priority mangle; policy accept; tcp flags syn tcp option maxseg size set rt mtu } }`): cùng thử tải lên cho `up.count` = 20000, SYN-ACK có `mss 1360`. Hai bẫy cho lab: (a) cache PMTU kéo dài ~600 s trong netns, nên check cần `ip route flush cache` trong argv hoặc đo bằng đường dẫn mới; (b) chiều đo phải đi qua link bị hạ MTU từ phía gửi.

### 2.11 Thời gian Start 8 node (item 11)

Topology 8 node dựng bằng chính `startSandbox`: `internet`, `igw`, `natgw`, `vpcr`, `pubhost`, `privhost`, `bastion`, `dbhost`; 2 veth + 2 bridge (`pubnet` 4 thành viên, `privnet` 4 thành viên), 12 địa chỉ, 8 route, 8 file `FileStep` 2 KiB và 6 `ExecStep`.

```
run 0: startSandbox 1870 ms, first exec 73 ms
run 1: startSandbox 2158 ms, first exec 68 ms
run 2: startSandbox 2077 ms, first exec 66 ms
ping privhost -> vpcr: 64 bytes from 10.0.2.1: icmp_seq=1 ttl=64 time=0.023 ms
```

Mỗi lần bao gồm `removeContainer` bản cũ, `docker run`, cài bộ lọc egress D14 (~270 ms riêng khi tạo `net-dojo-test-s4-sb`) và dựng topology. Dưới 3 s cho 8 node; dịch vụ nặng hơn (nginx, haproxy, sshd) cộng tối đa vài trăm ms mỗi bước. Bộ đề 8 sự cố dựng tuần tự khoảng 16–20 s, nằm dưới ngưỡng 30 s của kế hoạch; một lần dựng ở mỗi lúc chuyển sự cố thì không thành vấn đề.

## 3. Cách chấm theo module (chỉ dùng 5 loại check sẵn có)

Các thiết kế dưới đây ghép từ những thao tác đã chạy ở mục 2; chưa dựng lab hoàn chỉnh nào (việc của Task 9–17, chạy harness mới biết check có pass/fail đúng). Quy ước chung đã kiểm tra: `exec-output` chạy trong node qua node-shell, đòi exit code 0, chỉ so stdout đã cắt khoảng trắng đầu cuối (`equals`, `contains` hoặc `regex`, tối đa một); stderr không được so; argv chạy trực tiếp, không qua shell nên pipe và `$?` phải bọc `["/bin/bash","-c","..."]` (hợp lệ vì lab là dữ liệu của repo). Dịch vụ lab khởi động bằng `ExecStep` (daemon hóa hoặc `( ... &)`), cấu hình ghi bằng `FileStep` trong `/srv/lab/<node>/`; log, pid, temp path đều trỏ vào `/srv/lab/<node>/`. Check có ngân sách regex 100 ms (Task 1): dùng regex tuyến tính.

### Module 4: TCP/UDP và quan sát

- Build 1 (`tcp-states`): setup đặt `socat TCP-LISTEN:9000,fork,reuseaddr EXEC:/bin/cat` ở `server`. Học viên giữ một kết nối mở từ `client` (`( sleep 600 | nc 10.0.0.2 9000 & )`). Check `exec-output` trên `server`: `/usr/sbin/ss -tan state established sport = :9000`, regex `10\.\d+\.\d+\.\d+:\d+`. Fail lúc đầu vì chưa có kết nối. Lời giải: một ExecStep chạy lệnh trên.
- Build 2 (`ss-tcpdump`): setup chạy vòng sinh lưu lượng (`setsid /bin/bash -c 'while :; do nc -z -w1 10.0.0.2 9000; sleep 2; done' &`). Học viên bắt gói vào `/srv/lab/client/handshake.pcap` (tên `.pcap` bắt buộc). Check `exec-output`: `/usr/bin/tcpdump -nr /srv/lab/client/handshake.pcap`, regex `Flags \[S\][\s\S]*Flags \[S\.\]`. Một check phụ: `ss -tan` có `LISTEN` ở server.
- Incident (`timeout-refused`): cổng 9000 báo `timed out` vì `nft ... tcp dport 9000 drop` ở server, trong khi dịch vụ đang chạy. Check `reachable tcp` `expect: reachable` (Start phải fail), cộng `exec-output` `nft list ruleset` đòi không còn `drop` cho cổng đó nhưng dịch vụ vẫn `LISTEN`. Phiên bản "refused": dịch vụ chưa chạy, `reachable ... expect: refused` ở đầu rồi `reachable` sau khi sửa.
- TIME_WAIT: dùng check tự sinh sự kiện, ví dụ `exec-output` trên client với `["/bin/bash","-c","timeout 5 bash -c 'exec 3<>/dev/tcp/10.0.0.2/9000; echo hi >&3; read -t2 l <&3; exec 3>&-'; ss -tan state time-wait"]`, regex `10\.0\.0\.2:9000`. Check tự mở rồi đóng một kết nối mới, nên không phụ thuộc cửa sổ 60 s. Không dùng pcap sinh lúc Start để chấm vì hết hạn.

### Module 5: DNS

- Build 1 (`dnsmasq-authoritative`): học viên viết `/srv/lab/ns/dns.conf` (`auth-zone`, `auth-server`, `host-record`, `auth-ttl`) rồi chạy `dnsmasq -C`. Check `dns-answer` (`from: client`, `server: 10.0.1.2`, `name: www.lab.test`, `rtype: A`, `expect`), cộng `exec-output` `dig +norec +noall +comments @10.0.1.2 www.lab.test` regex `flags: qr aa` để bắt cờ authoritative.
- Build 2 (`ttl-cache`): setup dựng gốc authoritative (`auth-ttl=30`) và forwarder trống; học viên cấu hình forwarder có `cache-size`. Check `exec-output` trên client: `["/bin/bash","-c","dig +noall +answer @10.0.2.3 www.lab.test >/dev/null; dig +noall +answer @10.0.2.3 www.lab.test"]`, regex `www\.lab\.test\.\s+(?:[0-9]|[12][0-9])\s+IN\s+A` (TTL đã giảm so với 30, chứng tỏ trả từ cache). Không có cache (hoặc `cache-size=0`) thì luôn 30.
- Incident: bản ghi gốc đã đổi (`10.0.1.22`) nhưng forwarder vẫn trả `10.0.1.21` (cache cũ còn tới TTL dài, ví dụ `min-cache-ttl=3600`). Check `dns-answer` qua `server: 10.0.2.3` đòi `10.0.1.22`. Cách sửa: `kill -HUP`, hoặc bỏ `min-cache-ttl` rồi restart. Đã kiểm: stale -> HUP -> trả bản ghi mới.
- Giới hạn: không có `dig +trace` từ root cục bộ (mục 2.4); `dns-answer` chỉ cho tên `.test/.example/.internal/.home.arpa`.

### Module 6: HTTP và TLS

- Build 1 (`tls-ca-chain`): học viên tạo CA, cert SAN cho `www.lab.test` bằng `openssl` vào `/srv/lab/web/pki/`, và dùng `ssl_certificate` trong nginx (cấu hình sẵn trỏ tới đường dẫn đó). Check `exec-output` trên client: `["/usr/bin/curl","-sS","-o","/dev/null","-w","%{http_code} %{ssl_verify_result}","--cacert","/srv/lab/web/pki/ca.crt","--resolve","www.lab.test:443:10.0.0.2","https://www.lab.test/"]`, `equals: "200 0"`. Thêm check `openssl verify -CAfile ... www.crt` chứa `OK` và `openssl x509 -noout -ext subjectAltName` chứa `DNS:www.lab.test`.
- Build 2 (`sni-mtls`): hai `server_name`, `api.lab.test` đòi `ssl_verify_client on`. Check 1: `curl --cert --key --cacert --resolve https://api.lab.test/` `equals: "200"`; check 2: `s_client -servername www.lab.test` trả `CN = www.lab.test`; check 3 (kiểm "không cert thì bị từ chối"): `["/bin/bash","-c","curl -s -o /dev/null -w '%{http_code}' --cacert ... --resolve api.lab.test:443:10.0.0.2 https://api.lab.test/"]` `equals: "400"`.
- Incident: cert hết hạn hoặc thiếu SAN (curl `(60)`/hostname mismatch). Check chính là lệnh `curl --cacert` ra `200` như trên; nguyên nhân tạo bằng cert `-days -1`. Lời giải ký lại cert.
- Giới hạn: check `http` không dùng được cho HTTPS tự ký; mọi kiểm HTTPS đi qua `exec-output`.

### Module 7: Firewall

- Build 1 (`nftables-basics`): học viên tạo table/chain/hook `inet fw input`. Check `exec-output` `nft list chain inet fw input` regex `type filter hook input priority (?:filter|0); policy drop;` cộng `reachable tcp port 22 expect reachable` và `reachable tcp port 8080 expect timeout`.
- Build 2 (`stateful-default-drop`): `policy drop` + `ct state established,related accept`, cổng 22/80 mở. Check `reachable` (22 và 80 `reachable`, 9000 `timeout`), cùng `exec-output` regex cho `ct state established,related accept` trước các luật khác; kiểm trạng thái: node ra ngoài (`b` kết nối tới `a`) vẫn được trả lời (một check `exec-output` `bash -c 'timeout 3 bash -c "exec 3<>/dev/tcp/..."; echo rc=$?'`). Phần "log": dùng `log group 5` và check `tcpdump -nnr nflog.pcap` hoặc, đơn giản hơn, `counter` có tên rồi `nft list counters` regex `packets [1-9]`. Không chấm `log` kiểu kernel.
- Incident: học viên thêm `policy drop` nhưng quên `ct state established,related`, nên mọi kết nối ra đều mất trả lời; hoặc quên `iif lo accept`. Check `reachable` + `exec-output`.
- `iptables-mapping`: chấm bằng `exec-output` `iptables-save` (regex rule) hoặc `iptables-translate` (không tạo luật). Đã kiểm `iptables-save` và `nft list table ip filter` cho cùng luật.

### Module 8: Proxy và load balancer

- Build 1 (`reverse-proxy-l4-l7`): haproxy `frontend` L7 round-robin sang hai backend nginx. Check `http` `from: client`, `url: http://10.0.2.3/`, `status: 200`, cộng `exec-output` hai lần gọi `bash -c 'curl ...; curl ...'` regex `be1[\s\S]*be2|be2[\s\S]*be1`. L4: frontend `mode tcp` cổng 81, `reachable tcp 81`; `option forwardfor` bị bỏ ở L4 (curl trả `xff=[]`).
- Build 2 (`health-headers`): `option httpchk GET /health` + `option forwardfor`. Check `http` `bodyContains: "xff=[10.0.2.1]"` (backend echo `$http_x_forwarded_for`); `exec-output` `echo "show stat" | socat - UNIX-CONNECT:/srv/lab/c/admin.sock` bọc `bash -c`, regex `app,s1,UP`. Kịch bản thất bại cho health check: backend đóng cổng -> `503`.
- Incident (`timeouts-keepalive`): backend chậm (`sleep 5`) với `timeout server` quá ngắn gây 504, hoặc `proxy_read_timeout 2s` (nginx). Check `http status: 200` trên `/slow` sau khi chỉnh timeout lớn hơn độ trễ backend (`timeoutMs` 8000, trong giới hạn 30 000).
- Giới hạn: L4 bằng nginx không có (`nginx-light` không `stream`); dùng haproxy cho L4.

### Module 9: VPN và tunnel

- Build 1 (`wireguard`): học viên tạo khóa, viết `wg0.conf` (không `Address`), dựng `wg0` bằng `ip link add` và `cat conf | wg setconf wg0 /dev/stdin`. Check: `route-via` (`from: a`, `to: 10.9.0.2`, `dev: wg0`), `reachable icmp` tới `10.9.0.2` (cho `retryMs: 15000`), `exec-output` `wg show wg0 latest-handshakes` regex `\t[1-9][0-9]+$`. Lời giải chạy qua `bash -c` vì cần pipe (profile AppArmor của host).
- Build 2 (`ssh-tunnel`): sshd chạy sẵn ở `b` (key auth); học viên dựng `-L` từ `a`. Check `exec-output` trên `a`: `curl -s http://127.0.0.1:18001/` chứa `be1`, cộng `ss -tlnp` có `127.0.0.1:18001`. Biến thể `-R` và `ProxyJump` (qua `-F` config do FileStep ghi sẵn) kiểm bằng lệnh `ssh -F ... target hostname` `equals` tên node.
- Incident (`mtu-pmtud`): link MTU 1400 ở giữa và router chặn ICMP unreachable (blackhole): ping nhỏ chạy, tải lên lớn treo. Sửa bằng mở ICMP 3/4 hoặc MSS clamp. Check `exec-output` trên `a`: `["/bin/bash","-c","ip route flush cache; head -c 20000 /dev/zero | timeout 6 nc -w4 10.0.1.3 7101; sleep 1; cat /srv/lab/c/up.count"]`, `equals: "20000"` (nhớ server `wc -c > up.count` xóa ở setup); thêm `ping -M do -s 1372` thành công.
- Giới hạn: lab module 9 làm host nạp module `wireguard`; ghi trong bài.

### Module 10: Mạng cloud mô phỏng

Mô hình: `internet`, `igw`, `natgw`, `vpcr`, `pubhost`, `privhost`, `bastion`, `dbhost` (đã đo 2 s).
- Build 1 (`vpc-subnets`): route table: `vpcr` định tuyến public/private. Check `route-via` (`pubhost` -> `203.0.113.2 via 10.0.1.1`; `privhost` -> `10.0.1.10 via 10.0.2.1`) và `reachable icmp`.
- Build 2 (`igw-nat-gw`): masquerade trên `natgw` (`nft` NAT như m03) cho subnet private. Check `http` `from: privhost` tới server `internet` và `exec-output` `conntrack -L` trên `natgw` regex như `nat-conntrack-incident`; `reachable` từ `internet` vào `privhost` phải `timeout` (không chiều vào).
- Incident (`sg-bastion`): security group = nft stateful trên từng host; sự cố là rule SSH `privhost` chỉ cho `bastion` nhưng `bastion` bị quên ở `natgw` forward. Check: `exec-output` `ssh -F cfg -J bastion privhost hostname` `equals`; `reachable tcp 22` từ `pubhost` tới `privhost` `expect: timeout`.
- Không có công cụ mới; tất cả dùng mô hình đã chạy ở các mục 2.6, 2.9.

## 4. Gói đề xuất thêm vào image

Không cần thêm gói để viết lab module 4–10. Mọi công cụ nằm sẵn trong image hiện tại (`tcpdump`, `iproute2` kèm `tc`, `ss`, `conntrack`, `dnsmasq-base`, `bind9-dnsutils`, `openssl`, `curl`, `nginx-light`, `haproxy`, `socat`, `wireguard-tools`, `openssh-server`, `awk`). Không bổ sung `python3`, `jq`.

Phương án đã loại hoặc hoãn:
- `unbound` (+ máy chủ có delegation như `nsd`): chỉ cần nếu muốn dạy đệ quy root -> TLD -> zone bằng `dig +trace` trong lab. Lý do: dnsmasq không phát referral (mục 2.4). Bề mặt mới: hai tiến trình lắng nghe UDP/TCP 53, thêm gói và CVE; chạy dưới uid 0 trong node như dnsmasq. Chưa kiểm (suy luận). Đề xuất không thêm; người dùng quyết.
- `nginx-full` (module `stream`): không cần, haproxy làm L4.

## 5. Rủi ro còn mở

- R1 Module nạp bởi kernel host. Các lab làm host nạp `sch_netem`, `wireguard`, `nft_log`, `nfnetlink_log`, `nf_log_syslog` (đã xảy ra trong lúc spike). Không thể gỡ nếu không có root. Hệ quả: thay đổi trạng thái host ngoài ý muốn, và máy khác (kernel không cung cấp hoặc chặn tự nạp) có thể làm lab netem/WireGuard lỗi. Giảm thiểu: ghi trong bài WireGuard (như S1), và để lab netem chỉ là guided không-bắt-buộc, lab bắt buộc dùng nft drop.
- R2 AppArmor của host gắn theo đường dẫn: đã thấy với `tcpdump` (tên `*.pcap`/`*.cap`), `wg` (chặn `fopen`; chỉ stdin pipe), `wg-quick` (chặn hẳn). Máy khác có thể có hoặc không có profile; lab phải chạy cả hai: tên `.pcap`, và `cat conf | wg setconf wg0 /dev/stdin`. Binary khác dùng trong lab (nginx, dnsmasq, haproxy, sshd, ssh, curl, socat) đều `unconfined` trong lúc chạy (đã liệt kê `attr/current` của tiến trình đang chạy), nhưng một bản cập nhật profile host có thể đổi điều đó: harness (Start + Check + Reset) là hàng rào phát hiện.
- R3 `exec-output` chỉ so stdout và đòi exit 0: check "phải thất bại" cần bọc `bash -c` và `echo rc=$?`. Dễ viết nhầm thành pass giả khi regex quá rộng; `lab-content-reviewer` soát.
- R4 Cache PMTU (~600 s) và `TIME_WAIT` (60 s) làm kết quả phụ thuộc thời điểm: check phải tự sinh sự kiện và `ip route flush cache` khi cần.
- R5 `/srv/lab` là tmpfs chung của mọi node: một node đọc được khóa riêng và pki của node khác (ví dụ `/srv/lab/b/pki/ca.key`). Chấp nhận được cho người dùng đơn lẻ, nhưng sự cố thi không nên đặt đáp án (khóa hay cấu hình sửa sẵn) trong đường dẫn node khác.
- R6 `log` của nftables không thấy được; bài 7 phải dạy `counter`, `log group` với nflog và `nft monitor trace`, và đừng nói "xem `dmesg`".
- R7 Chưa kiểm: kiểm tra `unbound` (mục 4); hành vi khi hai lab netem/wg chạy song song với test tích hợp khác trên cùng host (dùng `flock`); `nft log` đến `dmesg` trên host khác.
- R8 Trong thử nghiệm đầu tôi nhầm một dòng TIME_WAIT cũ (cổng nguồn 45692) với kết quả mới; check TIME_WAIT nên khớp theo IP và cổng đích, không theo cổng nguồn.

## 6. Dọn dẹp

Đã xóa đúng: container `net-dojo-test-s4-sb` và mạng `net-dojo-test-s4-net` (container `net-dojo-test-s4-m10` và mạng `net-dojo-test-s4-m10net` bị xóa bởi `deleteSandbox`, `sandboxState` trả `absent`; container `net-dojo-test-s4-ver` chạy với `--rm`). Kiểm: `docker ps -a --format '{{.Names}}' | grep net-dojo-test-s4` và `docker network ls ... | grep net-dojo-test-s4` đều rỗng. Không đụng `net-dojo-sandbox`, `net-dojo-net`, `kube-dojo-*`, không dùng sudo, `--network host`, socket Docker, `prune`. Không sửa mã, image, lab, test hay doc nào ngoài file này. Thư mục làm việc tạm: `/tmp/claude-1000/s/610544518443/scratchpad/s4/` (`lib.sh`, `setup.mjs`, `m10.mjs`).
