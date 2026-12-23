#!/usr/bin/env bash
# =============================================================================
# Oracle Price Feed — one-shot server provisioning script
#
# Tested on Ubuntu 22.04 / 24.04, Debian 12. Works on any systemd distro with
# apt or dnf. Idempotent: safe to re-run for upgrades.
#
#   sudo ./deploy.sh                       # local install, HTTP on port 80
#   sudo DOMAIN=oracle.example.com \
#        EMAIL=ops@example.com ./deploy.sh # + nginx vhost + Let's Encrypt TLS
#
# Topology after install:
#   nginx :80/:443  -> dashboard (Node, 127.0.0.1:3000) + API routes on the same origin
#   nginx :8787     -> API (Node, 127.0.0.1:8788), /metrics stays localhost-only
#
# If the application files are not next to this script (standalone deploy.sh, or
# `curl ... | sudo bash`), it clones them from git first. The default clone
# source is https://github.com/hc172808/oracle-price-stream.git, so this works
# as-is:
#
#   sudo ./deploy.sh
#
# For a private repo, pass a read-only GitHub token:
#
#   sudo REPO_TOKEN=github_pat_xxx ./deploy.sh
#
# Env overrides: APP_USER APP_DIR DASHBOARD_DIR PORT API_PORT API_INTERNAL_PORT
#                DASHBOARD_PORT SYMBOLS API_KEYS NODE_MAJOR SKIP_NGINX
#                SKIP_FIREWALL DOMAIN EMAIL
#                REPO_URL REPO_REF REPO_DIR REPO_TOKEN DEPLOY_FROM_GIT
# =============================================================================
set -Eeuo pipefail

APP_NAME="oracle-feed"
DASHBOARD_NAME="oracle-dashboard"
APP_USER="${APP_USER:-oracle}"
APP_DIR="${APP_DIR:-/opt/oracle-feed}"
DASHBOARD_DIR="${DASHBOARD_DIR:-/opt/oracle-dashboard}"
DATA_DIR="/var/lib/${APP_NAME}"
ENV_FILE="/etc/${APP_NAME}.env"
# Public API listener (nginx) and loopback listeners for the two Node processes.
API_PORT="${API_PORT:-${PORT:-8787}}"
API_INTERNAL_PORT="${API_INTERNAL_PORT:-8788}"
DASHBOARD_PORT="${DASHBOARD_PORT:-3000}"
SYMBOLS="${SYMBOLS:-BTC/USD,ETH/USD,SOL/USD}"
API_KEYS="${API_KEYS:-}"
NODE_MAJOR="${NODE_MAJOR:-22}"
DOMAIN="${DOMAIN:-}"
EMAIL="${EMAIL:-}"
SKIP_NGINX="${SKIP_NGINX:-0}"
SKIP_FIREWALL="${SKIP_FIREWALL:-0}"
# With nginx in front, the oracle moves to a loopback port so nginx can own the
# public API port. Without nginx it keeps listening there directly.
if [[ "$SKIP_NGINX" == "1" ]]; then
  ORACLE_PORT="$API_PORT"
else
  ORACLE_PORT="$API_INTERNAL_PORT"
fi

# Clone source, used when the application files are not next to this script.
REPO_URL="${REPO_URL:-https://github.com/hc172808/oracle-price-stream.git}"
REPO_REF="${REPO_REF:-main}"
REPO_DIR="${REPO_DIR:-/opt/${APP_NAME}-src}"
# Optional: a read-only GitHub token (fine-grained PAT with Contents: Read) for
# private repos. Used only for the clone/fetch, never written to disk.
REPO_TOKEN="${REPO_TOKEN:-}"
DEPLOY_FROM_GIT="${DEPLOY_FROM_GIT:-0}"

# Directory this script lives in. Tolerates `curl ... | sudo bash`, where there
# is no script file on disk to point at.
SRC_DIR=""
if [[ -n "${BASH_SOURCE[0]:-}" && "${BASH_SOURCE[0]}" != "bash" && "${BASH_SOURCE[0]}" != "main" ]]; then
  SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" 2>/dev/null && pwd || true)"
