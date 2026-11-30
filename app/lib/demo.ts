/**
 * The demo wallet: a wallet created in the visitor's browser and funded with
 * test SOL and test USDC, so recruiters can try a booking without installing
 * anything. Until it ships, every demo-wallet button and claim stays hidden
 * behind NEXT_PUBLIC_DEMO_WALLET, which is off unless set to "true".
 */
export const isDemoWalletFlagOn = (value: string | undefined): boolean =>
  value?.trim().toLowerCase() === "true";

// Next inlines NEXT_PUBLIC_* only where the name is written out in full.
export const DEMO_WALLET_ENABLED = isDemoWalletFlagOn(
  process.env.NEXT_PUBLIC_DEMO_WALLET,
);

/** The "How this demo works" page. */
export const DEMO_PATH = "/demo";
