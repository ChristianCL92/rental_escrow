import { LAMPORTS_PER_SOL } from "@solana/web3.js";
import { USDC_DECIMALS } from "@/lib/booking/escrow";

/**
 * What a demo wallet holds and what its bookings cost in SOL. The funding
 * route sends these amounts and the demo wallet screens show them, so both
 * read this one module.
 */

/** 0.03 devnet SOL: five bookings held at once plus fees to spare. */
export const DEMO_SOL_LAMPORTS = 30_000_000;

/** 500 test USDC, in the mint's smallest units. */
export const DEMO_USDC_UNITS =
  BigInt(500) * BigInt(10) ** BigInt(USDC_DECIMALS);

export const DEMO_SOL = DEMO_SOL_LAMPORTS / LAMPORTS_PER_SOL;
export const DEMO_USDC = Number(DEMO_USDC_UNITS) / 10 ** USDC_DECIMALS;

/** Solana's rent-exempt minimum for an account holding `bytes` of data. */
export const rentExemptLamports = (bytes: number): number =>
  (128 + bytes) * 3_480 * 2;

/** The program's EscrowAccount (8-byte discriminator plus 154 bytes). */
const ESCROW_ACCOUNT_BYTES = 162;
/** An SPL token account. */
const TOKEN_ACCOUNT_BYTES = 165;

/** One signature's fee; the app sets no priority fee. */
export const FEE_LAMPORTS = 5_000;

/**
 * SOL a booking holds as rent for its escrow account and escrow token
 * account. It comes back to the guest when the booking is cancelled or
 * released.
 */
export const BOOKING_RENT_LAMPORTS =
  rentExemptLamports(ESCROW_ACCOUNT_BYTES) +
  rentExemptLamports(TOKEN_ACCOUNT_BYTES);

/** A booking is two transactions: the escrow setup and the payment. */
export const BOOKING_FEE_LAMPORTS = 2 * FEE_LAMPORTS;

/** A cancellation is one transaction. */
export const CANCEL_FEE_LAMPORTS = FEE_LAMPORTS;

/**
 * "0.0041 test SOL": lamports, to `digits` significant digits. Costs use
 * two, balances three ("0.0258 test SOL").
 */
export const formatTestSol = (lamports: number, digits = 2): string =>
  `${new Intl.NumberFormat("en-US", {
    maximumSignificantDigits: digits,
  }).format(lamports / LAMPORTS_PER_SOL)} test SOL`;

const usdcAmount = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 2,
});

/** "90 test USDC": demo surfaces always say the money is test money. */
export const formatTestUsdc = (amount: number): string =>
  `${usdcAmount.format(amount)} test USDC`;
