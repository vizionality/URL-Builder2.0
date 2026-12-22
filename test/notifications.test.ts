import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Anomaly } from "@/lib/anomalies";
import type { AttentionDraft } from "@/lib/content";
import {
  DIGEST_HOUR_UTC,
  DIGEST_LIST_MAX,
  DIGEST_MAX_REPORTED,
  MIN_CHECK_MS,
  accountRecipients,
  alertKey,
  buildDigest,
  checkBudget,
  checkOrder,
  clientNameText,
  digestHtml,
  digestSubject,
  digestSummary,
  digestText,
  isUnsubscribeToken,
  longDate,
  mergeChecked,
  planApprovalKey,
  runOrder,
  unsubscribeLinks,
  type AccountRun,
  type ClientFindings,
  type DigestCounts,
  type DigestPlan,
  type DigestRecipient,
  type DigestReminder,
  type TeamRow,
} from "@/lib/notifications";
import { escapeHtml } from "@/lib/email-layout";

const ACME = { id: "c1", slug: "acme", name: "Acme" };
const BETA = { id: "c2", slug: "beta", name: "Beta Co" };

function alert(over: Partial<Anomaly> = {}): Anomaly {
  return {
    id: "ga4:sessions:down:2026-12-08",
    kind: "ga4_drop",
    source: "ga4",
    platform: "ga4",
    severity: "warning",
    status: "active",
    title: "Sessions dropped",
    detail: "Sessions average 1,240 a day over the last 7 days, 31% below the usual 1,800.",
    account: null,
    subject: "Sessions",
    figure: "1,240/day",
    figureNote: "vs 1,800 usual",
    startedOn: "2026-12-08",
    lastSeenOn: "2026-12-12",
    link: { kind: "metric", metric: "sessions" },
    ackable: true,
    acknowledgedAt: null,
    acknowledgedBy: null,
    ...over,
  };
}

function loginProblem(over: Partial<Anomaly> = {}): Anomaly {
  return alert({
    id: "connection_login:g1",
    kind: "connection_login",
    source: "connection",
    severity: "critical",
    title: "Google login needs reconnecting",
    detail: "Google stopped accepting the saved access for ga@example.com on Dec 9, so Google Analytics can't update for this client.",
    subject: "ga@example.com",
    figure: null,
    figureNote: null,
    link: { kind: "path", path: "/integrations/google-analytics", label: "Reconnect" },
    ackable: false,
    ...over,
  });
}

function draft(over: Partial<AttentionDraft> = {}): AttentionDraft {
  return {
    id: "d1",
    clientId: "c1",
    status: "in_review",
    platform: "linkedin",
    topic: "Spring open house",
    submittedBy: "writer@example.com",
    submittedById: "u-writer",
    submittedAt: "2026-12-10T15:00:00Z",
    reviewedBy: null,
    reviewNote: null,
    approvedBy: null,
    ...over,
  };
}

const owner: DigestRecipient = { userId: "u-owner", email: "owner@example.com", role: "owner", clients: null, canApprove: true };
const writer: DigestRecipient = { userId: "u-writer", email: "writer@example.com", role: "analyst", clients: null, canApprove: false };
const links = { base: "https://app.example.com", unsubscribe: "https://app.example.com/unsubscribe?t=tok", today: "2026-12-13" };
const none: ReadonlySet<string> = new Set();
const zero: DigestCounts = {
  waiting: 0,
  changes: 0,
  ready: 0,
  planChanges: 0,
  planComments: 0,
  planApproved: 0,
  reminders: 0,
  fixes: 0,
  newAlerts: 0,
  openAlerts: 0,
};

function plan(over: Partial<DigestPlan> = {}): DigestPlan {
  return {
    id: "p1",
    clientId: "c1",
    title: "Tax Free Week 2026",
    status: "with_client",
    decision: null,
    decidedVersion: null,
    decidedBy: null,
    decidedAt: null,
    sentById: "u-writer",
    newComments: 0,
    ...over,
  };
}

function findings(acme: Anomaly[] | null = [], beta: Anomaly[] | null = []): ClientFindings[] {
  return [
    { client: ACME, anomalies: acme },
    { client: BETA, anomalies: beta },
  ];
}

