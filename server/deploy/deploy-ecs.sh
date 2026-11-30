#!/usr/bin/env bash
# ============================================
# 阿里云 ECS 一键初始化/更新脚本（Ubuntu / Debian / Alibaba Cloud Linux）
# 用法：在 ECS 上拉取仓库到 /opt/namecloud 后执行：
#   sudo bash /opt/namecloud/server/deploy/deploy-ecs.sh
# ============================================
set -euo pipefail

APP_DIR="/opt/namecloud"

echo "==> 1. 检查 Node.js 版本（需要 >= 18）"
if ! command -v node >/dev/null 2>&1; then
  echo "未检测到 node，请先安装 Node.js 20 LTS（例如使用 NodeSource 或 nvm）"
  exit 1
fi
NODE_MAJOR=$(node -v | sed -E 's/^v([0-9]+).*/\1/')
if [ "$NODE_MAJOR" -lt 18 ]; then
  echo "当前 Node.js 版本为 $(node -v)，请升级至 >= 18"
  exit 1
fi
echo "Node.js 版本符合要求: $(node -v)"

echo "==> 2. 检查服务端环境变量文件"
if [ ! -f "$APP_DIR/server/.env" ]; then
  cp "$APP_DIR/server/.env.example" "$APP_DIR/server/.env"
  chmod 600 "$APP_DIR/server/.env"
  echo "已创建 $APP_DIR/server/.env（权限 600），请先编辑填入你的新 DEEPSEEK_API_KEY 与域名后重新运行！"
  exit 1
fi
chmod 600 "$APP_DIR/server/.env"

echo "==> 3. 安装并启动 systemd 服务"
NODE_BIN=$(command -v node)
sed "s|/usr/bin/node|$NODE_BIN|g" "$APP_DIR/server/deploy/namecloud-api.service" \
  > /etc/systemd/system/namecloud-api.service

# 如果系统没有 www-data 用户（如 CentOS/Alibaba Cloud Linux），改为 nobody
if ! id www-data >/dev/null 2>&1; then
  sed -i 's/User=www-data/User=nobody/g; s/Group=www-data/Group=nobody/g' \
    /etc/systemd/system/namecloud-api.service
fi

chown -R "$(grep '^User=' /etc/systemd/system/namecloud-api.service | cut -d= -f2):" "$APP_DIR/server"
systemctl daemon-reload
systemctl enable namecloud-api
systemctl restart namecloud-api

echo "==> 4. 健康检查"
sleep 1
curl -fsS http://127.0.0.1:8787/api/health
echo ""
echo "✅ NameCloud 后端服务启动成功！"
echo "下一步：配置 Nginx 反向代理与 HTTPS（参考 server/deploy/nginx-namecloud.conf）"
