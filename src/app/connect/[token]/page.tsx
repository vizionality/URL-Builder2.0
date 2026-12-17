import type { Metadata } from "next";
import { getClientForLink } from "@/lib/clients";
import { KEY_LINK_TOKEN_RE, keyLinkHash, keyLinkState } from "@/lib/donations-server";
import { DonationsSetupError, KeyRequestsSetupError, keyRequestByHash } from "@/lib/donations-store";
import { ConnectDonations } from "@/components/connect/ConnectDonations";
import type { Platform } from "@/lib/donations";

export const metadata: Metadata = { title: "Connect your donations", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

function Notice({ title, text }: { title: string; text: string }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-zinc-50 px-4 text-center">
      <div>
        <p className="text-lg font-semibold text-zinc-900">{title}</p>
        <p className="mt-1 text-sm text-zinc-500">{text}</p>
      </div>
    </main>
  );
}

async function load(token: string): Promise<{ clientName: string; expiresAt: string; platform: Platform } | "inactive" | "used" | "error"> {
  if (!KEY_LINK_TOKEN_RE.test(token)) return "inactive";
  try {
    const link = await keyRequestByHash(keyLinkHash(token));
    if (!link) return "inactive";
    const state = keyLinkState(link);
    if (state === "used") return "used";
    if (state !== "active") return "inactive";
    const client = await getClientForLink(link.ownerId, link.clientId);
    return client ? { clientName: client.name, expiresAt: link.expiresAt, platform: link.platform } : "inactive";
  } catch (e) {
    if (e instanceof DonationsSetupError || e instanceof KeyRequestsSetupError) return "inactive";
    console.error("Key request link: couldn't load:", e instanceof Error ? e.message.slice(0, 200) : "unknown");
    return "error";
  }
}

// A key request link: the client pastes their donation platform's API key
// without an account. Public by its link; works once, for 7 days.
export default async function ConnectPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const loaded = await load(token);
  if (loaded === "error") return <Notice title="Couldn't load this page" text="Reload the page to try again." />;
  if (loaded === "used") return <Notice title="Already connected" text="This link has been used, so it no longer works. Nothing else is needed." />;
  if (loaded === "inactive") return <Notice title="This link isn't active" text="It may have expired or been cancelled. Ask the team for a new link." />;
  return <ConnectDonations token={token} clientName={loaded.clientName} expiresAt={loaded.expiresAt} platform={loaded.platform} />;
}
