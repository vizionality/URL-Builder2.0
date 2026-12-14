// A tiny in-memory fixed-window rate limiter. No external store: it caps bursts
// per warm serverless instance, which is best-effort (each instance keeps its
// own counters and they reset on cold start), but it is enough to stop a single
// authenticated client from hammering a paid upstream in a tight loop. For hard
// global limits, back this with a shared store (e.g. Upstash) later.

type Window = { count: number; resetAt: number };

const buckets = new Map<string, Window>();
// Public endpoints key windows by what callers send (tracking keys, IPs), so
// the map is capped: past it, expired windows go first, then the oldest.
const MAX_BUCKETS = 50_000;
// Expired windows are dropped at most once a minute, by rateLimit itself, so
// no route has to remember to and a busy endpoint doesn't walk the whole map
// on every request.
const SWEEP_EVERY_MS = 60_000;
let lastSweep = 0;
// Keys are short: a bucket name with an IP, a user id or a token the route
// already checked. A longer key is refused and never stored, so a caller
// can't fill the map with large values of its own.
export const MAX_KEY_CHARS = 256;

function makeRoom(now: number): void {
  if (buckets.size < MAX_BUCKETS) return;
  sweepExpired(now);
  for (const key of buckets.keys()) {
    if (buckets.size < MAX_BUCKETS) break;
    buckets.delete(key);
  }
}

export type RateLimitResult = {
  allowed: boolean;
  remaining: number;
  resetAt: number;
  retryAfterSeconds: number;
};

/**
 * Fixed-window limit: at most `limit` hits per `windowMs` for a given `key`.
 * Call once per request; a false `allowed` means reject with 429.
 */
export function rateLimit(
  key: string,
  limit: number,
  windowMs: number
): RateLimitResult {
  const now = Date.now();
  if (key.length > MAX_KEY_CHARS) {
    return { allowed: false, remaining: 0, resetAt: now + windowMs, retryAfterSeconds: Math.max(1, Math.ceil(windowMs / 1000)) };
  }
  if (now - lastSweep >= SWEEP_EVERY_MS) {
    lastSweep = now;
    sweepExpired(now);
  }
  const existing = buckets.get(key);

  if (!existing || now >= existing.resetAt) {
    const resetAt = now + windowMs;
    if (!existing) makeRoom(now);
    buckets.set(key, { count: 1, resetAt });
    return { allowed: true, remaining: limit - 1, resetAt, retryAfterSeconds: 0 };
  }

  if (existing.count >= limit) {
    return {
      allowed: false,
      remaining: 0,
      resetAt: existing.resetAt,
      retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  }

  existing.count += 1;
  return {
    allowed: true,
    remaining: limit - existing.count,
    resetAt: existing.resetAt,
    retryAfterSeconds: 0,
  };
}

// Drops expired windows so the map cannot grow without bound on a long-lived
// instance. rateLimit calls it once a minute.
export function sweepExpired(now: number = Date.now()): void {
  for (const [key, win] of buckets) {
    if (now >= win.resetAt) buckets.delete(key);
  }
}
