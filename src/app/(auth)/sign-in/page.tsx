import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthForm } from "@/components/auth/AuthForm";

// Kept out of search by robots.txt; the title and description are for the browser tab and shared links.
export const metadata: Metadata = { title: "Sign in", description: "Sign in to VizionIQ to see your campaign links, GA4 reporting and results." };

export default function SignInPage() {
  return (
    <Suspense>
      <AuthForm mode="sign-in" />
    </Suspense>
  );
}
