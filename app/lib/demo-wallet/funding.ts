import type { SignedAuth } from "@/lib/booking/auth-message";
import { errorDetail } from "@/lib/booking/errors";

/**
 * The browser's side of "Preparing your demo wallet": ask the funding route
 * to fill a new demo wallet, then wait until the money is there. The route
 * answers 200 once the funding transaction is confirmed, or 202 with its
 * signature when confirming takes longer; then the balance is polled.
 */

export interface PrepareDeps {
  address: string;
  /** The demo wallet's signed "fund" message (signed silently). */
  signFund: () => Promise<SignedAuth>;
  post: (body: unknown) => Promise<{ status: number; body: unknown }>;
  /** The wallet's SOL balance in lamports. */
  balance: () => Promise<number>;
  sleep: (ms: number) => Promise<void>;
  /** Called once it is clear the wallet needs funding, before asking. */
  onRequest?: () => void;
}

export interface PrepareFailure {
  title: string;
  message: string;
  detail: string;
}

export type PrepareResult =
  | {
      ok: true;
      /** The funding transaction, or null for a wallet funded before. */
      signature: string | null;
      /** False when the wallet already held money: nothing was sent. */
      fundedNow: boolean;
    }
  | { ok: false; error: PrepareFailure };

/** How often, and how long, to look for the money after a 202. */
export const POLL_INTERVAL_MS = 2_000;
export const POLL_LIMIT_MS = 60_000;

const NOT_YET: PrepareFailure = {
  title: "Your demo wallet is still being filled",
  message:
    "The test network is slow to confirm the funding right now. Try again in a minute: your demo wallet is funded only once, so trying again never pays twice.",
  detail: "",
};

const errorOf = (body: unknown): string | null => {
  const error = (body as { error?: unknown } | null)?.error;
  return typeof error === "string" ? error : null;
};

const signatureOf = (body: unknown): string | null => {
  const signature = (body as { signature?: unknown } | null)?.signature;
  return typeof signature === "string" ? signature : null;
};

/** The friendly title for a refusal from the funding route. */
const failure = (status: number, body: unknown): PrepareFailure => {
  const serverMessage = errorOf(body);
  const detail = `HTTP ${status}${serverMessage ? `: ${serverMessage}` : ""}`;
  if (status === 404) {
    return {
      title: "Demo wallets aren't available right now",
      message:
        "You can still look around, or connect your own wallet on Solana's test network.",
      detail,
    };
  }
  if (status === 429) {
    return {
      title: "No more demo wallets for now",
      message: serverMessage ?? "Please try again tomorrow.",
      detail,
    };
  }
  if (status === 503 && serverMessage?.startsWith("Demo wallets are resting")) {
    return {
      title: "Demo wallets are resting",
      message: serverMessage,
      detail,
    };
  }
  return {
    title: "We couldn't fill your demo wallet",
    message: serverMessage ?? "Please try again in a moment.",
    detail,
  };
};

/** Polls the balance until the funding shows, or gives up. */
const awaitMoney = async (deps: PrepareDeps): Promise<boolean> => {
  for (let waited = 0; waited < POLL_LIMIT_MS; waited += POLL_INTERVAL_MS) {
    await deps.sleep(POLL_INTERVAL_MS);
    try {
      if ((await deps.balance()) > 0) return true;
    } catch {
      // A failed read is not an answer; keep looking until the limit.
    }
  }
  return false;
};

/**
 * Fills a demo wallet once. A wallet that already holds SOL was funded
 * before (or by its owner), so nothing is requested for it.
 */
export const prepareDemoWallet = async (
  deps: PrepareDeps,
): Promise<PrepareResult> => {
  try {
    if ((await deps.balance()) > 0) {
      return { ok: true, signature: null, fundedNow: false };
    }
    deps.onRequest?.();
    const auth = await deps.signFund();
    const { status, body } = await deps.post({ address: deps.address, auth });
    const signature = signatureOf(body);

    if (status === 200 && signature) {
      return { ok: true, signature, fundedNow: true };
    }
    // 202: sent but not yet confirmed. 409 "already being funded": a
    // request from another tab is in flight. Either way, watch the balance.
    const inFlight =
      status === 202 ||
      (status === 409 && errorOf(body)?.includes("already being funded"));
    if (inFlight) {
      return (await awaitMoney(deps))
        ? { ok: true, signature, fundedNow: true }
        : { ok: false, error: { ...NOT_YET, detail: `HTTP ${status}` } };
    }
    return { ok: false, error: failure(status, body) };
  } catch (error) {
    return {
      ok: false,
      error: {
        title: "We couldn't reach the test network",
        message: "Check your connection and try again.",
        detail: errorDetail(error),
      },
    };
  }
};