describe("buildDigest: drafts", () => {
  const drafts = [
    draft({ id: "w1" }),
    draft({ id: "c-mine", status: "changes_requested", reviewedBy: "owner@example.com", reviewNote: "Shorten the opening" }),
    draft({ id: "r-mine", status: "approved", approvedBy: "owner@example.com" }),
    draft({ id: "c-other", status: "changes_requested", submittedById: "u-someone", submittedBy: "someone@example.com" }),
    draft({ id: "w-beta", clientId: "c2" }),
  ];

  it("gives approvers the drafts waiting for approval", () => {
    const d = buildDigest({ recipient: owner, findings: findings(), drafts, reported: none });
    expect(d.clients.map((c) => [c.client.slug, c.waiting.map((x) => x.id)])).toEqual([
      ["acme", ["w1"]],
      ["beta", ["w-beta"]],
    ]);
    expect(d.counts).toEqual({ ...zero, waiting: 2 });
    expect(d.worthSending).toBe(true);
  });

  it("gives writers their own drafts sent back or ready to post, not anyone else's", () => {
    const d = buildDigest({ recipient: writer, findings: findings(), drafts, reported: none });
    expect(d.clients).toHaveLength(1);
    expect(d.clients[0].changes.map((x) => x.id)).toEqual(["c-mine"]);
    expect(d.clients[0].ready.map((x) => x.id)).toEqual(["r-mine"]);
    expect(d.clients[0].waiting).toEqual([]);
  });

  it("gives a viewer who approves only the drafts waiting for approval", () => {
    const viewer: DigestRecipient = { userId: "u-writer", email: "v@example.com", role: "viewer", clients: null, canApprove: true };
    const d = buildDigest({ recipient: viewer, findings: findings(), drafts, reported: none });
    expect(d.counts).toEqual({ ...zero, waiting: 2 });
  });

  it("leaves out the clients a member can't see", () => {
    const member: DigestRecipient = { ...owner, userId: "u-member", role: "admin", clients: ["beta"] };
    const d = buildDigest({ recipient: member, findings: findings([alert()], null), drafts, reported: none });
    expect(d.clients.map((c) => c.client.slug)).toEqual(["beta"]);
    expect(d.counts.newAlerts).toBe(0);
    expect(d.unchecked).toEqual([BETA]);
  });
});

describe("buildDigest: alerts and connections", () => {
  it("lists active alerts nobody acknowledged, new ones apart from those an earlier email listed", () => {
    const listed = alert({ id: "ads_overspend:1:2:2026-12-01", source: "google_ads", title: "Spend above normal" });
    const list = [
      alert(),
      listed,
      alert({ id: "ga4:sessions:up:2026-11-01", status: "resolved" }),
      alert({ id: "ga4_tracking:x", acknowledgedAt: "2026-12-12T10:00:00Z" }),
    ];
    const reported = new Set([alertKey("acme", listed.id)]);
    const d = buildDigest({ recipient: writer, findings: findings(list), drafts: [], reported });
    expect(d.clients[0].newAlerts.map((a) => a.id)).toEqual(["ga4:sessions:down:2026-12-08"]);
    expect(d.clients[0].openAlerts).toBe(1);
    expect(d.counts).toEqual({ ...zero, newAlerts: 1, openAlerts: 1 });
    // Both are remembered, so the 30 days start again from today.
    expect(d.reported).toEqual(["acme|ga4:sessions:down:2026-12-08", "acme|ads_overspend:1:2:2026-12-01"]);
  });

  it("sends nothing when the only open alerts were already listed", () => {
    const reported = new Set([alertKey("acme", alert().id)]);
    const d = buildDigest({ recipient: owner, findings: findings([alert()]), drafts: [], reported });
    expect(d.worthSending).toBe(false);
    expect(d.clients).toEqual([]);
    expect(d.reported).toEqual(["acme|ga4:sessions:down:2026-12-08"]);
  });

  it("gives connections to fix to admins and the owner, every day, counting a shared login once", () => {
    const stale = loginProblem({ id: "connection_ads_stale:all", kind: "connection_ads_stale", title: "Google Ads data is out of date", subject: null, severity: "warning" });
    const f = findings([loginProblem(), stale], [loginProblem(), loginProblem({ id: "connection_login:g2", status: "resolved" })]);
    const d = buildDigest({ recipient: owner, findings: f, drafts: [], reported: new Set([alertKey("acme", "connection_login:g1")]) });
    expect(d.clients.map((c) => c.fixes.length)).toEqual([2, 1]);
    expect(d.counts.fixes).toBe(2);
    expect(d.worthSending).toBe(true);
    expect(d.reported).toEqual([]);
    expect(buildDigest({ recipient: writer, findings: f, drafts: [], reported: none }).worthSending).toBe(false);
  });

  it("names the clients whose checks didn't run", () => {
    const d = buildDigest({ recipient: owner, findings: findings(null, [alert()]), drafts: [], reported: none });
    expect(d.unchecked).toEqual([ACME]);
    expect(d.clients.map((c) => c.client.slug)).toEqual(["beta"]);
  });

  it("remembers at most the table's limit of alerts", () => {
    const many = Array.from({ length: DIGEST_MAX_REPORTED + 5 }, (_, i) => alert({ id: `ga4_tracking:${i}` }));
    expect(buildDigest({ recipient: owner, findings: findings(many), drafts: [], reported: none }).reported).toHaveLength(DIGEST_MAX_REPORTED);
  });
});

