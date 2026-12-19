# Báo cáo AC23: chạy Net Dojo song song Kube Dojo

Doc: NETDOJO-RPT-AC23    Updated: 2026-12-19T11:59+0700
Branch: `phase4-stage-c`

> Ghi chú: 8 container decoy cũ (`kube-dojo-decoy-*`, `unprefixed-decoy-*`, trạng thái Exited từ 47 giờ–2 ngày trước) là sót lại từ các lượt chạy test bị kill trước đó, không phải tài nguyên của Kube Dojo.

## Trước (3 env đều absent)

### `docker ps -a --format '{{.Names}}\t{{.Status}}'`
```text
analytics-dev-minio-1	Exited (0) 42 hours ago
analytics-dev-postgres-1	Exited (0) 42 hours ago
analytics-dev-redis-1	Exited (0) 42 hours ago
angry_einstein	Exited (0) 3 days ago
angry_elbakyan	Exited (0) 4 days ago
boring_clarke	Exited (0) 3 days ago
dmp-sso-postgres-alt	Exited (0) 9 days ago
dmp-sso-postgres	Exited (0) 2 weeks ago
dmp-sso-redis-alt	Exited (0) 9 days ago
dmp-sso-redis	Exited (0) 2 weeks ago
great_diffie	Exited (0) 3 days ago
infallible_turing	Exited (0) 3 days ago
jovial_euler	Exited (0) 4 days ago
keen_bohr	Exited (0) 4 days ago
kube-dojo-1-37-control-plane	Up 12 hours
kube-dojo-1-37-worker2	Up 12 hours
kube-dojo-1-37-worker	Up 12 hours
kube-dojo-decoy-19a4b3	Exited (137) 2 days ago
kube-dojo-decoy-1e7645	Exited (137) 2 days ago
kube-dojo-decoy-7f08a0	Exited (137) 2 days ago
kube-dojo-decoy-9e98c9	Exited (137) 47 hours ago
mplis-sso-pg	Exited (0) 10 days ago
mplis-sso-redis	Exited (0) 10 days ago
musing_varahamihira	Exited (0) 3 days ago
sso-evidence-pg	Exited (0) 12 hours ago
sso-evidence-redis	Exited (0) 12 hours ago
sso-local-pg	Exited (0) 9 days ago
sso-local-redis	Exited (0) 9 days ago
superset-pg17-restore	Exited (0) 47 hours ago
unprefixed-decoy-19a4b3	Exited (137) 2 days ago
unprefixed-decoy-1e7645	Exited (137) 2 days ago
unprefixed-decoy-7f08a0	Exited (137) 2 days ago
unprefixed-decoy-9e98c9	Exited (137) 47 hours ago
vtcc-data-studio-db-1	Exited (0) 42 hours ago
vtcc-data-studio-redis-1	Exited (0) 42 hours ago
vtcc-sso-nginx-1	Exited (0) 22 hours ago
vtcc-sso-postgres-1	Exited (0) 22 hours ago
vtcc-sso-redis-1	Exited (0) 42 hours ago
vtcc-sso-sso-1	Exited (137) 42 hours ago
vtcc-sso-x1-redis-x1-1	Exited (0) 22 hours ago
vtcc-sso-x1-sso-x1-1	Exited (0) 22 hours ago
vts-fake-sales-pg	Exited (0) 5 days ago
vts-test-oracle	Exited (143) 4 days ago
vts-test-trino	Exited (143) 4 days ago
vts-workflow-minio	Up 12 hours
vts-workflow-postgres	Up 12 hours
vts-workflow-redis	Up 12 hours
wonderful_germain	Exited (0) 4 days ago
```

### `docker network ls`
```text
01297b528bfb   bridge                     bridge    local
3b7d5019af52   vtcc-sso_default           bridge    local
494d1b8e2de4   kind                       bridge    local
499fcf7766c0   analytics-dev_default      bridge    local
6a70551251b1   librechat_default          bridge    local
6c46b610496d   host                       host      local
a3fbe3dde68a   none                       null      local
e446fe512213   vtcc-sso-x1_default        bridge    local
f0354cc33590   vtcc-data-studio_default   bridge    local
NETWORK ID     NAME                       DRIVER    SCOPE
```

### `kind get clusters`
```text
kube-dojo-1-37
```

### `ss -ltnp | grep -E ':(4000|4100|5173|5273)\b'`
```text
LISTEN 0      511        127.0.0.1:4100       0.0.0.0:*    users:(("MainThread",pid=644996,fd=23)) 
LISTEN 0      511        127.0.0.1:5273       0.0.0.0:*    users:(("MainThread",pid=2235504,fd=22))
```

