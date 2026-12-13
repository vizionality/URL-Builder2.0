import { redirectToClient } from "@/lib/client-redirect";

// Campaign Sessions became Campaign Performance, under /c/<client>/; keeps old
// links and bookmarks working.
export default async function Redirect({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await redirectToClient("/campaign-performance", await searchParams);
  return (
    <main className="flex-1 px-4 py-10 text-sm text-zinc-600 sm:px-6">
      Clients couldn&apos;t be loaded. If you just updated the app, run the clients migration
      (supabase/migrations/20260928_clients.sql) in Supabase, then refresh.
    </main>
  );
}