describe("buildDigest: campaign plans", () => {
  const sentBack = plan({ id: "back", status: "changes_requested", decision: "changes_requested", decidedVersion: 2, decidedBy: "Jo Client", decidedAt: "2026-12-11T16:00:00Z" });
  const approved = plan({ id: "ok", status: "approved", decision: "approved", decidedVersion: 3, decidedBy: "Jo Client", decidedAt: "2026-12-12T09:00:00Z" });
  const talking = plan({ id: "talk", newComments: 3 });

  it("tells the sender what the client answered, every day until it's dealt with", () => {
    const d = buildDigest({ recipient: writer, findings: findings(), drafts: [], plans: [sentBack, approved, talking], reported: none, today: "2026-12-13" });
    expect(d.clients[0].planChanges.map((p) => p.id)).toEqual(["back"]);
    expect(d.clients[0].planApproved.map((p) => p.id)).toEqual(["ok"]);
    expect(d.clients[0].planComments.map((p) => p.id)).toEqual(["talk"]);
    expect(d.counts).toEqual({ ...zero, planChanges: 1, planApproved: 1, planComments: 3 });
    expect(digestSubject(d)).toBe("Acme: 5 client answers on your plans");
    expect(d.reported).toEqual([planApprovalKey("acme", "ok", 3)]);
  });

  it("lists an approval once, and only while it's recent", () => {
    const remembered = new Set([planApprovalKey("acme", "ok", 3)]);
    const again = buildDigest({ recipient: writer, findings: findings(), drafts: [], plans: [approved], reported: remembered, today: "2026-12-13" });
    expect(again.worthSending).toBe(false);
    expect(again.reported).toEqual([planApprovalKey("acme", "ok", 3)]);
    // A new version approved is news again.
    const next = buildDigest({ recipient: writer, findings: findings(), drafts: [], plans: [{ ...approved, decidedVersion: 4 }], reported: remembered, today: "2026-12-13" });
    expect(next.counts.planApproved).toBe(1);
    const old = buildDigest({ recipient: writer, findings: findings(), drafts: [], plans: [approved], reported: none, today: "2027-02-01" });
    expect(old.worthSending).toBe(false);
  });

  it("only tells the person who sent the plan, if they can still edit and see the client", () => {
    expect(buildDigest({ recipient: owner, findings: findings(), drafts: [], plans: [sentBack], reported: none }).worthSending).toBe(false);
    const viewer: DigestRecipient = { ...writer, role: "viewer" };
    expect(buildDigest({ recipient: viewer, findings: findings(), drafts: [], plans: [sentBack], reported: none }).worthSending).toBe(false);
    const limited: DigestRecipient = { ...writer, clients: ["beta"] };
    expect(buildDigest({ recipient: limited, findings: findings(), drafts: [], plans: [sentBack], reported: none }).worthSending).toBe(false);
    // A plan moved to Changes requested by hand still needs its sender.
    const byHand = buildDigest({ recipient: writer, findings: findings(), drafts: [], plans: [plan({ status: "changes_requested" })], reported: none });
    expect(digestSubject(byHand)).toBe("Acme: 1 plan sent back by the client");
  });

  it("writes each kind with a link to the plan's review", () => {
    const d = buildDigest({ recipient: writer, findings: findings(), drafts: [], plans: [sentBack, approved, talking], reported: none, today: "2026-12-13" });
    const text = digestText(d, links);
    expect(text).toContain(
      "Plans sent back by the client (1)\n- Tax Free Week 2026\n  Changes asked for on version 2 by \"Jo Client\" (client) on Dec 11\n  https://app.example.com/c/acme/campaign-plans/back?tab=review"
    );
    expect(text).toContain("Client comments to answer (3)\n- Tax Free Week 2026\n  3 comments wait for you");
    expect(text).toContain("Approved by the client (1)\n- Tax Free Week 2026\n  Version 3 approved by \"Jo Client\" (client) on Dec 12. Set it up, then mark it Live.");
    expect(digestHtml(d, links)).toContain(">Open Campaign Plans</a>");
    expect(digestSubject(buildDigest({ recipient: writer, findings: findings(), drafts: [], plans: [talking], reported: none }))).toBe("Acme: 3 client comments to answer");
    expect(digestSubject(buildDigest({ recipient: writer, findings: findings(), drafts: [], plans: [approved], reported: none }))).toBe("Acme: 1 plan approved by the client");
  });
});

