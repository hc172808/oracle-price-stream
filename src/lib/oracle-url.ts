export const DEFAULT_ORACLE_URL = "http://localhost:8787";

export function browserOracleUrl(): string {
  if (typeof window === "undefined") return DEFAULT_ORACLE_URL;
  const { hostname, port, protocol, origin } = window.location;
  const loopback = ["localhost", "127.0.0.1", "[::1]", "::1"].includes(hostname);
  // Vite's dev server needs to reach the local oracle directly; when served on
  // 80/443 (nginx) the API is proxied on the same origin.
  if (loopback && port && !["80", "443"].includes(port)) {
    return `${protocol}//${hostname}:8787`;
  }
  return origin;
}

export function normalizeOracleUrl(raw: string): string {
  let base: URL;
  try {
    base = new URL(raw.trim());
  } catch {
    throw new Error("Enter a valid http:// or https:// address.");
  }
  if (
    !["http:", "https:"].includes(base.protocol) ||
    base.username ||
    base.password ||
    base.search ||
    base.hash
  ) {
    throw new Error("Enter a base URL without credentials, a query, or a fragment.");
  }
  return base.toString().replace(/\/+$/, "");
}
