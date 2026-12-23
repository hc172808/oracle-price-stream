import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  CheckCircle2,
  Copy,
  KeyRound,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserX,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { browserOracleUrl, normalizeOracleUrl } from "@/lib/oracle-url";
import {
  ADMIN_PLANS,
  AdminApiError,
  PLAN_LIMITS,
  createCustomer,
  deleteCustomer,
  issueCustomerKey,
  listCustomers,
  revokeCustomerKey,
  updateCustomer,
  type AdminCustomer,
  type AdminKey,
  type AdminPlan,
  type CreateCustomerInput,
  type CustomerLimits,
} from "@/lib/admin-api";

const inputClass =
  "h-10 min-w-0 rounded-md border border-input bg-background px-3 text-sm text-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring";

const formatNumber = (value: number) => (value === 0 ? "unlimited" : value.toLocaleString("en-US"));

const formatDate = (ts: number | null) => (ts ? new Date(ts).toLocaleDateString() : "—");

const parseLimit = (raw: string): number | undefined => {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const value = Number(trimmed);
  if (!Number.isInteger(value) || value < 0) {
    throw new Error("Limits must be whole numbers (0 = unlimited).");
  }
  return value;
};

type CustomerCardProps = {
  customer: AdminCustomer;
  busy: boolean;
  confirmingDelete: boolean;
  onPlan: (customer: AdminCustomer, plan: AdminPlan) => void;
  onToggleDisabled: (customer: AdminCustomer) => void;
  onIssueKey: (customer: AdminCustomer) => void;
  onRevokeKey: (customer: AdminCustomer, key: AdminKey) => void;
  onAskDelete: (customer: AdminCustomer) => void;
  onConfirmDelete: (customer: AdminCustomer) => void;
  onCancelDelete: () => void;
};

