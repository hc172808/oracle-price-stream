# Server setup guide — ports, deploy, admin login

This project has two Node services (the oracle API and the dashboard) plus nginx.
Everything is provisioned by `oracle/deploy.sh` (systemd hosts) or
`docker compose` (containers).

## 1. Ports

### Production with `deploy.sh` (systemd + nginx)

| Port | Bound to | What it is | Firewall |
| --- | --- | --- | --- |
| `22/tcp` | `0.0.0.0` | SSH for administration | open (key auth only) |
| `80/tcp` | `0.0.0.0` | nginx: dashboard + API on one origin. With Certbot TLS this redirects to 443 | open |
| `443/tcp` | `0.0.0.0` | nginx TLS: dashboard `/` and the API routes `/health`, `/v1/*`, `/pubkey`, `/admin/*` | open |
| `8787/tcp` | `0.0.0.0` | nginx public API listener (same routes as 443; `/metrics` is denied) | open (only if you want a separate API port) |
| `8788/tcp` | `127.0.0.1` | oracle Node process (`API_INTERNAL_PORT`) — behind nginx | never open |
| `3000/tcp` | `127.0.0.1` | dashboard Node process (`DASHBOARD_PORT`) — behind nginx | never open |
| `587/tcp` | outbound | SMTP for alert email (`SMTP_PORT`, optional) | outbound |

`/metrics` (Prometheus) is only reachable from the host itself
(`curl -s localhost:8787/metrics`).

### Production with Docker Compose

| Host port | Container | What it is |
| --- | --- | --- |
| `${HTTP_PORT:-80}` | `nginx:80` | dashboard + API |
| `${HTTPS_PORT:-443}` | `nginx:443` | dashboard + API over TLS |
| `${API_PORT:-8787}` | `nginx:8787` | API port (same routes) |
| internal `oracle:8787` | `oracle` | oracle process, compose network only |
| internal `dashboard:3000` | `dashboard` | dashboard process, compose network only |

Plaintext certificates are generated at `docker/certs/` on first start. Mount real
Let's Encrypt files there as `fullchain.pem` and `privkey.pem` for production.

### Local development

| Port | What it is |
| --- | --- |
| `8080` | Vite dev server (`bun run dev`) — the dashboard preview |
| `8787` | oracle (`cd oracle && npm run dev` or `node src/server.js`) |

In dev the Vite server proxies `/v1`, `/admin/customers`, `/health`, `/pubkey`
and `/metrics` to `http://127.0.0.1:8787`, so the dashboard, the customer-key
connection form and the admin console all work against a local oracle with no CORS
setup.

## 2. One-time server setup (Ubuntu 22.04 / 24.04, Debian 12)

1. **DNS**: point an A/AAAA record (e.g. `oracle.example.com`) at the server IP.
2. **Copy the repo** (or let `deploy.sh` clone it for you):

   ```bash
   scp -r oracle/ root@YOUR_SERVER:/root/
   ssh root@YOUR_SERVER
   cd /root/oracle
   chmod +x deploy.sh
   ```

3. **Run the installer.** For a real domain with Let's Encrypt TLS:

   ```bash
   sudo DOMAIN=oracle.example.com EMAIL=ops@example.com ./deploy.sh
   ```

   Plain HTTP on the IP (no domain yet):

   ```bash
   sudo ./deploy.sh
   ```

   `deploy.sh` is idempotent and re-runnable. It installs Node.js 22, creates the
   `oracle` system user, syncs the oracle to `/opt/oracle-feed`, builds the
   dashboard into `/opt/oracle-dashboard`, writes `/etc/oracle-feed.env` (mode
   `0640`, owned `root:oracle`), installs two hardened systemd units
   (`oracle-feed`, `oracle-dashboard`), configures nginx, opens
   `22/80/443/8787` in ufw, and sets up logrotate.

4. **Read the generated admin token** — `deploy.sh` creates a random `ADMIN_TOKEN`
   on first install (and fills it in on upgrade if it was empty):

   ```bash
   sudo grep '^ADMIN_TOKEN=' /etc/oracle-feed.env
   ```

5. **Sign in to the admin console** at `https://YOUR_DOMAIN/admin` (or
   `http://YOUR_SERVER_IP/admin` before TLS):

   - Oracle URL: the URL you opened (defaults to the current origin)
   - Admin token: the value from step 4

   The token is held in the browser tab's memory only; reloading signs you out.

6. **Verify**:

   ```bash
   systemctl status oracle-feed oracle-dashboard
   curl -s localhost:8787/health | jq
   curl -s https://YOUR_DOMAIN/v1/prices | jq '.prices[].symbol'
   curl -s http://YOUR_SERVER_IP:8787/health
   ```

   Swagger UI: `http://YOUR_SERVER_IP:8787/docs`.

