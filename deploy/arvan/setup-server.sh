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
apt-get install -y ca-certificates curl openssl rsync ufw fail2ban unattended-upgrades

if ! command -v docker >/dev/null; then
  # If get.docker.com is slow or blocked from the server, use Arvan's Docker image
  # registry / Linux repository instead (see deploy/arvan/README.md).
  curl -fsSL https://get.docker.com | sh
fi
systemctl enable --now docker

# Runtime here is a 2–4 GB machine with a 1.2–2.8 GB container, and pulling an image
# and running TensorFlow both spike above that. 4 GB of swap is the cheapest way to
# keep the OOM killer away on the smallest plan.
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

# Cloudflare's proxy ends TLS for the visitor and then connects here on 443. In "Full"
# mode it does not validate this certificate, so a self-signed one is enough to start;
# replacing the pair with a Cloudflare Origin Certificate is what lets you move to
# "Full (strict)" later. Generated once, never touched again.
mkdir -p /etc/chillichess/certs
if [ ! -s /etc/chillichess/certs/origin.crt ] || [ ! -s /etc/chillichess/certs/origin.key ]; then
  openssl req -x509 -nodes -newkey rsa:2048 -days 3650 \
    -subj "/CN=chillichess.ir" \
    -keyout /etc/chillichess/certs/origin.key \
    -out /etc/chillichess/certs/origin.crt
  chmod 600 /etc/chillichess/certs/origin.key /etc/chillichess/certs/origin.crt
fi

echo
echo "server ready. next:"
echo "  1. copy .env.production to /opt/chillichess/.env.production and chmod 600 it"
echo "  2. from the laptop: CHESS_STACK=arvan deploy/sync-to-server.sh root@<ip>"
echo "  3. in Cloudflare: A record -> this IPv4 (proxied), SSL/TLS mode Full"
