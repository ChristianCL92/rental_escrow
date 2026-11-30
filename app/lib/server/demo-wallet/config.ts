import { utils } from "@coral-xyz/anchor";
import { WalletAdapterNetwork } from "@solana/wallet-adapter-base";
import { Keypair } from "@solana/web3.js";
import { USDC_DECIMALS } from "@/lib/booking/escrow";
import { SOLANA_NETWORK } from "@/lib/solana/network";

/**
 * Settings for funding demo wallets. The amounts and caps are code
 * defaults; only the switch, the funding wallet's key and the RPC endpoint
 * come from the server environment.
 */

/** Devnet's genesis hash: the RPC must answer with it before any funding. */
export const DEVNET_GENESIS_HASH =
  "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";

/** Real USDC on mainnet. The route never sends it. */
export const MAINNET_USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

/** 0.03 devnet SOL: five bookings held at once plus fees to spare. */
export const DEMO_SOL_LAMPORTS = 30_000_000;

/** 500 test USDC, in the mint's smallest units. */
export const DEMO_USDC_UNITS =
  BigInt(500) * BigInt(10) ** BigInt(USDC_DECIMALS);

/** New demo wallets per IP per 24 hours. */
export const DEMO_PER_IP_DAILY = 3;

/** New demo wallets across everyone per UTC day. */
export const DEMO_DAILY_CAP = 50;

export interface FundingConfig {
  /** DEMO_WALLET_ENABLED is set; the route answers 404 otherwise. */
  enabled: boolean;
  network: WalletAdapterNetwork;
  /** The app's test USDC mint, the one bookings are paid with. */
  mint: string | undefined;
  solLamports: number;
  usdcUnits: bigint;
  usdcDecimals: number;
  perIpDaily: number;
  dailyCap: number;
}

const ON = new Set(["1", "true", "on", "yes"]);

export const readFundingConfig = (
  env: Record<string, string | undefined> = process.env,
): FundingConfig => ({
  enabled: ON.has((env.DEMO_WALLET_ENABLED ?? "").trim().toLowerCase()),
  network: SOLANA_NETWORK,
  mint: env.NEXT_PUBLIC_USDC_MINT_ADDRESS?.trim() || undefined,
  solLamports: DEMO_SOL_LAMPORTS,
  usdcUnits: DEMO_USDC_UNITS,
  usdcDecimals: USDC_DECIMALS,
  perIpDaily: DEMO_PER_IP_DAILY,
  dailyCap: DEMO_DAILY_CAP,
});

const isByte = (value: unknown) =>
  typeof value === "number" &&
  Number.isInteger(value) &&
  value >= 0 &&
  value <= 255;

/**
 * The funding wallet from DEMO_FUNDER_SECRET_KEY: the JSON list of 64
 * numbers that `solana-keygen` writes, or the same 64 bytes in base58 as
 * browser wallets export them. Null for anything else, including a key
 * whose public half does not match its secret. Never echoes the value.
 */
export const parseFunderKey = (value: string | undefined): Keypair | null => {
  const text = value?.trim();
  if (!text) return null;
  try {
    let bytes: Uint8Array;
    if (text.startsWith("[")) {
      const list: unknown = JSON.parse(text);
      if (!Array.isArray(list) || !list.every(isByte)) return null;
      bytes = Uint8Array.from(list as number[]);
    } else {
      bytes = Uint8Array.from(utils.bytes.bs58.decode(text));
    }
    if (bytes.length !== 64) return null;
    return Keypair.fromSecretKey(bytes);
  } catch {
    return null;
  }
};
