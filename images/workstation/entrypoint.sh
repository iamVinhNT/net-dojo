#!/bin/bash
set -e

# 1. Populate skeleton dotfiles if $HOME is a fresh tmpfs mount
if [ -z "$HOME" ] || [ "$HOME" = "/" ]; then
  HOME="/home/dojo"
fi
export HOME
if [ ! -f "$HOME/.bashrc" ] && [ -d /etc/skel ]; then
  cp -a /etc/skel/. "$HOME/" 2>/dev/null || true
fi

# Ensure scratch directory exists
SCRATCH_DIR="${SCRATCH_DIR:-$HOME/work}"
mkdir -p "$SCRATCH_DIR" 2>/dev/null || true

# 2. Copy read-only kubeconfig mount to ~/.kube/config (0600) so interactive kubectl works
# while the mounted source at /etc/net-dojo/kubeconfig remains untouched and read-only.
KUBECONFIG_MOUNT="${KUBECONFIG_MOUNT:-/etc/net-dojo/kubeconfig}"

if [ ! -f "$KUBECONFIG_MOUNT" ] || [ ! -r "$KUBECONFIG_MOUNT" ]; then
  echo "Error: Kubeconfig mount at '$KUBECONFIG_MOUNT' is missing, not a regular file, or not readable (current UID: $(id -u))" >&2
  exit 1
fi

mkdir -p "$HOME/.kube"
chmod 0700 "$HOME/.kube" 2>/dev/null || true

if ! cp "$KUBECONFIG_MOUNT" "$HOME/.kube/config" 2>/dev/null; then
  echo "Error: Failed to copy kubeconfig from '$KUBECONFIG_MOUNT' to '$HOME/.kube/config' for UID: $(id -u)" >&2
  exit 1
fi
chmod 0600 "$HOME/.kube/config" 2>/dev/null || true

if [ $# -eq 0 ]; then
  exec /usr/bin/sleep infinity
fi

exec "$@"
