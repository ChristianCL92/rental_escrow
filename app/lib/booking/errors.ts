import { formatUsdc } from "@/lib/money";
import { formatTestUsdc } from "@/lib/demo-wallet/amounts";

/**
 * Turns the raw errors a booking or cancellation can throw (API responses,
 * wallet adapters, web3.js, Anchor, the SPL token and system programs) into
 * short, plain-language messages. The raw text is kept as `detail` so it can
 * sit behind a "Details" toggle for support.
 *
 * Money claims here must stay true for the stage that failed:
 * - "signing" asks the wallet to sign a free message, so nothing was held or
 *   charged;
 * - "reserving" holds the nights after the signature, so nothing was charged;
 * - "account" creates the escrow token account (SOL only, no USDC moves);
 * - "payment" is the one transaction that moves USDC, and it is atomic, so a
 *   failed or rejected payment moved no USDC.
 */

export type BookingStage = "signing" | "reserving" | "account" | "payment";

export type ErrorAction =
  | "pick-dates"
  | "my-bookings"
  | "get-sol"
  | "get-usdc"
  | "reconnect";

export interface FriendlyError {
  title: string;
  message: string;
  detail: string;
  action?: ErrorAction;
  /**
   * The payment may have reached the chain: wait for the escrow or for the
   * payment to expire before releasing the dates the pending booking holds.
   */
  paymentMayHaveLanded?: boolean;
}

/** A non-2xx response from the app's own /api routes. */
export class ApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

/**
 * Builds an ApiError from a failed response. The routes answer with
 * `{ error }` (and the rate limiter with `{ text }`); the body may also not be
 * JSON at all when a proxy or the dev server fails first.
 */
export const apiError = async (
  response: Response,
  fallback: string,
): Promise<ApiError> => {
  let message = fallback;
  try {
    const body = await response.json();
    message = body?.error || body?.message || body?.text || fallback;
  } catch {
    // keep the fallback
  }
  return new ApiError(message, response.status);
};

/** The availability check found overlapping bookings. */
export class DatesTakenError extends Error {
  constructor(message = "Selected dates overlap an existing booking") {
    super(message);
    this.name = "DatesTakenError";
  }
}

/**
 * The escrow account for this guest and room already exists. The program
 * derives it from [guest, apartment], so a guest can hold one booking per
 * room at a time.
 */
export class ActiveBookingError extends Error {
  constructor(
    message = "Escrow account for this guest and room already exists",
  ) {
    super(message);
    this.name = "ActiveBookingError";
  }
}

/**
 * The connected wallet cannot sign messages, so it cannot prove a booking
 * request is the guest's.
 */
export class MessageSigningUnsupportedError extends Error {
  constructor(message = "This wallet does not support signing messages") {
    super(message);
    this.name = "MessageSigningUnsupportedError";
  }
}

const isSigningUnsupported = (error: unknown): boolean =>
  error instanceof MessageSigningUnsupportedError ||
  asErrorLike(error)?.name === "MessageSigningUnsupportedError";

const signingUnsupported = (
  detail: string,
  outcome: string,
): FriendlyError => ({
  title: "This wallet can't sign the request",
  message: `El Solar asks your wallet to sign a short, free message to prove the request is yours, and this wallet doesn't support that. Connect a wallet such as Phantom or Solflare and try again. ${outcome}`,
  detail,
  action: "reconnect",
});

type ErrorLike = {
  name?: unknown;
  message?: unknown;
  code?: unknown;
  logs?: unknown;
  error?: unknown;
  cause?: unknown;
};

const asErrorLike = (value: unknown): ErrorLike | null =>
  value !== null && typeof value === "object" ? (value as ErrorLike) : null;

const collectText = (value: unknown, depth = 0): string[] => {
  if (depth > 3 || value === null || value === undefined) return [];
  if (typeof value === "string") return [value];
  const error = asErrorLike(value);
  if (!error) return [String(value)];

  const parts: string[] = [];
  if (typeof error.name === "string" && error.name !== "Error") {
    parts.push(error.name);
  }
  if (typeof error.message === "string" && error.message) {
    parts.push(error.message);
  }
  if (Array.isArray(error.logs)) {
    parts.push(...error.logs.filter((l): l is string => typeof l === "string"));
  }
  // Wallet adapter errors wrap the wallet's own error in `.error`.
  parts.push(...collectText(error.error, depth + 1));
  parts.push(...collectText(error.cause, depth + 1));
  return parts;
};

/** The raw technical text for the "Details" toggle. */
export const errorDetail = (error: unknown): string => {
  const parts = collectText(error);
  const unique = parts.filter((part, i) => parts.indexOf(part) === i);
  return unique.join("\n") || "Unknown error";
};

const hasCode = (error: unknown, code: number, depth = 0): boolean => {
  const e = asErrorLike(error);
  if (!e || depth > 3) return false;
  return (
    e.code === code ||
    hasCode(e.error, code, depth + 1) ||
    hasCode(e.cause, code, depth + 1)
  );
};

