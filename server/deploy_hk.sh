#!/bin/bash
# 一键安全无侵入部署「弦音云同步服务」至 Linux 服务器 (与现有 Caddy 共存, 零影响其他端口与业务)
# 用法:
#   bash server/deploy_hk.sh root@your-server-ip [初始账号] [初始密码] [SSH私钥路径(可选)]
set -euo pipefail

HOST="${1:-}"
INIT_ACC="${2:-}"
INIT_PWD="${3:-}"
SSH_KEY="${4:-}"

if [[ -z "$HOST" ]]; then
  echo "用法: bash server/deploy_hk.sh <user@host> [初始账号] [初始密码] [SSH私钥路径]"
  exit 1
fi

SSH_OPTS=(-o StrictHostKeyChecking=accept-new)
SCP_OPTS=(-o StrictHostKeyChecking=accept-new)
if [[ -n "$SSH_KEY" ]]; then
  SSH_OPTS+=(-i "$SSH_KEY" -o IdentitiesOnly=yes)
  SCP_OPTS+=(-i "$SSH_KEY" -o IdentitiesOnly=yes)
fi

DIR="$(cd "$(dirname "$0")" && pwd)"
echo "=== 1. 上传同步服务端至 $HOST:/opt/xianyin-sync ==="
ssh "${SSH_OPTS[@]}" "$HOST" "sudo mkdir -p /opt/xianyin-sync /var/lib/xianyin"
scp "${SCP_OPTS[@]}" "$DIR/sync_server.py" "$DIR/xianyin-sync.service" "$HOST:/tmp/"
ssh "${SSH_OPTS[@]}" "$HOST" "
  sudo mv /tmp/sync_server.py /opt/xianyin-sync/sync_server.py
  sudo chmod 755 /opt/xianyin-sync/sync_server.py
  sudo mv /tmp/xianyin-sync.service /etc/systemd/system/xianyin-sync.service
  sudo systemctl daemon-reload
  sudo systemctl enable --now xianyin-sync
"

if [[ -n "$INIT_ACC" && -n "$INIT_PWD" ]]; then
  echo "=== 2. 初始化个人同步账号 ($INIT_ACC) ==="
  ssh "${SSH_OPTS[@]}" "$HOST" "sudo python3 /opt/xianyin-sync/sync_server.py --db /var/lib/xianyin/xianyin.db --create-user '$INIT_ACC' '$INIT_PWD'"
fi

echo "=== 3. 无侵入向 Caddyfile 追加 /violin-api/* 反向代理 (不改动现有路由) ==="
ssh "${SSH_OPTS[@]}" "$HOST" '
  if [[ -f /etc/caddy/Caddyfile ]] && ! grep -q "/violin-api/" /etc/caddy/Caddyfile; then
    sudo cp /etc/caddy/Caddyfile "/etc/caddy/Caddyfile.bak.$(date +%Y%m%d%H%M%S)"
    sudo python3 -c "
p = \"/etc/caddy/Caddyfile\"
txt = open(p, encoding=\"utf-8\").read()
snippet = \"\thandle /violin-api/* {\n\t\treverse_proxy 127.0.0.1:8770\n\t}\n\"
anchor = \"\thandle {\"
assert anchor in txt, \"Caddyfile 中未找到默认 handle { 锚点，请手动添加 /violin-api/*\"
txt = txt.replace(anchor, snippet + anchor, 1)
open(p, \"w\", encoding=\"utf-8\").write(txt)
"
    sudo caddy validate --config /etc/caddy/Caddyfile
    sudo systemctl reload caddy
  fi
  echo "=== 4. 健康自检 ==="
  curl -sf http://127.0.0.1:8770/violin-api/health && echo ""
  sudo systemctl is-active xianyin-sync caddy
'
echo "部署完成！可在电脑端和手机端「云端同步」填入 https://${HOST#*@}/violin-api 登录互通。"
