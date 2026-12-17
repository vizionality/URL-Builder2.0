"use client";

import { useEffect, useState } from "react";
import { atLeast, type Role } from "@/lib/roles";
import type { Plan } from "@/lib/plans";
import type { TrialState } from "@/lib/trial";
import { tierOf, type Tier } from "@/lib/tiers";

export type Me = {
  role: Role;
  clients: string[] | null;
  ownerEmail: string | null;
  email: string;
  plan: Plan;
  // Set for a trial account: when it ends and whether it has (lib/trial.ts).
  trial?: TrialState | null;
  canApproveContent?: boolean;
};

// The signed-in person's role, fetched once per page load (for hiding UI they
// can't use; the server enforces it regardless).
let cached: Promise<Me | null> | null = null;

// Whether the person's role is at least `min`: false until the role has
// loaded (and if it couldn't be), so a button they can't use never shows.
export function hasRole(me: Me | null, min: Role): boolean {
  return me != null && atLeast(me.role, min);
}

// The trial, when the account is one (null until the person has loaded, and for any other plan).
export function trialOf(me: Me | null): TrialState | null {
  return me?.plan === "trial" ? (me.trial ?? { endsAt: "", expired: true, daysLeft: 0 }) : null;
}

// What the account's plan opens (lib/tiers.ts). Before the person has loaded, everything: the server enforces it.
export function tierOfMe(me: Me | null): Tier {
  return me ? tierOf(me.plan, trialOf(me)) : "full";
}

export function useMe(): Me | null {
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => {
    cached ??= fetch("/api/me")
      .then((r) => (r.ok ? (r.json() as Promise<Me>) : null))
      .catch(() => null)
      .then((m) => {
        // Not loaded: the next page that asks tries again.
        if (!m) cached = null;
        return m;
      });
    let alive = true;
    cached.then((m) => alive && setMe(m));
    return () => {
      alive = false;
    };
  }, []);
  return me;
}
