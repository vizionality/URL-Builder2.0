"use client";

import { useRef, useState } from "react";
import type { TurnstileInstance } from "@marsidev/react-turnstile";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { inputClass, labelClass } from "@/components/auth/AuthForm";
import { needsCaptcha, SecurityCheck } from "@/components/auth/SecurityCheck";

const buttonClass =
  "block w-full rounded-md bg-green-600 px-4 py-2 text-center text-sm font-medium text-white hover:bg-green-700 disabled:opacity-60";

function Shell({ title, intro, children }: { title: string; intro: string; children: React.ReactNode }) {
  return (
    <div className="w-full max-w-sm space-y-6">
      <div className="text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-lg bg-green-600 text-lg font-bold text-white">V</div>
        <h1 className="mt-4 text-xl font-semibold text-zinc-900">{title}</h1>
        <p className="mt-1 text-sm text-zinc-500">{intro}</p>
      </div>
      {children}
      <p className="text-center text-sm text-zinc-500">
        <Link href="/sign-in" className="font-medium text-green-700 hover:underline">
          Back to sign in
        </Link>
      </p>
    </div>
  );
}

// Asks for a reset link. The answer is the same whether or not the address has an account, so the form can't be used
// to find out who does.
export function ForgotPasswordForm({ linkFailed }: { linkFailed: boolean }) {
  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(linkFailed ? "That reset link has expired or was already used. Ask for a new one." : null);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const turnstile = useRef<TurnstileInstance | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const { error } = await createClient().auth.resetPasswordForEmail(email, {
      // Only for Supabase's standard email link; ours opens /reset-password itself (docs/auth-emails.md).
      redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent("/reset-password")}`,
      captchaToken: captchaToken ?? undefined,
    });
    if (error) setError(error.message);
    else setSentTo(email);
    setCaptchaToken(null);
    turnstile.current?.reset();
    setLoading(false);
  }

  if (sentTo) {
    return (
      <Shell title="Check your email" intro={`If ${sentTo} has a VizionIQ account, a link to reset its password is on its way.`}>
        <div className="space-y-3 text-center text-sm text-zinc-500">
          <p>Nothing after a few minutes? Check your spam folder, or try again.</p>
          <button type="button" onClick={() => setSentTo(null)} className="font-medium text-green-700 hover:underline">
            Send it again
          </button>
        </div>
      </Shell>
    );
  }

  return (
    <Shell title="Reset your password" intro="Enter your email and we'll send you a link to choose a new one.">
      <form onSubmit={handleSubmit} className="space-y-4">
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
        <SecurityCheck ref={turnstile} onToken={setCaptchaToken} onError={setError} />
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        <button type="submit" disabled={loading || (needsCaptcha && !captchaToken)} className={buttonClass}>
          {loading ? "Please wait…" : "Send reset link"}
        </button>
        <p className="text-center text-xs text-zinc-500">Signed up with Google? You can sign in with Google without a password.</p>
      </form>
    </Shell>
  );
}

// Chooses the new password. The email's token is only used when the form is sent, so an email scanner that opens the
// link doesn't spend it, and it works in any browser.
export function ResetPasswordForm({ tokenHash }: { tokenHash: string | null }) {
  const router = useRouter();
  const [supabase] = useState(createClient);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The token works once: after it, a refused password (too short, say) is tried again with the session it gave.
  const [verified, setVerified] = useState(tokenHash === null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }
    setLoading(true);
    if (!verified && tokenHash) {
      const { error } = await supabase.auth.verifyOtp({ type: "recovery", token_hash: tokenHash });
      if (error) {
        // A refused token needs a new link; anything else (no connection, say) can be tried again.
        if (error.status === 403) router.replace("/forgot-password?link=failed");
        else {
          setError(error.message);
          setLoading(false);
        }
        return;
      }
      setVerified(true);
    }
    const { error } = await supabase.auth.updateUser({ password });
    if (error) {
      setError(error.message);
      setLoading(false);
      return;
    }
    // Anyone still signed in with the old password is signed out.
    await supabase.auth.signOut({ scope: "others" }).catch(() => {});
    // A full page load, so the proxy sees the new session and can send a new account to the welcome page first.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign("/dashboard");
  }

  return (
    <Shell title="Choose a new password" intro="You'll be signed in once it's saved, and signed out everywhere else.">
      <form onSubmit={handleSubmit} className="space-y-4">
        {[
          { id: "password", label: "New password", value: password, set: setPassword },
          { id: "confirm", label: "Type it again", value: confirm, set: setConfirm },
        ].map((f) => (
          <div key={f.id}>
            <label className={labelClass} htmlFor={f.id}>
              {f.label}
            </label>
            <input
              id={f.id}
              type="password"
              required
              minLength={6}
              autoComplete="new-password"
              className={inputClass}
              value={f.value}
              onChange={(e) => f.set(e.target.value)}
            />
          </div>
        ))}
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        <button type="submit" disabled={loading} className={buttonClass}>
          {loading ? "Please wait…" : "Save new password"}
        </button>
      </form>
    </Shell>
  );
}
