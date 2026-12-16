"use client";

import { ORG_TYPES, SECTORS, type OrgProfile, type OrgType } from "@/lib/onboarding";

// The organization's types (one or more, with a main one) and sector: on the
// Onboarding page and as the Add client wizard's Organization step.
export function OrgProfileFields({ value, onChange, disabled = false }: { value: OrgProfile; onChange: (p: OrgProfile) => void; disabled?: boolean }) {
  const { types, main, sector } = value;
  const toggle = (id: OrgType) => {
    const next = types.includes(id) ? types.filter((t) => t !== id) : [...types, id];
    const nextMain = !next.includes(main as OrgType) ? (next[0] ?? null) : (main ?? id);
    onChange({ ...value, types: next, main: nextMain });
  };
  return (
    <fieldset disabled={disabled} className="space-y-2">
      <legend className="sr-only">Organization type</legend>
      {ORG_TYPES.map((t) => (
        <div key={t.id} className="flex flex-wrap items-center gap-3 rounded-md border border-zinc-200 px-3 py-2">
          <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2">
            <input type="checkbox" className="mt-1 accent-green-600" checked={types.includes(t.id)} onChange={() => toggle(t.id)} />
            <span>
              <span className="block text-sm font-medium text-zinc-900">{t.label}</span>
              <span className="block text-xs text-zinc-500">{t.text}</span>
            </span>
          </label>
          {types.includes(t.id) && types.length > 1 && (
            <label className="flex items-center gap-1.5 text-xs text-zinc-600">
              <input type="radio" name="main" className="accent-green-600" checked={main === t.id} onChange={() => onChange({ ...value, main: t.id })} />
              Main
            </label>
          )}
        </div>
      ))}
      <label className="block pt-2 text-sm font-medium text-zinc-900">
        Sector
        <select
          value={sector ?? ""}
          onChange={(e) => onChange({ ...value, sector: (e.target.value || null) as OrgProfile["sector"] })}
          className="mt-1 block w-full max-w-xs rounded-md border border-zinc-200 bg-white px-2 py-1.5 text-sm font-normal text-zinc-900 focus:border-green-500 focus:outline-none"
        >
          <option value="">Not set</option>
          {SECTORS.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
      </label>
    </fieldset>
  );
}
