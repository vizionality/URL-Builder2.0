"use client";

import { useEffect, useRef, useState } from "react";
import type { TurnstileInstance } from "@marsidev/react-turnstile";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { safeNextPath } from "@/lib/safe-redirect";
import { SIGNUP_PRODUCT_COOKIE, SIGNUP_PRODUCT_SECONDS, signupProduct } from "@/lib/signup-product";
import { TRIAL_DAYS } from "@/lib/trial";
import { needsCaptcha, SecurityCheck } from "@/components/auth/SecurityCheck";
import { LogoMark } from "@/components/brand/LogoMark";

export const inputClass =
  "w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-green-500 focus:outline-none focus:ring-1 focus:ring-green-500";
export const labelClass = "block text-sm font-medium text-zinc-700 mb-1";

export function AuthForm({ mode }: { mode: "sign-in" | "sign-up" }) {
  const searchParams = useSearchParams();
  const supabase = createClient();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(
    searchParams.get("error")
  );
  const [message, setMessage] = useState<string | null>(null);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const turnstile = useRef<TurnstileInstance | null>(null);
  // Tokens are single use: clear and re-issue after every attempt.
  function resetCaptcha() {
    setCaptchaToken(null);
    turnstile.current?.reset();
  }

  const isSignUp = mode === "sign-up";
  // Only a path on this app, so a crafted ?redirectedFrom can't send someone
  // who just signed in to another site.
  const redirectedFrom = safeNextPath(searchParams.get("redirectedFrom"));
  // Someone opening a team invite joins that team, so they aren't offered a trial, and the link between the two pages
  // keeps where they were going.
  const isInvite = redirectedFrom.startsWith("/invite/");
  // Which product's page they came from, for the sign-up conversion (lib/signup-product.ts).
  const product = signupProduct(searchParams.get("product"));
  const keep = new URLSearchParams();
  if (searchParams.has("redirectedFrom")) keep.set("redirectedFrom", redirectedFrom);
  if (product !== "vizioniq") keep.set("product", product);
  const keepNext = keep.size ? `?${keep}` : "";
  const heading = isSignUp ? (isInvite ? "Create your account" : "Start your free trial") : "Welcome back";
  const intro = isSignUp
    ? isInvite
      ? "Sign up to join your team on VizionIQ."
      : `All the reporting free for ${TRIAL_DAYS} days, no credit card. After that, plans start at $50 a month.`
    : isInvite
      ? "Sign in to join your team on VizionIQ."
      : "Sign in to your VizionIQ dashboard.";

  // Strip a one-time `error` param from the URL after capturing it into state,
  // so a stale error (e.g. from a replayed OAuth code) doesn't reappear on
  // refresh or linger in the address bar.
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!window.location.search.includes("error=")) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("error");
    window.history.replaceState(null, "", url.pathname + url.search);
  }, []);

  async function handleEmailSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (needsCaptcha && !captchaToken) {
      setError("Please complete the security check first.");
      return;
    }
    const token = captchaToken ?? undefined;
    setLoading(true);
    setError(null);
    setMessage(null);

    if (isSignUp) {
      const { error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: `${window.location.origin}/auth/callback`,
          captchaToken: token,
          data: { signup_product: product },
        },
      });
      if (error) {
        setError(error.message);
      } else {
        // The account_created conversion is sent from the welcome page on the
        // account's first page load in the app (lib/welcome.ts), so it covers
        // email and Google alike and survives the email confirmation.
        setMessage(
          "Check your email to confirm your account, then sign in."
        );
      }
    } else {
      const { error } = await supabase.auth.signInWithPassword({
        email,
        password,
        options: { captchaToken: token },
      });
      if (error) {
        setError(error.message);
      } else {
        // A full page load, so the proxy can send a new account to the
        // welcome page first (lib/welcome.ts).
        window.location.assign(redirectedFrom);
        return;
      }
    }
    resetCaptcha();
    setLoading(false);
  }

  async function handleGoogle() {
    setLoading(true);
    setError(null);
    const next = encodeURIComponent(redirectedFrom);
    // Read by the welcome page if this makes a new account. Always written, so an earlier visit's can't linger.
    document.cookie = `${SIGNUP_PRODUCT_COOKIE}=${product}; path=/; max-age=${SIGNUP_PRODUCT_SECONDS}; samesite=lax; secure`;
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: `${window.location.origin}/auth/callback?next=${next}`,
      },
    });
    if (error) {
      setError(error.message);
      setLoading(false);
    }
  }

  return (
    <div className="w-full max-w-sm space-y-6">
      <div className="text-center">
        <LogoMark className="mx-auto h-12 w-12" />
        <h1 className="mt-4 text-xl font-semibold text-zinc-900">
          {heading}
        </h1>
        <p className="mt-1 text-sm text-zinc-500">
          {intro}
        </p>
      </div>

      <button
        type="button"
        onClick={handleGoogle}
        disabled={loading}
        className="flex w-full items-center justify-center gap-2 rounded-md border border-zinc-200 bg-white px-4 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-60"
      >
        <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
          <path
            fill="#4285F4"
            d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.27-4.74 3.27-8.1Z"
          />
          <path
            fill="#34A853"
            d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.99.66-2.26 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23Z"
          />
          <path
            fill="#FBBC05"
            d="M5.84 14.1a6.6 6.6 0 0 1 0-4.2V7.06H2.18a11 11 0 0 0 0 9.88l3.66-2.84Z"
          />
          <path
            fill="#EA4335"
            d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1A11 11 0 0 0 2.18 7.06l3.66 2.84C6.71 7.3 9.14 5.38 12 5.38Z"
          />
        </svg>
        Continue with Google
      </button>

      <div className="flex items-center gap-3">
        <span className="h-px flex-1 bg-zinc-200" />
        <span className="text-xs uppercase tracking-wide text-zinc-400">
          or
        </span>
        <span className="h-px flex-1 bg-zinc-200" />
      </div>

      <form onSubmit={handleEmailSubmit} className="space-y-4">
        <div>
          <label className={labelClass} htmlFor="email">
            Email
          </label>
          <input
            id="email"
            type="email"
            required
            autoComplete="email"
            className={inputClass}
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        <div className="relative">
          <label className={labelClass} htmlFor="password">
            Password
          </label>
          <input
            id="password"
            type="password"
            required
            minLength={6}
            autoComplete={isSignUp ? "new-password" : "current-password"}
            className={inputClass}
            placeholder="••••••••"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          {/* After the field, so Tab goes from the email straight to the password. */}
          {!isSignUp && (
            <Link href="/forgot-password" className="absolute right-0 top-0 text-sm font-medium text-green-700 hover:underline">
              Forgot password?
            </Link>
          )}
        </div>

        <SecurityCheck ref={turnstile} onToken={setCaptchaToken} onError={setError} />

        {error && <p className="text-sm text-red-600">{error}</p>}
        {message && <p className="text-sm text-green-700">{message}</p>}

        <button
          type="submit"
          disabled={loading || (needsCaptcha && !captchaToken)}
          className="w-full rounded-md bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-60"
        >
          {loading
            ? "Please wait…"
            : isSignUp
              ? isInvite
                ? "Create account"
                : "Start free trial"
              : "Sign in"}
        </button>
      </form>

      <p className="text-center text-sm text-zinc-500">
        {isSignUp ? (
          <>
            Already have an account?{" "}
            <Link href={`/sign-in${keepNext}`} className="font-medium text-green-700 hover:underline">
              Sign in
            </Link>
          </>
        ) : (
          <>
            New here?{" "}
            <Link href={`/sign-up${keepNext}`} className="font-medium text-green-700 hover:underline">
              {isInvite ? "Create your account" : "Start a free trial"}
            </Link>
          </>
        )}
      </p>
    </div>
  );
}
