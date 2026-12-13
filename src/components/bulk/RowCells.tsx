"use client";

// Cells shared by the Bulk Builder's tables: a row's editable fields (Website
// URL, Source, Medium and Campaign from UTM Options, UTM Content) and a link
// with its copy button.
import { Check, Copy } from "lucide-react";
import { rowContent } from "@/lib/bulk-rows";
import type { BulkRow, UtmOptions } from "@/lib/types";

export const cellInputClass =
  "w-full min-w-32 rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-green-500 focus:outline-none focus:ring-1 focus:ring-green-500";

// A value since removed from UTM Options still shows, marked "(removed)".
function OptionSelect({ label, value, values, onChange }: { label: string; value: string; values: string[]; onChange: (value: string) => void }) {
  return (
    <select aria-label={label} className={cellInputClass} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Select…</option>
      {value && !values.includes(value) && <option value={value}>{value} (removed)</option>}
      {values.map((v) => (
        <option key={v} value={v}>
          {v}
        </option>
      ))}
    </select>
  );
}

export function RowInputCells({
  row,
  options,
  reused,
  onChange,
}: {
  row: BulkRow;
  options: UtmOptions;
  // Its UTM Content is a Content post's (lib/social-posts.ts reusesPostContent).
  reused: boolean;
  onChange: (patch: Partial<BulkRow>) => void;
}) {
  const noteId = `reuse-${row.id}`;
  return (
    <>
      <td className="px-2 py-3">
        <input
          className={cellInputClass}
          type="text"
          aria-label="Website URL"
          placeholder="https://example.com"
          value={row.baseUrl}
          onChange={(e) => onChange({ baseUrl: e.target.value })}
        />
      </td>
      <td className="px-2 py-3">
        <OptionSelect label="UTM Source" value={row.source} values={options.sources} onChange={(source) => onChange({ source })} />
      </td>
      <td className="px-2 py-3">
        <OptionSelect label="UTM Medium" value={row.medium} values={options.mediums} onChange={(medium) => onChange({ medium })} />
      </td>
      <td className="px-2 py-3">
        <OptionSelect label="UTM Campaign" value={row.campaign} values={options.campaigns} onChange={(campaign) => onChange({ campaign })} />
      </td>
      <td className="px-2 py-3">
        <input
          className={cellInputClass}
          type="text"
          aria-label="UTM Content"
          placeholder="Optional"
          value={rowContent(row)}
          onChange={(e) => onChange({ content: e.target.value })}
          aria-describedby={reused ? noteId : undefined}
        />
        {reused && (
          <p id={noteId} className="mt-1 max-w-52 text-[11px] leading-4 text-amber-700">
            A post in Content uses this UTM Content, so their results would mix.
          </p>
        )}
      </td>
    </>
  );
}

export function LinkCell({ url, copied, onCopy }: { url: string; copied: boolean; onCopy: () => void }) {
  return (
    <td className="px-2 py-3">
      <div className="flex items-start gap-2">
        <code className="min-w-48 flex-1 break-all rounded-md bg-zinc-100 px-2.5 py-1.5 font-mono text-xs text-zinc-600">{url || "-"}</code>
        <button
          type="button"
          onClick={onCopy}
          disabled={!url}
          aria-label="Copy URL"
          className="shrink-0 rounded-md border border-zinc-200 p-1.5 text-zinc-500 hover:bg-zinc-50 hover:text-zinc-700 disabled:opacity-40"
        >
          {copied ? <Check size={16} className="text-green-600" /> : <Copy size={16} />}
        </button>
      </div>
    </td>
  );
}