describe("buildDigest: parts that couldn't be read", () => {
  const viewer: DigestRecipient = { ...writer, userId: "u-viewer", role: "viewer" };
  const approved = plan({ id: "ok", status: "approved", decision: "approved", decidedVersion: 3, decidedBy: "Jo Client", decidedAt: "2026-12-12T09:00:00Z" });
  const reminder: DigestReminder = { key: "on:g1", date: "2026-12-13", text: "Turn on Search", late: 0, planId: "p1", clientId: "c1", plan: "Tax Free Week" };

  it("says what's left out to the people who'd hear about it", () => {
    const drafts = { findings: findings(), drafts: [], reported: none, missing: ["drafts" as const] };
    expect(buildDigest({ recipient: owner, ...drafts }).leftOut).toEqual(["drafts"]);
    expect(buildDigest({ recipient: writer, ...drafts }).leftOut).toEqual(["drafts"]);
    expect(buildDigest({ recipient: viewer, ...drafts }).leftOut).toEqual([]);
    expect(buildDigest({ recipient: { ...viewer, canApprove: true }, ...drafts }).leftOut).toEqual(["drafts"]);
    const plans = { findings: findings(), drafts: [], reported: none, missing: ["plans" as const, "reminders" as const] };
    expect(buildDigest({ recipient: writer, ...plans }).leftOut).toEqual(["plans", "reminders"]);
    expect(buildDigest({ recipient: viewer, ...plans }).leftOut).toEqual([]);
    expect(buildDigest({ recipient: owner, findings: findings(), drafts: [], reported: none }).leftOut).toEqual([]);
  });

  it("without the earlier emails, keeps new alerts and approvals for another day and lists the rest", () => {
    const d = buildDigest({
      recipient: writer,
      findings: findings([alert(), loginProblem()]),
      drafts: [draft({ status: "approved" })],
      plans: [approved, plan({ id: "talk", newComments: 2 })],
      reminders: [reminder],
      reported: none,
      today: "2026-12-13",
      missing: ["history"],
    });
    expect(d.counts).toEqual({ ...zero, ready: 1, planComments: 2, reminders: 1 });
    expect(d.reported).toEqual([]);
    expect(d.leftOut).toEqual(["alerts", "approvals"]);
    // Connections to fix don't depend on what earlier emails listed.
    const admin = buildDigest({ recipient: owner, findings: findings([alert(), loginProblem()]), drafts: [], reported: none, missing: ["history"] });
    expect(admin.counts).toEqual({ ...zero, fixes: 1 });
    expect(buildDigest({ recipient: viewer, findings: findings([alert()]), drafts: [], reported: none, missing: ["history"] }).leftOut).toEqual(["alerts"]);
    expect(buildDigest({ recipient: writer, findings: findings(), drafts: [], reported: none, missing: ["plans", "history"] }).leftOut).toEqual([
      "plans",
      "alerts",
    ]);
  });

  it("says so at the end of the email", () => {
    const d = buildDigest({ recipient: writer, findings: findings(null), drafts: [draft({ status: "approved" })], reported: none, missing: ["drafts", "reminders"] });
    const line = "This email leaves out Content drafts and launch reminders: they couldn't be loaded today. The app shows them.";
    const text = digestText(d, links);
    expect(text).toContain(`Alerts couldn't be checked today for Acme. The Anomalies tab checks them when it opens.\n\n${line}`);
    expect(digestHtml(d, links)).toContain(`>${escapeHtml(line)}</td>`);
    const one = buildDigest({ recipient: writer, findings: findings(), drafts: [draft({ status: "approved" })], reported: none, missing: ["history"] });
    expect(digestText(one, links)).toContain("This email leaves out new alerts and client approvals: they couldn't be loaded today.");
    expect(digestText(buildDigest({ recipient: writer, findings: findings(), drafts: [draft({ status: "approved" })], reported: none }), links)).not.toContain("leaves out");
  });
});

