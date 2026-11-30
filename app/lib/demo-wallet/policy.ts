import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import { isVersionedTransaction } from "@solana/wallet-adapter-base";
import {
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  VersionedTransaction,
} from "@solana/web3.js";
import { isAuthMessageFor } from "@/lib/booking/auth-message";
import { properties } from "@/lib/properties";
import {
  accountIndex,
  decodeInitialize,
  escrowAddress,
  escrowInstructionName,
  PROGRAM_ID,
} from "@/lib/solana/escrow-account";

/**
 * What the demo wallet does with a request to sign. It signs without a
 * pop-up, so this allowlist is what a wallet app's approval screen would
 * be: only the El Solar steps are signed, and the two that move test USDC
 * wait for the guest's confirmation in the app.
 *
 * - escrow token account setup for one of this wallet's escrows: silent
 *   (refundable rent only, no USDC moves);
 * - `initialize` paying from this wallet: the deposit confirmation;
 * - `cancel_booking` of this wallet's escrow: the refund confirmation;
 * - anything else: refused.
 */

export const ONLY_EL_SOLAR_BOOKINGS =
  "The demo wallet only signs El Solar bookings.";
export const ONLY_EL_SOLAR_MESSAGES =
  "The demo wallet only signs El Solar requests.";

export interface PolicyContext {
  /** The demo wallet's own address. */
  wallet: PublicKey;
  /** The app's test USDC mint. */
  usdcMint: PublicKey;
  /** The host's address that escrows are paid out to. */
  owner: PublicKey;
}

export type SigningDecision =
  | { kind: "silent"; apartmentId: number }
  | {
      kind: "deposit";
      apartmentId: number;
      /** Test USDC base units moving into escrow. */
      amount: bigint;
      /** Check-in instant, Unix seconds (the refund deadline). */
      rentTime: number;
    }
  | { kind: "refund"; apartmentId: number; escrow: PublicKey }
  | { kind: "refuse"; reason: string };

const refuse = (): SigningDecision => ({
  kind: "refuse",
  reason: ONLY_EL_SOLAR_BOOKINGS,
});

/** The room whose escrow for this wallet is `address`, or null. */
const roomOfEscrow = (
  wallet: PublicKey,
  address: PublicKey | undefined,
): number | null => {
  if (!address) return null;
  const property = properties.find(({ apartmentId }) =>
    escrowAddress(wallet, apartmentId).equals(address),
  );
  return property?.apartmentId ?? null;
};

const keyAt = (ix: TransactionInstruction, index: number) =>
  index >= 0 ? ix.keys[index]?.pubkey : undefined;

const same = (a: PublicKey | undefined, b: PublicKey) => !!a && a.equals(b);

/** Associated Token Program `CreateIdempotent` for this wallet's escrow. */
const escrowTokenAccountSetup = (
  ix: TransactionInstruction,
  { wallet, usdcMint }: PolicyContext,
): SigningDecision => {
  // Data [1] is CreateIdempotent; the accounts are payer, the new account,
  // its owner, the mint, the System Program and the Token Program.
  if (ix.data.length !== 1 || ix.data[0] !== 1 || ix.keys.length !== 6) {
    return refuse();
  }
  const [payer, account, owner, mint, system, token] = ix.keys.map(
    (key) => key.pubkey,
  );
  const apartmentId = roomOfEscrow(wallet, owner);
  if (
    apartmentId === null ||
    !payer.equals(wallet) ||
    !mint.equals(usdcMint) ||
    !account.equals(getAssociatedTokenAddressSync(usdcMint, owner, true)) ||
    !system.equals(SystemProgram.programId) ||
    !token.equals(TOKEN_PROGRAM_ID)
  ) {
    return refuse();
  }
  return { kind: "silent", apartmentId };
};

const escrowInstruction = (
  ix: TransactionInstruction,
  { wallet, usdcMint, owner }: PolicyContext,
): SigningDecision => {
  const name = escrowInstructionName(ix.data);
  const at = (account: string) => keyAt(ix, accountIndex(name ?? "", account));
  const guestTokenAccount = getAssociatedTokenAddressSync(usdcMint, wallet);

  if (name === "initialize") {
    const args = decodeInitialize(ix.data);
    if (
      !args ||
      !same(at("guest"), wallet) ||
      !same(at("escrow_account"), escrowAddress(wallet, args.apartmentId)) ||
      roomOfEscrow(wallet, at("escrow_account")) === null ||
      !same(at("guest_token_account"), guestTokenAccount) ||
      !same(at("usdc_mint"), usdcMint) ||
      !same(at("owner"), owner) ||
      !same(at("token_program"), TOKEN_PROGRAM_ID)
    ) {
      return refuse();
    }
    return {
      kind: "deposit",
      apartmentId: args.apartmentId,
      amount: args.amount,
      rentTime: args.rentTime,
    };
  }

  if (name === "cancel_booking") {
    const escrow = at("escrow_account");
    const apartmentId = roomOfEscrow(wallet, escrow);
    if (
      !escrow ||
      apartmentId === null ||
      !same(at("guest"), wallet) ||
      !same(at("guest_token_account"), guestTokenAccount) ||
      !same(at("usdc_mint"), usdcMint) ||
      !same(at("token_program"), TOKEN_PROGRAM_ID)
    ) {
      return refuse();
    }
    return { kind: "refund", apartmentId, escrow };
  }

  // release_payment is the host's, and anything unknown is refused.
  return refuse();
};

/** Decides what to do with a transaction the app asks the wallet to sign. */
export const classifyTransaction = (
  transaction: Transaction | VersionedTransaction,
  context: PolicyContext,
): SigningDecision => {
  // The app builds legacy transactions only.
  if (isVersionedTransaction(transaction)) return refuse();
  // One El Solar step per transaction, paid for by this wallet.
  if (
    !transaction.feePayer?.equals(context.wallet) ||
    transaction.instructions.length !== 1
  ) {
    return refuse();
  }
  const [ix] = transaction.instructions;
  if (ix.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID)) {
    return escrowTokenAccountSetup(ix, context);
  }
  if (ix.programId.equals(PROGRAM_ID)) {
    return escrowInstruction(ix, context);
  }
  return refuse();
};

/**
 * Whether a message may be signed: only El Solar's own free messages for
 * this wallet (hold nights, cancel, show my bookings, fund the demo wallet).
 */
export const maySignMessage = (message: Uint8Array, wallet: PublicKey) => {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(message);
  } catch {
    return false;
  }
  return isAuthMessageFor(text, wallet.toBase58());
};
