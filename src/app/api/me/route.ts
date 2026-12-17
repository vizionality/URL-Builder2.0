import { NextResponse } from "next/server";
import { getAppUser } from "@/lib/team";
import { getPlanInfo } from "@/lib/google-accounts";

// The signed-in person's role in the account they work in, and the account's plan (for showing, hiding and
// greying out UI; the server enforces roles and the trial on every route).
export async function GET() {
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const info = await getPlanInfo(me.id).catch(() => ({ plan: "business" as const, trial: null }));
  return NextResponse.json({
    role: me.role,
    clients: me.clients,
    ownerEmail: me.ownerEmail,
    email: me.email,
    plan: info.plan,
    trial: info.trial,
    canApproveContent: me.canApproveContent,
  });
}
