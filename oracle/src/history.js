// Single-node bounded history snapshots; intentionally separate from Worker code.
import {
  existsSync,
  mkdirSync,
  readFileSync,
  openSync,
  writeFileSync,
  fsyncSync,
  closeSync,
  renameSync,
  unlinkSync,
} from "node:fs";
import { dirname } from "node:path";

export class HistoryStore {
  constructor(path, symbols, size) {
    if (!Number.isInteger(size) || size < 1)
      throw new Error("HISTORY_SIZE must be a positive integer");
    this.path = path;
    this.size = size;
    this.points = new Map(symbols.map((symbol) => [symbol, []]));
    this.lastError = null;
    if (!path || !existsSync(path)) return;
    // Never silently replace corrupt history: require an operator restore.
    const saved = JSON.parse(readFileSync(path, "utf8"));
    if (
      saved.version !== 1 ||
      !saved.feeds ||
      typeof saved.feeds !== "object" ||
      Array.isArray(saved.feeds)
    ) {
      throw new Error(`Invalid history snapshot at ${path}; restore a backup before starting`);
    }
    for (const symbol of symbols) {
      const rows = saved.feeds[symbol] ?? [];
      if (
        !Array.isArray(rows) ||
        rows.some(
          (p) =>
            !p ||
            !Number.isSafeInteger(p.ts) ||
            p.ts < 0 ||
            !Number.isFinite(p.price) ||
            p.price <= 0,
        )
      ) {
        throw new Error(`Invalid history points for ${symbol}; restore a backup before starting`);
      }
      this.points.set(
        symbol,
        rows
          .map(({ ts, price }) => ({ ts, price }))
          .sort((a, b) => a.ts - b.ts)
          .slice(-size),
      );
    }
  }

  append(symbol, point) {
    const rows = this.points.get(symbol);
    if (!rows) throw new Error(`Unknown history symbol ${symbol}`);
    rows.push(point);
    if (rows.length > this.size) rows.splice(0, rows.length - this.size);
    this.flush();
  }

  flush() {
    if (!this.path) return;
    const temporary = `${this.path}.${process.pid}.tmp`;
    let fd;
    try {
      mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
      fd = openSync(temporary, "w", 0o600);
      writeFileSync(fd, JSON.stringify({ version: 1, feeds: Object.fromEntries(this.points) }));
      fsyncSync(fd);
      closeSync(fd);
      fd = undefined;
      renameSync(temporary, this.path);
      // Persist the rename too, so a power failure cannot lose the directory update.
      fd = openSync(dirname(this.path), "r");
      fsyncSync(fd);
      closeSync(fd);
      fd = undefined;
      this.lastError = null;
    } catch (err) {
      this.lastError = String(err?.message || err);
      throw err;
    } finally {
      if (fd !== undefined) closeSync(fd);
      if (existsSync(temporary)) unlinkSync(temporary);
    }
  }

  health() {
    return {
      enabled: Boolean(this.path),
      status: this.lastError ? "error" : this.path ? "healthy" : "disabled",
    };
  }
}
