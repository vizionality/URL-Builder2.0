// Sends email through Resend's REST API (RESEND_API_KEY, EMAIL_FROM). The one
// place that knows the email service: another one changes only this file.
// Server-only; the key never leaves the request's Authorization header.

const ENDPOINT = "https://api.resend.com/emails";

export function emailConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
}

export type EmailMessage = {
  to: string;
  subject: string;
  html: string;
  text: string;
  headers?: Record<string, string>;
  // The service sends one email per key (kept 24 hours), so a retry can't
  // send it twice.
  idempotencyKey?: string;
};

export type EmailResult = { ok: true; id: string | null } | { ok: false; error: string };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Up to 3 tries: rate limits (429) and outages (5xx, network) wait and try
// again, anything else fails at once with the service's reason.
export async function sendEmail(m: EmailMessage): Promise<EmailResult> {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!key || !from) return { ok: false, error: "Email isn't set up: RESEND_API_KEY and EMAIL_FROM are missing." };
  const body = JSON.stringify({ from, to: [m.to], subject: m.subject, html: m.html, text: m.text, ...(m.headers ? { headers: m.headers } : {}) });
  for (let attempt = 1; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(ENDPOINT, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
          ...(m.idempotencyKey ? { "Idempotency-Key": m.idempotencyKey.slice(0, 256) } : {}),
        },
        body,
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      if (attempt < 3) {
        await sleep(500 * attempt);
        continue;
      }
      return { ok: false, error: "Couldn't reach the email service." };
    }
    if (res.ok) {
      const data = (await res.json().catch(() => null)) as { id?: unknown } | null;
      return { ok: true, id: typeof data?.id === "string" ? data.id : null };
    }
    if ((res.status === 429 || res.status >= 500) && attempt < 3) {
      const wait = Number(res.headers.get("retry-after"));
      await sleep(Number.isFinite(wait) && wait > 0 ? Math.min(wait * 1000, 5_000) : 1_000 * attempt);
      continue;
    }
    const data = (await res.json().catch(() => null)) as { message?: unknown } | null;
    const reason = typeof data?.message === "string" ? data.message.slice(0, 300) : `HTTP ${res.status}`;
    return { ok: false, error: `The email service refused it (${res.status}): ${reason}` };
  }
}