fi

log()  { printf '\033[1;36m[deploy]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[warn]\033[0m %s\n' "$*"; }
die()  { printf '\033[1;31m[error]\033[0m %s\n' "$*" >&2; exit 1; }
trap 'die "failed at line $LINENO"' ERR

[[ $EUID -eq 0 ]] || die "run as root:  sudo ./deploy.sh"

# ---------------------------------------------------------------- 1. platform
if command -v apt-get >/dev/null 2>&1; then
  PKG=apt
elif command -v dnf >/dev/null 2>&1; then
  PKG=dnf
else
  die "unsupported distro: need apt or dnf"
fi
command -v systemctl >/dev/null 2>&1 || die "systemd is required"
log "package manager: $PKG"

# ------------------------------------------------------------ 2. base packages
log "installing base packages"
if [[ $PKG == apt ]]; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  apt-get install -y -qq curl ca-certificates gnupg rsync jq git >/dev/null
else
  dnf install -y -q curl ca-certificates gnupg2 rsync jq git >/dev/null
fi

# -------------------------------------------------------------------- 3. node
NEED_NODE=1
if command -v node >/dev/null 2>&1; then
  CURRENT="$(node -p 'process.versions.node.split(".")[0]')"
  [[ "$CURRENT" -ge "$NODE_MAJOR" ]] && NEED_NODE=0 && log "node v$(node -v) already present"
fi
if [[ $NEED_NODE -eq 1 ]]; then
  log "installing Node.js ${NODE_MAJOR}.x"
  if [[ $PKG == apt ]]; then
    curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash - >/dev/null
    apt-get install -y -qq nodejs >/dev/null
  else
    dnf module reset -y nodejs >/dev/null 2>&1 || true
    dnf module install -y "nodejs:${NODE_MAJOR}" >/dev/null
  fi
  log "node $(node -v) installed"
fi

# --------------------------------------------------------------- 4. user/dirs
if ! id -u "$APP_USER" >/dev/null 2>&1; then
  log "creating system user $APP_USER"
  useradd --system --create-home --home-dir "/home/$APP_USER" --shell /usr/sbin/nologin "$APP_USER" \
    || useradd --system --create-home --home-dir "/home/$APP_USER" --shell /sbin/nologin "$APP_USER"
fi
install -d -o "$APP_USER" -g "$APP_USER" -m 0755 "$APP_DIR"
install -d -o "$APP_USER" -g "$APP_USER" -m 0750 "$DATA_DIR"

# ------------------------------------------------------------------- 5. code
# Three ways in: a git checkout, an uploaded copy of oracle/, or a lone
# deploy.sh. In the last case the application files are not on disk, so clone
# them from git before syncing. The dashboard lives at the repo root, so the
# full repo root is resolved separately from the API directory.
has_source() { [[ -n "$1" && -f "$1/src/server.js" ]]; }
has_dashboard() { [[ -n "$1" && -f "$1/package.json" && -f "$1/vite.config.ts" && -f "$1/src/start.ts" ]]; }

