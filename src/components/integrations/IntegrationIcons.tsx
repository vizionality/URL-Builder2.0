"use client";

import { useClientPath } from "@/lib/client-scope";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";

// Platform marks for the integration tiles (simplified, drawn inline).
export function GoogleAnalyticsIcon({ className = "h-10 w-10" }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden>
      <rect x="30" y="4" width="12" height="40" rx="6" fill="#F9AB00" />
      <rect x="18" y="18" width="12" height="26" rx="6" fill="#E37400" />
      <circle cx="12" cy="38" r="6" fill="#E37400" />
    </svg>
  );
}

export function SearchConsoleIcon({ className = "h-10 w-10" }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden>
      <rect x="4" y="8" width="36" height="26" rx="4" fill="#4285F4" />
      <rect x="4" y="8" width="36" height="6" rx="3" fill="#1A73E8" />
      <circle cx="26" cy="28" r="9" fill="#fff" stroke="#34A853" strokeWidth="4" />
      <path d="M32.5 34.5 42 44" stroke="#34A853" strokeWidth="5" strokeLinecap="round" />
    </svg>
  );
}

export function GoogleAdsIcon({ className = "h-10 w-10" }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden>
      <rect x="18" y="4" width="12" height="38" rx="6" transform="rotate(-25 24 10)" fill="#4285F4" />
      <rect x="18" y="4" width="12" height="38" rx="6" transform="rotate(25 24 10)" fill="#FBBC04" />
      <circle cx="11" cy="37" r="6" fill="#34A853" />
    </svg>
  );
}

export function MetaIcon({ className = "h-10 w-10" }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden>
      <rect x="4" y="4" width="40" height="40" rx="10" fill="#0866FF" />
      <path
        d="M11 30c0-6 3-11 6.5-11 4.5 0 8 11 13 11 2.5 0 4.5-2 4.5-5.5 0-4-2-7.5-5-7.5-3.5 0-6.5 5-9 9.5C19 30 17.5 31 15.5 31 13 31 11 30.5 11 30Z"
        fill="none"
        stroke="#fff"
        strokeWidth="3.2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function DonationsIcon({ className = "h-10 w-10" }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden>
      <rect x="4" y="4" width="40" height="40" rx="10" fill="#F59E0B" />
      <path d="M24 35s-10-6.2-10-13a5.5 5.5 0 0 1 10-3.2A5.5 5.5 0 0 1 34 22c0 6.8-10 13-10 13Z" fill="#fff" />
    </svg>
  );
}

export function AttributionIcon({ className = "h-10 w-10" }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden>
      <circle cx="10" cy="12" r="6" fill="#12b795" />
      <circle cx="10" cy="36" r="6" fill="#8b5cf6" />
      <circle cx="38" cy="24" r="7" fill="#f59e0b" />
      <path d="M15 14 31 22M15 34 31 26" stroke="#94a3b8" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

export function BackToIntegrations() {
  const to = useClientPath();
  return (
    <Link href={to("/integrations")} className="mb-4 inline-flex items-center gap-1 text-sm font-medium text-zinc-500 hover:text-zinc-800">
      <ChevronLeft className="h-4 w-4" /> All integrations
    </Link>
  );
}
