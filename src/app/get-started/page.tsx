import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { GetStarted } from "@/components/onboarding/GetStarted";
import { listClients } from "@/lib/clients";
import { UNNAMED_CLIENT, needsGetStarted } from "@/lib/onboarding";
import { getAppUser } from "@/lib/team";

export const metadata: Metadata = { title: "Get started", robots: { index: false, follow: false } };

// A new account's first page in the app: what the organization is, before anything else opens (the client layout
// sends its owner here, lib/onboarding.ts). On its own, without the sidebar. Saving leads to the client's Onboarding.
export default async function GetStartedPage() {
  const user = await getAppUser();
  if (!user) redirect("/sign-in");
  const clients = await listClients(user.id).catch(() => []);
  if (!needsGetStarted(user.role, clients)) redirect("/dashboard");
  const [client] = clients;
  return <GetStarted slug={client.slug} name={client.name === UNNAMED_CLIENT ? "" : client.name} domain={client.domain ?? ""} />;
}
