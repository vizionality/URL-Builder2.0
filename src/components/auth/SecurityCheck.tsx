"use client";

import type { Ref } from "react";
import { Turnstile, type TurnstileInstance } from "@marsidev/react-turnstile";

// Cloudflare Turnstile guards the email forms against bots (Supabase verifies
// the token when CAPTCHA protection is on). Unset in local dev: no widget and
// no token required.
const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "";
export const needsCaptcha = Boolean(TURNSTILE_SITE_KEY);

// `ref.current.reset()` asks for a new token: each is single use, so a form resets it after every attempt.
export function SecurityCheck({
  ref,
  onToken,
  onError,
}: {
  ref: Ref<TurnstileInstance | null>;
  onToken: (token: string | null) => void;
  onError: (message: string) => void;
}) {
  if (!needsCaptcha) return null;
  return (
    <Turnstile
      ref={ref}
      siteKey={TURNSTILE_SITE_KEY}
      // It refreshes itself when it expires.
      options={{ size: "flexible", theme: "light", refreshExpired: "auto" }}
      onSuccess={(t) => onToken(t)}
      onExpire={() => {
        onToken(null);
        onError("The security check expired. It will refresh, then try again.");
      }}
      onError={() => {
        onToken(null);
        onError("The security check couldn't load. Check your connection or disable blockers, then refresh.");
      }}
    />
  );
}
