import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import heroPhoto from "@/public/images/hero-pool-mountains.jpeg";
import idl from "@/lib/idl/rental_escrow.json";
import { explorerUrl } from "@/lib/solana/network";
import { LINKEDIN_URL, REAL_SITE_URL, REPO_URL } from "@/lib/site";
import { DEMO_MAX_DAYS_AHEAD, DEMO_MAX_NIGHTS } from "@/lib/booking/limits";
import { DEMO_SOL, DEMO_USDC, formatTestUsdc } from "@/lib/demo-wallet/amounts";
import { DEMO_WALLET_ENABLED } from "@/lib/demo-wallet/flag";
import TryDemoWalletButton from "@/components/demo-wallet/TryDemoWalletButton";

const TITLE = "How this demo works";
const DESCRIPTION =
  "El Solar is a real guesthouse in the Colombian Andes. This booking app is a portfolio project that takes payments through an escrow program on Solana's test network, with no real money.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
};

/** An external link that says so to screen readers. */
const ExternalLink = ({
  href,
  children,
}: {
  href: string;
  children: React.ReactNode;
}) => (
  <a
    href={href}
    target="_blank"
    rel="noopener noreferrer"
    className="font-medium text-primary underline underline-offset-4 hover:decoration-2"
  >
    {children}
    <span className="sr-only"> (opens in a new tab)</span>
  </a>
);

interface Step {
  title: string;
  body: React.ReactNode;
}

// The README's guidance: any Solana wallet on devnet, and test USDC from
// the owner, because the app's test USDC is its own mint.
const OWN_WALLET_STEPS: Step[] = [
  {
    title: "Get a Solana wallet",
    body: (
      <>
        Install{" "}
        <ExternalLink href="https://phantom.com/download">Phantom</ExternalLink>{" "}
        or{" "}
        <ExternalLink href="https://solflare.com/download">
          Solflare
        </ExternalLink>{" "}
        and switch it to devnet, Solana&apos;s test network.
      </>
    ),
  },
  {
    title: "Add test money",
    body: (
      <>
        Free devnet SOL for fees comes from{" "}
        <ExternalLink href="https://faucet.solana.com">
          faucet.solana.com
        </ExternalLink>
        . For test USDC,{" "}
        <ExternalLink href={LINKEDIN_URL}>ask me on LinkedIn</ExternalLink>.
      </>
    ),
  },
  {
    title: "Book a stay",
    body: "Pick dates and approve the payment in your wallet. It goes into escrow, not to the host.",
  },
  {
    title: "Open My Bookings",
    body: "Your stay, read straight from Solana. Cancel before check-in and the full amount comes back.",
  },
];

// With the demo wallet on, nothing needs installing or asking for.
const DEMO_WALLET_STEPS: Step[] = [
  {
    title: "Get a demo wallet",
    body: `Your browser makes it, and we add ${DEMO_SOL} test SOL and ${formatTestUsdc(DEMO_USDC)}. Nothing to install.`,
  },
  {
    title: "Pick dates and pay",
    body: "Confirm the payment. It goes into escrow, not to the host.",
  },
  {
    title: "Open My Bookings",
    body: "Your stay, read straight from Solana, with its receipt.",
  },
  {
    title: "Cancel for a refund",
    body: "Before check-in, the full amount comes back to your demo wallet.",
  },
];

const STEPS = DEMO_WALLET_ENABLED ? DEMO_WALLET_STEPS : OWN_WALLET_STEPS;

/**
 * "How this demo works": what El Solar and this app are, how to try a
 * booking, and where the money goes, short enough for a recruiter to read
 * in a minute. The demo-banner on every other page links here.
 */
