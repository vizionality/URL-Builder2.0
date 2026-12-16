"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Rocket } from "lucide-react";
import { useClientList } from "@/lib/use-client-list";
import { hasRole, useMe } from "@/lib/use-me";

// A client without a type yet (added before the wizard asked): admins are asked
// to say what kind of organization it is, so its pages show the tools that fit.
// Not on the Onboarding page itself.
export function ProfileNudge({ slug }: { slug: string }) {
  const me = useMe();
  const list = useClientList();
  const path = usePathname() ?? "";
  const client = list && "clients" in list ? list.clients.find((c) => c.slug === slug) : undefined;
  if (!hasRole(me, "admin") || !client || client.typed !== false || path.endsWith("/onboarding")) return null;
  return (
    <div className="flex flex-wrap items-center gap-3 border-b border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900 sm:px-6">
      <Rocket size={16} aria-hidden className="shrink-0" />
      <span className="min-w-0 flex-1">Tell us what kind of organization {client.name} is, so its pages show the tools that fit.</span>
      <Link href={`/c/${encodeURIComponent(slug)}/onboarding#profile`} className="font-medium text-amber-900 underline hover:no-underline">
        Finish onboarding
      </Link>
    </div>
  );
}
