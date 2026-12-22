import Link from "next/link";
import { BarChart3, CircleDollarSign, FileText, ShieldCheck, type LucideIcon } from "lucide-react";
import { LogoMark } from "@/components/brand/LogoMark";
import { ProductShot } from "@/components/marketing/ProductShot";
import { TrialActions, TrialButton } from "@/components/marketing/TrialActions";
import { SITE_NAME } from "@/lib/site";

// The short landing page for paid search ads (app/lp/small-business-marketing-software and
// app/lp/dental-marketing-dashboard), in the nonprofit reporting page's look. The free trial is the main action and
// a demo the second, so the header has only the trial button and the footer only Privacy and Terms. Every claim must
// be true of the app today, and the screens show an invented business, labelled as sample data.

const ICONS = { leads: BarChart3, cost: CircleDollarSign, report: FileText, privacy: ShieldCheck } satisfies Record<string, LucideIcon>;

type Shot = { src: string; width: number; height: number; alt: string };

export type TrialLandingContent = {
  /** The page's name on its trial_click and demo_click events. */
  page: string;
  label: string;
  title: string;
  intro: string;
  shot: Shot;
  benefitsTitle: string;
  benefits: { icon: keyof typeof ICONS; title: string; text: string }[];
  searches: { title: string; text: string; shot: Shot };
  steps: { title: string; text: string }[];
  faqs: { q: string; a: string }[];
  closing: { title: string; text: string };
};

const H2 = "text-2xl font-bold tracking-tight text-zinc-900 sm:text-3xl";

export function TrialLanding({ content: c }: { content: TrialLandingContent }) {
  const faqSchema = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: c.faqs.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
  };

  return (
    <div className="min-h-screen bg-zinc-50 text-zinc-900">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema) }} />

      <header className="sticky top-0 z-10 border-b border-zinc-200 bg-white/80 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-2.5 sm:px-6">
          {/* Not a link: the trial button is the header's only way on. */}
          <div className="flex items-center gap-3">
            <LogoMark className="h-9 w-9" />
            <p className="text-sm font-semibold leading-tight text-zinc-900">{SITE_NAME}</p>
          </div>
          <TrialButton page={c.page} placement="header" small />
        </div>
      </header>

      <main>
        {/* Hero */}
        <section className="mx-auto max-w-6xl px-4 pb-14 pt-8 text-center sm:px-6 sm:pb-16 sm:pt-16">
          <p className="inline-flex items-center rounded-full bg-green-50 px-3 py-1 text-xs font-medium text-green-800">
            {c.label}
          </p>
          <h1 className="mx-auto mt-4 max-w-3xl text-4xl font-bold tracking-tight text-zinc-900 sm:mt-5 sm:text-5xl">
            {c.title}
          </h1>
          <p className="mx-auto mt-4 max-w-2xl text-base text-zinc-600 sm:mt-5 sm:text-lg">{c.intro}</p>
          <div className="mt-6 sm:mt-8">
            <TrialActions page={c.page} placement="hero" />
          </div>
          <div className="mx-auto mt-10 max-w-4xl sm:mt-12">
            <ProductShot {...c.shot} label="Sample data" priority />
          </div>
        </section>

        {/* Benefits */}
        <section className="border-t border-zinc-200 bg-white">
          <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
            <h2 className={H2}>{c.benefitsTitle}</h2>
            <ul className="mt-8 grid gap-8 md:grid-cols-3">
              {c.benefits.map((b) => {
                const Icon = ICONS[b.icon];
                return (
                  <li key={b.title}>
                    <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-green-50 text-green-800">
                      <Icon size={20} aria-hidden />
                    </span>
                    <h3 className="mt-4 text-lg font-semibold text-zinc-900">{b.title}</h3>
                    <p className="mt-2 text-zinc-600">{b.text}</p>
                  </li>
                );
              })}
            </ul>
          </div>
        </section>

        {/* Search terms */}
        <section className="border-t border-zinc-200">
          <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 py-14 sm:px-6 sm:py-20 lg:grid-cols-2 lg:gap-16">
            <div>
              <h2 className={H2}>{c.searches.title}</h2>
              <p className="mt-3 text-zinc-600">{c.searches.text}</p>
            </div>
            <ProductShot {...c.searches.shot} label="Sample data" />
          </div>
        </section>

        {/* How it works */}
        <section className="border-t border-zinc-200 bg-white">
          <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
            <h2 className={H2}>How it works</h2>
            <ol className="mt-8 grid gap-8 md:grid-cols-3">
              {c.steps.map((s, i) => (
                <li key={s.title} className="border-t border-zinc-300 pt-5">
                  <span className="text-sm font-semibold text-green-800" aria-hidden>
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <h3 className="mt-2 text-lg font-semibold text-zinc-900">{s.title}</h3>
                  <p className="mt-2 text-sm text-zinc-600">{s.text}</p>
                </li>
              ))}
            </ol>
            {/* Pricing */}
            <p className="mt-12 rounded-xl bg-green-50 px-5 py-4 text-zinc-700">
              <strong className="font-semibold text-zinc-900">Free for 30 days, then from $50 a month.</strong> VizionIQ
              locks when the trial ends, until you pick a plan. Nothing you connected is deleted.
            </p>
          </div>
        </section>

        {/* Questions */}
        <section className="border-t border-zinc-200">
          <div className="mx-auto max-w-3xl px-4 py-14 sm:px-6 sm:py-20">
            <h2 className={H2}>Questions before you start</h2>
            <div className="mt-8 divide-y divide-zinc-200 border-y border-zinc-200">
              {c.faqs.map((f, i) => (
                <details key={f.q} open={i === 0} className="group py-5">
                  <summary className="flex cursor-pointer list-none items-start justify-between gap-6 rounded font-semibold text-zinc-900 hover:text-green-800 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-green-700">
                    {f.q}
                    <span aria-hidden className="text-green-800 transition-transform group-open:rotate-45">
                      +
                    </span>
                  </summary>
                  <p className="mt-3 text-sm text-zinc-600">{f.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* Closing */}
        <section className="border-t border-zinc-200 bg-white">
          <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
            <div className="mx-auto max-w-2xl rounded-2xl border border-green-100 bg-green-50 px-5 py-8 text-center sm:p-8">
              <h2 className="text-2xl font-bold tracking-tight text-zinc-900">{c.closing.title}</h2>
              <p className="mt-2 text-zinc-600">{c.closing.text}</p>
              <div className="mt-6">
                <TrialActions page={c.page} placement="closing" />
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-zinc-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-6 text-sm text-zinc-600 sm:px-6">
          <p>
            © {new Date().getFullYear()} {SITE_NAME}
          </p>
          <nav aria-label="Legal" className="flex gap-6">
            <Link href="/privacy" className="py-1 hover:text-zinc-900">
              Privacy
            </Link>
            <Link href="/terms" className="py-1 hover:text-zinc-900">
              Terms
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
