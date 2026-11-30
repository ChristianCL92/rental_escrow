import {
  Connection,
  PublicKey,
  Transaction,
  TransactionExpiredBlockheightExceededError,
} from "@solana/web3.js";

/**
 * The slice of the Solana RPC that funding a demo wallet uses, mapped to
 * plain values so the service can be tested without a network.
 */

export interface FundingAccount {
  lamports: number;
  owner: string;
  data: Uint8Array;
}

export interface Blockhash {
  blockhash: string;
  lastValidBlockHeight: number;
}

/**
 * How a sent transaction ended up: landed, landed with an error (nothing
 * moved), can no longer land (its blockhash expired), or still unknown when
 * the wait ran out.
 */
export type Confirmation = "confirmed" | "failed" | "expired" | "timeout";

export interface FundingChain {
  genesisHash(): Promise<string>;
  getAccounts(addresses: PublicKey[]): Promise<(FundingAccount | null)[]>;
  rentExemption(bytes: number): Promise<number>;
  latestBlockhash(): Promise<Blockhash>;
  /** Sends a signed transaction; resolves once the RPC accepted it. */
  send(transaction: Transaction): Promise<void>;
  confirm(signature: string, blockhash: Blockhash): Promise<Confirmation>;
  /** A sent transaction's state now, for a repeated request. */
  status(signature: string): Promise<"confirmed" | "failed" | "unknown">;
  /** The confirmed block height, to tell when a blockhash has expired. */
  blockHeight(): Promise<number>;
}

export type FundingConnection = Pick<
  Connection,
  | "getGenesisHash"
  | "getMultipleAccountsInfo"
  | "getMinimumBalanceForRentExemption"
  | "getLatestBlockhash"
  | "sendRawTransaction"
  | "confirmTransaction"
  | "getSignatureStatuses"
  | "getBlockHeight"
>;

/** How long a request waits for confirmation before answering 202. */
export const CONFIRM_TIMEOUT_MS = 30_000;

export const createFundingChain = (
  connection: FundingConnection,
  confirmTimeoutMs = CONFIRM_TIMEOUT_MS,
): FundingChain => ({
  genesisHash: () => connection.getGenesisHash(),

  getAccounts: async (addresses) =>
    (await connection.getMultipleAccountsInfo(addresses, "confirmed")).map(
      (info) =>
        info
          ? {
              lamports: info.lamports,
              owner: info.owner.toBase58(),
              data: info.data,
            }
          : null,
    ),

  rentExemption: (bytes) =>
    connection.getMinimumBalanceForRentExemption(bytes, "confirmed"),

  latestBlockhash: () => connection.getLatestBlockhash("confirmed"),

  send: async (transaction) => {
    await connection.sendRawTransaction(transaction.serialize(), {
      preflightCommitment: "confirmed",
    });
  },

  confirm: async (signature, { blockhash, lastValidBlockHeight }) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), confirmTimeoutMs);
    try {
      const { value } = await connection.confirmTransaction(
        {
          signature,
          blockhash,
          lastValidBlockHeight,
          abortSignal: controller.signal,
        },
        "confirmed",
      );
      return value.err ? "failed" : "confirmed";
    } catch (error) {
      if (controller.signal.aborted) return "timeout";
      if (error instanceof TransactionExpiredBlockheightExceededError) {
        return "expired";
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  },

  status: async (signature) => {
    const {
      value: [status],
    } = await connection.getSignatureStatuses([signature], {
      searchTransactionHistory: true,
    });
    if (!status) return "unknown";
    if (status.err) return "failed";
    return status.confirmationStatus === "confirmed" ||
      status.confirmationStatus === "finalized"
      ? "confirmed"
      : "unknown";
  },

  blockHeight: () => connection.getBlockHeight("confirmed"),
});
