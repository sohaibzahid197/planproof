#!/usr/bin/env bash
# One-time VM preparation (Debian 12). Run as root. Idempotent.
# Usage: sudo PLANPROOF_HOST=<ip-with-dashes>.sslip.io bash vm-setup.sh
set -euo pipefail
: "${PLANPROOF_HOST:?set PLANPROOF_HOST}"
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -y -q docker.io caddy git curl sqlite3 unattended-upgrades
systemctl enable --now docker
# 1 GB swap so image builds fit in the e2-micro's 1 GB of RAM.
if [ ! -f /swapfile ]; then fallocate -l 1G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile && echo '/swapfile none swap sw 0 0' >> /etc/fstab; fi
# Durable state lives on the VM's persistent disk, owned by the container's non-root user (uid 1000).
install -d -m 0700 -o 1000 -g 1000 /var/lib/planproof
install -d -m 0755 /opt/planproof /etc/planproof
SRC_DIR="$(cd "$(dirname "$0")" && pwd)"
install -m 0755 "$SRC_DIR/deploy.sh" "$SRC_DIR/rollback.sh" /opt/planproof/
install -m 0644 "$SRC_DIR/planproof.service" /etc/systemd/system/planproof.service
install -m 0644 "$SRC_DIR/Caddyfile" /etc/caddy/Caddyfile
echo "PLANPROOF_HOST=$PLANPROOF_HOST" > /etc/default/caddy
mkdir -p /etc/systemd/system/caddy.service.d
printf '[Service]\nEnvironmentFile=/etc/default/caddy\n' > /etc/systemd/system/caddy.service.d/env.conf
systemctl daemon-reload
systemctl enable planproof
systemctl restart caddy
echo "VM ready. Next: write /etc/planproof/planproof.env, then /opt/planproof/deploy.sh <commit>."