REPO_READY=0
ensure_repo() {
  [[ $REPO_READY -eq 1 ]] && return 0
  command -v git >/dev/null 2>&1 || die "git is required to clone $REPO_URL"
  [[ -n "$REPO_URL" ]] || die "no local application files and REPO_URL is empty"

  # Private repo: inject REPO_TOKEN into the URL for this one clone/fetch, then
  # point the remote back at the clean URL so the token never lands in .git/config.
  CLONE_URL="$REPO_URL"
  if [[ -n "$REPO_TOKEN" ]]; then
    if [[ "$REPO_URL" == https://* ]]; then
      CLONE_URL="https://x-access-token:${REPO_TOKEN}@${REPO_URL#https://}"
    else
      warn "REPO_TOKEN is set but REPO_URL is not https:// — cloning without it"
    fi
  fi

  install -d -m 0755 "$(dirname "$REPO_DIR")"
  if [[ -d "$REPO_DIR/.git" ]]; then
    log "updating existing clone in $REPO_DIR"
    git -C "$REPO_DIR" fetch --depth 1 "$CLONE_URL" "$REPO_REF" >/dev/null
    git -C "$REPO_DIR" reset --hard --quiet FETCH_HEAD
    git -C "$REPO_DIR" clean -fdq >/dev/null
  else
    [[ -e "$REPO_DIR" ]] && die "$REPO_DIR exists but is not a git clone — remove it or set REPO_DIR"
    log "cloning $REPO_URL ($REPO_REF) into $REPO_DIR"
    git clone --depth 1 --branch "$REPO_REF" "$CLONE_URL" "$REPO_DIR" >/dev/null
  fi
  git -C "$REPO_DIR" remote set-url origin "$REPO_URL" 2>/dev/null || true
  REPO_READY=1
}

DASHBOARD_SRC=""
if [[ "$DEPLOY_FROM_GIT" == "1" ]]; then
  log "DEPLOY_FROM_GIT=1 — ignoring local files, cloning from $REPO_URL"
  SRC_DIR=""
elif has_source "$SRC_DIR"; then
  log "using application files from $SRC_DIR"
  if has_dashboard "$SRC_DIR"; then
    DASHBOARD_SRC="$SRC_DIR"
  elif has_dashboard "$(dirname "$SRC_DIR")"; then
    DASHBOARD_SRC="$(cd "$(dirname "$SRC_DIR")" && pwd)"
  fi
else
  log "application files not found next to deploy.sh — cloning from git"
  SRC_DIR=""
fi

if [[ -z "$SRC_DIR" ]]; then
  ensure_repo
  # The app lives in oracle/ inside the repo; fall back to the repo root.
  if has_source "$REPO_DIR/oracle"; then
    SRC_DIR="$REPO_DIR/oracle"
  elif has_source "$REPO_DIR"; then
    SRC_DIR="$REPO_DIR"
  else
    die "cloned repo has no src/server.js — fix REPO_URL/REPO_REF or set REPO_DIR"
  fi
  log "using cloned source at $SRC_DIR"
  if has_dashboard "$REPO_DIR"; then DASHBOARD_SRC="$REPO_DIR"; fi
fi

if [[ -z "$DASHBOARD_SRC" ]]; then
  log "dashboard source not found next to deploy.sh — cloning from git"
  ensure_repo
  has_dashboard "$REPO_DIR" || die "dashboard source (package.json, vite.config.ts, src/) missing — fix REPO_URL/REPO_REF or set REPO_DIR"
  DASHBOARD_SRC="$REPO_DIR"
fi

log "syncing application to $APP_DIR"
rsync -a --delete \
  --exclude '.git' --exclude 'node_modules' --exclude '.data' --exclude 'deploy.sh' \
  "$SRC_DIR/" "$APP_DIR/"
chown -R "$APP_USER:$APP_USER" "$APP_DIR"
has_source "$APP_DIR" || die "$APP_DIR/src/server.js missing after sync — check REPO_URL/REPO_DIR"

# The server has zero runtime dependencies; this is a no-op unless you add any.
if [[ -f "$APP_DIR/package-lock.json" ]]; then
  sudo -u "$APP_USER" npm --prefix "$APP_DIR" ci --omit=dev >/dev/null 2>&1 || true
fi

# The dashboard is a TanStack Start app built to a self-contained Nitro Node
# server (.output/server/index.mjs). node_modules + .output are kept across
# deploys; only source files are re-synced.
install -d -o "$APP_USER" -g "$APP_USER" -m 0755 "$DASHBOARD_DIR"
log "syncing dashboard source to $DASHBOARD_DIR"
rsync -a --delete \
  --exclude '.git' --exclude 'node_modules' --exclude '.output' --exclude 'dist' \
  --exclude '.nitro' --exclude '.vinxi' --exclude '.env*.local' \
  --exclude 'oracle' --exclude 'docker' --exclude '.github' \
  "$DASHBOARD_SRC/" "$DASHBOARD_DIR/"
chown -R "$APP_USER:$APP_USER" "$DASHBOARD_DIR"

log "building dashboard (npm install + npm run build)"
if command -v bun >/dev/null 2>&1 && [[ -f "$DASHBOARD_DIR/bun.lock" ]]; then
  sudo -u "$APP_USER" env HOME="/home/$APP_USER" \
    bash -c "cd '$DASHBOARD_DIR' && bun install --frozen-lockfile && bun run build"
else
  sudo -u "$APP_USER" env HOME="/home/$APP_USER" \
    bash -c "cd '$DASHBOARD_DIR' && npm install --no-audit --no-fund && npm run build"
fi
[[ -f "$DASHBOARD_DIR/.output/server/index.mjs" ]] || die "dashboard build did not produce .output/server/index.mjs"
log "dashboard built"

# --------------------------------------------------------------------- 6. env
# A random token so the /admin API and dashboard console work on first install.
# It is written only to the 0640 env file and never echoed into CI logs.
generate_admin_token() {
  node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))'
}

