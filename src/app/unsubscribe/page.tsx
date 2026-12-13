import type { Metadata } from "next";
import { isUnsubscribeToken } from "@/lib/notifications";
import { UnsubscribeConfirm } from "@/components/notifications/UnsubscribeConfirm";

export const metadata: Metadata = { title: "Unsubscribe", robots: { index: false, follow: false } };

// The daily email's Unsubscribe link. Public (the link's token says whose
// email it is) and it asks first: opening the link changes nothing, so a mail
// scanner that follows it can't unsubscribe anyone.
export default async function UnsubscribePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { t } = await searchParams;
  const token = typeof t === "string" && isUnsubscribeToken(t) ? t : null;
  return (
    <main className="flex min-h-screen items-center justify-center bg-zinc-50 px-4">
      <div className="w-full max-w-md rounded-xl border border-zinc-200 bg-white p-6 shadow-sm">
        {token ? (
          <UnsubscribeConfirm token={token} />
        ) : (
          <>
            <h1 className="text-lg font-semibold text-zinc-900">This link isn&apos;t complete</h1>
            <p className="mt-1 text-sm text-zinc-500">
              Use the Unsubscribe link at the bottom of the email, or turn the daily email off on your Account page.
            </p>
          </>
        )}
      </div>
    </main>
  );
}