export default function DemoPage() {
  return (
    <>
      <section
        aria-labelledby="demo-heading"
        className="relative isolate overflow-hidden bg-inverse text-inverse-foreground"
      >
        <Image
          src={heroPhoto}
          alt=""
          fill
          priority
          placeholder="blur"
          sizes="100vw"
          className="-z-10 object-cover object-[60%_50%] md:object-[50%_68%]"
        />
        {/* Text stays on at least 72% ink, so cream text keeps 4.5:1 over
            the photo's brightest pixels. */}
        <div
          aria-hidden="true"
          className="absolute inset-0 -z-10 bg-inverse/78 md:bg-transparent md:bg-linear-to-r md:from-inverse/86 md:via-inverse/76 md:via-55% md:to-inverse/30"
        />
        <div className="container mx-auto px-4 py-10 md:py-16">
          <div className="max-w-2xl">
            <h1
              id="demo-heading"
              className="text-3xl leading-tight font-semibold md:text-5xl"
            >
              {TITLE}
            </h1>
            <p className="mt-4 text-base leading-relaxed md:text-lg">
              El Solar is a real guesthouse in the Colombian Andes. This booking
              app is my portfolio project: it takes payments through an escrow
              program on Solana&apos;s test network, where money is free and
              nothing real is charged.
            </p>
            <div className="focus-ring-on-dark mt-6 flex flex-wrap gap-3">
              {DEMO_WALLET_ENABLED && (
                <TryDemoWalletButton
                  size="lg"
                  className="text-base"
                  label="Start with a demo wallet"
                />
              )}
              <Button
                asChild
                size="lg"
                variant={DEMO_WALLET_ENABLED ? "outline" : "default"}
                className={
                  DEMO_WALLET_ENABLED
                    ? "border-inverse-foreground/50 bg-transparent text-base text-inverse-foreground shadow-none hover:bg-inverse-foreground/10 hover:text-inverse-foreground"
                    : "text-base"
                }
              >
                <Link href="/#stays">Browse the stays</Link>
              </Button>
              <Button
                asChild
                size="lg"
                variant="outline"
                className="border-inverse-foreground/50 bg-transparent text-base text-inverse-foreground shadow-none hover:bg-inverse-foreground/10 hover:text-inverse-foreground"
              >
                <a
                  href={REAL_SITE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Visit the real El Solar - elsolarcol.com
                  <ArrowUpRight aria-hidden="true" />
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              </Button>
            </div>
          </div>
        </div>
      </section>

      <div className="container mx-auto grid gap-x-12 gap-y-10 px-4 pt-10 md:grid-cols-2 md:pt-12">
        <section aria-labelledby="try-heading">
          <h2 id="try-heading" className="text-2xl font-semibold">
            Try a booking
          </h2>
          <ol className="mt-5 space-y-4">
            {STEPS.map((step, i) => (
              <li key={step.title} className="flex gap-3">
                <span
                  aria-hidden="true"
                  className="flex size-7 shrink-0 items-center justify-center rounded-full bg-inverse text-sm font-semibold text-inverse-foreground"
                >
                  {i + 1}
                </span>
                <p className="pt-0.5">
                  <span className="font-semibold">{step.title}.</span>{" "}
                  <span className="text-muted-foreground">{step.body}</span>
                </p>
              </li>
            ))}
          </ol>
          {DEMO_WALLET_ENABLED && (
            <p
              className="mt-5 rounded-lg border bg-card p-4 text-sm text-muted-foreground"
              data-testid="own-wallet-note"
            >
              <span className="font-semibold text-foreground">
                Prefer your own wallet?
              </span>{" "}
              <ExternalLink href="https://phantom.com/download">
                Phantom
              </ExternalLink>{" "}
              or{" "}
              <ExternalLink href="https://solflare.com/download">
                Solflare
              </ExternalLink>{" "}
              on devnet work too. Devnet SOL comes from{" "}
              <ExternalLink href="https://faucet.solana.com">
                faucet.solana.com
              </ExternalLink>
              ; for test USDC,{" "}
              <ExternalLink href={LINKEDIN_URL}>
                ask me on LinkedIn
              </ExternalLink>
              .
            </p>
          )}
        </section>

        <div className="space-y-10">
          <section aria-labelledby="money-heading">
            <h2 id="money-heading" className="text-2xl font-semibold">
              What happens to the money
            </h2>
            <ul className="mt-5 space-y-3 text-muted-foreground">
              <li>
                When you pay, the test USDC goes into an escrow account on
                Solana, not to the host.
              </li>
              <li>
                Cancel before check-in and the full amount comes back to your
                wallet.
              </li>
              <li>
                After check-in, the host collects the payment from escrow.
              </li>
            </ul>
          </section>

          {DEMO_WALLET_ENABLED && (
            <section aria-labelledby="demo-wallet-heading">
              <h2 id="demo-wallet-heading" className="text-2xl font-semibold">
                What a demo wallet is
              </h2>
              <ul className="mt-5 space-y-3 text-muted-foreground">
                <li>
                  It is created in this browser, and its key never leaves it.
                </li>
                <li>
                  It holds test money only, which has no value. It signs by
                  itself, so El Solar asks you before any money moves.
                </li>
                <li>
                  Demo stays are up to {DEMO_MAX_NIGHTS} nights, checking in
                  within the next {DEMO_MAX_DAYS_AHEAD} days.
                </li>
                <li>
                  You can forget it at any time from its menu. Clearing this
                  browser&apos;s data loses it.
                </li>
              </ul>
            </section>
          )}

          <section aria-labelledby="tech-heading">
            <h2 id="tech-heading" className="text-2xl font-semibold">
              Under the hood
            </h2>
            <p className="mt-5 text-muted-foreground">
              A Next.js app, an{" "}
              <ExternalLink href={explorerUrl("address", idl.address)}>
                Anchor escrow program
              </ExternalLink>{" "}
              on Solana devnet, and Supabase, which keeps two guests from
              booking the same night. The code is public on{" "}
              <ExternalLink href={REPO_URL}>GitHub</ExternalLink>.
            </p>
          </section>
        </div>
      </div>
    </>
  );
}