function CustomerCard({
  customer,
  busy,
  confirmingDelete,
  onPlan,
  onToggleDisabled,
  onIssueKey,
  onRevokeKey,
  onAskDelete,
  onConfirmDelete,
  onCancelDelete,
}: CustomerCardProps) {
  const planId = `plan-${customer.id}`;

  return (
    <article className="panel p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="text-base font-semibold">{customer.name}</h4>
            {customer.disabled && (
              <span className="rounded border border-destructive/50 bg-destructive/10 px-1.5 py-0.5 font-mono text-[11px] text-destructive">
                disabled
              </span>
            )}
            <span className="rounded border border-border bg-secondary px-1.5 py-0.5 font-mono text-[11px] text-primary">
              {customer.plan}
            </span>
          </div>
          <p className="mt-1 break-all font-mono text-xs text-muted-foreground">
            {customer.id}
            {customer.email ? ` · ${customer.email}` : ""} · created{" "}
            {formatDate(customer.createdAt)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor={planId}>
            Plan for {customer.name}
          </label>
          <select
            id={planId}
            value={customer.plan}
            disabled={busy}
            onChange={(event) => onPlan(customer, event.target.value as AdminPlan)}
            className={`${inputClass} h-9`}
          >
            {ADMIN_PLANS.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => onToggleDisabled(customer)}
          >
            {customer.disabled ? <UserCheck /> : <UserX />}
            {customer.disabled ? "Enable" : "Disable"}
          </Button>
          {confirmingDelete ? (
            <>
              <Button
                type="button"
                size="sm"
                variant="destructive"
                disabled={busy}
                onClick={() => onConfirmDelete(customer)}
              >
                <Trash2 /> Confirm delete
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={onCancelDelete}
              >
                Cancel
              </Button>
            </>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => onAskDelete(customer)}
              className="text-muted-foreground hover:text-destructive"
            >
              <Trash2 /> Delete
            </Button>
          )}
        </div>
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-border pt-4 font-mono text-xs sm:grid-cols-4">
        <div>
          <dt className="text-muted-foreground">Per minute</dt>
          <dd className="mt-1 tabular-nums text-foreground">
            {formatNumber(customer.limits.perMinute)}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Per day</dt>
          <dd className="mt-1 tabular-nums text-foreground">
            {formatNumber(customer.limits.perDay)}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Per month</dt>
          <dd className="mt-1 tabular-nums text-foreground">
            {formatNumber(customer.limits.perMonth)}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Symbols</dt>
          <dd className="mt-1 truncate text-foreground">
            {customer.symbols.length ? customer.symbols.join(", ") : "all"}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Today</dt>
          <dd className="mt-1 tabular-nums text-foreground">
            {customer.usage.dayCount.toLocaleString("en-US")}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">This month</dt>
          <dd className="mt-1 tabular-nums text-foreground">
            {customer.usage.monthCount.toLocaleString("en-US")}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Total</dt>
          <dd className="mt-1 tabular-nums text-foreground">
            {customer.usage.total.toLocaleString("en-US")}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Last used</dt>
          <dd className="mt-1 text-foreground">
            {customer.usage.lastUsedAt
              ? new Date(customer.usage.lastUsedAt).toLocaleString()
              : "never"}
          </dd>
        </div>
      </dl>

      <div className="mt-4 border-t border-border pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-mono text-[11px] uppercase tracking-wide text-muted-foreground">
            API keys
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => onIssueKey(customer)}
          >
            <Plus /> New key
          </Button>
        </div>
        {customer.keys.length ? (
          <ul className="mt-3 divide-y divide-border rounded-md border border-border">
            {customer.keys.map((key) => (
              <li
                key={key.id}
                className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2.5 font-mono text-xs"
              >
                <span className="text-foreground">{key.label}</span>
                <span className="text-muted-foreground">{key.prefix}…</span>
                <span className={key.revokedAt ? "text-destructive" : "text-signal"}>
                  {key.revokedAt ? `revoked ${formatDate(key.revokedAt)}` : "active"}
                </span>
                <span className="text-muted-foreground">created {formatDate(key.createdAt)}</span>
                {!key.revokedAt && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => onRevokeKey(customer, key)}
                    className="ml-auto h-7 px-2 text-muted-foreground hover:text-destructive"
                  >
                    Revoke
                  </Button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-xs text-muted-foreground">No keys issued.</p>
        )}
      </div>
    </article>
  );
}

export function AdminConsole() {
  const [url, setUrl] = useState(browserOracleUrl());
  const [urlEdited, setUrlEdited] = useState(false);
  const [token, setToken] = useState("");
  const [baseUrl, setBaseUrl] = useState<string | null>(null);
  const [customers, setCustomers] = useState<AdminCustomer[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [issued, setIssued] = useState<{ customer: string; label: string; apiKey: string } | null>(
    null,
  );
  const [copied, setCopied] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [plan, setPlan] = useState<AdminPlan>("free");
  const [symbols, setSymbols] = useState("");
  const [perMinute, setPerMinute] = useState("");
  const [perDay, setPerDay] = useState("");
  const [perMonth, setPerMonth] = useState("");

  const signedIn = baseUrl !== null;

  useEffect(() => {
    if (!urlEdited) setUrl(browserOracleUrl());
  }, [urlEdited]);

  const messageOf = (err: unknown, fallback: string) =>
    err instanceof Error ? err.message : fallback;

  const clearSession = useCallback(() => {
    setBaseUrl(null);
    setCustomers([]);
    setIssued(null);
    setConfirmingDelete(null);
    setBusyId(null);
  }, []);

  const signIn = async (event: FormEvent) => {
    event.preventDefault();
    const adminToken = token.trim();
    if (!adminToken) {
      setError("Enter the ADMIN_TOKEN from your server's /etc/oracle-feed.env.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const base = normalizeOracleUrl(url);
      const list = await listCustomers(base, adminToken);
      setBaseUrl(base);
      setCustomers(list);
    } catch (err) {
      setError(messageOf(err, "Could not sign in to the admin API."));
    } finally {
      setLoading(false);
    }
  };

  const signOut = () => {
    clearSession();
    setToken("");
    setError(null);
  };

  const reload = async () => {
    if (!baseUrl) return;
    setLoading(true);
    setError(null);
    try {
      setCustomers(await listCustomers(baseUrl, token.trim()));
      setConfirmingDelete(null);
    } catch (err) {
      setError(messageOf(err, "Could not refresh customers."));
      if (err instanceof AdminApiError && err.status === 401) clearSession();
    } finally {
      setLoading(false);
    }
  };

  const copyIssued = async () => {
    if (!issued) return;
    try {
      await navigator.clipboard?.writeText(issued.apiKey);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (!baseUrl) return;
    setLoading(true);
    setError(null);
    try {
      const limits: Partial<CustomerLimits> = {};
      const minute = parseLimit(perMinute);
      const day = parseLimit(perDay);
      const month = parseLimit(perMonth);
      if (minute !== undefined) limits.perMinute = minute;
      if (day !== undefined) limits.perDay = day;
      if (month !== undefined) limits.perMonth = month;
      const input: CreateCustomerInput = {
        name: name.trim(),
        email: email.trim(),
        plan,
        symbols: symbols
          .split(",")
          .map((item) => item.trim().toUpperCase())
          .filter(Boolean),
        ...(Object.keys(limits).length ? { limits } : {}),
      };
      const result = await createCustomer(baseUrl, token.trim(), input);
      setCustomers((current) => [...current, result.customer]);
      setIssued({ customer: result.customer.name, label: "default", apiKey: result.apiKey });
      setName("");
      setEmail("");
      setPlan("free");
      setSymbols("");
      setPerMinute("");
      setPerDay("");
      setPerMonth("");
    } catch (err) {
      setError(messageOf(err, "Could not create the customer."));
    } finally {
      setLoading(false);
    }
  };

  const applyUpdate = async (
    customer: AdminCustomer,
    patch: Parameters<typeof updateCustomer>[3],
    fallback: string,
  ) => {
    if (!baseUrl) return;
    setBusyId(customer.id);
    setError(null);
    try {
      const updated = await updateCustomer(baseUrl, token.trim(), customer.id, patch);
      setCustomers((current) =>
        current.map((item) => (item.id === customer.id ? { ...item, ...updated } : item)),
      );
    } catch (err) {
      setError(messageOf(err, fallback));
      if (err instanceof AdminApiError && err.status === 401) clearSession();
    } finally {
      setBusyId(null);
    }
  };

  const issueKey = async (customer: AdminCustomer) => {
    if (!baseUrl) return;
    setBusyId(customer.id);
    setError(null);
    try {
      const result = await issueCustomerKey(baseUrl, token.trim(), customer.id, "console");
      setIssued({ customer: customer.name, label: result.key.label, apiKey: result.apiKey });
      setCustomers((current) =>
        current.map((item) =>
          item.id === customer.id ? { ...item, keys: [...item.keys, result.key] } : item,
        ),
      );
    } catch (err) {
      setError(messageOf(err, "Could not issue a new key."));
      if (err instanceof AdminApiError && err.status === 401) clearSession();
    } finally {
      setBusyId(null);
    }
  };

  const revokeKey = async (customer: AdminCustomer, key: AdminKey) => {
    if (!baseUrl) return;
    setBusyId(customer.id);
    setError(null);
    try {
      const result = await revokeCustomerKey(baseUrl, token.trim(), customer.id, key.id);
      if (result.revoked) {
        setCustomers((current) =>
          current.map((item) =>
            item.id === customer.id
              ? {
                  ...item,
                  keys: item.keys.map((entry) =>
                    entry.id === key.id ? { ...entry, revokedAt: Date.now() } : entry,
                  ),
                }
              : item,
          ),
        );
      }
    } catch (err) {
      setError(messageOf(err, "Could not revoke the key."));
      if (err instanceof AdminApiError && err.status === 401) clearSession();
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (customer: AdminCustomer) => {
    if (!baseUrl) return;
    setBusyId(customer.id);
    setError(null);
    try {
      const result = await deleteCustomer(baseUrl, token.trim(), customer.id);
      if (result.deleted) {
        setCustomers((current) => current.filter((item) => item.id !== customer.id));
      }
      setConfirmingDelete(null);
    } catch (err) {
      setError(messageOf(err, "Could not delete the customer."));
      if (err instanceof AdminApiError && err.status === 401) clearSession();
    } finally {
      setBusyId(null);
    }
  };

  const activeKeys = customers.reduce(
    (total, customer) => total + customer.keys.filter((key) => !key.revokedAt).length,
    0,
  );
  const disabledCount = customers.filter((customer) => customer.disabled).length;

  return (
    <section aria-labelledby="admin-heading" className="mx-auto max-w-5xl px-4 pb-14 pt-8 sm:px-5">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-4 sm:flex sm:flex-wrap sm:justify-between">
        <div className="min-w-0">
          <p className="font-mono text-xs text-primary">OPERATOR CONSOLE</p>
          <h2 id="admin-heading" className="mt-2 truncate text-2xl font-semibold sm:text-3xl">
            Customers &amp; API keys
          </h2>
        </div>
        <div
          aria-live="polite"
          className="flex shrink-0 items-center gap-2 font-mono text-[11px] text-muted-foreground sm:text-xs"
        >
          <span
            className={`size-2 shrink-0 rounded-full ${error ? "bg-destructive" : signedIn ? "bg-signal" : "bg-muted-foreground"}`}
          />
          {error ? "Request failed" : signedIn ? "Signed in" : "Signed out"}
        </div>
      </div>

      {!signedIn ? (
        <form
          onSubmit={signIn}
          className="panel mt-6 grid gap-4 p-5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end"
        >
          <div className="sm:col-span-3">
            <h3 className="flex items-center gap-2 text-sm font-semibold">
              <ShieldCheck className="size-4 text-primary" /> Sign in with your admin token
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              Use the <code className="font-mono text-xs text-primary">ADMIN_TOKEN</code> from{" "}
              <code className="font-mono text-xs text-foreground">/etc/oracle-feed.env</code> on
              your server (deploy.sh generates one). The token is kept in this tab&apos;s memory
              only, is never stored, and you will sign in again after a reload.
            </p>
          </div>
          <label className="grid gap-2 text-xs text-muted-foreground">
            Oracle URL
            <input
              type="url"
              required
              aria-label="Oracle base URL"
              value={url}
              onChange={(event) => {
                setUrlEdited(true);
                setUrl(event.target.value);
              }}
              className={`${inputClass} font-mono`}
            />
          </label>
          <label className="grid gap-2 text-xs text-muted-foreground">
            Admin token
            <input
              type="password"
              required
              autoComplete="off"
              aria-label="Admin token"
              value={token}
              onChange={(event) => setToken(event.target.value)}
              className={`${inputClass} font-mono`}
              placeholder="64 hex characters"
            />
          </label>
          <Button type="submit" disabled={loading} className="h-10 self-end">
            <ShieldCheck className={loading ? "animate-pulse motion-reduce:animate-none" : ""} />
            {loading ? "Signing in…" : "Sign in"}
          </Button>
        </form>
      ) : (
        <>
          <div className="mt-6 flex flex-wrap items-center gap-2 border-y border-border py-4">
            <span className="min-w-0 break-all font-mono text-xs text-muted-foreground">
              Connected to <span className="text-foreground">{baseUrl}</span>
            </span>
            <div className="ml-auto flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void reload()}
                disabled={loading}
              >
                <RefreshCw className={loading ? "animate-spin motion-reduce:animate-none" : ""} />
                Refresh
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={signOut}>
                Sign out
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-3 divide-x divide-border border-b border-border py-6">
            {[
              { label: "Customers", value: customers.length },
              { label: "Active keys", value: activeKeys },
              { label: "Disabled", value: disabledCount },
            ].map((stat) => (
              <div key={stat.label} className="min-w-0 px-3 first:pl-0 sm:px-6">
                <p className="text-[11px] text-muted-foreground sm:text-xs">{stat.label}</p>
                <p className="mt-2 font-mono text-2xl tabular-nums">{stat.value}</p>
              </div>
            ))}
          </div>
        </>
      )}

      {error && (
        <p role="alert" className="mt-4 flex items-start gap-2 text-sm text-destructive">
          <XCircle className="mt-0.5 size-4 shrink-0" />
          {error}
        </p>
      )}

      {signedIn && issued && (
        <div role="status" className="panel mt-5 border-primary/50 p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-sm font-semibold text-primary">
                <KeyRound className="size-4" /> New API key for {issued.customer}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Label <span className="font-mono">{issued.label}</span>. Copy it now — the server
                stores only a hash and will not show it again.
              </p>
            </div>
            <div className="flex gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => void copyIssued()}>
                {copied ? <CheckCircle2 /> : <Copy />} {copied ? "Copied" : "Copy key"}
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setIssued(null)}>
                Dismiss
              </Button>
            </div>
          </div>
          <code className="mt-3 block overflow-x-auto rounded-md border border-border bg-background px-3 py-2 font-mono text-xs text-signal">
            {issued.apiKey}
          </code>
        </div>
      )}

      {signedIn && (
        <>
          <form onSubmit={create} className="panel mt-6 p-5">
            <h3 className="text-sm font-semibold">Create a customer</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Adds the customer and issues its first API key, shown once after creation.
            </p>
            <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <label className="grid gap-2 text-xs text-muted-foreground">
                Name
                <input
                  required
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  className={inputClass}
                  placeholder="Acme Corp"
                />
              </label>
              <label className="grid gap-2 text-xs text-muted-foreground">
                Email (optional)
                <input
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  className={inputClass}
                  placeholder="dev@acme.com"
                />
              </label>
              <label className="grid gap-2 text-xs text-muted-foreground">
                Plan
                <select
                  value={plan}
                  onChange={(event) => setPlan(event.target.value as AdminPlan)}
                  className={inputClass}
                >
                  {ADMIN_PLANS.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-2 text-xs text-muted-foreground">
                Allowed symbols (optional)
                <input
                  value={symbols}
                  onChange={(event) => setSymbols(event.target.value)}
                  className={`${inputClass} font-mono`}
                  placeholder="BTC/USD,ETH/USD"
                />
              </label>
              <label className="grid gap-2 text-xs text-muted-foreground">
                Per minute
                <input
                  inputMode="numeric"
                  value={perMinute}
                  onChange={(event) => setPerMinute(event.target.value)}
                  className={`${inputClass} font-mono`}
                  placeholder={String(PLAN_LIMITS[plan].perMinute)}
                />
              </label>
              <label className="grid gap-2 text-xs text-muted-foreground">
                Per day
                <input
                  inputMode="numeric"
                  value={perDay}
                  onChange={(event) => setPerDay(event.target.value)}
                  className={`${inputClass} font-mono`}
                  placeholder={String(PLAN_LIMITS[plan].perDay)}
                />
              </label>
              <label className="grid gap-2 text-xs text-muted-foreground">
                Per month
                <input
                  inputMode="numeric"
                  value={perMonth}
                  onChange={(event) => setPerMonth(event.target.value)}
                  className={`${inputClass} font-mono`}
                  placeholder={
                    PLAN_LIMITS[plan].perMonth === 0
                      ? "unlimited"
                      : String(PLAN_LIMITS[plan].perMonth)
                  }
                />
              </label>
              <div className="flex items-end">
                <Button type="submit" disabled={loading} className="h-10 w-full">
                  <Plus /> {loading ? "Creating…" : "Create customer"}
                </Button>
              </div>
            </div>
            <p className="mt-3 text-xs text-muted-foreground">
              Leave limits blank to use the plan defaults; enter 0 for unlimited.
            </p>
          </form>

          <div className="mt-8">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold">Customers</h3>
              <span className="font-mono text-xs text-muted-foreground">
                {customers.length} total
              </span>
            </div>
            {!customers.length ? (
              <div className="mt-4 grid h-32 place-items-center border border-dashed border-border px-5 text-center text-sm text-muted-foreground">
                {loading
                  ? "Loading customers…"
                  : "No customers yet. Create one above to issue its first API key."}
              </div>
            ) : (
              <ul className="mt-4 grid gap-4">
                {customers.map((customer) => (
                  <li key={customer.id}>
                    <CustomerCard
                      customer={customer}
                      busy={busyId === customer.id}
                      confirmingDelete={confirmingDelete === customer.id}
                      onPlan={(target, next) =>
                        void applyUpdate(target, { plan: next }, "Could not change the plan.")
                      }
                      onToggleDisabled={(target) =>
                        void applyUpdate(
                          target,
                          { disabled: !target.disabled },
                          "Could not update the customer.",
                        )
                      }
                      onIssueKey={(target) => void issueKey(target)}
                      onRevokeKey={(target, key) => void revokeKey(target, key)}
                      onAskDelete={(target) => setConfirmingDelete(target.id)}
                      onConfirmDelete={(target) => void remove(target)}
                      onCancelDelete={() => setConfirmingDelete(null)}
                    />
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </section>
  );
}
