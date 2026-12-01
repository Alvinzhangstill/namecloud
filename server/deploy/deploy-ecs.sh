#!/usr/bin/env bash
set -euo pipefail

APP_DIR="/opt/namecloud"

if ! command -v node >/dev/null 2>&1; then
  echo "missing node (>= 18)"
  exit 1
fi

NODE_MAJOR=$(node -v | sed -E 's/^v([0-9]+).*/\1/')
if [ "$NODE_MAJOR" -lt 18 ]; then
  echo "node >= 18 required, got $(node -v)"
  exit 1
fi

if [ ! -f "$APP_DIR/server/.env" ]; then
  cp "$APP_DIR/server/.env.example" "$APP_DIR/server/.env"
  chmod 600 "$APP_DIR/server/.env"
  echo "created $APP_DIR/server/.env, fill DEEPSEEK_API_KEY and re-run"
  exit 1
fi
chmod 600 "$APP_DIR/server/.env"

NODE_BIN=$(command -v node)
sed "s|/usr/bin/node|$NODE_BIN|g" "$APP_DIR/server/deploy/namecloud-api.service" \
  > /etc/systemd/system/namecloud-api.service

if ! id www-data >/dev/null 2>&1; then
  sed -i 's/User=www-data/User=nobody/g; s/Group=www-data/Group=nobody/g' \
    /etc/systemd/system/namecloud-api.service
fi

chown -R "$(grep '^User=' /etc/systemd/system/namecloud-api.service | cut -d= -f2):" "$APP_DIR"
systemctl daemon-reload
systemctl enable namecloud-api
systemctl restart namecloud-api

sleep 1
curl -fsS http://127.0.0.1:8787/api/health
echo ""
