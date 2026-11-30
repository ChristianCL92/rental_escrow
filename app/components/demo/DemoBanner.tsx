"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { DEMO_PATH } from "@/lib/site";

/**
 * Tells visitors, recruiters above all, that this is a portfolio demo and
 * where to read how it works. It opens the page content, below the fixed
 * nav, so it scrolls away with the page and leaves the nav's test-network
 * badge as the one thing that always stays in view.
 */
const DemoBanner = () => {
  const pathName = usePathname();
  // The explainer itself needs no link to the explainer.
  if (pathName === DEMO_PATH) return null;

  return (
    <aside
      aria-label="Portfolio demo"
      data-testid="demo-banner"
      className="border-b border-border bg-muted"
    >
      <div className="container mx-auto flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2 text-sm md:py-2.5">
        {/* One flowing paragraph, so on phones it wraps to two short lines
            instead of stacking the tag, the text and the link. */}
        <p className="min-w-0 flex-[1_1_16rem]">
          <span className="mr-2 inline-block rounded-full bg-inverse px-2 py-0.5 align-[0.0625rem] text-[0.6875rem] leading-4 font-bold tracking-[0.06em] text-inverse-foreground uppercase md:mr-3">
            Portfolio demo
          </span>
          <span className="sr-only">: </span>
          Runs on Solana&apos;s test network. No&nbsp;real money is used.{" "}
          <Link
            href={DEMO_PATH}
            className="rounded-sm font-semibold whitespace-nowrap text-primary underline underline-offset-4 hover:decoration-2"
          >
            How this demo works
            <span aria-hidden="true"> →</span>
          </Link>
        </p>
      </div>
    </aside>
  );
};

export default DemoBanner;
