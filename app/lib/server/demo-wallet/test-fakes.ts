/**
 * Test doubles for demo wallet funding: an in-memory Upstash with expiring
 * keys, and a devnet RPC that holds accounts and applies a sent funding
 * transaction's effects. Used by the *.test.ts files only.
 */
import {
  ACCOUNT_SIZE,
  AccountLayout,
  getAssociatedTokenAddressSync,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import { Keypair, PublicKey, Transaction } from "@solana/web3.js";
import { Clock, memoryAuthStore, NOW } from "../test-fixtures";
import type {
  Blockhash,
  Confirmation,
  FundingAccount,
  FundingChain,
} from "./chain";
import {
  DEMO_SOL_LAMPORTS,
  DEMO_USDC_UNITS,
  DEVNET_GENESIS_HASH,
  readFundingConfig,
} from "./config";
import type { FundingDeps } from "./funding-service";
import type { FundingStore } from "./store";

export const memoryFundingStore = (clock: Clock) => {
  const entries = new Map<string, { value: string; expires: number }>();
  const live = (key: string) => {
    const entry = entries.get(key);
    return entry && entry.expires > clock.now ? entry : undefined;
  };
  const check = () => {
    if (store.failing) throw new Error("store down");
  };
  const store: FundingStore & {
    failing: boolean;
    entries: typeof entries;
  } = {
    failing: false,
    entries,
    get: async (key) => {
      check();
      return live(key)?.value ?? null;
    },
    claim: async (key, value, ttlMs) => {
      check();
      if (live(key)) return false;
      entries.set(key, { value, expires: clock.now + ttlMs });
      return true;
    },
    put: async (key, value, ttlMs) => {
      check();
      entries.set(key, { value, expires: clock.now + ttlMs });
    },
    remove: async (key) => {
      check();
      entries.delete(key);
    },
    removeIf: async (key, expected) => {
      check();
      if (live(key)?.value === expected) entries.delete(key);
    },
    add: async (key, delta, ttlMs) => {
      check();
      const entry = live(key);
      const count = Number(entry?.value ?? 0) + delta;
      entries.set(key, {
        value: String(count),
        expires: entry?.expires ?? clock.now + ttlMs,
      });
      return count;
    },
  };
  return store;
};

/** Rent for `bytes` of data, by Solana's formula. */
const rent = (bytes: number) => (128 + bytes) * 3_480 * 2;

export const tokenAccountData = (
  mint: PublicKey,
  owner: PublicKey,
  amount: bigint,
): Uint8Array => {
  const data = Buffer.alloc(ACCOUNT_SIZE);
  AccountLayout.encode(
    {
      mint,
      owner,
      amount,
      delegateOption: 0,
      delegate: PublicKey.default,
      state: 1,
      isNativeOption: 0,
      isNative: BigInt(0),
      delegatedAmount: BigInt(0),
      closeAuthorityOption: 0,
      closeAuthority: PublicKey.default,
    },
    data,
  );
  return data;
};

/**
 * A devnet RPC. `send` records the transaction and, unless told otherwise,
 * lands it: the demo wallet gets its SOL and its test USDC account.
 */
export class FakeFundingChain implements FundingChain {
  genesis = DEVNET_GENESIS_HASH;
  accounts = new Map<string, FundingAccount>();
  sent: Transaction[] = [];
  calls: string[] = [];
  /** What confirm answers, or an error it throws. */
  confirmation: Confirmation | Error = "confirmed";
  /** What status answers for a repeated request. */
  later: "confirmed" | "failed" | "unknown" = "confirmed";
  /** The current block height; blockhashes here last until 1,000. */
  height = 0;
  failing = false;
  sendFails = false;

  constructor(private mint: PublicKey) {}

  private call(name: string) {
    this.calls.push(name);
    if (this.failing) throw new Error("RPC unavailable");
  }

  setLamports(address: PublicKey, lamports: number) {
    this.accounts.set(address.toBase58(), {
      lamports,
      owner: "11111111111111111111111111111111",
      data: new Uint8Array(),
    });
  }

  setTokens(owner: PublicKey, amount: bigint) {
    this.accounts.set(
      getAssociatedTokenAddressSync(this.mint, owner).toBase58(),
      {
        lamports: rent(ACCOUNT_SIZE),
        owner: TOKEN_PROGRAM_ID.toBase58(),
        data: tokenAccountData(this.mint, owner, amount),
      },
    );
  }

  genesisHash = async () => {
    this.call("genesisHash");
    return this.genesis;
  };

  getAccounts = async (addresses: PublicKey[]) => {
    this.call("getAccounts");
    return addresses.map((key) => this.accounts.get(key.toBase58()) ?? null);
  };

  rentExemption = async (bytes: number) => {
    this.call("rentExemption");
    return rent(bytes);
  };

  latestBlockhash = async (): Promise<Blockhash> => {
    this.call("latestBlockhash");
    return {
      blockhash: Keypair.generate().publicKey.toBase58(),
      lastValidBlockHeight: 1_000,
    };
  };

  send = async (transaction: Transaction) => {
    this.call("send");
    if (this.sendFails) throw new Error("send failed");
    this.sent.push(transaction);
    if (this.confirmation === "confirmed" || this.confirmation === "timeout") {
      // The demo wallet is the owner of the account the second one creates.
      const wallet = transaction.instructions[1].keys[2].pubkey;
      this.setLamports(wallet, DEMO_SOL_LAMPORTS);
      this.setTokens(wallet, DEMO_USDC_UNITS);
    }
  };

  confirm = async () => {
    this.call("confirm");
    if (this.confirmation instanceof Error) throw this.confirmation;
    return this.confirmation;
  };

  status = async () => {
    this.call("status");
    return this.later;
  };

  blockHeight = async () => {
    this.call("blockHeight");
    return this.height;
  };
}

export const TEST_MINT = Keypair.generate().publicKey;

/** A funding setup on devnet with a well-stocked funding wallet. */
export const fundingSetup = (env: Record<string, string | undefined> = {}) => {
  const clock = new Clock(NOW);
  const funder = Keypair.generate();
  const chain = new FakeFundingChain(TEST_MINT);
  chain.setLamports(funder.publicKey, 5_000_000_000);
  chain.setTokens(funder.publicKey, BigInt(1_000_000) * BigInt(1_000_000));
  const store = memoryFundingStore(clock);
  const authStore = memoryAuthStore(clock);
  const deps: FundingDeps = {
    config: readFundingConfig({
      DEMO_WALLET_ENABLED: "true",
      NEXT_PUBLIC_USDC_MINT_ADDRESS: TEST_MINT.toBase58(),
      ...env,
    }),
    funder: () => funder,
    chain: () => chain,
    store: () => store,
    authStore: () => authStore,
    now: () => clock.now,
  };
  return { clock, funder, chain, store, authStore, deps };
};