## Trong khi chạy (sandbox, dind và net-dojo-k8s đều running)

### `docker ps -a --format '{{.Names}}\t{{.Status}}'`
```text
analytics-dev-minio-1	Exited (0) 42 hours ago
analytics-dev-postgres-1	Exited (0) 42 hours ago
analytics-dev-redis-1	Exited (0) 42 hours ago
angry_einstein	Exited (0) 3 days ago
angry_elbakyan	Exited (0) 4 days ago
boring_clarke	Exited (0) 3 days ago
dmp-sso-postgres-alt	Exited (0) 9 days ago
dmp-sso-postgres	Exited (0) 2 weeks ago
dmp-sso-redis-alt	Exited (0) 9 days ago
dmp-sso-redis	Exited (0) 2 weeks ago
great_diffie	Exited (0) 3 days ago
infallible_turing	Exited (0) 3 days ago
jovial_euler	Exited (0) 4 days ago
keen_bohr	Exited (0) 4 days ago
kube-dojo-1-37-control-plane	Up 12 hours
kube-dojo-1-37-worker2	Up 12 hours
kube-dojo-1-37-worker	Up 12 hours
kube-dojo-decoy-19a4b3	Exited (137) 2 days ago
kube-dojo-decoy-1e7645	Exited (137) 2 days ago
kube-dojo-decoy-7f08a0	Exited (137) 2 days ago
kube-dojo-decoy-9e98c9	Exited (137) 47 hours ago
mplis-sso-pg	Exited (0) 10 days ago
mplis-sso-redis	Exited (0) 10 days ago
musing_varahamihira	Exited (0) 3 days ago
net-dojo-dind	Up About a minute
net-dojo-k8s-control-plane	Up About a minute
net-dojo-k8s-worker2	Up About a minute
net-dojo-k8s-worker	Up About a minute
net-dojo-sandbox	Up About a minute
net-dojo-workstation	Up 6 seconds
sso-evidence-pg	Exited (0) 12 hours ago
sso-evidence-redis	Exited (0) 12 hours ago
sso-local-pg	Exited (0) 9 days ago
sso-local-redis	Exited (0) 9 days ago
superset-pg17-restore	Exited (0) 47 hours ago
unprefixed-decoy-19a4b3	Exited (137) 2 days ago
unprefixed-decoy-1e7645	Exited (137) 2 days ago
unprefixed-decoy-7f08a0	Exited (137) 2 days ago
unprefixed-decoy-9e98c9	Exited (137) 47 hours ago
vtcc-data-studio-db-1	Exited (0) 42 hours ago
vtcc-data-studio-redis-1	Exited (0) 42 hours ago
vtcc-sso-nginx-1	Exited (0) 22 hours ago
vtcc-sso-postgres-1	Exited (0) 22 hours ago
vtcc-sso-redis-1	Exited (0) 42 hours ago
vtcc-sso-sso-1	Exited (137) 42 hours ago
vtcc-sso-x1-redis-x1-1	Exited (0) 22 hours ago
vtcc-sso-x1-sso-x1-1	Exited (0) 22 hours ago
vts-fake-sales-pg	Exited (0) 5 days ago
vts-test-oracle	Exited (143) 4 days ago
vts-test-trino	Exited (143) 4 days ago
vts-workflow-minio	Up 12 hours
vts-workflow-postgres	Up 12 hours
vts-workflow-redis	Up 12 hours
wonderful_germain	Exited (0) 4 days ago
```

### `docker network ls`
```text
01297b528bfb   bridge                     bridge    local
3b7d5019af52   vtcc-sso_default           bridge    local
494d1b8e2de4   kind                       bridge    local
499fcf7766c0   analytics-dev_default      bridge    local
49f51a5e4a3d   net-dojo-net               bridge    local
6a70551251b1   librechat_default          bridge    local
6c46b610496d   host                       host      local
983690901da7   net-dojo-kind              bridge    local
a3fbe3dde68a   none                       null      local
e446fe512213   vtcc-sso-x1_default        bridge    local
e6242d77ea4b   net-dojo-dind-net          bridge    local
f0354cc33590   vtcc-data-studio_default   bridge    local
NETWORK ID     NAME                       DRIVER    SCOPE
```

### `kind get clusters`
```text
kube-dojo-1-37
net-dojo-k8s
```

### `ss -ltnp | grep -E ':(4000|4100|5173|5273)\b'`
```text
LISTEN 0      511        127.0.0.1:4100       0.0.0.0:*    users:(("MainThread",pid=644996,fd=23)) 
LISTEN 0      511        127.0.0.1:5273       0.0.0.0:*    users:(("MainThread",pid=2235504,fd=22))
```

