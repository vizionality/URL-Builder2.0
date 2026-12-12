"use client";

import { useEffect, useState } from "react";
import { atLeast, type Role } from "@/lib/roles";

export type Me = {
  role: Role;
  clients: string[] | null;
  ownerEmail: string | null;
  email: string;
  plan: "business" | "agency";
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
