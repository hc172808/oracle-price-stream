# Oracle Price Feed — Project TODO

Production readiness checklist for shipping this oracle as a company-grade
service. Checked items are implemented in this repository.

## 0. Requested in this iteration

- [x] `oracle/openapi.yaml` — OpenAPI 3.1 spec covering every endpoint so
      clients can generate SDKs (`openapi-generator`, `oapi-codegen`, etc.)
- [x] `/openapi.json` + `/docs` (Swagger UI) served by the node itself
- [x] GitHub Actions pipeline: lint, typecheck, unit tests, spec validation,
      Docker build, then SSH deploy via `deploy.sh`
- [x] Alerting: webhook + email on stale feeds, excessive outlier rejection,
      circuit-breaker trips, and source-down events
- [x] `Dockerfile` (distroless-ish, non-root) and `docker-compose.yml` with
      nginx in front for local testing and easy deployments
- [x] This `todo.md`

## 1. Core feed engine

- [x] Multi-source polling (Coinbase, Kraken, Binance, Bitstamp, OKX)
- [x] Median aggregation with MAD outlier rejection
- [x] Confidence + spread scoring per round
- [x] Circuit breaker on large price jumps (two-round confirmation)
- [x] Staleness marking and rolling history buffer
- [x] Ed25519 signed reports, public key exposed at `/pubkey`
- [x] Volume-weighted aggregation option (VWAP across sources)
- [x] Per-source weights and dynamic reputation scoring (down-weight flaky feeds)
- [x] TWAP endpoint (`/v1/twap/:symbol?window=5m`) to resist momentary spikes
- [ ] Support non-crypto assets (FX, equities, commodities) via pluggable adapters
- [x] Persist bounded accepted-price history to disk so restarts do not lose the window

## 2. API & clients

- [x] Asset dashboard showing all returned pairs, names, crypto types, prices, source counts, confidence and freshness, with customer-key connection, search and refresh
- [x] Expandable saved-history trends with 15m/1h/all windows, high/low/change and CSV export; mobile labels keep asset details scannable
- [x] REST endpoints: `/health`, `/metrics`, `/pubkey`, `/v1/prices`,
      `/v1/price/:symbol`, `/v1/history/:symbol`
- [x] OpenAPI 3.1 spec + Swagger UI
- [ ] Generated SDKs published to npm / PyPI (`oracle-feed-js`, `oracle-feed-py`)
- [ ] WebSocket / SSE stream (`/v1/stream`) for push updates
- [ ] gRPC surface for low-latency internal consumers
- [ ] API versioning policy + deprecation headers
- [x] Customer API keys, per-customer quotas and usage metering (`bin/oracle-keys.js`, `/admin/*`, `/v1/usage`)

## 3. Security

- [x] Optional API keys, in-memory rate limiting, CORS control
- [x] systemd hardening (NoNewPrivileges, ProtectSystem=strict, etc.)
- [x] nginx: security headers, request rate limiting, `/metrics` localhost-only
- [x] Signing key stored 0600 in `/var/lib/oracle-feed`
- [ ] Key rotation procedure + `/pubkey` history (kid-tagged signatures)
- [ ] HSM / KMS-backed signing for production keys
- [ ] Redis-backed distributed rate limiting for multi-instance deployments
- [ ] Dependency and container scanning in CI (Trivy, `npm audit`)
- [ ] Threat model doc + responsible disclosure policy (`SECURITY.md`)
- [ ] SOC 2 evidence collection (access logs, change management, backups)

## 4. Reliability & operations

- [x] systemd `Restart=always`, health endpoint, deploy healthcheck gate
- [x] Prometheus metrics for prices, ages, source success/failure/latency
- [x] Alerting on stale / outlier / breaker events
- [ ] Grafana dashboard JSON committed to the repo
- [ ] Multi-node deployment with HAProxy/anycast and quorum reads
- [ ] Automated backups of the signing key and history to object storage
- [x] Security + operations guide with incident steps (`oracle/OPERATIONS.md`)
- [ ] On-call rotation + PagerDuty/Opsgenie routing for critical alerts
- [ ] Chaos test: kill sources, assert breaker + alert behaviour
- [ ] Published SLO (99.9% availability, <30s data age) and status page

