import { IS_TEST_NETWORK } from "@/lib/solana/network";

const ON = new Set(["1", "true", "on", "yes"]);

/** Whether a NEXT_PUBLIC_DEMO_WALLET value turns the demo wallet on. */
export const isDemoWalletFlagOn = (value: string | undefined): boolean =>
  ON.has((value ?? "").trim().toLowerCase());

/**
 * The demo wallet and everything that offers it (the "Try with a demo
 * wallet" buttons, the demo copy) show only when NEXT_PUBLIC_DEMO_WALLET is
 * on, and never on mainnet. With it off the site behaves as if the demo
 * wallet did not exist.
 */
export const DEMO_WALLET_ENABLED =
  IS_TEST_NETWORK && isDemoWalletFlagOn(process.env.NEXT_PUBLIC_DEMO_WALLET);