describe("the daily run", () => {
  const account = (ownerId: string, ...clients: string[]) => ({ ownerId, clients: clients.map((id) => ({ id })) });
  const run = (reachedOn: string | null, checked: Record<string, string> = {}): AccountRun => ({ reachedOn, checked });

  it("takes the accounts not dealt with today, the one that waited longest first", () => {
    const accounts = [account("a", "a1"), account("b", "b1"), account("c", "c1"), account("d", "d1"), account("e", "e1", "e2")];
    const runs = new Map<string, AccountRun>([
      ["a", run("2026-12-13", { a1: "2026-12-13T12:00:05Z" })],
      ["b", run("2026-12-14")],
      ["c", run("2026-12-12", { c1: "2026-12-13T12:00:09Z" })],
      // Reached yesterday, but one of its clients' checks was cut short.
      ["e", run("2026-12-13", { e1: "2026-12-13T12:00:20Z" })],
    ]);
    expect(runOrder(accounts, runs, "2026-12-14").map((a) => a.ownerId)).toEqual(["d", "c", "e", "a"]);
    expect(runOrder(accounts, new Map(), "2026-12-14").map((a) => a.ownerId)).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("gives each account its share of the checks' time by its clients", () => {
    expect(checkBudget(30_000, 2, 6)).toBe(10_000);
    expect(checkBudget(30_000, 1, 30)).toBe(MIN_CHECK_MS);
    expect(checkBudget(5_000, 1, 30)).toBe(5_000);
    expect(checkBudget(30_000, 4, 4)).toBe(30_000);
    expect(checkBudget(30_000, 4, 1)).toBe(30_000);
    expect(checkBudget(0, 3, 9)).toBe(0);
    expect(checkBudget(-200, 3, 9)).toBe(0);
    expect(checkBudget(30_000, 0, 9)).toBe(0);
  });

  it("checks the clients never checked first, then the one checked longest ago", () => {
    const checked = { c1: "2026-12-13T12:00:10Z", c2: "2026-12-12T12:00:10Z", c4: "2026-12-13T12:00:02Z" };
    expect(checkOrder(["c1", "c2", "c3", "c4", "c5"], checked)).toEqual([2, 4, 1, 3, 0]);
    expect(checkOrder([], checked)).toEqual([]);
  });

  it("remembers when each client's checks finished, for the clients still in the account", () => {
    const before = { c1: "2026-12-12T12:00:00Z", c2: "2026-12-12T12:00:01Z", gone: "2026-12-01T12:00:00Z" };
    expect(mergeChecked(before, ["c1", "c2", "c3", "c4"], ["c2", "c3"], "2026-12-14T12:00:30Z")).toEqual({
      c1: "2026-12-12T12:00:00Z",
      c2: "2026-12-14T12:00:30Z",
      c3: "2026-12-14T12:00:30Z",
    });
  });
});

describe("clientNameText", () => {
  it("quotes the name the client typed and marks it as theirs", () => {
    expect(clientNameText("Jo Client")).toBe('"Jo Client" (client)');
    expect(clientNameText("  J.R.  Smith ")).toBe('"J.R. Smith" (client)');
    expect(clientNameText("Zoë Brontë")).toBe('"Zoë Brontë" (client)');
  });

  it("says the client for no name, or one that reads like a link or an address", () => {
    expect(clientNameText(null)).toBe("the client");
    expect(clientNameText("   ")).toBe("the client");
    for (const name of ["acme.com", "Go to www.example.org now", "billing@acme.com", "https://evil.example", "evil\u3002com", "Visit bit.ly", "x.co"]) {
      expect(clientNameText(name)).toBe("the client");
    }
  });

  it("cuts a long name down", () => {
    expect(clientNameText("A".repeat(100))).toBe(`"${"A".repeat(57)}..." (client)`);
  });
});

describe("buildDigest: launch reminders", () => {
  const reminder = (over: Partial<DigestReminder> = {}): DigestReminder => ({
    key: "on:g1",
    date: "2026-12-13",
    text: "Turn on Garage_TaxFreeWeek_MA_Search",
    late: 0,
    planId: "p1",
    clientId: "c1",
    plan: "Tax Free Week 2026",
    ...over,
  });
  const due = [
    reminder(),
    reminder({ key: "off:m1", date: "2026-12-11", text: "Pause Holiday_ItsTime_2026", late: 2 }),
    reminder({ key: "own:abc", clientId: "c2", planId: "p2", plan: "Spring", text: "Send the client the launch note" }),
  ];

  it("gives every analyst and admin who sees the client the reminders due, whoever sent the plan", () => {
    const d = buildDigest({ recipient: owner, findings: findings(), drafts: [], reminders: due, reported: none, today: "2026-12-13" });
    expect(d.clients.map((c) => [c.client.slug, c.reminders.map((m) => m.key)])).toEqual([
      ["acme", ["on:g1", "off:m1"]],
      ["beta", ["own:abc"]],
    ]);
    expect(d.counts).toEqual({ ...zero, reminders: 3 });
    expect(digestSubject(d)).toBe("3 launch reminders due");
    expect(buildDigest({ recipient: writer, findings: findings(), drafts: [], reminders: due, reported: none }).counts.reminders).toBe(3);
    const viewer: DigestRecipient = { ...writer, role: "viewer" };
    expect(buildDigest({ recipient: viewer, findings: findings(), drafts: [], reminders: due, reported: none }).worthSending).toBe(false);
    const limited: DigestRecipient = { ...writer, clients: ["beta"] };
    expect(digestSubject(buildDigest({ recipient: limited, findings: findings(), drafts: [], reminders: due, reported: none }))).toBe("Beta Co: 1 launch reminder due");
  });

  it("lists each with its plan, when it was due and a link to the plan's Launch tab", () => {
    const d = buildDigest({ recipient: writer, findings: findings(), drafts: [], reminders: due.slice(0, 2), reported: none });
    const text = digestText(d, links);
    expect(text).toContain(
      "Launch reminders (2)\n- Turn on Garage_TaxFreeWeek_MA_Search\n  Tax Free Week 2026 · Due today\n  https://app.example.com/c/acme/campaign-plans/p1?tab=launch"
    );
    expect(text).toContain("- Pause Holiday_ItsTime_2026\n  Tax Free Week 2026 · Due Dec 11, 2 days late");
    expect(digestHtml(d, links)).toContain(">Open Campaign Plans</a>");
    const both = buildDigest({ recipient: writer, findings: findings([alert()]), drafts: [draft({ status: "approved", submittedById: "u-writer" })], reminders: due.slice(0, 1), reported: none });
    expect(digestSubject(both)).toBe("Acme: 1 draft ready to post, 1 launch reminder due and 1 new alert");
  });
});

describe("digestSubject", () => {
  it("counts each kind, singular and plural", () => {
    const d = buildDigest({ recipient: owner, findings: findings([alert()]), drafts: [draft()], reported: none });
    expect(digestSubject(d)).toBe("Acme: 1 draft needs your approval and 1 new alert");
  });

  it("drops the client's name when several have news, and adds up drafts that need the person in different ways", () => {
    const d = buildDigest({
      recipient: { ...owner, userId: "u-writer" },
      findings: findings([alert(), loginProblem()], [alert({ id: "ga4_tracking:x" })]),
      drafts: [draft(), draft({ id: "d2" }), draft({ id: "d3", status: "approved" })],
      reported: none,
    });
    expect(d.counts).toEqual({ ...zero, waiting: 2, ready: 1, fixes: 1, newAlerts: 2 });
    expect(digestSubject(d)).toBe("3 drafts need you, 1 connection to fix and 2 new alerts");
  });

  it("reads well with three kinds and with none", () => {
    const d = buildDigest({ recipient: owner, findings: findings([alert(), alert({ id: "b" })], [loginProblem()]), drafts: [draft({ clientId: "c2" })], reported: none });
    expect(digestSummary(d)).toBe("1 draft needs your approval, 1 connection to fix and 2 new alerts");
    expect(digestSubject(buildDigest({ recipient: owner, findings: findings(), drafts: [], reported: none }))).toBe("Nothing needs you today");
    const back = buildDigest({ recipient: writer, findings: findings(), drafts: [draft({ status: "changes_requested" }), draft({ id: "d2", status: "changes_requested" })], reported: none });
    expect(digestSubject(back)).toBe("Acme: 2 drafts sent back to you");
  });
});

describe("digestText and digestHtml", () => {
  const drafts = [
    ...Array.from({ length: DIGEST_LIST_MAX + 2 }, (_, i) => draft({ id: `w${i}`, topic: `Topic ${i}` })),
    draft({ id: "mine", submittedById: "u-owner", submittedBy: "OWNER@example.com", topic: "My own post" }),
    draft({ id: "back", status: "changes_requested", submittedById: "u-owner", reviewedBy: "lee@example.com", reviewNote: "Shorten   the\nopening" }),
  ];
  const d = buildDigest({ recipient: owner, findings: findings([alert(), loginProblem()], null), drafts, reported: none });

  it("writes a plain-text version with a link for each item", () => {
    const text = digestText(d, links);
    expect(text).toContain("VizionIQ daily email for Sunday, December 13");
    expect(text).toContain("Waiting for your approval (8)");
    expect(text).toContain("- LinkedIn: Topic 0\n  Sent by writer@example.com on Dec 10\n  https://app.example.com/c/acme/content?draft=w0");
    expect(text).toContain("and 3 more: https://app.example.com/c/acme/content");
    expect(text).not.toContain("Topic 6");
    expect(text).toContain("Sent back to you (1)\n- LinkedIn: Spring open house\n  Changes requested by lee@example.com\n  \"Shorten the opening\"");
    expect(text).toContain("To fix (1)\n- Google login needs reconnecting: ga@example.com");
    expect(text).toContain("https://app.example.com/c/acme/integrations/google-analytics");
    expect(text).toContain("Google Analytics · Sessions · Since Dec 8");
    expect(text).toContain("1,240/day vs 1,800 usual. Sessions average 1,240 a day over the last 7 days, 31% below the usual 1,800.\nSee the alerts");
    expect(text).toContain("See the alerts: https://app.example.com/c/acme/measurement/signals?view=anomalies");
    expect(text).toContain("Alerts couldn't be checked today for Beta Co.");
    expect(text).toContain("Unsubscribe: https://app.example.com/unsubscribe?t=tok");
    expect(digestText(d, { ...links, unsubscribe: null })).not.toContain("Unsubscribe");
  });

  it("says you for the person's own drafts", () => {
    const own = buildDigest({ recipient: owner, findings: findings(), drafts: drafts.slice(-2), reported: none });
    expect(digestText(own, links)).toContain("- LinkedIn: My own post\n  Sent by you on Dec 10");
  });

  it("escapes what people typed and opens links in a new tab", () => {
    const risky = buildDigest({
      recipient: owner,
      findings: [{ client: { ...ACME, name: "Smith & Sons" }, anomalies: [] }],
      drafts: [draft({ topic: '<script>alert("x")</script>' })],
      reported: none,
    });
    const html = digestHtml(risky, links);
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
    expect(html).toContain("Smith &amp; Sons");
    expect(html).toContain('href="https://app.example.com/c/acme/content?draft=d1" target="_blank"');
    expect(html).toContain('href="https://app.example.com/unsubscribe?t=tok"');
    expect(html).toContain("<title>Smith &amp; Sons: 1 draft needs your approval</title>");
  });

  it("marks alerts by how serious they are", () => {
    const html = digestHtml(d, links);
    expect(html).toContain("border-left:4px solid #e11d48"); // the login to reconnect
    expect(html).toContain("border-left:4px solid #d97706"); // the drop
    expect(html).toContain(">Drop</span>");
  });

  it("uses no em or en dashes", () => {
    for (const out of [digestText(d, links), digestHtml(d, links), digestSubject(d)]) expect(out).not.toMatch(/[\u2013\u2014]/);
  });
});

describe("accountRecipients", () => {
  const team: TeamRow[] = [
    { ownerId: "o1", userId: "m1", email: "admin@example.com", role: "admin", clients: null, canApproveContent: false },
    { ownerId: "o1", userId: "m2", email: "viewer@example.com", role: "viewer", clients: ["acme"], canApproveContent: true },
    { ownerId: "o1", userId: "m3", email: "analyst@example.com", role: "analyst", clients: null, canApproveContent: false },
    { ownerId: "o1", userId: "m4", email: "none@example.com", role: "analyst", clients: [], canApproveContent: false },
    { ownerId: "o1", userId: "m5", email: null, role: "analyst", clients: null, canApproveContent: false },
    { ownerId: "o1", userId: "m6", email: "odd@example.com", role: "owner", clients: null, canApproveContent: false },
    { ownerId: "o2", userId: "m7", email: "other@example.com", role: "admin", clients: null, canApproveContent: false },
  ];

  it("lists the owner and the members who can see a client, with what they may do", () => {
    expect(accountRecipients("o1", "owner@example.com", team, new Set(["m1", "m2", "m3", "m4", "m5", "m6", "m7"]))).toEqual([
      { userId: "o1", email: "owner@example.com", role: "owner", clients: null, canApprove: true },
      { userId: "m1", email: "admin@example.com", role: "admin", clients: null, canApprove: true },
      { userId: "m2", email: "viewer@example.com", role: "viewer", clients: ["acme"], canApprove: true },
      { userId: "m3", email: "analyst@example.com", role: "analyst", clients: null, canApprove: false },
    ]);
  });

  it("leaves out an owner who joined another account's team", () => {
    expect(accountRecipients("o1", "owner@example.com", [], new Set(["o1"]))).toEqual([]);
    expect(accountRecipients("o1", null, [], new Set())).toEqual([]);
  });
});

describe("unsubscribe links", () => {
  it("takes only uuid tokens", () => {
    expect(isUnsubscribeToken("3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b")).toBe(true);
    expect(isUnsubscribeToken("3F2B8C1E-9A4D-4E6F-8B7A-1C2D3E4F5A6B")).toBe(true);
    expect(isUnsubscribeToken("not-a-token")).toBe(false);
    expect(isUnsubscribeToken(undefined)).toBe(false);
  });

  it("points at the page that asks and the one-click address", () => {
    expect(unsubscribeLinks("https://app.example.com", "abc")).toEqual({
      page: "https://app.example.com/unsubscribe?t=abc",
      oneClick: "https://app.example.com/api/notifications/unsubscribe?t=abc",
    });
  });
});

describe("helpers", () => {
  it("formats the day and escapes HTML", () => {
    expect(longDate("2026-12-13")).toBe("Sunday, December 13");
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");
  });

  it("runs the daily email at DIGEST_HOUR_UTC", () => {
    const config = JSON.parse(readFileSync("vercel.json", "utf8")) as { crons: { path: string; schedule: string }[] };
    expect(config.crons.find((c) => c.path === "/api/cron/digest")?.schedule).toBe(`0 ${DIGEST_HOUR_UTC} * * *`);
  });
});
