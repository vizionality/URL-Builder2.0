import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { ResetPasswordForm } from "@/components/auth/PasswordForms";

export const metadata: Metadata = { title: "Choose a new password", robots: { index: false, follow: false } };

// Where a password reset email leads: with the email's token, or signed in by Supabase's standard link through
// /auth/callback. Without either there is nothing to reset, so it goes back to asking for a link.
export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ token_hash?: string | string[] }> }) {
  const { token_hash: token } = await searchParams;
  const tokenHash = typeof token === "string" && token ? token : null;
  if (!tokenHash) {
    const {
      data: { user },
    } = await (await createClient()).auth.getUser();
    if (!user) redirect("/forgot-password?link=failed");
  }
  return <ResetPasswordForm tokenHash={tokenHash} />;
}
