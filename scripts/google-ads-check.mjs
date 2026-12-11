#!/usr/bin/env node
// Checks the Google Ads API end to end with a Google login saved in the app,
// without running the app: refreshes the login's token, lists the Ads accounts
// it can open, reads its manager accounts and pulls the last 7 days of
// campaigns for a few accounts. Read-only. Each request is logged in
// google_ads_api_calls (kind "check") so the app's daily budget counts it.
//
//   node --env-file=.env.local scripts/google-ads-check.mjs you@example.com [customer-id]
//
// Needs Node 20.6+ and, in .env.local (for example from `vercel env pull .env.local`):
// NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, GOOGLE_OAUTH_CLIENT_ID and
// GOOGLE_OAUTH_CLIENT_SECRET. Tokens and secrets are never printed.

const ADS = "https://googleads.googleapis.com/v26";
const ADS_SCOPE = "https://www.googleapis.com/auth/adwords";
const MAX_HIERARCHY = 10;
const MAX_REPORTS = 5;

const HIERARCHY_QUERY =
  "SELECT customer_client.id, customer_client.descriptive_name, customer_client.manager, customer_client.level, " +
  "customer_client.status, customer_client.currency_code, customer_client.test_account " +
  "FROM customer_client WHERE customer_client.level <= 1";
const REPORT_QUERY = "SELECT campaign.name, metrics.cost_micros, metrics.clicks FROM campaign WHERE segments.date DURING LAST_7_DAYS";

const usage = "Usage: node --env-file=.env.local scripts/google-ads-check.mjs you@example.com [customer-id]";
const [emailArg, customerArg] = process.argv.slice(2);
if (!emailArg || !emailArg.includes("@")) {
  console.error(usage);
  process.exit(1);
}
const email = emailArg.trim().toLowerCase();

function env(name) {
  const v = process.env[name];
  if (!v) {
    console.error(`Missing ${name}. ${usage}`);
    process.exit(1);
  }
  return v;
}
const SUPABASE_URL = env("NEXT_PUBLIC_SUPABASE_URL").replace(/\/$/, "");
const SERVICE_KEY = env("SUPABASE_SERVICE_ROLE_KEY");
const CLIENT_ID = env("GOOGLE_OAUTH_CLIENT_ID");
const CLIENT_SECRET = env("GOOGLE_OAUTH_CLIENT_SECRET");

const normalizeId = (v) => {
  const d = String(v ?? "").trim().replace(/^customers\//, "").replace(/[\s-]/g, "");
  return /^\d{10}$/.test(d) ? d : null;
};
const fmt = (id) => `${id.slice(0, 3)}-${id.slice(3, 6)}-${id.slice(6)}`;

const target = customerArg ? normalizeId(customerArg) : null;
if (customerArg && !target) {
  console.error("The customer ID should look like 123-456-7890.");
  process.exit(1);
}

const supabase = (path, init = {}) =>
  fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, "content-type": "application/json", ...init.headers },
  });

let calls = 0;
function finish(code) {
  console.log(`\n${calls} Google Ads ${calls === 1 ? "request" : "requests"} made, logged as "check".`);
  process.exit(code);
}

// ---------- 1. The saved login ----------

const loginRes = await supabase(
  `google_accounts?email=eq.${encodeURIComponent(email)}&select=id,user_id,refresh_token,updated_at&order=updated_at.desc`
).catch(() => null);
if (!loginRes?.ok) {
  console.error(`Couldn't read google_accounts from Supabase (${loginRes ? `HTTP ${loginRes.status}` : "network error"}).`);
  process.exit(1);
}
const logins = await loginRes.json();
if (!logins.length) {
  console.error(`No Google login ${email} is saved in the app. Connect it on Integrations > Google Ads first.`);
  process.exit(1);
}
if (logins.length > 1) console.log(`${logins.length} app accounts saved ${email}; using the one connected most recently.`);
const login = logins[0];
console.log(`Login: ${email} (last connected ${login.updated_at ?? "unknown"})`);

// ---------- 2. Access token and scopes ----------

const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
  method: "POST",
  headers: { "content-type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({
    client_id: CLIENT_ID,
    client_secret: CLIENT_SECRET,
    refresh_token: login.refresh_token,
    grant_type: "refresh_token",
  }),
}).catch(() => null);
const tokenJson = tokenRes ? await tokenRes.json().catch(() => ({})) : {};
if (!tokenRes?.ok) {
  const reason = tokenJson.error ?? (tokenRes ? `HTTP ${tokenRes.status}` : "network error");
  console.error(`Token refresh failed: ${reason}${tokenJson.error_description ? ` (${tokenJson.error_description})` : ""}.`);
  if (reason === "invalid_grant") {
    console.error(
      "Google rejected the saved access (expired or revoked). Reconnect the login on Integrations > Google Ads. " +
        "While the OAuth app is in Testing mode, Google expires refresh tokens after 7 days."
    );
  }
  process.exit(1);
}
const token = tokenJson.access_token;
const scopes = String(tokenJson.scope ?? "").split(/\s+/).filter(Boolean);
console.log(`Scopes: ${scopes.length ? scopes.join(", ") : "(Google didn't list them)"}`);
if (scopes.length && !scopes.includes(ADS_SCOPE)) {
  console.error("This login hasn't allowed Google Ads. On Integrations > Google Ads, pick it and click Allow Google Ads access.");
  process.exit(1);
}

