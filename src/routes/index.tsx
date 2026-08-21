import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  Copy,
  KeyRound,
  Layers,
  RadioTower,
  ServerCog,
  ShieldCheck,
  Terminal,
  XCircle,
} from "lucide-react";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Oracle Price Feed — Self-Hosted Aggregated Price Oracle" },
      {
        name: "description",
        content:
          "Deploy a signed, multi-source crypto price oracle on Ubuntu 22.04 in one command. Median aggregation, outlier rejection, Ed25519 reports, Prometheus metrics.",
      },
      { property: "og:title", content: "Oracle Price Feed — Self-Hosted Aggregated Price Oracle" },
      {
        property: "og:description",
        content:
          "One-command deploy of a hardened price oracle: five exchange sources, MAD outlier rejection, Ed25519-signed reports, systemd + nginx + TLS.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

type Feed = {
  symbol: string;
  price: number | null;
  confidence?: number;
  spreadPct?: number;
  sources?: string[];
  rejected?: string[];
  round?: number;
  ageMs?: number;
  stale?: boolean;
  signature?: string | null;
};

const SOURCES = ["coinbase", "kraken", "binance", "bitstamp", "okx"];

const ENDPOINTS: { method: string; path: string; desc: string }[] = [
  { method: "GET", path: "/health", desc: "Status plus per-source success and failure counters" },
  { method: "GET", path: "/v1/prices", desc: "Every configured feed in one response" },
  { method: "GET", path: "/v1/price/BTC-USD", desc: "Single signed price report" },
  { method: "GET", path: "/v1/history/BTC-USD", desc: "Rolling in-memory price history" },
  { method: "GET", path: "/pubkey", desc: "Ed25519 public key used to verify reports" },
  { method: "GET", path: "/metrics", desc: "Prometheus exposition, localhost-only via nginx" },
];

const GUARDS = [
  {
    icon: Layers,
    title: "Five independent sources",
    body: "Coinbase, Kraken, Binance, Bitstamp and OKX are polled in parallel every 10 seconds with per-request timeouts.",
  },
  {
    icon: Activity,
    title: "MAD outlier rejection",
    body: "Quotes outside three median-absolute-deviations (or MAX_DEVIATION_PCT) are dropped before the median is taken.",
  },
  {
    icon: ShieldCheck,
    title: "Jump circuit breaker",
    body: "A move larger than MAX_JUMP_PCT in a single round is held for confirmation instead of being published.",
  },
  {
    icon: KeyRound,
    title: "Ed25519 signed reports",
    body: "Every report is signed over canonical JSON so consumers can pin your oracle identity on-chain or off.",
  },
  {
    icon: ServerCog,
    title: "Hardened systemd unit",
    body: "Runs as a nologin system user with ProtectSystem=strict, NoNewPrivileges and a restricted writable path.",
  },
  {
    icon: RadioTower,
    title: "Staleness contract",
    body: "Feeds older than STALENESS_MS are flagged stale and the single-price endpoint answers 503 instead of lying.",
  },
];

const DEPLOY_CMD = "sudo DOMAIN=oracle.example.com EMAIL=ops@example.com ./deploy.sh";

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      aria-label={label}
      onClick={() => {
        navigator.clipboard?.writeText(value);
        setCopied(true);
        setTimeout(() => setCopied(false), 1600);
      }}
      className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-border bg-secondary px-2.5 py-1.5 font-mono text-xs text-muted-foreground transition-colors hover:border-primary hover:text-primary"
    >
      {copied ? <CheckCircle2 className="size-3.5" /> : <Copy className="size-3.5" />}
      {copied ? "copied" : "copy"}
    </button>
  );
}

function StatusDot({ tone }: { tone: "signal" | "warn" | "destructive" | "muted" }) {
  const map = {
    signal: "bg-signal",
    warn: "bg-warn",
    destructive: "bg-destructive",
    muted: "bg-muted-foreground",
  } as const;
  return <span className={`size-2 rounded-full ${map[tone]} animate-pulse-dot`} />;
}

