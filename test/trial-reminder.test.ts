import { beforeEach, describe, expect, it, vi } from "vitest";
import { endsAtLabel, reminderDue, trialReminderEmail } from "@/lib/trial-reminder";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2027-01-10T15:00:00Z");
const inDays = (d: number) => new Date(NOW + d * DAY).toISOString();

describe("reminderDue", () => {
  it("is due in the last week and on the last day, and not in between, before or after", () => {
    expect(reminderDue(inDays(7.1), NOW)).toBeNull();
    expect(reminderDue(inDays(7), NOW)).toBe("week");
    expect(reminderDue(inDays(2.1), NOW)).toBe("week");
    expect(reminderDue(inDays(2), NOW)).toBeNull();
    expect(reminderDue(inDays(1.1), NOW)).toBeNull();
    expect(reminderDue(inDays(1), NOW)).toBe("last_day");
    expect(reminderDue(inDays(0), NOW)).toBeNull();
    expect(reminderDue(inDays(-1), NOW)).toBeNull();
    expect(reminderDue("not a date", NOW)).toBeNull();
  });

  it("gives every trial each reminder exactly once from a daily run", () => {
    for (let hour = 0; hour < 24; hour++) {
      const end = new Date(NOW + 30 * DAY + hour * 3_600_000).toISOString();
      const kinds = new Set<string>();
      for (let day = 0; day <= 32; day++) {
        const kind = reminderDue(end, NOW + day * DAY);
        if (kind) kinds.add(kind);
      }
      expect([...kinds]).toEqual(["week", "last_day"]);
    }
  });
});

describe("trialReminderEmail", () => {
  it("says when it ends in our time zone, winter and summer", () => {
    expect(endsAtLabel("2027-01-17T02:14:00Z")).toBe("Saturday, January 16, 2027 at 8:14 PM CST");
    expect(endsAtLabel("2027-07-17T02:14:00Z")).toBe("Friday, July 16, 2027 at 9:14 PM CDT");
  });

  it("says what happens, the prices and where to pay, the same in both versions", () => {
    for (const kind of ["week", "last_day"] as const) {
      const end = inDays(kind === "week" ? 6.5 : 0.5);
      const m = trialReminderEmail(kind, end, NOW, "https://app.example.com/");
      expect(m.subject).toBe(kind === "week" ? "Your VizionIQ free trial ends in 7 days" : "Your VizionIQ free trial ends within 24 hours");
      for (const body of [m.html, m.text]) {
        expect(body).toContain("https://app.example.com/account/billing");
        expect(body).toContain("https://vizionality.com/book-a-demo");
        expect(body).toContain("$50 a month, or $500 a year");
        expect(body).toContain("$150 a month, or $1,500 a year");
        expect(body).toContain(endsAtLabel(end));
        expect(body).not.toMatch(/[\u2013\u2014]/);
      }
    }
  });
});

// The job, with a pretend database, email service and plan lookup: nothing here can reach a real one.
type Row = { user_id: string; trial_ends_at: string; kind: string; status: string };
const db = vi.hoisted(() => ({ users: [] as Record<string, unknown>[], members: [] as string[], sent: [] as Row[], missing: false }));
const sendEmail = vi.hoisted(() => vi.fn());
const ready = vi.hoisted(() => ({ email: true, billing: true }));

