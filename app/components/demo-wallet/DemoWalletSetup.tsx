"use client";

import { usePathname, useRouter } from "next/navigation";
import { Check, CircleAlert, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import ErrorDetails from "@/components/booking/ErrorDetails";
import { DEMO_SOL, DEMO_USDC, formatTestUsdc } from "@/lib/demo-wallet/amounts";
import { shortenAddress } from "@/lib/solana/address";
import { explorerUrl } from "@/lib/solana/network";
import { LINKEDIN_URL } from "@/lib/site";
import { cn } from "@/lib/utils";
import { DemoWalletBadge } from "./DemoWalletBadge";
import { useDemoWallet } from "./DemoWalletProvider";

type StepState = "done" | "current" | "todo";

const Step = ({
  state,
  index,
  title,
  children,
}: {
  state: StepState;
  index: number;
  title: string;
  children?: React.ReactNode;
}) => (
  <li
    className="flex gap-3"
    aria-current={state === "current" ? "step" : undefined}
  >
    <span
      aria-hidden="true"
      className={cn(
        "mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
        state === "done" && "bg-emerald-700 text-white",
        state === "current" && "bg-inverse text-inverse-foreground",
        state === "todo" && "bg-card text-muted-foreground ring-1 ring-input",
      )}
    >
      {state === "done" ? (
        <Check className="size-3.5" strokeWidth={3} />
      ) : state === "current" ? (
        <Loader2 className="size-3.5 animate-spin" strokeWidth={3} />
      ) : (
        index
      )}
    </span>
    <div className="min-w-0 text-sm">
      <p
        className={cn(
          "font-semibold",
          state === "todo" && "font-normal text-muted-foreground",
        )}
      >
        {title}
        <span className="sr-only">
          {state === "done"
            ? " (done)"
            : state === "current"
              ? " (in progress)"
              : ""}
        </span>
      </p>
      {children && (
        <div className="mt-0.5 text-muted-foreground">{children}</div>
      )}
    </div>
  </li>
);

const PROPERTY_PATH = /^\/properties\//;

/**
 * "Preparing your demo wallet": shown after "Try with a demo wallet" while
 * the key is created and the funding route fills it, then "ready".
 */
const DemoWalletSetup = () => {
  const { enabled, setup, retry, closeSetup } = useDemoWallet();
  const pathname = usePathname();
  const router = useRouter();
  if (!enabled) return null;

  const open = setup.phase !== "closed";
  const address =
    setup.phase === "funding" || setup.phase === "ready" ? setup.address : null;
  const created: StepState =
    setup.phase === "connecting"
      ? "current"
      : setup.phase === "error" && setup.retry === "connect"
        ? "todo"
        : "done";
  const funded: StepState =
    setup.phase === "ready"
      ? "done"
      : setup.phase === "funding"
        ? "current"
        : "todo";
  const amounts = `${DEMO_SOL} test SOL and ${formatTestUsdc(DEMO_USDC)}`;

  const pickDates = () => {
    closeSetup();
    if (!PROPERTY_PATH.test(pathname)) router.push("/#stays");
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && closeSetup()}>
      <DialogContent data-testid="demo-wallet-setup">
        <DemoWalletBadge />
        <DialogTitle className="mt-3">
          {setup.phase === "ready"
            ? "Your demo wallet is ready"
            : setup.phase === "error"
              ? setup.error.title
              : "Preparing your demo wallet"}
        </DialogTitle>
        <DialogDescription className="mt-1">
          Test money on Solana&apos;s devnet. Nothing real is charged.
        </DialogDescription>

        {setup.phase === "error" ? (
          <div
            role="alert"
            className="mt-4 flex gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm"
          >
            <CircleAlert
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0 text-destructive"
            />
            <div className="min-w-0">
              <p>{setup.error.message}</p>
              {setup.error.title === "Demo wallets are resting" && (
                <a
                  href={LINKEDIN_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-1 inline-block font-medium underline underline-offset-2"
                >
                  Message me on LinkedIn
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              )}
              {setup.error.detail && (
                <ErrorDetails detail={setup.error.detail} />
              )}
            </div>
          </div>
        ) : null}

        <ol className="mt-5 space-y-4" aria-label="Demo wallet setup">
          <Step
            state={created}
            index={1}
            title="Wallet created in this browser"
          >
            {address ? (
              <>
                <span className="font-mono">{shortenAddress(address)}</span> ·
                its key never leaves this browser
              </>
            ) : (
              "Its key never leaves this browser."
            )}
          </Step>
          <Step
            state={funded}
            index={2}
            title={
              setup.phase === "ready" ? `${amounts} added` : `Adding ${amounts}`
            }
          >
            {setup.phase === "ready" && setup.signature ? (
              <a
                href={explorerUrl("tx", setup.signature)}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-foreground underline underline-offset-2 hover:decoration-2"
              >
                View the transaction
                <span className="sr-only">
                  {" "}
                  on Solana Explorer (opens in a new tab)
                </span>
              </a>
            ) : setup.phase === "ready" ? null : (
              "One transaction on Solana devnet. Usually a second or two."
            )}
          </Step>
          <Step
            state={setup.phase === "ready" ? "done" : "todo"}
            index={3}
            title="Ready to book"
          />
        </ol>

        <p role="status" className="sr-only">
          {setup.phase === "ready"
            ? "Your demo wallet is ready."
            : setup.phase === "funding"
              ? "Adding test money to your demo wallet."
              : ""}
        </p>

        <div className="mt-6 flex flex-wrap justify-end gap-2">
          {setup.phase === "ready" ? (
            <Button className="cursor-pointer" onClick={pickDates}>
              Pick your dates
            </Button>
          ) : setup.phase === "error" ? (
            <>
              <Button
                variant="outline"
                className="cursor-pointer"
                onClick={closeSetup}
              >
                Close
              </Button>
              <Button className="cursor-pointer" onClick={retry}>
                Try again
              </Button>
            </>
          ) : (
            <Button
              variant="outline"
              className="cursor-pointer"
              onClick={closeSetup}
            >
              Hide
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default DemoWalletSetup;