function LiveConsole() {
  const [url, setUrl] = useState("http://localhost:8787");
  const [feeds, setFeeds] = useState<Feed[]>([]);
  const [health, setHealth] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [auto, setAuto] = useState(false);

  const probe = useCallback(async () => {
    const base = url.replace(/\/+$/, "");
    setLoading(true);
    try {
      const [p, h] = await Promise.all([
        fetch(`${base}/v1/prices`).then((r) => r.json()),
        fetch(`${base}/health`).then((r) => r.json()),
      ]);
      setFeeds(p.prices ?? []);
      setHealth(h);
      setError(null);
    } catch {
      setError("Could not reach that endpoint. Check the URL, CORS_ORIGIN and that the service is running.");
      setFeeds([]);
      setHealth(null);
    } finally {
      setLoading(false);
    }
  }, [url]);

  useEffect(() => {
    if (!auto) return;
    const id = setInterval(probe, 10000);
    return () => clearInterval(id);
  }, [auto, probe]);

  const status = (health?.["status"] as string) ?? null;

  return (
    <div className="panel overflow-hidden">
      <div className="flex flex-wrap items-center gap-3 border-b border-border px-5 py-4">
        <Terminal className="size-4 text-primary" />
        <h3 className="font-mono text-sm font-medium tracking-tight">live console</h3>
        <div className="ml-auto flex items-center gap-2 font-mono text-xs text-muted-foreground">
          <StatusDot
            tone={status === "healthy" ? "signal" : status === "degraded" ? "warn" : error ? "destructive" : "muted"}
          />
          {status ?? (error ? "unreachable" : "idle")}
        </div>
      </div>

      <div className="flex flex-col gap-2 px-5 py-4 sm:flex-row">
        <input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          spellCheck={false}
          aria-label="Oracle base URL"
          placeholder="https://oracle.example.com"
          className="min-w-0 flex-1 rounded-md border border-input bg-background px-3 py-2 font-mono text-sm text-foreground outline-none placeholder:text-muted-foreground focus:border-primary"
        />
        <button
          onClick={probe}
          disabled={loading}
          className="rounded-md bg-primary px-4 py-2 font-mono text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          {loading ? "probing…" : "probe"}
        </button>
        <button
          onClick={() => setAuto((a) => !a)}
          className={`rounded-md border px-4 py-2 font-mono text-sm transition-colors ${
            auto ? "border-signal text-signal" : "border-border text-muted-foreground hover:text-foreground"
          }`}
        >
          {auto ? "auto 10s ●" : "auto 10s"}
        </button>
      </div>

      {error && (
        <p className="flex items-start gap-2 border-t border-border px-5 py-4 font-mono text-xs text-destructive">
          <XCircle className="mt-0.5 size-3.5 shrink-0" />
          {error}
        </p>
      )}

      {feeds.length > 0 && (
        <div className="divide-y divide-border border-t border-border">
          {feeds.map((f) => (
            <div key={f.symbol} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 px-5 py-3.5">
              <span className="font-mono text-sm font-medium">{f.symbol}</span>
              <span className="font-mono text-lg tabular-nums text-primary">
                {f.price == null ? "—" : f.price.toLocaleString(undefined, { maximumFractionDigits: 4 })}
              </span>
              <span className="font-mono text-xs text-muted-foreground">
                conf {((f.confidence ?? 0) * 100).toFixed(1)}% · spread {(f.spreadPct ?? 0).toFixed(3)}% ·{" "}
                {f.sources?.length ?? 0}/{SOURCES.length} src · {Math.round((f.ageMs ?? 0) / 1000)}s
              </span>
              <span
                className={`ml-auto inline-flex items-center gap-1 font-mono text-xs ${
                  f.stale ? "text-warn" : "text-signal"
                }`}
              >
                {f.stale ? <ArrowDownRight className="size-3.5" /> : <ArrowUpRight className="size-3.5" />}
                {f.stale ? "stale" : "fresh"}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Index() {
  return (
    <main className="min-h-screen bg-background text-foreground">
      {/* Hero */}
      <section className="grid-backdrop border-b border-border">
        <div className="mx-auto max-w-5xl px-5 py-20 sm:py-28">
          <p className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1 font-mono text-xs text-muted-foreground">
            <StatusDot tone="signal" />
            v1.0.0 · zero runtime dependencies
          </p>
          <h1 className="mt-6 text-4xl font-semibold leading-[1.08] tracking-tight sm:text-6xl">
            <span className="text-signal-gradient">Oracle Price Feed</span>
            <br />
            infrastructure, deployed in one command.
          </h1>
          <p className="mt-6 max-w-2xl text-base leading-relaxed text-muted-foreground sm:text-lg">
            A self-hosted price oracle that polls five exchanges, rejects outliers, signs every report
            with Ed25519 and serves it over a hardened HTTP API with Prometheus metrics. Ships with a
            <span className="font-mono text-foreground"> deploy.sh</span> that provisions Ubuntu 22.04,
            24.04, Debian 12 and any systemd distro with apt or dnf.
          </p>

          <div className="mt-8 max-w-2xl panel">
            <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-2.5 font-mono text-xs text-muted-foreground">
              <span>root@server:~/oracle</span>
              <CopyButton value={DEPLOY_CMD} label="Copy deploy command" />
            </div>
            <pre className="overflow-x-auto px-4 py-4 font-mono text-[13px] leading-relaxed">
              <code>
                <span className="text-muted-foreground">$ </span>chmod +x deploy.sh{"\n"}
                <span className="text-muted-foreground">$ </span>
                <span className="text-primary">{DEPLOY_CMD}</span>
                {"\n\n"}
                <span className="text-signal">[deploy]</span> node v20 installed{"\n"}
                <span className="text-signal">[deploy]</span> systemd unit oracle-feed enabled{"\n"}
                <span className="text-signal">[deploy]</span> nginx active on port 80{"\n"}
                <span className="text-signal">[deploy]</span> service healthy
              </code>
            </pre>
          </div>
        </div>
      </section>

      {/* Live console */}
      <section className="mx-auto max-w-5xl px-5 py-16">
        <h2 className="text-2xl font-semibold tracking-tight">Point it at your node</h2>
        <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
          Once deployed, paste your base URL below to read the live feed straight from your own server.
        </p>
        <div className="mt-6">
          <LiveConsole />
        </div>
      </section>

      {/* Guards */}
      <section className="border-y border-border bg-sidebar">
        <div className="mx-auto max-w-5xl px-5 py-16">
          <h2 className="text-2xl font-semibold tracking-tight">What keeps the price honest</h2>
          <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {GUARDS.map((g) => (
              <article key={g.title} className="panel p-5">
                <g.icon className="size-5 text-primary" />
                <h3 className="mt-4 text-sm font-semibold tracking-tight">{g.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{g.body}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* API */}
      <section className="mx-auto max-w-5xl px-5 py-16">
        <h2 className="text-2xl font-semibold tracking-tight">API surface</h2>
        <div className="mt-6 panel divide-y divide-border">
          {ENDPOINTS.map((e) => (
            <div key={e.path} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 px-5 py-3.5">
              <span className="rounded border border-border bg-secondary px-1.5 py-0.5 font-mono text-[11px] text-signal">
                {e.method}
              </span>
              <code className="font-mono text-sm text-foreground">{e.path}</code>
              <span className="text-sm text-muted-foreground">{e.desc}</span>
            </div>
          ))}
        </div>

        <div className="mt-6 grid gap-4 lg:grid-cols-2">
          <div className="panel overflow-hidden">
            <p className="border-b border-border px-4 py-2.5 font-mono text-xs text-muted-foreground">
              sample report
            </p>
            <pre className="overflow-x-auto px-4 py-4 font-mono text-[12.5px] leading-relaxed text-muted-foreground">
              <code>{`{
  "symbol": "BTC/USD",
  "price": 64125.31,
  "decimals": 8,
  "confidence": 0.9712,
  "spreadPct": 0.0143,
  "sources": ["coinbase","kraken","binance","okx"],
  "rejected": ["bitstamp"],
  "round": 4192,
  "timestamp": 1755000000000,
  "signature": "base64..."
}`}</code>
            </pre>
          </div>
          <div className="panel overflow-hidden">
            <p className="border-b border-border px-4 py-2.5 font-mono text-xs text-muted-foreground">
              operations
            </p>
            <pre className="overflow-x-auto px-4 py-4 font-mono text-[12.5px] leading-relaxed text-muted-foreground">
              <code>{`systemctl status oracle-feed
journalctl -u oracle-feed -f

# tune feeds, guards, API keys
sudo nano /etc/oracle-feed.env
sudo systemctl restart oracle-feed

# back this up — it is your identity
/var/lib/oracle-feed/ed25519.pem`}</code>
            </pre>
          </div>
        </div>
      </section>

      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-6 gap-y-2 px-5 py-8 font-mono text-xs text-muted-foreground">
          <span>oracle-price-feed v1.0.0</span>
          <span>source: ./oracle</span>
          <span>provisioner: ./oracle/deploy.sh</span>
          <span className="ml-auto flex items-center gap-2">
            <StatusDot tone="signal" />
            {SOURCES.join(" · ")}
          </span>
        </div>
      </footer>
    </main>
  );
}