vi.mock("@/lib/email", () => ({ emailConfigured: () => ready.email, sendEmail }));
vi.mock("@/lib/stripe", () => ({ billingConfigured: () => ready.billing }));
vi.mock("@/lib/billing-store", () => ({
  getBilling: async (id: string) => {
    if (id === "broken") throw new Error("database down");
    if (id === "comped") return { comped: true, status: null };
    if (id === "paid") return { comped: false, status: "active" };
    return id === "looked" ? { comped: false, status: null } : null;
  },
}));
vi.mock("@/lib/google-accounts", () => ({
  getPlanInfo: async (id: string, createdAt: string) =>
    id === "business" ? { plan: "business", trial: null } : { plan: "trial", trial: { endsAt: new Date(Date.parse(createdAt) + 30 * DAY).toISOString() } },
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    auth: { admin: { listUsers: async () => ({ data: { users: db.users }, error: null }) } },
    from: (table: string) => {
      if (table === "user_plans") return { select: () => ({ eq: () => ({ limit: async () => ({ data: [], error: null }) }) }) };
      if (table === "team_members")
        return { select: () => ({ eq: (_: string, id: string) => ({ limit: async () => ({ data: db.members.includes(id) ? [{ id: 1 }] : [], error: null }) }) }) };
      const find = (m: Partial<Row>) => db.sent.filter((r) => Object.entries(m).every(([k, v]) => r[k as keyof Row] === v));
      return {
        upsert: (row: Row) => ({
          select: async () => {
            if (db.missing) return { data: null, error: { code: "PGRST205" } };
            if (find({ user_id: row.user_id, trial_ends_at: row.trial_ends_at, kind: row.kind }).length) return { data: [], error: null };
            db.sent.push({ ...row });
            return { data: [row], error: null };
          },
        }),
        update: (change: Partial<Row>) => ({
          match: (m: Partial<Row>) => {
            const hit = find(m).map((r) => Object.assign(r, { status: change.status }));
            return Object.assign(Promise.resolve({ error: null }), { select: async () => ({ data: hit, error: null }) });
          },
        }),
      };
    },
  }),
}));

const person = (id: string, daysLeft: number, more = {}) => ({
  id,
  email: `${id}@example.com`,
  email_confirmed_at: "2026-12-20T00:00:00Z",
  created_at: new Date(NOW - (30 - daysLeft) * DAY).toISOString(),
  ...more,
});

async function run(auth = "Bearer test-secret") {
  const { GET } = await import("@/app/api/cron/trial-reminders/route");
  const res = await GET(new Request("https://app.example.com/api/cron/trial-reminders", { headers: { authorization: auth } }));
  return { status: res.status, body: await res.json() };
}
const to = () => sendEmail.mock.calls.map(([m]) => m.to);

describe("the trial reminders job", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    vi.stubEnv("CRON_SECRET", "test-secret");
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    Object.assign(db, { users: [], members: [], sent: [], missing: false });
    Object.assign(ready, { email: true, billing: true });
    sendEmail.mockReset().mockResolvedValue({ ok: true, id: "m1" });
  });

  it("emails only owners whose trial is ending, soonest first", async () => {
    db.users = [
      person("week", 5),
      person("last", 0.5),
      person("looked", 6),
      person("early", 20),
      person("comped", 5),
      person("paid", 5),
      person("business", 5),
      person("member", 5),
      person("unconfirmed", 5, { email_confirmed_at: null }),
      person("broken", 5),
    ];
    db.members = ["member"];
    const { status, body } = await run();
    expect(status).toBe(200);
    expect(to()).toEqual(["last@example.com", "week@example.com", "looked@example.com"]);
    expect(body).toMatchObject({ due: 3, sent: 3, failed: 0, unchecked: 1 });
  });

  it("never sends the same reminder twice, and tries a failed one again", async () => {
    db.users = [person("week", 5)];
    sendEmail.mockResolvedValueOnce({ ok: false, error: "refused" });
    expect((await run()).body).toMatchObject({ sent: 0, failed: 1 });
    expect((await run()).body).toMatchObject({ sent: 1, failed: 0 });
    expect((await run()).body).toMatchObject({ sent: 0, sentEarlier: 1 });
    expect(sendEmail).toHaveBeenCalledTimes(2);
  });

  it("sends nothing without the secret, the table, email or billing", async () => {
    db.users = [person("week", 5)];
    expect((await run("Bearer wrong")).status).toBe(401);
    db.missing = true;
    expect((await run()).status).toBe(503);
    db.missing = false;
    ready.email = false;
    expect((await run()).body).toMatchObject({ emailReady: false });
    Object.assign(ready, { email: true, billing: false });
    expect((await run()).body).toMatchObject({ billingReady: false });
    expect(sendEmail).not.toHaveBeenCalled();
  });
});