// ---------- Google Ads requests ----------

const HINTS = {
  CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION:
    "The Cloud project that owns the OAuth client isn't approved for live Ads accounts. Apply for Explorer access on the Google Ads API Overview page in Cloud Console.",
  ACTION_NOT_PERMITTED:
    "The Cloud project that owns the OAuth client isn't approved for this. Check its Google Ads API access level in Cloud Console.",
  SERVICE_DISABLED: "The Google Ads API is turned off in the Cloud project that owns the OAuth client. Enable it in Cloud Console.",
  ACCESS_TOKEN_SCOPE_INSUFFICIENT: "The login hasn't allowed Google Ads. Reconnect it from Integrations > Google Ads.",
  USER_PERMISSION_DENIED: "This login can't open that account, or not through that manager account.",
  NOT_ADS_USER: "This Google login has no Google Ads accounts.",
  CUSTOMER_NOT_ENABLED: "The account is cancelled or suspended.",
  RESOURCE_EXHAUSTED: "The daily request limit was reached. Try again later.",
};
// Every other request would fail the same way.
const FATAL = new Set([
  "CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION",
  "ACTION_NOT_PERMITTED",
  "SERVICE_DISABLED",
  "ACCESS_TOKEN_SCOPE_INSUFFICIENT",
  "RESOURCE_EXHAUSTED",
]);

function errorCodes(err) {
  const codes = [];
  for (const d of Array.isArray(err?.details) ? err.details : []) {
    for (const e of Array.isArray(d?.errors) ? d.errors : [])
      for (const v of Object.values(e?.errorCode ?? {})) if (typeof v === "string") codes.push(v);
    if (typeof d?.reason === "string") codes.push(d.reason);
  }
  return codes;
}

let logWarned = false;
async function logCall(customerId, httpStatus, errorCode, requestId) {
  const res = await supabase("google_ads_api_calls", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({
      kind: "check",
      owner_id: login.user_id,
      customer_id: customerId,
      http_status: httpStatus,
      error_code: errorCode,
      request_id: requestId,
    }),
  }).catch(() => null);
  if (!res?.ok && !logWarned) {
    logWarned = true;
    console.warn("  (Couldn't log the request in google_ads_api_calls. Has the Google Ads migration been run?)");
  }
}

async function ads(path, { query, loginCustomerId = null, customerId = null } = {}) {
  calls++;
  const headers = { Authorization: `Bearer ${token}`, "content-type": "application/json" };
  if (loginCustomerId) headers["login-customer-id"] = loginCustomerId;
  let res;
  let json = null;
  try {
    res = await fetch(`${ADS}${path}`, {
      method: query ? "POST" : "GET",
      headers,
      body: query ? JSON.stringify({ query }) : undefined,
    });
    json = await res.json().catch(() => null);
  } catch {
    await logCall(customerId, 0, "NETWORK", null);
    return { ok: false, status: 0, error: { message: "Couldn't reach Google Ads." }, codes: [], requestId: null };
  }
  const batches = Array.isArray(json) ? json : [json];
  const err = batches.find((b) => b?.error)?.error ?? null;
  const requestId = res.headers.get("request-id") ?? batches.find((b) => b?.requestId)?.requestId ?? null;
  const codes = errorCodes(err);
  const failed = !res.ok || err;
  await logCall(customerId, res.status, failed ? (codes[0] ?? err?.status ?? `HTTP_${res.status}`) : null, requestId);
  if (failed) return { ok: false, status: res.status, error: err ?? {}, codes, requestId };
  return { ok: true, results: batches.flatMap((b) => (Array.isArray(b?.results) ? b.results : [])), json };
}

function explain(r) {
  const parts = [`HTTP ${r.status}`, r.codes.join(", ") || r.error.status, r.error.message].filter(Boolean);
  const hint =
    r.codes.map((c) => HINTS[c]).find(Boolean) ??
    (/has not been used in project|it is disabled/i.test(r.error.message ?? "") ? HINTS.SERVICE_DISABLED : null);
  return `    Failed: ${parts.join(" | ")}${r.requestId ? ` (request ${r.requestId})` : ""}${hint ? `\n    ${hint}` : ""}`;
}
const isFatal = (r) => r.status === 401 || r.codes.some((c) => FATAL.has(c)) || /has not been used in project/i.test(r.error.message ?? "");

