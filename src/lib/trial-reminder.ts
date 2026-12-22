// The two emails before a free trial ends: a week before and on its last day. Pure (which one is due and what it says);
// unit-tested in test/trial-reminder.test.ts. lib/trial-reminder-store.ts finds who gets them and
// /api/cron/trial-reminders sends them.
import { a, BODY, button, emailPage, escapeHtml, INK, LINE, LINK } from "@/lib/email-layout";
import { priceLabel } from "@/lib/plans";
import { DEMO_URL, trialDaysLeft } from "@/lib/trial";

export type ReminderKind = "week" | "last_day";

const DAY_MS = 24 * 60 * 60 * 1000;

// The reminder due now for a trial that ends at `endsAt`. The cron runs once a day, so each is a window rather than a
// moment: a run that was missed or failed is made up the next day. The week's stops 2 days before the end, so nobody
// gets both a day apart.
export function reminderDue(endsAt: string, now: number): ReminderKind | null {
  const left = Date.parse(endsAt) - now;
  if (!(left > 0)) return null;
  if (left <= DAY_MS) return "last_day";
  return left > 2 * DAY_MS && left <= 7 * DAY_MS ? "week" : null;
}

// "Saturday, January 16, 2027 at 8:14 PM CST". We don't know the reader's time zone, so ours is named.
export function endsAtLabel(endsAt: string): string {
  const d = new Date(endsAt);
  const day = d.toLocaleDateString("en-US", { timeZone: "America/Chicago", weekday: "long", month: "long", day: "numeric", year: "numeric" });
  const time = d.toLocaleTimeString("en-US", { timeZone: "America/Chicago", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
  return `${day} at ${time}`;
}

const FOOTER = "You get this email because you started a VizionIQ free trial. It's about your account, so it comes even if the daily email is off.";

export type ReminderEmail = { subject: string; html: string; text: string };

export function trialReminderEmail(kind: ReminderKind, endsAt: string, now: number, siteUrl: string): ReminderEmail {
  const billing = `${siteUrl.replace(/\/+$/, "")}/account/billing`;
  const subject = kind === "last_day" ? "Your VizionIQ free trial ends within 24 hours" : `Your VizionIQ free trial ends in ${trialDaysLeft(endsAt, now)} days`;
  const ends = `Your trial ends on ${endsAtLabel(endsAt)}.`;
  const paragraphs = [
    "To keep using VizionIQ, pick a plan before then. If you don't, VizionIQ locks until you do. Everything you set up is kept: your dashboards, reports and settings.",
    "There's no card on file, so you won't be charged unless you subscribe.",
  ];
  const plans = (["essentials", "pro"] as const).map((id) => ({
    name: id === "essentials" ? "Essentials" : "Pro",
    price: `${priceLabel(id, "month")}, or ${priceLabel(id, "year")}`,
  }));
  const p = (html: string) => `<p style="margin:0 0 12px;font-size:14px;line-height:21px;color:${BODY};">${html}</p>`;
  const html = emailPage({
    title: subject,
    kicker: "Your free trial",
    heading: ends,
    rows: [
      `<tr><td style="padding:20px 24px;border-top:1px solid ${LINE};">${paragraphs.map((t) => p(escapeHtml(t))).join("")}${plans
        .map((x) => p(`<strong style="color:${INK};">${escapeHtml(x.name)}</strong>: ${escapeHtml(x.price)}`))
        .join("")}<div style="margin:16px 0 14px;">${button(billing, "See the plans")}</div>${p(
        `Not sure which one fits? ${a(DEMO_URL, "Book a demo", `color:${LINK};`)}.`
      )}</td></tr>`,
    ],
    footer: escapeHtml(FOOTER),
  });
  const text = [
    ends,
    "",
    ...paragraphs.flatMap((t) => [t, ""]),
    ...plans.map((x) => `${x.name}: ${x.price}`),
    "",
    `See the plans: ${billing}`,
    `Not sure which one fits? Book a demo: ${DEMO_URL}`,
    "",
    "--",
    FOOTER,
    "",
  ].join("\n");
  return { subject, html, text };
}