const isRejected = (error: unknown, text: string): boolean =>
  hasCode(error, 4001) ||
  /user rejected|rejected the request|request rejected|denied|declined|cancell?ed by (the )?user|user cancell?ed/i.test(
    text,
  );

const isMissingSol = (text: string): boolean =>
  /no record of a prior credit|insufficient lamports|insufficient funds for (fee|rent)|InsufficientFundsFor(Fee|Rent)/i.test(
    text,
  );

// The SPL token program logs "Error: insufficient funds" when the guest's
// USDC balance is too low; Anchor reports AccountNotInitialized when the
// guest has never held USDC (no token account).
const isMissingUsdc = (text: string): boolean =>
  /Error: insufficient funds|AccountNotInitialized[\s\S]*guest_token_account|guest_token_account[\s\S]*AccountNotInitialized/i.test(
    text,
  );

const isAlreadyBooked = (error: unknown, text: string): boolean =>
  error instanceof ActiveBookingError ||
  asErrorLike(error)?.name === "ActiveBookingError" ||
  /already in use/i.test(text);

const isUnconfirmed = (text: string): boolean =>
  /block ?height exceeded|TransactionExpired|was not confirmed|timed out|timeout/i.test(
    text,
  );

const isNetworkFailure = (text: string): boolean =>
  /failed to fetch|fetch failed|networkerror|network request failed|load failed/i.test(
    text,
  );

const isDisconnected = (text: string): boolean =>
  /WalletNotConnected|wallet not connected|wallet disconnected/i.test(text);

const statusOf = (error: unknown): number | undefined => {
  const e = asErrorLike(error);
  return e &&
    "status" in e &&
    typeof (e as { status?: unknown }).status === "number"
    ? (e as { status: number }).status
    : undefined;
};

export interface BookingErrorContext {
  stage: BookingStage;
  totalUsdc?: number;
  /**
   * The El Solar demo wallet is connected: it has no wallet app to cancel
   * in, holds test money only and is never topped up.
   */
  demoWallet?: boolean;
}

export const describeBookingError = (
  error: unknown,
  { stage, totalUsdc, demoWallet = false }: BookingErrorContext,
): FriendlyError => {
  const detail = errorDetail(error);
  const text = detail;
  const status = statusOf(error);
  const nothing = stage === "signing" || stage === "reserving";

  if (isSigningUnsupported(error)) {
    return signingUnsupported(detail, "Nothing was charged.");
  }

  if (
    error instanceof DatesTakenError ||
    asErrorLike(error)?.name === "DatesTakenError" ||
    status === 409
  ) {
    return {
      title: "Those dates were just taken",
      message:
        "Someone booked some of these nights a moment ago. Nothing was charged - pick other nights and try again.",
      detail,
      action: "pick-dates",
    };
  }

  if (isAlreadyBooked(error, text)) {
    return {
      title: "You already have an active booking for this room",
      message:
        "A wallet can hold one booking per room at a time. You can see it, or cancel it before check-in, in My Bookings. No USDC was charged for this attempt.",
      detail,
      action: "my-bookings",
    };
  }

  if (isRejected(error, text) && demoWallet) {
    return stage === "payment"
      ? {
          title: "You cancelled the payment - no test USDC was charged",
          message:
            "Only a tiny test SOL network fee for setting up the escrow account was used. Your dates are released, so you can try again whenever you are ready.",
          detail,
        }
      : {
          title: "You cancelled the payment - nothing was charged",
          message:
            "Your dates are released. Book again whenever you are ready.",
          detail,
        };
  }

  if (isRejected(error, text)) {
    if (stage === "signing") {
      return {
        title: "You cancelled in your wallet - nothing was charged",
        message:
          "No nights were held. Book again whenever you are ready and sign the request in your wallet.",
        detail,
      };
    }
    return stage === "payment"
      ? {
          title: "You cancelled in your wallet - no USDC was charged",
          message:
            "Only the small SOL network fee for the first approval was used. Your dates are released, so you can try again whenever you are ready.",
          detail,
        }
      : {
          title: "You cancelled in your wallet - nothing was charged",
          message:
            "Your dates are released. Book again whenever you are ready.",
          detail,
        };
  }

  if (isMissingSol(text) && demoWallet) {
    return {
      title: "This demo wallet is out of test SOL",
      message:
        "Demo wallets get a fixed amount of test money, with no top-ups. Cancel a booking in My Bookings to get its test SOL back, or forget this demo wallet and start a new one. No test USDC was charged.",
      detail,
      action: "my-bookings",
    };
  }

  if (isMissingUsdc(text) && demoWallet) {
    return {
      title: "Not enough test USDC in this demo wallet",
      message: `${
        totalUsdc ? `This stay costs ${formatTestUsdc(totalUsdc)}. ` : ""
      }Demo wallets hold a fixed amount of test USDC, with no top-ups. Cancel a booking in My Bookings to get its test USDC back, or pick a shorter stay. No test USDC was charged.`,
      detail,
      action: "my-bookings",
    };
  }

  if (isMissingSol(text)) {
    return {
      title: "You need a little SOL for fees",
      message:
        "Solana network fees are paid in SOL, separately from the USDC price. Add a small amount of SOL to this wallet and try again. No USDC was charged.",
      detail,
      action: "get-sol",
    };
  }

  if (isMissingUsdc(text)) {
    return {
      title: "Not enough USDC in this wallet",
      message: `${
        totalUsdc ? `This stay costs ${formatUsdc(totalUsdc)}. ` : ""
      }Add USDC to this wallet and try again. No USDC was charged.`,
      detail,
      action: "get-usdc",
    };
  }

  if (status === 401) {
    return {
      title: "We couldn't verify your signature",
      message: demoWallet
        ? "Nothing was charged. Please try again."
        : "Nothing was charged. Try again and sign the request in your wallet.",
      detail,
    };
  }

  if (status === 400 && nothing) {
    return {
      title: "These dates can't be booked",
      message: `${error instanceof Error ? error.message : detail} Nothing was charged.`,
      detail,
      action: "pick-dates",
    };
  }

  if (status === 429) {
    return {
      title: "Too many attempts",
      message: "Please wait a minute and try again. Nothing was charged.",
      detail,
    };
  }

  if (isDisconnected(text)) {
    return {
      title: "Your wallet disconnected",
      message: `Reconnect your wallet and try again. ${
        nothing ? "Nothing" : "No USDC"
      } was charged.`,
      detail,
      action: "reconnect",
    };
  }

  if (stage === "payment" && (isUnconfirmed(text) || isNetworkFailure(text))) {
    return {
      title: "We couldn't confirm your payment",
      message:
        "The network did not confirm the payment in time. Check My Bookings before trying again, so you don't pay twice.",
      detail,
      action: "my-bookings",
      paymentMayHaveLanded: true,
    };
  }

  if (isNetworkFailure(text) || isUnconfirmed(text)) {
    return {
      title: "We couldn't reach the network",
      message: `Check your connection and try again. ${
        nothing ? "Nothing" : "No USDC"
      } was charged.`,
      detail,
    };
  }

  if (stage === "payment") {
    return {
      title: "Your booking didn't go through",
      message:
        "Check My Bookings before trying again: if the stay is not listed there, no USDC was charged.",
      detail,
      action: "my-bookings",
    };
  }

  return {
    title: "Your booking didn't go through",
    message: `${
      nothing ? "Nothing" : "No USDC"
    } was charged. Please try again in a moment.`,
    detail,
  };
};

