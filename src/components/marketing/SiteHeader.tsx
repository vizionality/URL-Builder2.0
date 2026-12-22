import Link from "next/link";
import { SITE_NAME } from "@/lib/site";
import { LogoMark } from "@/components/brand/LogoMark";

export function SiteLogo() {
  return (
    // A plain link: "/" leaves for the agency site when signed out, which Link can't prefetch or follow in place.
    // eslint-disable-next-line @next/next/no-html-link-for-pages
    <a href="/" className="flex items-center gap-3">
      <LogoMark className="h-9 w-9" />
      <p className="text-sm font-semibold leading-tight text-zinc-900">{SITE_NAME}</p>
    </a>
  );
}

// `signUpHref` says which product the page is about (lib/signup-product.ts).
export function SiteHeader({ signUpHref = "/sign-up" }: { signUpHref?: string }) {
  return (
    <header className="sticky top-0 z-10 border-b border-zinc-200 bg-white/80 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-6">
        <SiteLogo />
        <nav className="flex items-center gap-1 sm:gap-3">
          <Link
            href="/blog"
            className="rounded-md px-3 py-2 text-sm font-medium text-zinc-600 hover:bg-zinc-100"
          >
            Blog
          </Link>
          <Link
            href="/sign-in"
            className="hidden rounded-md px-3 py-2 text-sm font-medium text-zinc-600 hover:bg-zinc-100 sm:block"
          >
            Sign in
          </Link>
          <Link
            href={signUpHref}
            className="rounded-md bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700"
          >
            Get started
          </Link>
        </nav>
      </div>
    </header>
  );
}
