// Meta Ads helpers shared by the routes, the setup page and tests (no server
// imports).

const SLUG = /^[a-z0-9][a-z0-9-]{0,47}$/;

// The Meta setup page of a client, or the one that sends to the first client.
export function metaSetupPath(slug: string | null | undefined): string {
  return slug && SLUG.test(slug) ? `/c/${slug}/integrations/meta-ads` : "/integrations/meta-ads";
}

// What the callback tells the setup page, in ?meta=.
export const META_RESULTS = [
  "connected",
  "cancelled",
  "missing_permission",
  "forbidden",
  "error",
  "not_configured",
] as const;
export type MetaResult = (typeof META_RESULTS)[number];

export function metaResultMessage(result: string | null): { ok: boolean; text: string } | null {
  switch (result) {
    case "connected":
      return { ok: true, text: "Meta is connected. Pick this client's ad accounts below." };
    case "cancelled":
      return { ok: false, text: "Meta login was cancelled. Nothing was connected." };
    case "missing_permission":
      return {
        ok: false,
        text: "Meta didn't grant access to ad accounts, which the app needs to read ad results. Connect again and leave the ads permissions ticked.",
      };
    case "forbidden":
      return { ok: false, text: "Only admins can connect Meta." };
    case "not_configured":
      return {
        ok: false,
        text: "Meta isn't set up on the server yet: add META_APP_ID, META_APP_SECRET, META_CONFIG_ID and META_TOKEN_KEY in Vercel, then redeploy.",
      };
    case "error":
      return { ok: false, text: "Meta login didn't finish. Try again in a moment." };
    default:
      return null;
  }
}

// Ad account IDs as Meta shows them in Ads Manager (numbers, without "act_").
export function isAdAccountId(v: unknown): v is string {
  return typeof v === "string" && /^[0-9]{1,30}$/.test(v);
}

// Days until the token runs out (null: no expiry known).
export function daysLeft(expiresAt: string | null, now = Date.now()): number | null {
  if (!expiresAt) return null;
  const t = Date.parse(expiresAt);
  return Number.isFinite(t) ? Math.floor((t - now) / 86_400_000) : null;
}