/**
 * A payment that failed without a clear answer, once the chain shows it can
 * no longer land: it was never signed, or its blockhash expired with no
 * escrow created.
 */
export const describeExpiredPayment = (detail: string): FriendlyError => ({
  title: "Your payment didn't go through",
  message:
    "No USDC was charged and your dates are released - you can try again.",
  detail,
});

/** Plain-language errors for cancelling a booking on My Bookings. */
export const describeCancelError = (
  error: unknown,
  { demoWallet = false }: { demoWallet?: boolean } = {},
): FriendlyError => {
  const detail = errorDetail(error);

  if (isRejected(error, detail) && demoWallet) {
    return {
      title: "You kept your booking - nothing changed",
      message:
        "Your booking is still active and your test USDC is still in escrow.",
      detail,
    };
  }

  if (isSigningUnsupported(error)) {
    return signingUnsupported(
      detail,
      "Your booking is still active and your USDC is still in escrow.",
    );
  }

  if (isRejected(error, detail)) {
    return {
      title: "You cancelled in your wallet - nothing changed",
      message: "Your booking is still active and your USDC is still in escrow.",
      detail,
    };
  }

  if (/CannotCancelAfterCheckIn/.test(detail)) {
    return {
      title: "This booking can no longer be cancelled",
      message:
        "Free cancellation ends at check-in. From then on the host can collect the payment.",
      detail,
    };
  }

  if (isMissingSol(detail) && demoWallet) {
    return {
      title: "This demo wallet is out of test SOL",
      message:
        "Demo wallets get a fixed amount of test money, with no top-ups, and this one has too little test SOL left for the network fee. Your booking is still active and your test USDC is still in escrow.",
      detail,
    };
  }

  if (isMissingSol(detail)) {
    return {
      title: "You need a little SOL for fees",
      message:
        "Cancelling is a Solana transaction, and its network fee is paid in SOL. Add a small amount of SOL to this wallet and try again.",
      detail,
      action: "get-sol",
    };
  }

  return {
    title: "We couldn't cancel this booking",
    message:
      "Refresh to see its current status, then try again. If the booking is still listed, your USDC is still in escrow.",
    detail,
  };
};

/** Plain-language errors for signing in to My Bookings. */
export const describeSignInError = (error: unknown): FriendlyError => {
  const detail = errorDetail(error);

  if (isSigningUnsupported(error)) {
    return signingUnsupported(detail, "Your bookings are safe on the network.");
  }

  if (isRejected(error, detail)) {
    return {
      title: "You cancelled in your wallet",
      message:
        "Your bookings stay private until you sign. Signing is free and is not a transaction.",
      detail,
    };
  }

  return {
    title: "We couldn't sign you in",
    message: "Your bookings are safe on the network. Please try again.",
    detail,
  };
};