7. **Create a customer key** in the admin console (**Create customer**) or from
   the shell; the plaintext key is shown once:

   ```bash
   sudo -u oracle node /opt/oracle-feed/bin/oracle-keys.js create "Acme Corp" \
     --email=dev@acme.com --plan=pro
   sudo systemctl reload oracle-feed
   ```

### Docker Compose alternative

```bash
# create a .env next to docker-compose.yml (compose reads it automatically)
cat > .env <<EOF
DOMAIN=oracle.example.com
ADMIN_TOKEN=$(openssl rand -hex 32)
# REQUIRE_API_KEY=1        # optional: disable anonymous reads
# API_KEYS=key1,key2       # optional: legacy shared keys
EOF

docker compose up -d --build
docker compose ps
```

Dashboard: `http://YOUR_SERVER/`. API: `http://YOUR_SERVER:8787/`. Admin console:
`http://YOUR_SERVER/admin` with the `ADMIN_TOKEN` from `.env`.

## 3. Fixing / enabling the admin API

The `/admin/*` API is disabled (returns `404`) until `ADMIN_TOKEN` is set.

- **Token missing or empty**: `deploy.sh` now generates one automatically. To set
  it by hand:

  ```bash
  sudo sed -i "s|^ADMIN_TOKEN=.*|ADMIN_TOKEN=$(openssl rand -hex 32)|" /etc/oracle-feed.env
  sudo systemctl restart oracle-feed
  ```

- **`401 unauthorized`**: the token you typed does not match the env file. Re-read
  it with `sudo grep '^ADMIN_TOKEN=' /etc/oracle-feed.env` and restart the service
  after any change.
- **Browser calls failing while curl works**: CORS preflight now advertises
  `Access-Control-Allow-Methods: GET,POST,PATCH,DELETE,OPTIONS`. Confirm
  `CORS_ORIGIN` in `/etc/oracle-feed.env` allows your dashboard origin (default `*`).
- **Hardening**: `/admin/` is proxied publicly by nginx. Restrict it to your IP if
  you only use the CLI:

  ```nginx
  location /admin/ {
      allow 203.0.113.10;
      deny all;
      proxy_pass http://127.0.0.1:8788;
      include /etc/nginx/snippets/oracle-feed-api-proxy.conf;
  }
  ```

  Then `sudo nginx -t && sudo systemctl reload nginx`.

### Admin endpoints (for scripts)

Send `Authorization: Bearer <ADMIN_TOKEN>`:

```
GET    /admin/customers
POST   /admin/customers                 {"name","email","plan","limits","symbols"}
GET    /admin/customers/:id
PATCH  /admin/customers/:id             {"plan"|"limits"|"disabled"|"symbols"|"name"|"email"}
DELETE /admin/customers/:id
POST   /admin/customers/:id/keys        {"label"}
DELETE /admin/customers/:id/keys/:keyId
```

```bash
TOKEN=$(sudo grep '^ADMIN_TOKEN=' /etc/oracle-feed.env | cut -d= -f2)
curl -s -H "Authorization: Bearer $TOKEN" https://YOUR_DOMAIN/admin/customers | jq
```

## 4. Day-to-day operations

| Task | Command |
| --- | --- |
| Status / logs | `systemctl status oracle-feed oracle-dashboard` · `journalctl -u oracle-feed -f` |
| Config | `sudo nano /etc/oracle-feed.env && sudo systemctl restart oracle-feed` |
| Upgrade | `git pull && sudo ./deploy.sh` (keeps config, keys, customers, history) |
| Reload customers | `sudo systemctl reload oracle-feed` |
| Backups | `/var/lib/oracle-feed/ed25519.pem`, `customers.json`, `history.json` |

See `oracle/OPERATIONS.md` for key management, quotas, backups and incidents, and
`oracle/README.md` for the full environment-variable reference.

## 5. Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| Admin page says the API is disabled (404) | `ADMIN_TOKEN` empty — set it and restart `oracle-feed` |
| Admin sign-in rejected (401) | Token mismatch — copy the value from `/etc/oracle-feed.env` |
| `502 Bad Gateway` on 443 | `oracle-dashboard` or `oracle-feed` not running — check `journalctl` |
| `503` from `/v1/price/...` | Feed is stale (fewer than `MIN_SOURCES` answered) — check `/health` |
| Certbot failed | DNS A record not pointing at the server — fix, then `sudo certbot --nginx -d DOMAIN` |
