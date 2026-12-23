export type Feed = {
  symbol: string;
  price: number | null;
  confidence?: number;
  spreadPct?: number;
  sources?: string[];
  ageMs?: number;
  stale?: boolean;
  pendingJump?: boolean;
  assetType?: string;
};

const names: Record<string, string> = {
  BTC: "Bitcoin",
  ETH: "Ethereum",
  SOL: "Solana",
  XRP: "XRP",
  ADA: "Cardano",
  DOGE: "Dogecoin",
  AVAX: "Avalanche",
  DOT: "Polkadot",
  LINK: "Chainlink",
  LTC: "Litecoin",
  BCH: "Bitcoin Cash",
  USDT: "Tether",
  USDC: "USD Coin",
  BNB: "BNB",
  UNI: "Uniswap",
  ATOM: "Cosmos",
};

export function assetIdentity(feed: Feed) {
  const [ticker = feed.symbol, quote = ""] = feed.symbol.split(/[/-]/);
  // The current oracle adapters only publish cryptocurrency pairs.
  return { ticker, quote, name: names[ticker] ?? ticker, type: feed.assetType ?? "Crypto" };
}

export function formatPrice(feed: Feed) {
  if (feed.price == null) return "—";
  const { quote } = assetIdentity(feed);
  return new Intl.NumberFormat("en-US", {
    ...(quote === "USD" ? { style: "currency", currency: "USD" } : {}),
    minimumFractionDigits: 2,
    maximumFractionDigits: Math.abs(feed.price) < 1 ? 8 : 4,
  }).format(feed.price);
}

export function filterAssets(feeds: Feed[], search: string, type: string) {
  const term = search.trim().toLowerCase();
  return feeds.filter((feed) => {
    const identity = assetIdentity(feed);
    return (
      (type === "all" || identity.type === type) &&
      `${feed.symbol} ${identity.name}`.toLowerCase().includes(term)
    );
  });
}
