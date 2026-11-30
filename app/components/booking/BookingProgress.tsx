import { Check, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { HOLD_TTL_MS } from "@/lib/booking/auth-message";
import { formatUsdc } from "@/lib/money";
import { formatTestUsdc } from "@/lib/demo-wallet/amounts";

export type ProgressStep =
  | "signing"
  | "reserving"
  | "account"
  | "payment"
  | "confirming"
  | "confirmed";

type Step = { id: Exclude<ProgressStep, "confirming">; label: string };

const STEPS: Step[] = [
  { id: "signing", label: "Sign to reserve" },
  { id: "reserving", label: "Reserving dates" },
  { id: "account", label: "Approve in wallet (1 of 2)" },
  { id: "payment", label: "Approve payment (2 of 2)" },
  { id: "confirmed", label: "Confirmed" },
];

// The demo wallet signs the free steps itself and asks in the app only
// before the payment, so there are no wallet approvals to count.
const DEMO_STEPS: Step[] = [
  { id: "signing", label: "Reserve your dates (automatic)" },
  { id: "reserving", label: "Reserving dates" },
  { id: "account", label: "Prepare the escrow account (automatic)" },
  { id: "payment", label: "Confirm payment" },
  { id: "confirmed", label: "Confirmed" },
];

const demoStepHint = (step: ProgressStep, totalUsdc: number): string | null => {
  switch (step) {
    case "signing":
      return `Your demo wallet signs a short, free message. It proves this booking is yours and holds the nights for ${HOLD_TTL_MS / 60_000} minutes while you pay.`;
    case "account":
      return "Your demo wallet sets up the escrow account for this stay. It uses a little test SOL - no test USDC moves yet.";
    case "payment":
      return `Confirm the payment of ${formatTestUsdc(totalUsdc)} into escrow in the window that opened. It is the only payment.`;
    default:
      return null;
  }
};

export const stepHint = (
  step: ProgressStep,
  totalUsdc: number,
  demoWallet = false,
): string => {
  const demoHint = demoWallet ? demoStepHint(step, totalUsdc) : null;
  if (demoHint) return demoHint;
  switch (step) {
    case "signing":
      return `Your wallet asks you to sign a short message. Signing is free, is not a transaction and moves no money. It proves this booking is yours and holds the nights for ${HOLD_TTL_MS / 60_000} minutes while you pay.`;
    case "reserving":
      return "Checking the nights are still free and holding them for you.";
    case "account":
      return "Your wallet asks you to approve a setup step. It creates the escrow account for this stay and uses a little SOL - no USDC moves yet.";
    case "payment":
      return `Your wallet asks a second time. This approval moves ${formatUsdc(totalUsdc)} into escrow. It is the only payment, not a double charge.`;
    case "confirming":
      return "Confirming your payment... The network is slow to confirm it. This can take a minute or two, and there is nothing else you need to do.";
    case "confirmed":
      return "Booking confirmed.";
  }
};

/** Short text for the screen-reader status region. */
export const stepAnnouncement = (
  step: ProgressStep,
  demoWallet = false,
): string => {
  if (demoWallet) {
    if (step === "signing") return "Reserving your dates.";
    if (step === "account") return "Preparing the escrow account.";
    if (step === "payment") return "Confirm the payment.";
  }
  switch (step) {
    case "signing":
      return "Sign the free message in your wallet to reserve your dates.";
    case "reserving":
      return "Reserving your dates.";
    case "account":
      return "Approve in your wallet, step 1 of 2.";
    case "payment":
      return "Approve the payment in your wallet, step 2 of 2.";
    case "confirming":
      return "Confirming your payment.";
    case "confirmed":
      return "Booking confirmed.";
  }
};

interface BookingProgressProps {
  step: ProgressStep;
  totalUsdc: number;
  /** The El Solar demo wallet is paying: it confirms in the app. */
  demoWallet?: boolean;
}

/**
 * One click on Book leads to a free signature and then two wallet approvals.
 * This list shows where the guest is, so the signature does not read as a
 * charge and the second approval reads as step 2 of 2 rather than a repeat
 * charge.
 */
const BookingProgress = ({
  step,
  totalUsdc,
  demoWallet = false,
}: BookingProgressProps) => {
  const steps = demoWallet ? DEMO_STEPS : STEPS;
  const current = steps.findIndex(
    (s) => s.id === (step === "confirming" ? "confirmed" : step),
  );

  return (
    <div className="mt-4 rounded-lg border p-4" data-testid="booking-progress">
      <p className="text-sm font-semibold">Booking in progress</p>
      <ol className="mt-3 space-y-2.5 text-sm">
        {steps.map((s, i) => {
          const state =
            i < current ? "done" : i === current ? "current" : "todo";
          return (
            <li
              key={s.id}
              aria-current={state === "current" ? "step" : undefined}
              className="flex items-center gap-2.5"
            >
              <span
                aria-hidden="true"
                className={cn(
                  "flex size-5 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
                  state === "done" && "bg-emerald-700 text-white",
                  state === "current" && "bg-inverse text-inverse-foreground",
                  state === "todo" &&
                    "bg-card text-muted-foreground ring-1 ring-input",
                )}
              >
                {state === "done" ? (
                  <Check className="size-3" strokeWidth={3} />
                ) : state === "current" ? (
                  <Loader2 className="size-3 animate-spin" strokeWidth={3} />
                ) : (
                  i + 1
                )}
              </span>
              <span
                className={cn(
                  state === "current" && "font-semibold text-foreground",
                  state === "done" && "text-foreground",
                  state === "todo" && "text-muted-foreground",
                )}
              >
                {s.label}
                <span className="sr-only">
                  {state === "done"
                    ? " (done)"
                    : state === "current"
                      ? " (in progress)"
                      : ""}
                </span>
              </span>
            </li>
          );
        })}
      </ol>
      <p className="mt-3 border-t pt-3 text-sm text-muted-foreground">
        {stepHint(step, totalUsdc, demoWallet)}
      </p>
    </div>
  );
};

export default BookingProgress;
