# Base image pinned by registry digest (copied from Kube Dojo ce7085b):
# Repository: debian
# Tag: bookworm-slim
# Digest: sha256:734a72b3d6142a71993b4bc580ca01d8ca687f77a2c422d96a961d3376b179bc
FROM debian:bookworm-slim@sha256:734a72b3d6142a71993b4bc580ca01d8ca687f77a2c422d96a961d3376b179bc

# Install distribution packages:
# bash, bash-completion, vim, nano, tmux, jq, curl, ca-certificates, less, procps, git, dnsutils (dig), iproute2 (ip).
# coreutils (/usr/bin/timeout, /usr/bin/sleep) is part of the base Debian image.
# Explicitly omitted: sudo, compilers (gcc/g++/make), docker client, openssh-server/client.
# Uses Acquire::ForceIPv4=true to avoid IPv6 connection timeouts on dual-stack host bridges.
RUN apt-get -o Acquire::ForceIPv4=true update && \
    DEBIAN_FRONTEND=noninteractive apt-get -o Acquire::ForceIPv4=true install -y --no-install-recommends \
      bash \
      bash-completion \
      vim \
      nano \
      tmux \
      jq \
      curl \
      ca-certificates \
      less \
      procps \
      git \
      dnsutils \
      iproute2 && \
    rm -rf /var/lib/apt/lists/*

# Non-root user dojo with fixed UID/GID 1000 and home directory /home/dojo (C-D7)
RUN groupadd -g 1000 dojo && \
    useradd -u 1000 -g 1000 -m -d /home/dojo -s /bin/bash dojo

# Strip setuid and setgid permissions from base distribution binaries.
RUN find / -xdev -perm /6000 -type f -exec chmod a-s {} +

# Copy verified pinned tools from build context (prepared by apps/api/src/env/workstation.ts)
COPY bin/kubectl /usr/local/bin/kubectl
COPY bin/ttyd /usr/local/bin/ttyd
RUN chmod 0755 /usr/local/bin/kubectl /usr/local/bin/ttyd

# Copy verified Envoy Gateway install manifest (prepared by apps/api/src/env/workstation.ts)
COPY manifests/envoy-gateway-install.yaml /usr/local/share/net-dojo/envoy-gateway-install.yaml
RUN chmod 0644 /usr/local/share/net-dojo/envoy-gateway-install.yaml

# Copy entrypoint script
COPY entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod 0755 /usr/local/bin/entrypoint.sh

# Setup dotfiles in /etc/skel and /home/dojo
COPY .bashrc /etc/skel/.bashrc
COPY .vimrc /etc/skel/.vimrc
COPY .tmux.conf /etc/skel/.tmux.conf

COPY .bashrc /home/dojo/.bashrc
COPY .vimrc /home/dojo/.vimrc
COPY .tmux.conf /home/dojo/.tmux.conf

# Setup directory structure and permissions
RUN mkdir -p /home/dojo/work /home/dojo/.kube /etc/net-dojo && \
    chown -R dojo:dojo /home/dojo && \
    chmod 0700 /home/dojo/.kube && \
    chmod 1777 /home/dojo/work

# Assert that no setuid or setgid file remains on the root filesystem, and no unexpected file capabilities
RUN out=$(find / -xdev -perm /6000 -type f) && test -z "$out" && \
    if command -v getcap >/dev/null 2>&1; then caps=$(getcap -r / 2>/dev/null) && test -z "$caps"; fi

USER dojo
WORKDIR /home/dojo

ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
CMD ["/usr/bin/sleep", "infinity"]
