import { FileSpreadsheet, HandHeart, LineChart, Megaphone } from "lucide-react";

// What VizionIQ reads from, for the landing pages: every donation platform and CRM it connects to (the platforms in
// lib/donations.ts, PLATFORM_INFO), CSV imports, and the analytics and ad accounts. "Works with", never "partners":
// these are connections through each platform's own API, not partnerships. Keep in step with PLATFORM_INFO: a
// platform added there is added here, with what it brings in and any limit worth knowing (`utms`).

const GROUPS = [
  {
    title: "Donation platforms",
    icon: HandHeart,
    items: [
      { name: "Givebutter", note: "Gifts, synced every night, matched to campaigns by their UTM tags." },
      { name: "Donorbox", note: "Gifts, synced every night, matched by UTM tags. Uses Donorbox's API add-on." },
      { name: "Bloomerang", note: "Gifts, synced every night, grouped by appeal, campaign or fund (it sends no UTM tags)." },
    ],
  },
  {
    title: "Advocacy CRMs and forms",
    icon: Megaphone,
    items: [
      { name: "Engaging Networks", note: "Petitions, letters, surveys and sign-ups, synced every night. Import older history." },
      { name: "EveryAction", note: "Online form submissions, synced every night, matched by UTM tags." },
      { name: "Action Network", note: "Forms, petitions, letters and surveys, synced every night, grouped by source code." },
    ],
  },
  {
    title: "Any other platform",
    icon: FileSpreadsheet,
    items: [{ name: "CSV import", note: "Gifts exported from any donation platform. VizionIQ guesses the columns, and you can change them." }],
  },
  {
    title: "Analytics and ads",
    icon: LineChart,
    items: [
      { name: "Google Analytics 4", note: "Traffic, channels, campaigns and key events." },
      { name: "Google Search Console", note: "The searches and pages that bring people in." },
      { name: "Google Ads and Ad Grants", note: "Spend and results, synced every night, with grant accounts checked." },
      { name: "Meta Ads", note: "Spend and results from Facebook and Instagram ads, synced every night." },
    ],
  },
];

export function Integrations({ title = "Works with the tools you already use" }: { title?: string }) {
  return (
    <section className="border-t border-zinc-200">
      <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
        <span className="inline-flex items-center rounded-full bg-green-50 px-3 py-1 text-xs font-medium text-green-700">
          Integrations
        </span>
        <h2 className="mt-4 max-w-2xl text-2xl font-bold tracking-tight text-zinc-900 sm:text-3xl">{title}</h2>
        <p className="mt-3 max-w-2xl text-zinc-600">
          Donation platforms and CRMs connect read-only, with each platform&apos;s own key. VizionIQ never changes a
          gift, a supporter or a form, and keeps donors and supporters as one-way codes, never names or emails.
        </p>
        <div className="mt-10 grid gap-6 md:grid-cols-2">
          {GROUPS.map((g) => (
            <div key={g.title} className="rounded-xl border border-zinc-200 bg-white p-6">
              <div className="flex items-center gap-3">
                <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-green-100 text-green-700">
                  <g.icon size={18} aria-hidden />
                </span>
                <h3 className="font-semibold text-zinc-900">{g.title}</h3>
              </div>
              <ul className="mt-4 space-y-3">
                {g.items.map((i) => (
                  <li key={i.name} className="text-sm">
                    <span className="font-medium text-zinc-900">{i.name}</span>
                    <span className="text-zinc-600">: {i.note}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
