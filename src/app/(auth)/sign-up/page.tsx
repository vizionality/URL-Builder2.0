import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthForm } from "@/components/auth/AuthForm";

// Kept out of search by robots.txt; the title and description are for the browser tab and shared links.
export const metadata: Metadata = { title: "Create your account", description: "Create a VizionIQ account: the UTM Builder is free, and the GA4 dashboard is free for your first month." };

export default function SignUpPage() {
  return (
    <Suspense>
      <AuthForm mode="sign-up" />
    </Suspense>
  );
}