## 5. Testing & quality

- [x] CI runs typecheck, lint, and the oracle test suite
- [ ] Unit tests for every source adapter with recorded fixtures
- [x] Unit tests for `aggregate()`, circuit breaker and alert triggers (`npm test`)
- [ ] Integration test hitting a live node in Docker Compose
- [ ] Load test (k6) proving the rate limiter and latency budget
- [ ] Signature verification test vector for SDK authors

## CI/CD secrets to add in GitHub

`DEPLOY_HOST`, `DEPLOY_USER` (passwordless sudo), `DEPLOY_SSH_KEY`, optional `DEPLOY_PORT`, `DEPLOY_DOMAIN`, `DEPLOY_EMAIL`.

## 6. Delivery

- [x] `deploy.sh` for Ubuntu 22.04/24.04 and Debian 12 (nginx + TLS + ufw)
- [x] `deploy.sh` clones the repo when the application files are not next to it
      (default `https://github.com/hc172808/oracle-price-stream.git`;
      `REPO_URL` / `REPO_REF` / `REPO_DIR` / `REPO_TOKEN`, or `DEPLOY_FROM_GIT=1`)
- [x] Docker + docker-compose deployment path
- [ ] Container images published to GHCR on tag
- [ ] Terraform/Ansible module for fleet provisioning
- [ ] Blue/green or rolling deploy with automatic rollback on health failure
- [ ] Semantic version tags + generated CHANGELOG

## 7. Product / commercial

- [ ] Landing page pricing tiers (free public feed, paid signed feed, enterprise)
- [ ] Self-serve API key signup + customer dashboard (operator CLI + admin API done)
- [ ] Usage-based billing (Stripe) and invoicing
- [ ] Uptime/accuracy report published monthly
- [ ] Legal: terms of service, data licensing from exchanges, DPA
- [ ] On-chain publisher (EVM contract writer) as a premium add-on

## Environment variables

| Var | Default | Purpose |
| --- | --- | --- |
| `PORT` / `HOST` | `8787` / `127.0.0.1` | listen address |
| `SYMBOLS` | `BTC/USD,ETH/USD,SOL/USD` | feeds to poll |
| `POLL_INTERVAL_MS` | `10000` | polling cadence |
| `STALENESS_MS` | `60000` | age after which a feed is stale |
| `MIN_SOURCES` | `3` | quorum required to publish |
| `MAX_DEVIATION_PCT` | `5` | outlier rejection band |
| `MAX_JUMP_PCT` | `10` | circuit-breaker threshold |
| `AGGREGATION` | `median` | `median` or `vwap` (falls back to median without volume quorum) |
| `SOURCE_WEIGHTS` | empty | static weights, e.g. `coinbase:2,okx:0.5` |
| `REPUTATION_ALPHA` | `0.1` | EWMA rate for per-source reputation |
| `REPUTATION_FLOOR` | `0.1` | minimum reputation multiplier on a source's weight |
| `HISTORY_SIZE` | `720` | accepted observations retained per symbol |
| `HISTORY_PATH` | `/var/lib/oracle-feed/history.json` | atomic on-disk history snapshot |
| `API_KEYS` | empty | comma list; empty = public feed |
| `RATE_LIMIT_PER_MIN` | `120` | per-IP limit |
| `ALERT_WEBHOOK_URL` | empty | POST target for alerts (Slack-compatible) |
| `ALERT_EMAIL_TO` | empty | comma list of alert recipients |
| `SMTP_HOST` / `SMTP_PORT` | — / `587` | SMTP relay |
| `SMTP_USER` / `SMTP_PASS` | empty | SMTP auth |
| `ALERT_MIN_INTERVAL_MS` | `300000` | per-alert cooldown |
| `ALERT_REJECT_RATE_PCT` | `40` | outlier-rejection alert threshold |
| `CUSTOMERS_PATH` | `/var/lib/oracle-feed/customers.json` | customer + hashed key store |
| `REQUIRE_API_KEY` | empty | `1` = no anonymous access |
| `ADMIN_TOKEN` | empty | bearer token for `/admin/*`; empty = admin API off |
