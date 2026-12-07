export type HistoryPoint = { ts: number; price: number };
export type OracleConnection = { baseUrl: string; apiKey: string };
export type HistoryWindow = "15m" | "1h" | "all";

export function parseHistory(value: unknown): HistoryPoint[] {
  if (!value || typeof value !== "object" || !("points" in value) || !Array.isArray(value.points)) {
    throw new Error("The oracle returned invalid history.");
  }
  return value.points
    .map((point: unknown) => {
      if (
        !point ||
        typeof point !== "object" ||
        !("ts" in point) ||
        !("price" in point) ||
        typeof point.ts !== "number" ||
        !Number.isSafeInteger(point.ts) ||
        point.ts < 0 ||
        typeof point.price !== "number" ||
        !Number.isFinite(point.price) ||
        point.price <= 0
      ) {
        throw new Error("The oracle returned an invalid history observation.");
      }
      return { ts: point.ts, price: point.price };
    })
    .sort((a, b) => a.ts - b.ts);
}

export function historyWindow(points: HistoryPoint[], window: HistoryWindow, now: number) {
  const duration = window === "15m" ? 15 * 60_000 : 60 * 60_000;
  return window === "all"
    ? points
    : points.filter((point) => point.ts >= now - duration && point.ts <= now);
}

export function historyStats(points: HistoryPoint[]) {
  const first = points[0];
  const last = points.at(-1);
  if (!first || !last) return null;
  const prices = points.map((point) => point.price);
  return {
    low: Math.min(...prices),
    high: Math.max(...prices),
    changePct: ((last.price - first.price) / first.price) * 100,
  };
}

export function historyCsv(points: HistoryPoint[]) {
  return (
    "timestamp_utc,price\n" +
    points.map((point) => `${new Date(point.ts).toISOString()},${point.price}`).join("\n")
  );
}