if [[ ! -f "$ENV_FILE" ]]; then
  log "writing $ENV_FILE"
  cat >"$ENV_FILE" <<EOF
NODE_ENV=production
HOST=127.0.0.1
PORT=${ORACLE_PORT}
SYMBOLS=${SYMBOLS}
POLL_INTERVAL_MS=10000
STALENESS_MS=60000
MIN_SOURCES=3
MAX_DEVIATION_PCT=5
MAX_JUMP_PCT=10
HISTORY_SIZE=720
HISTORY_PATH=${DATA_DIR}/history.json
SOURCE_TIMEOUT_MS=4000
API_KEYS=${API_KEYS}
RATE_LIMIT_PER_MIN=120
CORS_ORIGIN=*
SIGNING_KEY_PATH=${DATA_DIR}/ed25519.pem

# Customers — manage with: sudo -u ${APP_USER} node ${APP_DIR}/bin/oracle-keys.js
CUSTOMERS_PATH=${DATA_DIR}/customers.json
# 1 = every data request needs a key; empty = anonymous allowed at per-IP limit
REQUIRE_API_KEY=
# Long random token for /admin/* — generated on first install, empty disables admin API
ADMIN_TOKEN=$(generate_admin_token)

# Alerts — fill in, then: systemctl restart oracle-feed
ALERT_WEBHOOK_URL=
ALERT_EMAIL_TO=
ALERT_EMAIL_FROM=oracle@localhost
ALERT_MIN_INTERVAL_MS=300000
ALERT_REJECT_RATIO=0.4
SMTP_HOST=
SMTP_PORT=587
SMTP_USER=
SMTP_PASS=
EOF
  chmod 0640 "$ENV_FILE"
  chown root:"$APP_USER" "$ENV_FILE"
else
  log "keeping existing $ENV_FILE"
  # The oracle now listens behind nginx so nginx owns the public API port.
  # Keep the listener settings managed by this script in sync; everything else
  # in the env file is left untouched.
  if grep -q '^PORT=' "$ENV_FILE"; then
    sed -i "s|^PORT=.*|PORT=${ORACLE_PORT}|" "$ENV_FILE"
  else
    printf '\nPORT=%s\n' "${ORACLE_PORT}" >>"$ENV_FILE"
  fi
  if grep -q '^HOST=' "$ENV_FILE"; then
    sed -i "s|^HOST=.*|HOST=127.0.0.1|" "$ENV_FILE"
  else
    printf 'HOST=127.0.0.1\n' >>"$ENV_FILE"
  fi
  # Enable the admin API on existing installs too: fill ADMIN_TOKEN when the
  # line is missing or empty. A token you set yourself is left untouched.
  if grep -q '^ADMIN_TOKEN=' "$ENV_FILE"; then
    if [[ -z "$(sed -n 's/^ADMIN_TOKEN=//p' "$ENV_FILE" | tr -d '[:space:]')" ]]; then
      sed -i "s|^ADMIN_TOKEN=.*|ADMIN_TOKEN=$(generate_admin_token)|" "$ENV_FILE"
      log "generated ADMIN_TOKEN in $ENV_FILE (read it with: sudo grep '^ADMIN_TOKEN=' $ENV_FILE)"
    fi
  else
    printf '\nADMIN_TOKEN=%s\n' "$(generate_admin_token)" >>"$ENV_FILE"
    log "generated ADMIN_TOKEN in $ENV_FILE (read it with: sudo grep '^ADMIN_TOKEN=' $ENV_FILE)"
  fi
