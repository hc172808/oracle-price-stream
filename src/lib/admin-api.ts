export type AdminPlan = "free" | "pro" | "enterprise";

export const ADMIN_PLANS: AdminPlan[] = ["free", "pro", "enterprise"];

export type CustomerLimits = { perMinute: number; perDay: number; perMonth: number };

// Mirrors oracle/src/customers.js PLANS; shown only as input placeholders.
export const PLAN_LIMITS: Record<AdminPlan, CustomerLimits> = {
  free: { perMinute: 30, perDay: 5_000, perMonth: 100_000 },
  pro: { perMinute: 300, perDay: 200_000, perMonth: 5_000_000 },
  enterprise: { perMinute: 3_000, perDay: 5_000_000, perMonth: 0 },
};

export type AdminKey = {
  id: string;
  label: string;
  prefix: string;
  createdAt: number;
  revokedAt: number | null;
};

export type AdminCustomer = {
  id: string;
  name: string;
  email: string;
  plan: AdminPlan;
  limits: CustomerLimits;
  symbols: string[];
  disabled: boolean;
  createdAt: number;
  usage: {
    day: string;
    dayCount: number;
    month: string;
    monthCount: number;
    total: number;
    lastUsedAt: number | null;
  };
  keys: AdminKey[];
};

export type CreatedCustomer = { customer: AdminCustomer; apiKey: string };

export type CreateCustomerInput = {
  name: string;
  email?: string;
  plan: AdminPlan;
  symbols?: string[];
  limits?: Partial<CustomerLimits>;
};

export type UpdateCustomerInput = {
  plan?: AdminPlan;
  disabled?: boolean;
  name?: string;
  email?: string;
  symbols?: string[];
  limits?: Partial<CustomerLimits>;
};

export class AdminApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "AdminApiError";
    this.status = status;
  }
}

const errorDetail = (payload: unknown): string => {
  if (payload && typeof payload === "object" && "error" in payload) {
    const value = (payload as { error: unknown }).error;
    if (typeof value === "string") return value;
  }
  return "";
};

async function adminRequest<T>(
  baseUrl: string,
  token: string,
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  let response: Response;
  try {
    response = await fetch(`${baseUrl}/admin${path}`, {
      ...init,
      headers: {
        authorization: `Bearer ${token}`,
        ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
      },
      signal: controller.signal,
      cache: "no-store",
    });
  } catch {
    throw new AdminApiError(
      0,
      controller.signal.aborted
        ? "The oracle took too long to respond. Try again."
        : "Could not reach the oracle. Check its address, HTTPS, and CORS settings.",
    );
  } finally {
    clearTimeout(timeout);
  }

  const text = await response.text();
  let payload: unknown = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const detail = errorDetail(payload);
    if (response.status === 401) {
      throw new AdminApiError(
        401,
        "That admin token was rejected. Check ADMIN_TOKEN in /etc/oracle-feed.env on the server.",
      );
    }
    if (response.status === 404 && detail === "customer_not_found") {
      throw new AdminApiError(404, "That customer no longer exists. Refresh the list.");
    }
    if (response.status === 404) {
      throw new AdminApiError(
        404,
        "The admin API is disabled on this oracle. Set ADMIN_TOKEN in /etc/oracle-feed.env, restart oracle-feed, then sign in again.",
      );
    }
    throw new AdminApiError(
      response.status,
      detail || `The oracle returned an error (${response.status}).`,
    );
  }

  return payload as T;
}

export async function listCustomers(baseUrl: string, token: string): Promise<AdminCustomer[]> {
  const data = await adminRequest<{ customers: AdminCustomer[] }>(baseUrl, token, "/customers");
  return data.customers;
}

export function createCustomer(baseUrl: string, token: string, input: CreateCustomerInput) {
  return adminRequest<CreatedCustomer>(baseUrl, token, "/customers", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateCustomer(
  baseUrl: string,
  token: string,
  id: string,
  patch: UpdateCustomerInput,
) {
  return adminRequest<AdminCustomer>(baseUrl, token, `/customers/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export function deleteCustomer(baseUrl: string, token: string, id: string) {
  return adminRequest<{ deleted: boolean }>(
    baseUrl,
    token,
    `/customers/${encodeURIComponent(id)}`,
    {
      method: "DELETE",
    },
  );
}

export function issueCustomerKey(baseUrl: string, token: string, id: string, label: string) {
  return adminRequest<{ apiKey: string; key: AdminKey }>(
    baseUrl,
    token,
    `/customers/${encodeURIComponent(id)}/keys`,
    { method: "POST", body: JSON.stringify({ label }) },
  );
}

export function revokeCustomerKey(baseUrl: string, token: string, id: string, keyId: string) {
  return adminRequest<{ revoked: boolean }>(
    baseUrl,
    token,
    `/customers/${encodeURIComponent(id)}/keys/${encodeURIComponent(keyId)}`,
    { method: "DELETE" },
  );
}