// ---------- 3. Accounts the login can open ----------

console.log("\nAccounts this login can open directly:");
const list = await ads("/customers:listAccessibleCustomers");
if (!list.ok) {
  console.log(explain(list));
  finish(1);
}
const accessible = (list.json?.resourceNames ?? []).map(normalizeId).filter(Boolean);
if (!accessible.length) {
  console.log("  none");
  finish(0);
}
console.log(`  ${accessible.map(fmt).join(", ")}`);

// ---------- 4. Manager accounts and their clients ----------

console.log(`\nAccount tree${accessible.length > MAX_HIERARCHY ? ` (first ${MAX_HIERARCHY} of ${accessible.length})` : ""}:`);
// Ad accounts with data, and the manager to send as login-customer-id.
const reachable = new Map();
for (const id of accessible.slice(0, MAX_HIERARCHY)) {
  const r = await ads(`/customers/${id}/googleAds:searchStream`, { query: HIERARCHY_QUERY, loginCustomerId: id, customerId: id });
  if (!r.ok) {
    console.log(`  ${fmt(id)}`);
    console.log(explain(r));
    if (isFatal(r)) finish(1);
    continue;
  }
  const rows = r.results.map((x) => x.customerClient).filter(Boolean);
  const self = rows.find((c) => Number(c.level ?? 0) === 0);
  const label = (c) =>
    [fmt(normalizeId(c.id) ?? "0000000000"), c.descriptiveName ?? "(no name)", c.manager ? "manager" : c.status, c.currencyCode, c.testAccount ? "test account" : null]
      .filter(Boolean)
      .join("  ");
  if (!self) {
    console.log(`  ${fmt(id)}  (no details returned)`);
    continue;
  }
  console.log(`  ${label(self)}`);
  if (!self.manager) {
    reachable.set(id, { name: self.descriptiveName ?? fmt(id), status: self.status, currency: self.currencyCode, loginCustomerId: null });
    continue;
  }
  for (const c of rows) {
    const cid = normalizeId(c.id);
    if (!cid || cid === id || Number(c.level) !== 1) continue;
    console.log(`    ${label(c)}`);
    if (!c.manager && !reachable.has(cid)) {
      reachable.set(cid, { name: c.descriptiveName ?? fmt(cid), status: c.status, currency: c.currencyCode, loginCustomerId: id });
    }
  }
}

// ---------- 5. Last 7 days of campaigns ----------

const targets = target
  ? [{ id: target, ...(reachable.get(target) ?? { name: fmt(target), currency: null, loginCustomerId: null }) }]
  : [...reachable].filter(([, a]) => a.status === "ENABLED").slice(0, MAX_REPORTS).map(([id, a]) => ({ id, ...a }));
if (target && !reachable.has(target)) console.log(`\n${fmt(target)} wasn't in the tree above; trying it with direct access.`);
if (!targets.length) {
  console.log("\nNo enabled ad accounts to report on.");
  finish(0);
}

for (const t of targets) {
  console.log(`\n${t.name} (${fmt(t.id)})${t.loginCustomerId ? ` through manager ${fmt(t.loginCustomerId)}` : ""}, last 7 days:`);
  const r = await ads(`/customers/${t.id}/googleAds:searchStream`, { query: REPORT_QUERY, loginCustomerId: t.loginCustomerId, customerId: t.id });
  if (!r.ok) {
    console.log(explain(r));
    if (isFatal(r)) finish(1);
    continue;
  }
  const campaigns = r.results
    .map((x) => ({ name: x.campaign?.name ?? "(no name)", cost: Number(x.metrics?.costMicros ?? 0) / 1e6, clicks: Number(x.metrics?.clicks ?? 0) }))
    .sort((a, b) => b.cost - a.cost);
  if (!campaigns.length) {
    console.log("    No campaign activity.");
    continue;
  }
  const money = (n) => `${n.toFixed(2)}${t.currency ? ` ${t.currency}` : ""}`;
  for (const c of campaigns.slice(0, 10)) console.log(`    ${c.name}: ${money(c.cost)}, ${c.clicks} clicks`);
  if (campaigns.length > 10) console.log(`    ...and ${campaigns.length - 10} more`);
  const cost = campaigns.reduce((s, c) => s + c.cost, 0);
  const clicks = campaigns.reduce((s, c) => s + c.clicks, 0);
  console.log(`    Total: ${money(cost)}, ${clicks} clicks across ${campaigns.length} campaigns`);
}

finish(0);