## Sau (đã xóa cả 3 env qua API)

### `docker ps -a --format '{{.Names}}\t{{.Status}}'`
```text
analytics-dev-minio-1	Exited (0) 42 hours ago
analytics-dev-postgres-1	Exited (0) 42 hours ago
analytics-dev-redis-1	Exited (0) 42 hours ago
angry_einstein	Exited (0) 3 days ago
angry_elbakyan	Exited (0) 4 days ago
boring_clarke	Exited (0) 3 days ago
dmp-sso-postgres-alt	Exited (0) 9 days ago
dmp-sso-postgres	Exited (0) 2 weeks ago
dmp-sso-redis-alt	Exited (0) 9 days ago
dmp-sso-redis	Exited (0) 2 weeks ago
great_diffie	Exited (0) 3 days ago
infallible_turing	Exited (0) 3 days ago
jovial_euler	Exited (0) 4 days ago
keen_bohr	Exited (0) 4 days ago
kube-dojo-1-37-control-plane	Up 12 hours
kube-dojo-1-37-worker2	Up 12 hours
kube-dojo-1-37-worker	Up 12 hours
kube-dojo-decoy-19a4b3	Exited (137) 2 days ago
kube-dojo-decoy-1e7645	Exited (137) 2 days ago
kube-dojo-decoy-7f08a0	Exited (137) 2 days ago
kube-dojo-decoy-9e98c9	Exited (137) 47 hours ago
mplis-sso-pg	Exited (0) 10 days ago
mplis-sso-redis	Exited (0) 10 days ago
musing_varahamihira	Exited (0) 3 days ago
sso-evidence-pg	Exited (0) 12 hours ago
sso-evidence-redis	Exited (0) 12 hours ago
sso-local-pg	Exited (0) 9 days ago
sso-local-redis	Exited (0) 9 days ago
superset-pg17-restore	Exited (0) 47 hours ago
unprefixed-decoy-19a4b3	Exited (137) 2 days ago
unprefixed-decoy-1e7645	Exited (137) 2 days ago
unprefixed-decoy-7f08a0	Exited (137) 2 days ago
unprefixed-decoy-9e98c9	Exited (137) 47 hours ago
vtcc-data-studio-db-1	Exited (0) 42 hours ago
vtcc-data-studio-redis-1	Exited (0) 42 hours ago
vtcc-sso-nginx-1	Exited (0) 22 hours ago
vtcc-sso-postgres-1	Exited (0) 22 hours ago
vtcc-sso-redis-1	Exited (0) 42 hours ago
vtcc-sso-sso-1	Exited (137) 42 hours ago
vtcc-sso-x1-redis-x1-1	Exited (0) 22 hours ago
vtcc-sso-x1-sso-x1-1	Exited (0) 22 hours ago
vts-fake-sales-pg	Exited (0) 5 days ago
vts-test-oracle	Exited (143) 4 days ago
vts-test-trino	Exited (143) 4 days ago
vts-workflow-minio	Up 12 hours
vts-workflow-postgres	Up 12 hours
vts-workflow-redis	Up 12 hours
wonderful_germain	Exited (0) 4 days ago
```

### `docker network ls`
```text
01297b528bfb   bridge                     bridge    local
3b7d5019af52   vtcc-sso_default           bridge    local
494d1b8e2de4   kind                       bridge    local
499fcf7766c0   analytics-dev_default      bridge    local
6a70551251b1   librechat_default          bridge    local
6c46b610496d   host                       host      local
a3fbe3dde68a   none                       null      local
e446fe512213   vtcc-sso-x1_default        bridge    local
f0354cc33590   vtcc-data-studio_default   bridge    local
NETWORK ID     NAME                       DRIVER    SCOPE
```

### `kind get clusters`
```text
kube-dojo-1-37
```

### `ss -ltnp | grep -E ':(4000|4100|5173|5273)\b'`
```text
LISTEN 0      511        127.0.0.1:4100       0.0.0.0:*    users:(("MainThread",pid=644996,fd=23)) 
LISTEN 0      511        127.0.0.1:5273       0.0.0.0:*    users:(("MainThread",pid=2235504,fd=22))
```

## Kết luận

- Danh sách container `kube-dojo-1-37-*`, network `kind` và `kind get clusters` (`kube-dojo-1-37`) giống hệt trước và sau.
- Cổng Net Dojo (`127.0.0.1:4100`, `127.0.0.1:5273`) không trùng Kube Dojo (`4000`, `5173`).