fi

# ----------------------------------------------------------------- 7. systemd
log "installing systemd unit"
cat >"/etc/systemd/system/${APP_NAME}.service" <<EOF
[Unit]
Description=Oracle Price Feed server
Documentation=https://github.com/hc172808/oracle-price-stream
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${APP_USER}
Group=${APP_USER}
WorkingDirectory=${APP_DIR}
EnvironmentFile=${ENV_FILE}
ExecStart=/usr/bin/env node ${APP_DIR}/src/server.js
ExecReload=/bin/kill -HUP \$MAINPID
Restart=always
RestartSec=3
StartLimitBurst=0
StandardOutput=journal
StandardError=journal
SyslogIdentifier=${APP_NAME}

# Hardening
NoNewPrivileges=true
PrivateTmp=true
PrivateDevices=true
ProtectSystem=strict
ProtectHome=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictAddressFamilies=AF_INET AF_INET6
RestrictNamespaces=true
LockPersonality=true
MemoryDenyWriteExecute=false
ReadWritePaths=${DATA_DIR}
LimitNOFILE=65535

[Install]
WantedBy=multi-user.target
EOF

cat >"/etc/systemd/system/${DASHBOARD_NAME}.service" <<EOF
[Unit]
Description=Oracle Price Feed dashboard
Documentation=https://github.com/hc172808/oracle-price-stream
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${APP_USER}
Group=${APP_USER}
WorkingDirectory=${DASHBOARD_DIR}
Environment=NODE_ENV=production
Environment=HOST=127.0.0.1
Environment=PORT=${DASHBOARD_PORT}
Environment=NITRO_HOST=127.0.0.1
Environment=NITRO_PORT=${DASHBOARD_PORT}
ExecStart=/usr/bin/env node ${DASHBOARD_DIR}/.output/server/index.mjs
Restart=always
RestartSec=3
StartLimitBurst=0
StandardOutput=journal
StandardError=journal
SyslogIdentifier=${DASHBOARD_NAME}

# Hardening
NoNewPrivileges=true
PrivateTmp=true
PrivateDevices=true
ProtectSystem=strict
ProtectHome=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictAddressFamilies=AF_INET AF_INET6
RestrictNamespaces=true
LockPersonality=true
MemoryDenyWriteExecute=false
LimitNOFILE=65535

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable "${APP_NAME}.service" "${DASHBOARD_NAME}.service" >/dev/null
systemctl restart "${APP_NAME}.service"
systemctl restart "${DASHBOARD_NAME}.service"

# -------------------------------------------------------------- 8. healthcheck
log "waiting for health endpoint"
HEALTHY=0
for _ in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:${ORACLE_PORT}/health" >/dev/null 2>&1; then HEALTHY=1; break; fi
  sleep 1
done
[[ $HEALTHY -eq 1 ]] || { journalctl -u "${APP_NAME}" -n 40 --no-pager; die "service did not become healthy"; }
log "service healthy"

log "waiting for dashboard"
DASH_HEALTHY=0
for _ in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:${DASHBOARD_PORT}/" >/dev/null 2>&1; then DASH_HEALTHY=1; break; fi
  sleep 1
