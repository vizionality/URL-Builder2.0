import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { WelcomeStep } from "@/components/auth/WelcomeStep";

export const metadata: Metadata = { title: "Welcome", robots: { index: false, follow: false } };

// Shown once to a new account, on its first page load in the app (lib/welcome.ts). It sends the sign-up
// conversion from here, a public page, because the analytics and advertising tags never load in the app. So it
// shows nothing about the person, their clients or their data.
export default async function WelcomePage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/sign-in");
  if (user.user_metadata?.signup_tracked) redirect("/auth/continue");

  return (
    <WelcomeStep
      method={(user.app_metadata?.provider as string) || "email"}
      userId={user.id}
    />
  );
}
