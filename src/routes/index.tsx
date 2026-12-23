import { Link, createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { AssetDashboard } from "@/components/asset-dashboard";
import {
  Activity,
  CheckCircle2,
  Copy,
  KeyRound,
  Layers,
  RadioTower,
  ServerCog,
  ShieldCheck,
} from "lucide-react";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Oracle Price Feed — Asset Prices & Feed Status" },
      {
        name: "description",
        content:
          "View every tracked cryptocurrency asset, price, type, confidence and freshness from your own signed Oracle Price Feed.",
      },
      { property: "og:title", content: "Oracle Price Feed — Asset Prices & Feed Status" },
      {
        property: "og:description",
        content:
          "Monitor your oracle’s asset prices and feed quality, connect with a customer key, and filter every tracked asset.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

const SOURCES = ["coinbase", "kraken", "binance", "bitstamp", "okx"];

const ENDPOINTS: { method: string; path: string; desc: string }[] = [
  { method: "GET", path: "/health", desc: "Status plus per-source success and failure counters" },
  { method: "GET", path: "/v1/prices", desc: "Every configured feed in one response" },
  { method: "GET", path: "/v1/price/BTC-USD", desc: "Single signed price report" },
  {
    method: "GET",
    path: "/v1/history/BTC-USD",
    desc: "Persistent accepted price history, oldest first",
  },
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
    <Button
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
    </Button>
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

function Index() {
  return (
    <main className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4 px-5 py-6">
          <div className="flex items-center gap-3">
            <RadioTower className="size-7 text-primary" />
            <div>
              <h1 className="text-xl font-semibold">Oracle Price Feed</h1>
              <p className="mt-1 font-mono text-xs text-muted-foreground">
                Multi-source · Ed25519 signed
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <Link
              to="/admin"
              className="inline-flex items-center gap-1.5 rounded-md border border-border bg-secondary px-2.5 py-1.5 font-mono text-xs text-muted-foreground transition-colors hover:border-primary hover:text-primary"
            >
              <ShieldCheck className="size-3.5" /> Admin
            </Link>
            <span className="font-mono text-xs text-muted-foreground">v1.0.0</span>
          </div>
        </div>
      </header>
      <AssetDashboard />
      <section className="border-t border-border">
        <div className="mx-auto max-w-5xl px-5 py-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">Deploy your oracle</h2>
            <CopyButton value={DEPLOY_CMD} label="Copy deploy command" />
          </div>
          <pre className="mt-4 overflow-x-auto font-mono text-xs text-primary">
            <code>{DEPLOY_CMD}</code>
          </pre>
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

# back up your identity and saved trends
/var/lib/oracle-feed/ed25519.pem
/var/lib/oracle-feed/history.json`}</code>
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
