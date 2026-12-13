import { timingSafeEqual } from "node:crypto";

// Vercel Cron (vercel.json) sends "Authorization: Bearer <CRON_SECRET>". Every
// cron route checks it; without CRON_SECRET nothing is authorized.
export function cronAuthorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const want = Buffer.from(`Bearer ${secret}`);
  const got = Buffer.from(req.headers.get("authorization") ?? "");
  return got.length === want.length && timingSafeEqual(got, want);
}
