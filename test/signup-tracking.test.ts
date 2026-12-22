import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The sign-up conversion: sent once for a new account, never for a returning sign-in, a refresh or a team invite.
const NOW = Date.parse("2026-12-21T12:00:00Z");
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

type User = { id: string; email: string; created_at: string; app_metadata: object; user_metadata: Record<string, unknown> };
const state = vi.hoisted(() => ({
  user: null as unknown,
  cookies: {} as Record<string, string>,
  invites: [] as { email: string; invited_at: string }[],
  inviteError: null as { message: string } | null,
  plan: null as unknown,
}));

vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (n: string) => (n in state.cookies ? { value: state.cookies[n] } : undefined),
    has: (n: string) => n in state.cookies,
  }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: state.user } }) } }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: (_: string, email: string) => ({
          lte: (_c: string, at: string) => ({
            limit: async () => ({
              data: state.inviteError ? null : state.invites.filter((i) => i.email === email && i.invited_at <= at),
              error: state.inviteError,
            }),
          }),
        }),
      }),
    }),
  }),
}));
vi.mock("@/lib/google-accounts", () => ({
  getPlanInfo: async () => {
    if (state.plan instanceof Error) throw state.plan;
    return state.plan;
  },
}));

const TRIAL = { plan: "trial", trial: { endsAt: "2027-01-20T00:00:00Z", expired: false, daysLeft: 30 } };
const person = (over: Partial<User> = {}): User => ({
  id: "3f0c",
  email: "Pat@example.com",
  created_at: ago(2),
  app_metadata: { provider: "email" },
  user_metadata: {},
  ...over,
});

// What the welcome page does for this person: the conversion it sends, or where it goes without one.
async function openWelcome(user: User | null) {
  state.user = user;
  const { default: WelcomePage } = await import("@/app/(auth)/welcome/page");
  try {
    return ((await WelcomePage()) as { props: Record<string, unknown> }).props;
  } catch (e) {
    return (e as Error).message;
  }
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  Object.assign(state, { user: null, cookies: {}, invites: [], inviteError: null, plan: TRIAL });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("a new sign-up", () => {
  it("is reported for email and for Google, with nothing personal", async () => {
    expect(await openWelcome(person())).toEqual({ method: "email", userId: "3f0c", product: "vizioniq", trial: true });
    expect(await openWelcome(person({ app_metadata: { provider: "google" } }))).toMatchObject({ method: "google" });
  });

  it("says which product brought them: metadata for email, the cookie for Google", async () => {
    expect(await openWelcome(person({ user_metadata: { signup_product: "utm_builder" } }))).toMatchObject({ product: "utm_builder" });
    state.cookies = { signup_product: "utm_builder" };
    expect(await openWelcome(person({ app_metadata: { provider: "google" } }))).toMatchObject({ product: "utm_builder" });
    // An email account keeps its own answer, and an unknown value is never passed on.
    expect(await openWelcome(person({ user_metadata: { signup_product: "vizioniq" } }))).toMatchObject({ product: "vizioniq" });
    state.cookies = { signup_product: "pat@example.com" };
    expect(await openWelcome(person())).toMatchObject({ product: "vizioniq" });
  });

  it("says whether it started a trial", async () => {
    state.plan = { plan: "business", trial: null };
    expect(await openWelcome(person())).toMatchObject({ trial: false });
    state.plan = new Error("down");
    expect(await openWelcome(person())).toMatchObject({ trial: true });
  });
});

describe("everyone else", () => {
  const ON = "redirect:/auth/continue";

  it("isn't reported on a returning sign-in", async () => {
    expect(await openWelcome(person({ user_metadata: { signup_tracked: true } }))).toBe(ON);
    // Made before the flag existed, and opening /welcome by hand.
    expect(await openWelcome(person({ created_at: ago(31 * 24 * 60) }))).toBe(ON);
    state.cookies = { welcome_done: "1" };
    expect(await openWelcome(person())).toBe(ON);
    expect(await openWelcome(null)).toBe("redirect:/sign-in");
  });

  it("isn't reported when they were invited to a team", async () => {
    state.cookies = { welcome_next: "/invite/abc" };
    expect(await openWelcome(person())).toBe(ON);
    // The email confirmation link drops the invite's address, so the invite itself is looked up.
    state.cookies = {};
    state.invites = [{ email: "pat@example.com", invited_at: ago(60) }];
    expect(await openWelcome(person())).toBe(ON);
    state.invites = [{ email: "pat@example.com", invited_at: ago(1) }];
    expect(await openWelcome(person())).toMatchObject({ userId: "3f0c" });
  });

  it("still reports a sign-up when the invite check fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    state.inviteError = { message: "down" };
    expect(await openWelcome(person())).toMatchObject({ userId: "3f0c" });
  });
});

describe("the dataLayer event", () => {
  const EVENT = { method: "email", userId: "3f0c", product: "utm_builder", trial: true } as const;
  type Push = Record<string, unknown> & { eventCallback: () => void };

  async function load(pathname: string) {
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_GTM_ID", "GTM-TEST");
    vi.stubEnv("NEXT_PUBLIC_META_PIXEL_ID", "");
    const kept = new Map<string, string>();
    const win = {
      location: { pathname },
      localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v) },
      dataLayer: [] as Push[],
    };
    vi.stubGlobal("window", win);
    return { win, track: (await import("@/lib/analytics")).trackAccountCreated };
  }

  it("has exactly these fields", async () => {
    const { win, track } = await load("/welcome");
    void track(EVENT);
    expect(win.dataLayer).toEqual([
      {
        event: "account_created",
        method: "email",
        user_id: "3f0c",
        product: "utm_builder",
        trial: true,
        eventCallback: expect.any(Function),
        eventTimeout: 3000,
      },
    ]);
  });

  it("holds the redirect until GTM has answered, or 4 seconds", async () => {
    const { win, track } = await load("/welcome");
    let gone = false;
    void track(EVENT).then(() => (gone = true));
    await vi.advanceTimersByTimeAsync(2000);
    expect(gone).toBe(false);
    win.dataLayer[0].eventCallback();
    await vi.advanceTimersByTimeAsync(700);
    expect(gone).toBe(true);

    const blocked = await load("/welcome");
    gone = false;
    void blocked.track(EVENT).then(() => (gone = true));
    await vi.advanceTimersByTimeAsync(3900);
    expect(gone).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(gone).toBe(true);
  });

  it("isn't sent again after a refresh, but is if GTM never got it", async () => {
    const { win, track } = await load("/welcome");
    void track(EVENT);
    void track(EVENT);
    expect(win.dataLayer).toHaveLength(2);
    win.dataLayer[1].eventCallback();
    await track(EVENT);
    expect(win.dataLayer).toHaveLength(2);
    // Another account in the same browser is its own sign-up.
    void track({ ...EVENT, userId: "9a1b" });
    expect(win.dataLayer).toHaveLength(3);
  });

  it("is never sent from the app or the sign-up form", async () => {
    for (const path of ["/dashboard", "/sign-up"]) {
      const { win, track } = await load(path);
      await track(EVENT);
      expect(win.dataLayer).toHaveLength(0);
    }
  });
});
