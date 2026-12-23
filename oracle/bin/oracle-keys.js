#!/usr/bin/env node
// Operator CLI for customer API keys. Run on the server:
//   sudo -u oracle node /opt/oracle-feed/bin/oracle-keys.js <command>
// Stop-free: the running server reloads the file on SIGHUP (deploy docs show how).
import { CustomerStore, PLANS } from "../src/customers.js";

const path = process.env.CUSTOMERS_PATH || "/var/lib/oracle-feed/customers.json";
const store = new CustomerStore(path);
const [cmd, ...rest] = process.argv.slice(2);
const flags = Object.fromEntries(
  rest
    .filter((a) => a.startsWith("--"))
    .map((a) => {
      const [k, v = "true"] = a.slice(2).split("=");
      return [k, v];
    }),
);
const args = rest.filter((a) => !a.startsWith("--"));
const out = (x) => console.log(JSON.stringify(x, null, 2));
const num = (v) => (v === undefined ? undefined : Number(v));
const limits = () =>
  Object.fromEntries(
    Object.entries({
      perMinute: num(flags["per-minute"]),
      perDay: num(flags["per-day"]),
      perMonth: num(flags["per-month"]),
    }).filter(([, v]) => v !== undefined),
  );

switch (cmd) {
  case "create":
    out(
      store.create({
        name: args[0],
        email: flags.email,
        plan: flags.plan,
        limits: limits(),
        symbols: flags.symbols ? flags.symbols.split(",") : [],
      }),
    );
    console.error("Save the apiKey now — it is not shown again.");
    break;
  case "list":
    console.table(
      store.list().map((c) => ({
        id: c.id,
        name: c.name,
        plan: c.plan,
        disabled: c.disabled,
        keys: c.keys.filter((k) => !k.revokedAt).length,
        today: c.usage.dayCount,
        month: c.usage.monthCount,
      })),
    );
    break;
  case "show":
    out(store.list().find((c) => c.id === args[0]) ?? "not found");
    break;
  case "set-plan":
    out(store.update(args[0], { plan: args[1] }));
    break;
  case "set-limits":
    out(store.update(args[0], { limits: limits() }));
    break;
  case "disable":
    out(store.update(args[0], { disabled: true }));
    break;
  case "enable":
    out(store.update(args[0], { disabled: false }));
    break;
  case "new-key":
    out(store.issueKey(args[0], flags.label));
    console.error("Save the apiKey now — it is not shown again.");
    break;
  case "revoke-key":
    out({ revoked: store.revokeKey(args[0], args[1]) });
    break;
  case "delete":
    out({ deleted: store.remove(args[0]) });
    break;
  default:
    console.log(`usage: oracle-keys <command>
  create "<name>" [--email=x] [--plan=${Object.keys(PLANS).join("|")}] [--per-minute=N --per-day=N --per-month=N] [--symbols=BTC/USD,ETH/USD]
  list | show <id> | set-plan <id> <plan> | set-limits <id> --per-day=N
  disable <id> | enable <id> | new-key <id> [--label=x] | revoke-key <id> <keyId> | delete <id>
After changes: sudo systemctl reload oracle-feed`);
}
