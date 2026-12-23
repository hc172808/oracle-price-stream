# Oracle Price Feed

A production-ready, zero-dependency price oracle server. It polls five public
exchange APIs, rejects outliers with a median-absolute-deviation filter, takes
the median of the survivors, signs each report with Ed25519, and serves the
result over a small HTTP/JSON API with Prometheus metrics.

## Quick start (local)

```bash
cd oracle
npm run dev
curl localhost:8787/v1/price/BTC-USD
```

## Deploy to a server

Ubuntu 22.04 / 24.04, Debian 12, or any systemd distro with apt or dnf.

```bash
scp -r oracle/ root@your-server:/root/
ssh root@your-server
cd /root/oracle
chmod +x deploy.sh

# plain HTTP
sudo ./deploy.sh

# with nginx vhost + Let's Encrypt TLS
sudo DOMAIN=oracle.example.com EMAIL=ops@example.com ./deploy.sh
```

The script is idempotent — re-run it to upgrade. It installs Node.js, creates a
locked-down `oracle` system user, installs a hardened systemd unit, configures
nginx with rate limiting, opens the firewall, sets up logrotate, and waits for
the health endpoint before reporting success.

If `deploy.sh` is run on its own, without the application files next to it (for
example `curl ... | sudo bash`, or a copied-out script), it clones the repo
first and deploys from that clone. The default clone source is your repo:

```bash
sudo ./deploy.sh                                   # https://github.com/hc172808/oracle-price-stream.git
sudo REPO_REF=v1.2.0 ./deploy.sh                   # a tag instead of main
sudo REPO_TOKEN=github_pat_xxx ./deploy.sh         # private repo
```

`deploy.sh` also builds the dashboard (TanStack Start, Node server in
`/opt/oracle-dashboard`) and configures nginx so the dashboard is served on
ports 80/443 while the API stays reachable on port 8787 (API routes are also
proxied on the dashboard origin). For Docker, `docker compose up -d --build`
serves the dashboard on 80/443 and the API on 8787; mount real certificates at
`docker/certs/fullchain.pem` and `docker/certs/privkey.pem` to replace the
generated self-signed pair.

The clone lands in `/opt/oracle-feed-src` and is fetched + reset on later runs,
so re-deploying from git always picks up the latest commit of `REPO_REF`.
`REPO_TOKEN` is a read-only GitHub token (fine-grained PAT with `Contents: Read`)
used only for the clone; it is not written to the clone's git config.

Useful overrides:

| Variable | Default | Purpose |
| --- | --- | --- |
| `SYMBOLS` | `BTC/USD,ETH/USD,SOL/USD` | Feeds to publish; tag with `:crypto`, `:fx`, `:equity` or `:commodity` (equities need the tag) |
| `MIN_SOURCES_FX` / `_EQUITY` / `_COMMODITY` | `2` | Per-class quorum (crypto uses `MIN_SOURCES`) |
| `TWELVEDATA_API_KEY`, `FINNHUB_API_KEY` | empty | Enable keyed FX/equity/metal adapters |
| `EXTRA_SOURCES` | empty | Paths to ESM modules exporting custom adapters |
| `API_PORT` (or `PORT`) | `8787` | Public API port served by nginx |
| `API_INTERNAL_PORT` | `8788` | Loopback port the oracle process listens on behind nginx |
| `DASHBOARD_PORT` | `3000` | Loopback port for the dashboard Node server |
| `API_KEYS` | empty (public) | Comma-separated keys for `x-api-key` |
| `SKIP_NGINX` | `0` | Set `1` to run the oracle bare on `API_PORT` |
| `SKIP_FIREWALL` | `0` | Set `1` to leave ufw alone |
| `NODE_MAJOR` | `22` | Node.js major version (Vite 8 needs >= 20.19 or 22.12) |
| `REPO_URL` | `https://github.com/hc172808/oracle-price-stream.git` | Clone source when files are missing |
| `REPO_REF` | `main` | Branch or tag to clone |
| `REPO_DIR` | `/opt/oracle-feed-src` | Where the clone lives |
| `REPO_TOKEN` | empty | Read-only GitHub token for a private repo |
| `DEPLOY_FROM_GIT` | `0` | Set `1` to ignore local files and clone anyway |

## API

| Endpoint | Description |
| --- | --- |
| `GET /health` | Aggregate status, per-source success/failure counters |
| `GET /v1/prices` | All feeds |
| `GET /v1/price/BTC-USD` | Single feed |
| `GET /v1/history/BTC-USD` | Persistent accepted-price history, oldest first |
| `GET /pubkey` | Ed25519 public key (PEM) |
| `GET /metrics` | Prometheus exposition (localhost only via nginx) |

### Saved price history

Only accepted aggregated prices become history observations; stale reports and
held jumps are excluded. Each symbol keeps its newest `HISTORY_SIZE` points
(default `720`, about two hours at the default 10-second polling interval) in
`HISTORY_PATH` (default `/var/lib/oracle-feed/history.json`). Writes use an
fsynced atomic rename, and saved points are restored on startup without being
marked as fresh signed reports. `GET /health` reports storage status under
`historyPersistence`.

The dashboard's **Trend** button reads this endpoint with the same customer key
used for prices. It offers 15-minute, one-hour and all-retained views, high/low
and percentage change, plus CSV export. History requests count toward the same
customer or per-IP limits as price requests.

Back up `history.json` together with the signing key and customer store. A
corrupt history snapshot stops startup rather than being silently replaced;
restore a known-good backup before restarting.

Sample report:

```json
{
  "symbol": "BTC/USD",
  "price": 64125.31,
  "decimals": 8,
  "confidence": 0.9712,
  "spreadPct": 0.0143,
  "sources": ["coinbase", "kraken", "binance", "okx"],
  "rejected": ["bitstamp"],
  "round": 4192,
  "timestamp": 1755000000000,
  "signature": "base64..."
}
```

## Verifying a signature

The signature covers the canonical JSON of the report **without** the
`signature`, `stale`, `pendingJump`, and `ageMs` fields.

```js
import { createPublicKey, verify } from "node:crypto";
import { canonicalize } from "./src/signer.js";

const { signature, stale, pendingJump, ageMs, ...body } = report;
const ok = verify(
  null,
  Buffer.from(canonicalize(body)),
  createPublicKey(pubkeyPem),
  Buffer.from(signature, "base64"),
);
```

## Safety guards

- **Minimum sources** — a report is withheld unless `MIN_SOURCES` agree.
- **MAD outlier rejection** — exchanges outside 3×MAD (or `MAX_DEVIATION_PCT`)
  are dropped from the median.
- **Jump guard** — a move larger than `MAX_JUMP_PCT` in one round is held for
  confirmation instead of published immediately.
- **Staleness** — feeds older than `STALENESS_MS` are flagged `stale: true` and
  `/v1/price/:symbol` answers `503`.

## Operations

```bash
systemctl status oracle-feed
journalctl -u oracle-feed -f
sudo nano /etc/oracle-feed.env && sudo systemctl restart oracle-feed
```

Back up `/var/lib/oracle-feed/ed25519.pem` — losing it rotates the identity that
downstream consumers pin. Back up `history.json` and `customers.json` too.
- [Operations guide](OPERATIONS.md) — keys, limits, security, backups, incidents
