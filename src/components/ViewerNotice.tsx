"use client";

import { Eye } from "lucide-react";
import { useMe } from "@/lib/use-me";
import { atLeast } from "@/lib/roles";

// The builder pages are hidden from viewers in the sidebar. A viewer who opens
// one from a link can still look around and copy, but the account refuses
// their saves, so this says so up front.
export function ViewerNotice() {
  const me = useMe();
  if (!me || atLeast(me.role, "analyst")) return null;
  return (
    <p
      role="status"
      className="mb-4 flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800"
    >
      <Eye className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <span>
        You have view access, so changes on this page aren&apos;t saved for your team. Ask an admin for analyst
        access to make changes.
      </span>
    </p>
  );
}
