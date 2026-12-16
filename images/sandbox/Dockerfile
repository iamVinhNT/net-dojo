# Net Dojo network sandbox (docs/ARCHITECTURE.md "Sandbox mạng", D1, D9, D11).
# Built by `npm run sandbox:build`; the tag is a hash of this folder.
# Base pinned by digest (same as Kube Dojo ce7085b workstation).
FROM debian:bookworm-slim@sha256:734a72b3d6142a71993b4bc580ca01d8ca687f77a2c422d96a961d3376b179bc

# ponytail: apt packages come from the live bookworm mirror, so two builds months apart may differ;
# pin through snapshot.debian.org if a lab ever depends on an exact package version.
RUN apt-get -o Acquire::ForceIPv4=true update && \
    DEBIAN_FRONTEND=noninteractive apt-get -o Acquire::ForceIPv4=true install -y --no-install-recommends \
      bash ca-certificates less procps nano vim-tiny \
      iproute2 nftables iptables tcpdump iputils-ping iputils-tracepath traceroute mtr-tiny \
      conntrack ethtool bind9-dnsutils dnsmasq-base curl openssl nginx-light haproxy socat \
      netcat-openbsd wireguard-tools openssh-client openssh-server libcap2-bin util-linux && \
    rm -rf /var/lib/apt/lists/*

# No setuid or setgid binaries: the learner is already root, and the API never relies on them.
RUN find / -xdev -perm /6000 -type f -exec chmod a-s {} +

# D11: /etc/netns must not exist; the rootfs is read-only at run time, so nobody can create it.
RUN rm -rf /etc/netns && mkdir -p /srv/lab /run/netns

# ttyd 1.7.7 static binary: sandbox:build downloads it, checks the sha256 pinned in ttyd.sha256
# (same pin as Kube Dojo versions/tools.lock.json) and stages it as bin/ttyd. No BuildKit needed.
COPY bin/ttyd /usr/local/bin/ttyd
COPY node-shell /usr/local/bin/node-shell
COPY node-shell-stage2 /usr/local/lib/net-dojo/node-shell-stage2
COPY ttyd-wrapper /usr/local/lib/net-dojo/ttyd-wrapper
COPY bashrc /usr/local/lib/net-dojo/bashrc
RUN chmod 0755 /usr/local/bin/ttyd /usr/local/bin/node-shell /usr/local/lib/net-dojo/node-shell-stage2 /usr/local/lib/net-dojo/ttyd-wrapper && \
    chmod 0644 /usr/local/lib/net-dojo/bashrc

CMD ["/usr/bin/sleep", "infinity"]
