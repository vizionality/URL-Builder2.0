import { NextRequest, NextResponse } from "next/server";
import { forbidUnless, getAppUser } from "@/lib/team";
import { clientParam, getClientBySlug } from "@/lib/clients";
import { metaAuthUrl, metaConfig } from "@/lib/meta-api";
import { hasTokenKey } from "@/lib/meta-crypto";
import { metaSetupPath } from "@/lib/meta-core";

const COOKIE = { httpOnly: true, secure: true, sameSite: "lax" as const, path: "/", maxAge: 600 };

// Starts Facebook Login for Business (admins). A random state goes in a cookie
// and is checked by the callback; the client in client= is where it lands back.
export async function GET(req: NextRequest) {
  const origin = req.nextUrl.origin;
  const me = await getAppUser();
  if (!me) return NextResponse.redirect(new URL("/sign-in", origin));
  const denied = forbidUnless(me, "admin");
  if (denied) return denied;
  const client = await getClientBySlug(me.id, clientParam(req)).catch(() => null);
  const back = new URL(metaSetupPath(client?.slug ?? null), origin);

  const cfg = metaConfig(origin);
  if ("missing" in cfg || !hasTokenKey()) {
    back.searchParams.set("meta", "not_configured");
    return NextResponse.redirect(back);
  }
  const state = crypto.randomUUID();
  const res = NextResponse.redirect(metaAuthUrl(cfg, state));
  res.cookies.set("meta_oauth_state", state, COOKIE);
  if (client) res.cookies.set("meta_oauth_return", client.slug, COOKIE);
  else res.cookies.delete("meta_oauth_return");
  return res;
}
