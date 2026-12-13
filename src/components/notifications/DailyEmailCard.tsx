"use client";

import { useEffect, useState } from "react";
import { Eye, Send } from "lucide-react";
import { Card } from "@/components/Card";
import { shortDate } from "@/lib/anomalies";

type Settings = { setup: "ok" | "missing"; digest: boolean; lastSent: string | null; emailReady: boolean; error?: string };
type Preview = { subject: string; html: string; worthSending: boolean; unchecked: number; emailReady: boolean };

const secondary =
  "inline-flex items-center gap-2 rounded-md border border-zinc-200 px-4 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-60";

async function readJson<T>(r: Response | null): Promise<(T & { error?: string }) | null> {
  return r ? ((await r.json().catch(() => null)) as (T & { error?: string }) | null) : null;
}

// The Account page's daily email: on or off for the signed-in person, a
// preview of today's email and a test send.
export function DailyEmailCard({ email }: { email: string }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [testMessage, setTestMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/notifications/settings", { cache: "no-store" })
      .then(async (r) => {
        const d = await readJson<Settings>(r);
        if (!alive) return;
        if (r.ok && d) setSettings(d);
        else setLoadError(d?.error ?? "Couldn't load your email settings.");
      })
      .catch(() => {
        if (alive) setLoadError("Couldn't load your email settings.");
      });
    return () => {
      alive = false;
    };
  }, []);

  async function toggle() {
    if (!settings || saving) return;
    const next = !settings.digest;
    setSaving(true);
    setSaveError(null);
    setSettings({ ...settings, digest: next });
    const r = await fetch("/api/notifications/settings", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ digest: next }),
    }).catch(() => null);
    const d = await readJson<{ digest: boolean }>(r);
    if (r?.ok && d) setSettings((s) => (s ? { ...s, digest: d.digest } : s));
    else {
      setSettings((s) => (s ? { ...s, digest: !next } : s));
      setSaveError(d?.error ?? "Couldn't save. Try again.");
    }
    setSaving(false);
  }

  async function loadPreview() {
    setPreviewing(true);
    setPreviewError(null);
    const r = await fetch("/api/notifications/preview", { cache: "no-store" }).catch(() => null);
    const d = await readJson<Preview>(r);
    if (r?.ok && d) setPreview(d);
    else setPreviewError(d?.error ?? "Couldn't build the preview.");
    setPreviewing(false);
  }

  async function sendTest() {
    setTesting(true);
    setTestMessage(null);
    const r = await fetch("/api/notifications/test", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    }).catch(() => null);
    const d = await readJson<{ to: string }>(r);
    setTestMessage(
      r?.ok && d ? { ok: true, text: `Sent to ${d.to}. It can take a minute to arrive.` } : { ok: false, text: d?.error ?? "Couldn't send the test email." }
    );
    setTesting(false);
  }

  const on = settings?.digest === true;
  const ready = settings?.emailReady === true;

  return (
    <Card title="Daily email" description="One email a day with what needs you, only on days something does.">
      {loadError ? (
        <p className="text-sm text-red-600">{loadError}</p>
      ) : !settings ? (
        <p className="text-sm text-zinc-500">Loading…</p>
      ) : (
        <div className="space-y-4">
          {settings.setup === "missing" ? (
            <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">
              The daily email needs its database tables: run supabase/migrations/20261018_notifications.sql in Supabase.
            </p>
          ) : (
            <div className="flex items-start gap-3">
              <button
                type="button"
                role="switch"
                aria-checked={on}
                aria-labelledby="daily-email-label"
                onClick={toggle}
                disabled={saving}
                className={`relative mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-green-500 focus-visible:ring-offset-2 disabled:opacity-60 ${
                  on ? "bg-green-600" : "bg-zinc-300"
                }`}
              >
                <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${on ? "translate-x-5" : "translate-x-0.5"}`} />
              </button>
              <div className="min-w-0">
                <p id="daily-email-label" className="text-sm font-medium text-zinc-900">
                  {on ? "Daily email is on" : "Daily email is off"}
                </p>
                <p className="mt-0.5 break-words text-sm text-zinc-500">
                  Sent to {email} around 12:00 UTC (7am in New York in winter, 8am in summer) on days something needs you: drafts
                  waiting for your approval, your drafts sent back or ready to post, new alerts from the Anomalies tab for the
                  clients you see and, for admins, connections to fix.
                  {settings.lastSent ? ` The last one went out on ${shortDate(settings.lastSent)}.` : ""}
                </p>
                {saveError && <p className="mt-1 text-sm text-red-600">{saveError}</p>}
              </div>
            </div>
          )}

          {!ready && (
            <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">
              Email isn&apos;t set up for this app yet (RESEND_API_KEY and EMAIL_FROM in Vercel), so nothing is sent for now. The
              preview still shows what it would say.
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={loadPreview} disabled={previewing} className={secondary}>
              <Eye size={16} />
              {previewing ? "Building the preview…" : preview ? "Refresh the preview" : "Preview today's email"}
            </button>
            {ready && (
              <button type="button" onClick={sendTest} disabled={testing} className={secondary}>
                <Send size={16} />
                {testing ? "Sending…" : "Send it to me now"}
              </button>
            )}
          </div>
          {previewing && <p className="text-sm text-zinc-500">This checks each of your clients like the Anomalies tab, so it can take a few seconds.</p>}
          {previewError && <p className="text-sm text-red-600">{previewError}</p>}
          {testMessage && <p className={`text-sm ${testMessage.ok ? "text-green-700" : "text-red-600"}`}>{testMessage.text}</p>}

          {preview && (
            <div className="space-y-2">
              <p className="break-words text-sm text-zinc-900">
                <span className="font-medium">Subject:</span> {preview.subject}
              </p>
              <p className="text-sm text-zinc-500">
                {preview.worthSending
                  ? "Something needs you, so this would go out today."
                  : "Nothing new needs you right now, so no email would go out today. This is how one looks."}
                {preview.unchecked > 0 &&
                  ` ${preview.unchecked === 1 ? "1 client" : `${preview.unchecked} clients`} couldn't be checked in time, so their alerts are missing here.`}
              </p>
              <iframe
                title="Preview of today's email"
                srcDoc={preview.html}
                sandbox="allow-popups allow-popups-to-escape-sandbox"
                className="h-[640px] w-full rounded-lg border border-zinc-200 bg-zinc-100"
              />
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