done
[[ $DASH_HEALTHY -eq 1 ]] || { journalctl -u "${DASHBOARD_NAME}" -n 40 --no-pager; die "dashboard did not become healthy"; }
log "dashboard healthy"

# ------------------------------------------------------------------- 9. nginx
if [[ "$SKIP_NGINX" != "1" ]]; then
  log "configuring nginx reverse proxy"
  if [[ $PKG == apt ]]; then apt-get install -y -qq nginx >/dev/null; else dnf install -y -q nginx >/dev/null; fi
  SERVER_NAME="${DOMAIN:-_}"
  CONF_DIR=/etc/nginx/conf.d
  install -d -m 0755 /etc/nginx/snippets

  cat >"/etc/nginx/snippets/${APP_NAME}-api-proxy.conf" <<EOF
proxy_http_version 1.1;
proxy_set_header Connection "";
proxy_set_header Host \$host;
proxy_set_header X-Real-IP \$remote_addr;
proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
proxy_set_header X-Forwarded-Proto \$scheme;
proxy_read_timeout 30s;
EOF

  cat >"/etc/nginx/snippets/${APP_NAME}-dashboard-proxy.conf" <<EOF
proxy_http_version 1.1;
proxy_set_header Connection "";
proxy_set_header Host \$host;
proxy_set_header X-Real-IP \$remote_addr;
proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
proxy_set_header X-Forwarded-Proto \$scheme;
proxy_read_timeout 60s;
EOF

  cat >"${CONF_DIR}/${APP_NAME}.conf" <<EOF
limit_req_zone \$binary_remote_addr zone=oracle_rl:10m rate=10r/s;
limit_req_zone \$binary_remote_addr zone=oracle_web_rl:10m rate=30r/s;

upstream oracle_api {
    server 127.0.0.1:${ORACLE_PORT};
    keepalive 16;
}

upstream oracle_dashboard {
    server 127.0.0.1:${DASHBOARD_PORT};
    keepalive 16;
}

# Public API on port ${API_PORT}. /metrics stays private.
server {
    listen ${API_PORT};
    listen [::]:${API_PORT};
    server_name _;

    access_log /var/log/nginx/${APP_NAME}.access.log;
    error_log  /var/log/nginx/${APP_NAME}.error.log;

    add_header X-Content-Type-Options nosniff always;
    add_header Referrer-Policy no-referrer always;

    location /metrics {
        allow 127.0.0.1;
        allow ::1;
        deny all;
        proxy_pass http://oracle_api;
    }

    location / {
        limit_req zone=oracle_rl burst=20 nodelay;
        proxy_pass http://oracle_api;
        include /etc/nginx/snippets/${APP_NAME}-api-proxy.conf;
    }
}

# Dashboard on ports 80/443. API routes are proxied on the same origin so the
# dashboard works over HTTPS without mixed content or CORS issues.
server {
    listen 80;
    listen [::]:80;
    server_name ${SERVER_NAME};

    access_log /var/log/nginx/${APP_NAME}.access.log;
    error_log  /var/log/nginx/${APP_NAME}.error.log;

    add_header X-Content-Type-Options nosniff always;
    add_header X-Frame-Options DENY always;
    add_header Referrer-Policy strict-origin-when-cross-origin always;

    # Keep Prometheus scraping private.
    location /metrics {
        deny all;
    }

    location = /health {
        proxy_pass http://oracle_api;
        include /etc/nginx/snippets/${APP_NAME}-api-proxy.conf;
    }

    location = /pubkey {
        proxy_pass http://oracle_api;
        include /etc/nginx/snippets/${APP_NAME}-api-proxy.conf;
    }

    location /v1/ {
        limit_req zone=oracle_rl burst=20 nodelay;
        proxy_pass http://oracle_api;
        include /etc/nginx/snippets/${APP_NAME}-api-proxy.conf;
    }

    location /admin/ {
        proxy_pass http://oracle_api;
        include /etc/nginx/snippets/${APP_NAME}-api-proxy.conf;
    }

    location / {
        limit_req zone=oracle_web_rl burst=100 nodelay;
        proxy_pass http://oracle_dashboard;
        include /etc/nginx/snippets/${APP_NAME}-dashboard-proxy.conf;
    }
}
EOF
  [[ -f /etc/nginx/sites-enabled/default ]] && rm -f /etc/nginx/sites-enabled/default
  nginx -t >/dev/null && systemctl enable --now nginx >/dev/null && systemctl reload nginx
  log "nginx active: dashboard on ports 80/443, API on port ${API_PORT}"

  if [[ -n "$DOMAIN" && -n "$EMAIL" ]]; then
    log "requesting Let's Encrypt certificate for $DOMAIN"
    if [[ $PKG == apt ]]; then apt-get install -y -qq certbot python3-certbot-nginx >/dev/null;
    else dnf install -y -q certbot python3-certbot-nginx >/dev/null; fi
    certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos -m "$EMAIL" --redirect \
      || warn "certbot failed — check DNS A record for $DOMAIN, then re-run: certbot --nginx -d $DOMAIN"
  elif [[ -n "$DOMAIN" ]]; then
    warn "DOMAIN set without EMAIL — skipping TLS issuance"
  fi
