"use client";

import { useSyncExternalStore } from "react";

const noSubscribe = () => () => {};

// False in the server HTML and while the page hydrates, then true. For what
// only the browser knows: its "today" and its time zone, which the server
// (UTC) can't, so dates and times it renders would not match.
export function useInBrowser(): boolean {
  return useSyncExternalStore(
    noSubscribe,
    () => true,
    () => false
  );
}
