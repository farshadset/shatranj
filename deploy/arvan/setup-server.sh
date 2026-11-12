#!/usr/bin/env bash
# One-time setup of a fresh ArvanCloud Cloud Server (Ubuntu 22.04/24.04) for this site.
#
#   ssh root@<ip> 'bash -s' < deploy/arvan/setup-server.sh
#
# It leaves Docker, a swap file (the Next build is the memory-hungry part), a firewall
# that admits only SSH and HTTP/HTTPS, fail2ban and unattended security updates. The
# site itself is never exposed beyond port 80: the Arvan CDN is what talks TLS to the
# visitor.
set -euo pipefail
[ "$(id -u)" -eq 0 ] || { echo "run as root" >&2; exit 1; }

export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y ca-certificates curl rsync ufw fail2ban unattended-upgrades

if ! command -v docker >/dev/null; then
  # If get.docker.com is slow or blocked from the server, use Arvan's Docker image
  # registry / Linux repository instead (see deploy/arvan/README.md).
  curl -fsSL https://get.docker.com | sh
fi
systemctl enable --now docker

# The build peaks above the runtime's memory and a small machine would otherwise be
# killed by the OOM reaper halfway through `next build`.
if ! swapon --show | grep -q .; then
  fallocate -l 2G /swapfile || dd if=/dev/zero of=/swapfile bs=1M count=2048
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  sysctl -w vm.swappiness=10 >/dev/null
  grep -q '^vm.swappiness' /etc/sysctl.conf || echo 'vm.swappiness=10' >> /etc/sysctl.conf
fi

# Docker publishes ports through its own iptables rules and walks around ufw, which is
# why the compose file only publishes what the CDN needs and nothing else.
ufw default deny incoming
ufw default allow outgoing
ufw limit 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable

systemctl enable --now fail2ban
dpkg-reconfigure -f noninteractive unattended-upgrades

# Key-only SSH, but only once a key is actually installed, so this cannot lock you out.
if [ -s /root/.ssh/authorized_keys ]; then
  sed -i -E 's/^#?PasswordAuthentication .*/PasswordAuthentication no/' /etc/ssh/sshd_config
  systemctl reload ssh || systemctl reload sshd
fi

mkdir -p /opt/chillichess
echo
echo "server ready. next:"
echo "  1. copy .env.production to /opt/chillichess/.env.production and chmod 600 it"
echo "  2. from the laptop: CHESS_STACK=arvan deploy/sync-to-server.sh root@<ip>"
echo "  3. point the Arvan CDN origin at this machine's IPv4, port 80"
