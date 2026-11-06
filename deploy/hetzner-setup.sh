#!/usr/bin/env bash
# One-time setup of a fresh Debian/Ubuntu server (Hetzner Cloud) to run the site.
# Run as root, once:
#
#   ssh root@<server> 'bash -s' < deploy/hetzner-setup.sh
#
# What it leaves behind: Docker, a firewall that admits SSH and nothing else, fail2ban,
# automatic security updates, and /opt/chillichess ready for deploy/sync-to-server.sh.
# The site itself needs no inbound port at all: cloudflared dials out to Cloudflare.
set -euo pipefail
[ "$(id -u)" -eq 0 ] || { echo "run as root" >&2; exit 1; }

export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y ca-certificates curl rsync ufw fail2ban unattended-upgrades

if ! command -v docker >/dev/null; then
  curl -fsSL https://get.docker.com | sh
fi
systemctl enable --now docker

# Docker publishes ports through iptables and walks around ufw, which is exactly why the
# compose file binds its one port to 127.0.0.1 and publishes nothing else.
ufw default deny incoming
ufw default allow outgoing
ufw limit 22/tcp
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
echo "done. next:"
echo "  1. create /opt/chillichess/.env.production (copy deploy/env.production.example,"
echo "     use a NEW tunnel token for this server, chmod 600)"
echo "  2. from the laptop: deploy/sync-to-server.sh root@<server>"
