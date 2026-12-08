#!/usr/bin/env bash
# One-time setup of a fresh ArvanCloud Cloud Server (Ubuntu 22.04/24.04) for this site.
#
#   ssh root@<ip> 'bash -s' < deploy/arvan/setup-server.sh
#
# It leaves Docker, a swap file (for image pulls and runtime spikes), a firewall that
# admits only SSH and HTTP/HTTPS, fail2ban and unattended security updates. The site is
# served directly by nginx on this machine; there is no CDN in front of it.
set -euo pipefail
[ "$(id -u)" -eq 0 ] || { echo "run as root" >&2; exit 1; }

export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y ca-certificates curl openssl rsync ufw fail2ban unattended-upgrades

if ! command -v docker >/dev/null; then
  # If get.docker.com is slow or blocked from the server, use Arvan's Docker image
  # registry / Linux repository instead (see deploy/arvan/README.md).
  curl -fsSL https://get.docker.com | sh
fi
systemctl enable --now docker

# Runtime here is a 2–4 GB machine with a 1.2–2.8 GB container; pulling an image and
# running TensorFlow both spike above that. 4 GB of swap is the cheapest way to keep
# the OOM killer away on the smallest plan. The server never builds an image.
if ! swapon --show | grep -q .; then
  fallocate -l 4G /swapfile || dd if=/dev/zero of=/swapfile bs=1M count=4096
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  sysctl -w vm.swappiness=10 >/dev/null
  grep -q '^vm.swappiness' /etc/sysctl.conf || echo 'vm.swappiness=10' >> /etc/sysctl.conf
fi

# Docker publishes ports through its own iptables rules and walks around ufw, which is
# why the compose file only publishes 80 and 443. coturn runs on the host network, so
# its TURN ports are ordinary host ports and ufw is what guards them.
ufw default deny incoming
ufw default allow outgoing
ufw limit 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 3478/tcp
ufw allow 3478/udp
ufw allow 5349/tcp
ufw allow 49160:49260/udp
ufw --force enable

systemctl enable --now fail2ban
dpkg-reconfigure -f noninteractive unattended-upgrades

# Key-only SSH, but only once a key is actually installed, so this cannot lock you out.
if [ -s /root/.ssh/authorized_keys ]; then
  sed -i -E 's/^#?PasswordAuthentication .*/PasswordAuthentication no/' /etc/ssh/sshd_config
  systemctl reload ssh || systemctl reload sshd
fi

mkdir -p /opt/chillichess

# nginx terminates TLS directly, so visitors see this certificate. It must be the real
# Let's Encrypt pair for chillichess.ir, copied into /etc/chillichess/certs by the
# certbot renewal hook (AGENTS.md). Never generate a self-signed pair here: every
# browser would warn and the site would only look healthy behind a proxy.
mkdir -p /etc/chillichess/certs
if [ ! -s /etc/chillichess/certs/origin.crt ] || [ ! -s /etc/chillichess/certs/origin.key ]; then
  echo "warning: /etc/chillichess/certs/origin.{crt,key} is missing." >&2
  echo "         copy the Let's Encrypt pair before deploy/up.sh, or nginx will not start." >&2
fi

echo
echo "server ready. next:"
echo "  1. copy .env.production to /opt/chillichess/.env.production and chmod 600 it"
echo "  2. from the laptop: CHESS_STACK=arvan deploy/sync-to-server.sh root@<ip>"
echo "  3. in Cloudflare: A/AAAA record -> this server, DNS only (grey cloud; do not proxy)"
