"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { DEMO_PATH } from "@/lib/site";
import { useDemoWallet } from "@/components/demo-wallet/DemoWalletProvider";
import TryDemoWalletButton from "@/components/demo-wallet/TryDemoWalletButton";

const Tag = () => (
  <>
    <span className="mr-2 inline-block rounded-full bg-inverse px-2 py-0.5 align-[0.0625rem] text-[0.6875rem] leading-4 font-bold tracking-[0.06em] text-inverse-foreground uppercase md:mr-3">
      Portfolio demo
    </span>
    <span className="sr-only">: </span>
  </>
);

const linkClass =
  "rounded-sm font-semibold whitespace-nowrap text-primary underline underline-offset-4 hover:decoration-2";

/**
 * Tells visitors, recruiters above all, that this is a portfolio demo and
 * where to read how it works. It opens the page content, below the fixed
 * nav, so it scrolls away with the page and leaves the nav's test-network
 * badge as the one thing that always stays in view.
 */
const DemoBanner = () => {
  const pathName = usePathname();
  const { enabled: demoOffered, isDemo } = useDemoWallet();
  // The explainer itself needs no link to the explainer.
  if (pathName === DEMO_PATH) return null;

  if (demoOffered) {
    return (
      <aside
        aria-label="Portfolio demo"
        data-testid="demo-banner"
        className="border-b border-border bg-muted"
      >
        {isDemo ? (
          // Once the demo wallet is in use, one slim line is enough.
          <div className="container mx-auto px-4 py-1.5 text-sm">
            <p>
              <Tag />
              Demo wallet active - test money only.{" "}
              <Link href={DEMO_PATH} className={linkClass}>
                How this demo works
                <span aria-hidden="true"> →</span>
              </Link>
            </p>
          </div>
        ) : (
          <div className="container mx-auto flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2 text-sm md:py-2.5">
            <p className="min-w-0 flex-[1_1_16rem]">
              <Tag />
              <span className="md:hidden">
                Try booking with a free demo wallet. Test money only.
              </span>
              <span className="max-md:hidden">
                Book a stay with a free demo wallet - no crypto or app needed.
                Everything uses test money.
              </span>
            </p>
            <div className="flex items-center gap-4">
              <TryDemoWalletButton
                size="sm"
                label={
                  <>
                    <span className="md:hidden">Try it</span>
                    <span className="max-md:hidden">
                      Try with a demo wallet
                    </span>
                  </>
                }
              />
              <Link href={DEMO_PATH} className={linkClass}>
                <span className="md:hidden">How it works</span>
                <span className="max-md:hidden">How this demo works</span>
                <span aria-hidden="true"> →</span>
              </Link>
            </div>
          </div>
        )}
      </aside>
    );
  }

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