fi

# --------------------------------------------------------------- 10. firewall
if [[ "$SKIP_FIREWALL" != "1" ]] && command -v ufw >/dev/null 2>&1; then
  log "configuring ufw"
  ufw allow OpenSSH >/dev/null 2>&1 || ufw allow 22/tcp >/dev/null 2>&1 || true
  ufw allow 80/tcp  >/dev/null 2>&1 || true
  ufw allow 443/tcp >/dev/null 2>&1 || true
  ufw allow "${API_PORT}/tcp" >/dev/null 2>&1 || true
  ufw --force enable >/dev/null 2>&1 || true
fi

# --------------------------------------------------------------- 11. logrotate
cat >"/etc/logrotate.d/${APP_NAME}" <<EOF
/var/log/nginx/${APP_NAME}.*.log {
    daily
    rotate 14
    compress
    missingok
    notifempty
    sharedscripts
    postrotate
        [ -f /var/run/nginx.pid ] && kill -USR1 \$(cat /var/run/nginx.pid) || true
    endscript
}
EOF

# ------------------------------------------------------------------ 12. report
PUBKEY="$(curl -fsS "http://127.0.0.1:${ORACLE_PORT}/pubkey" | jq -r '.publicKey' 2>/dev/null | head -n 2 | tail -n 1 || true)"
HOST_IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
BASE_URL="http://${HOST_IP}"
[[ -n "$DOMAIN" ]] && BASE_URL="https://${DOMAIN}"
API_URL="http://${HOST_IP}:${API_PORT}"

cat <<EOF

  Oracle Price Feed deployed

  Service     systemctl status ${APP_NAME}
  Dashboard   systemctl status ${DASHBOARD_NAME}   (${DASHBOARD_DIR})
  Logs        journalctl -u ${APP_NAME} -f  /  journalctl -u ${DASHBOARD_NAME} -f
  Config      ${ENV_FILE}   (edit, then: systemctl restart ${APP_NAME})
  Keys        ${DATA_DIR}/ed25519.pem  (ed25519 signing key — back this up)

  Dashboard   ${BASE_URL}
  Admin       ${BASE_URL}/admin   (sign in with ADMIN_TOKEN)
  Admin token sudo grep '^ADMIN_TOKEN=' ${ENV_FILE}
  API port    ${API_URL}   (port ${API_PORT}; same routes, /metrics stays private)

  Endpoints (also proxied on the dashboard origin)
    ${BASE_URL}/health
    ${BASE_URL}/v1/prices
    ${BASE_URL}/v1/price/BTC-USD
    ${BASE_URL}/v1/history/BTC-USD
    ${BASE_URL}/pubkey
    /metrics (localhost only)

  Signing pubkey starts: ${PUBKEY:-<pending>}

EOF
