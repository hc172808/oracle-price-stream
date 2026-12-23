# Securing and operating the Oracle Price Feed

## 1. Access modes

| Setting | Who can read prices |
| --- | --- |
| nothing set (default) | anyone, limited per IP (`RATE_LIMIT_PER_MIN`); customer keys get their own plan limits |
| `REQUIRE_API_KEY=1` | only customer keys (or legacy `API_KEYS`) |
| `API_KEYS=a,b` | legacy shared operator keys; anonymous access is turned off |

Settings live in `/etc/oracle-feed.env`. After editing: `sudo systemctl restart oracle-feed`.

## 2. Customers and API keys

Keys look like `ok_live_…`. They are shown **once** at creation; only a SHA-256 hash is stored in
`/var/lib/oracle-feed/customers.json` (mode 0600, owned by `oracle`).

```bash
K="sudo -u oracle node /opt/oracle-feed/bin/oracle-keys.js"
$K create "Acme Corp" --email=dev@acme.com --plan=pro
$K create "Bot" --plan=free --symbols=BTC/USD --per-day=1000
$K list
$K set-plan cus_ab12cd34 enterprise
$K new-key cus_ab12cd34 --label=staging     # rotate: issue new, then revoke old
$K revoke-key cus_ab12cd34 key_9f8e7d6c
$K disable cus_ab12cd34
sudo systemctl reload oracle-feed            # running server picks up changes
```

Plans (override any limit per customer; `0` = unlimited):

| Plan | per minute | per day | per month |
| --- | --- | --- | --- |
| free | 30 | 5,000 | 100,000 |
| pro | 300 | 200,000 | 5,000,000 |
| enterprise | 3,000 | 5,000,000 | unlimited |

Customers send the key as `x-api-key: ok_live_…` (or `?api_key=`, avoid in logs). Responses carry
`x-ratelimit-remaining` and `x-quota-day-remaining`; over-limit returns `429` with `retry-after`.
Customers check their own usage at `GET /v1/usage`. Usage counts are saved every 30 s and on shutdown.

### Admin console and API

`deploy.sh` generates `ADMIN_TOKEN` on first install (it fills it in on upgrade
if the line was empty). Read it with:

```bash
sudo grep '^ADMIN_TOKEN=' /etc/oracle-feed.env
```

Then open `https://your-domain/admin` in the dashboard, paste the oracle URL and
the token, and sign in. The console lists customers and usage, creates customers,
changes plans, issues and revokes keys, disables and deletes customers. The token
is kept in the tab's memory only and is never stored in the browser.

Direct API calls send `Authorization: Bearer <token>` and are enabled only when
`ADMIN_TOKEN` is set (otherwise `/admin/*` answers `404`).

```
GET    /admin/customers
POST   /admin/customers                 {"name","email","plan","limits","symbols"}
GET    /admin/customers/:id             details + usage
PATCH  /admin/customers/:id             {"plan"|"limits"|"disabled"|"symbols"|...}
DELETE /admin/customers/:id
POST   /admin/customers/:id/keys        {"label"}
DELETE /admin/customers/:id/keys/:keyId
```

Only call it over HTTPS. Better: block `/admin/` in nginx for everything but your own IP
(`location /admin/ { allow 1.2.3.4; deny all; proxy_pass ...; }`) when you do not use the web console,
or rotate the token by editing `ADMIN_TOKEN` and restarting `oracle-feed`. See `SETUP.md` for the full guide.

## 3. Security checklist

- [ ] TLS on (`DOMAIN=… EMAIL=… ./deploy.sh`); oracle process stays on 127.0.0.1:8788 behind nginx, which serves the dashboard on 80/443 and the API on 8787
- [ ] Firewall: only 22/80/443/8787 open (`ufw status`); SSH by key only, root login off
- [ ] Back up `/var/lib/oracle-feed/ed25519.pem`, `customers.json` and `history.json` to encrypted offline storage
- [ ] `/etc/oracle-feed.env` is `0640 root:oracle` — it holds SMTP password and admin token
- [ ] Alerts configured (`ALERT_WEBHOOK_URL` / `ALERT_EMAIL_TO`) and a test alert received
- [ ] External uptime check on `https://your-domain/health`
- [ ] `unattended-upgrades` enabled for OS security patches
- [ ] Rotate leaked keys immediately: `new-key`, give customer the new one, `revoke-key` the old

## 4. Daily operation

| Task | Command |
| --- | --- |
| Status / logs | `systemctl status oracle-feed oracle-dashboard` · `journalctl -u oracle-feed -f` |
| Dashboard | `https://your-domain/` · rebuild+restart with `sudo ./deploy.sh` |
| Health | `curl -s localhost:8787/health \| jq` |
| Upgrade | `git pull && sudo ./deploy.sh` (config, keys and customers are kept) |
| Reload customers | `sudo systemctl reload oracle-feed` |
| Recent alerts | `curl -H "Authorization: Bearer $ADMIN_TOKEN" https://domain/v1/alerts` |

## 5. Price history and backups

Accepted prices are appended to `/var/lib/oracle-feed/history.json` and restored after a restart.
`HISTORY_SIZE` bounds observations **per symbol** (default 720, roughly two hours at a 10-second
polling interval). Stale prices and circuit-breaker-held jumps are not appended. The file is written
with mode 0600 using an atomic rename. Check `historyPersistence` in `/health`; a write failure makes
the service degraded and raises a critical alert.

```bash
# A live copy is consistent because each save atomically replaces the snapshot.
sudo cp /var/lib/oracle-feed/history.json /secure-backup/history-$(date +%F).json

# Restore a known-good snapshot while the service is stopped.
sudo systemctl stop oracle-feed
sudo install -o oracle -g oracle -m 0600 /secure-backup/history-YYYY-MM-DD.json /var/lib/oracle-feed/history.json
sudo systemctl start oracle-feed
curl -s localhost:8787/health
```

Do not delete a corrupt snapshot to get past startup: preserve it for diagnosis and restore a backup.
Retention is deliberately short and local. For long-term analytics, export `GET /v1/history/:symbol`
or ship observations to external storage; for a multi-node service, give each node independent storage
or replace `HistoryStore` with shared persistent storage.

## 6. Incidents

- **Exchange down**: feed keeps publishing while ≥ `MIN_SOURCES` answer; otherwise prices go stale and an alert fires. Lower `MIN_SOURCES` temporarily only if you accept less protection.
- **Circuit breaker tripped**: a > `MAX_JUMP_PCT` move is held until confirmed by the next round. Check exchanges manually before overriding.
- **Signing key compromised**: stop the service, move the old `ed25519.pem` aside, start (new key generated), publish the new `/pubkey` to all consumers.
- **Customer abuse**: `disable <id>` then `reload`.

Restart resets per-minute counters; daily and monthly counts are kept on disk. Limits are per server — with several servers behind a load balancer, each enforces its own counts.
