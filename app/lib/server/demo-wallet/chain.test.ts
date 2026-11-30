import { describe, expect, test } from "bun:test";
import {
  PublicKey,
  TransactionExpiredBlockheightExceededError,
} from "@solana/web3.js";
import { createFundingChain, FundingConnection } from "./chain";

const BLOCKHASH = {
  blockhash: "11111111111111111111111111111111",
  lastValidBlockHeight: 10,
};

/** A connection whose confirmTransaction does what `confirm` says. */
const connection = (
  confirm: (signal: AbortSignal) => Promise<unknown>,
  statuses: unknown[] = [],
) =>
  ({
    confirmTransaction: ({ abortSignal }: { abortSignal: AbortSignal }) =>
      confirm(abortSignal),
    getSignatureStatuses: async () => ({ value: statuses }),
    getBlockHeight: async (commitment: string) =>
      commitment === "confirmed" ? 42 : -1,
    getMultipleAccountsInfo: async (keys: PublicKey[]) =>
      keys.map((key, i) =>
        i === 0 ? { lamports: 7, owner: key, data: Buffer.from([1]) } : null,
      ),
  }) as unknown as FundingConnection;

describe("the funding chain adapter", () => {
  test("maps a confirmation to landed or failed", async () => {
    const ok = createFundingChain(
      connection(async () => ({ value: { err: null } })),
    );
    expect(await ok.confirm("sig", BLOCKHASH)).toBe("confirmed");
    const failed = createFundingChain(
      connection(async () => ({ value: { err: { InstructionError: [] } } })),
    );
    expect(await failed.confirm("sig", BLOCKHASH)).toBe("failed");
  });

  test("stops waiting after the timeout", async () => {
    const slow = createFundingChain(
      connection(
        (signal) =>
          new Promise((_, reject) =>
            signal.addEventListener("abort", () =>
              reject(new Error("aborted")),
            ),
          ),
      ),
      5,
    );
    expect(await slow.confirm("sig", BLOCKHASH)).toBe("timeout");
  });

  test("knows a transaction whose blockhash expired can no longer land", async () => {
    const expired = createFundingChain(
      connection(async () => {
        throw new TransactionExpiredBlockheightExceededError("sig");
      }),
    );
    expect(await expired.confirm("sig", BLOCKHASH)).toBe("expired");
  });

  test("passes on other RPC errors", async () => {
    const broken = createFundingChain(
      connection(async () => {
        throw new Error("RPC unavailable");
      }),
    );
    await expect(broken.confirm("sig", BLOCKHASH)).rejects.toThrow(
      "RPC unavailable",
    );
  });

  test("reads a sent transaction's state", async () => {
    const status = (value: unknown) =>
      createFundingChain(connection(async () => ({}), [value])).status("sig");
    expect(await status(null)).toBe("unknown");
    expect(await status({ err: null, confirmationStatus: "processed" })).toBe(
      "unknown",
    );
    expect(await status({ err: null, confirmationStatus: "confirmed" })).toBe(
      "confirmed",
    );
    expect(await status({ err: null, confirmationStatus: "finalized" })).toBe(
      "confirmed",
    );
    expect(await status({ err: {}, confirmationStatus: "confirmed" })).toBe(
      "failed",
    );
  });

  test("reads the confirmed block height", async () => {
    const chain = createFundingChain(connection(async () => ({})));
    expect(await chain.blockHeight()).toBe(42);
  });

  test("maps accounts to plain values", async () => {
    const chain = createFundingChain(connection(async () => ({})));
    const key = new PublicKey("11111111111111111111111111111111");
    expect(await chain.getAccounts([key, key])).toEqual([
      { lamports: 7, owner: key.toBase58(), data: Buffer.from([1]) },
      null,
    ]);
  });
});
