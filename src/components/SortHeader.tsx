"use client";

import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import type { TableSort } from "@/lib/table-sort";

// A table heading that sorts the table when clicked (highest first, then lowest).
export function SortHeader<K extends string>({
  label,
  sortKey,
  sort,
  onSort,
  className,
  right,
}: {
  label: React.ReactNode;
  sortKey: K;
  sort: TableSort<K>;
  onSort: (key: K) => void;
  className: string;
  right?: boolean;
}) {
  const active = sort?.key === sortKey;
  const Icon = !active ? ArrowUpDown : sort.dir === "desc" ? ArrowDown : ArrowUp;
  return (
    <th className={className} aria-sort={active ? (sort.dir === "desc" ? "descending" : "ascending") : "none"}>
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={`inline-flex items-center gap-1 hover:text-zinc-900 ${right ? "flex-row-reverse" : ""} ${active ? "text-zinc-900" : ""}`}
        title={active && sort.dir === "desc" ? "Sorted highest first. Click for lowest first." : "Sort highest first"}
      >
        {label}
        <Icon size={12} aria-hidden className={active ? "" : "text-zinc-300"} />
      </button>
    </th>
  );
}
