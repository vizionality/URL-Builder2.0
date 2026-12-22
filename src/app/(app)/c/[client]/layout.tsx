import { getAppUser } from "@/lib/team";
import { notFound, redirect } from "next/navigation";
import { getClientBySlug, listClients } from "@/lib/clients";
import { GET_STARTED_PATH, needsGetStarted } from "@/lib/onboarding";
import { ClientScope } from "@/components/clients/ClientScope";

// Client-scoped pages (/c/<slug>/...): only the signed-in user's own clients.
export default async function ClientLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ client: string }>;
}) {
  const { client } = await params;
  const user = await getAppUser();
  if (!user) notFound();
  const record = await getClientBySlug(user.id, client).catch(() => null);
  if (!record) notFound();
  const clients = await listClients(user.id).catch(() => []);
  // A new account says what kind of organization it is before any page opens.
  if (needsGetStarted(user.role, clients)) redirect(GET_STARTED_PATH);
  const [oldest] = clients;
  return (
    <ClientScope slug={record.slug} legacyOwner={oldest?.slug === record.slug}>
      {children}
    </ClientScope>
  );
}
